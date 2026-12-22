/**
 * Reshaping a route: what an edit of the line holds while it is being made, and what it does
 * to everything placed along the line once it is done. A pin is a distance along the line
 * (Waypoint.alongM) and a day runs for a distance, so a line that changes shape moves every
 * distance after the change; these work out where each thing now is.
 */
import type { LatLon } from "./routeCodec";
import { approxM, cumulativeM, encodePolyline, normalizeRouteGeometry } from "./routeCodec";
import { jumpsAlongM, jumpsOnTrailM, keptForGeometry, lineToTrail, metreOn, nearestAlongM, pieceAt, pointAlong, routePieces, segmentAt, sliceAlong, snapAlong } from "./polyline";
import { elevationAt, heightAt, PROFILE_SAMPLES, totalClimb } from "./profile";
import type { PieceDays } from "./routeDays";
import type { Waypoint } from "./types";
import type { Stretch } from "./trails/match";

/** Within this of an end of the old line, a pin is AT that end, and stays at the new one's. */
const AT_END_M = 1;

/**
 * Each pin carried onto a new line by its place: the point it stood at on the old line, onto
 * the nearest point of the new. For a line that moved a little everywhere (snapped, or put
 * back to the file's), where nearest is right. A pin at either end stays at that end.
 */
export function carryPinsByPlace(oldLine: readonly LatLon[], newLine: readonly LatLon[], pins: readonly Waypoint[]): Waypoint[] {
  const oldCum = cumulativeM(oldLine);
  const newCum = cumulativeM(newLine);
  const oldEnd = oldCum.at(-1) ?? 0;
  const newEnd = Math.round(newCum.at(-1) ?? 0);
  return pins.map((w) => {
    if (w.alongM <= AT_END_M) return { ...w, alongM: 0 };
    if (w.alongM >= oldEnd - AT_END_M) return { ...w, alongM: newEnd };
    const at = pointAlong(oldLine, w.alongM, oldCum);
    return { ...w, alongM: at ? nearestAlongM(newLine, at, newCum) : Math.min(w.alongM, newEnd) };
  });
}

// ---- the edit ----

/** How far apart the anchors an edit starts with stand: a drag reroutes the line between the
 *  two either side of where it took hold, so this is about how much of the route one drag
 *  can move. */
const EDIT_SPACING_M = 1000;

/**
 * A stretch of the line between two anchors. `kept`: the old line, untouched, with the
 * stretch of it this is, in that line's metres. `trail`: routed along the map's trails.
 * `free`: a straight line drawn where there is no trail, or where one was asked for (⌥).
 * `gap`: a stretch rubbed out, its two ends to be joined up again, or left apart as two pieces
 * of the route (RouteEditor.apart); its points are those two ends.
 * `jump`: where one piece of a route in pieces ends and the next starts (routeCodec's PIECES).
 * It has no points, so it is no metres long, is never drawn and is never routed; only a line
 * drawn from one piece to the next takes it away. `at`: where it stood on the old line, for one
 * the route already had; `added`: before a piece drawn clear of the route. The points of the
 * other legs carry no `jump` of their own: this leg says it, and line() marks it.
 *
 * `days`: the trip's days that walk the leg's segment (shared/routeDays), by index. On the legs
 * and not on a list of segments beside them, so a segment cut in two, joined to another or
 * brought back by an undo has the days it should: a segment's are its legs' together.
 * `said`: this edit put them there (setDays), rather than the list.
 */
export type Leg = { points: LatLon[]; days?: PieceDays; said?: boolean } & (
  | { kind: "kept"; from: number; to: number }
  | { kind: "trail" | "free" | "gap" }
  | { kind: "jump"; at?: number; added?: true }
);

/** A segment whose ends are this near each other is already back where it began. */
const BACK_AT_START_M = 25;

const lengthOf = (pts: readonly LatLon[]) => cumulativeM(pts).at(-1) ?? 0;
/** whether the route stops at this side of an anchor: its own end, or a piece's */
const stops = (l: Leg | undefined) => !l || l.kind === "jump";
const same = (a: LatLon, b: LatLon) => approxM(a, b) < 0.01;
const sameLegs = (a: readonly Leg[], b: readonly Leg[]) =>
  a.length === b.length &&
  a.every((l, i) => l.kind === b[i]!.kind && `${l.days ?? ""}` === `${b[i]!.days ?? ""}` && l.points.length === b[i]!.points.length && l.points.every((p, j) => same(p, b[i]!.points[j]!)));

/** what one leg in place of these carries: their days, and whether this edit said them */
const daysFrom = (legs: readonly Leg[]): Pick<Leg, "days" | "said"> => ({ days: daysOf(legs), said: legs.some((l) => l.said) || undefined });
/** the days these legs are walked on, together, in order */
const daysOf = (legs: readonly Leg[]): number[] => [...new Set(legs.flatMap((l) => l.days ?? []))].sort((a, b) => a - b);

/** The old line as kept legs about EDIT_SPACING_M long, an anchor at every cut, and a jump
 *  between one piece's legs and the next's. */
export function keptLegs(line: readonly LatLon[]): Leg[] {
  const out: Leg[] = [];
  let at = 0;
  for (const piece of routePieces(line)) {
    const legs = keptPiece(piece, at);
    if (!legs.length) continue;
    if (out.length) out.push({ kind: "jump", at, points: [] });
    out.push(...legs);
    at = legs.at(-1)!.to;
  }
  return out;
}

/** One piece's kept legs, `start` metres along the whole line. */
function keptPiece(line: readonly LatLon[], start: number): Extract<Leg, { kind: "kept" }>[] {
  const cum = cumulativeM(line);
  const total = cum.at(-1) ?? 0;
  if (line.length < 2 || !(total > 0)) return [];
  // cut at the line's own points, the nearest to every spacing: a cut between two of them
  // would be a point the stored line never had, and a corner cut so would be lost to it
  const n = Math.max(1, Math.round(total / EDIT_SPACING_M));
  const cuts = [0];
  for (let k = 1; k < n; k++) {
    const { i, f } = segmentAt(cum, (total * k) / n, cuts.at(-1)!);
    const at = f > 0.5 ? i + 1 : i;
    if (at > cuts.at(-1)! && at < line.length - 1) cuts.push(at);
  }
  cuts.push(line.length - 1);
  return cuts.slice(1).map((j, k) => {
    const i = cuts[k]!;
    return { points: line.slice(i, j + 1), kind: "kept" as const, from: start + cum[i]!, to: start + cum[j]! };
  });
}

/** One leg cut in two `atM` along it. */
function splitLeg(leg: Leg, atM: number): [Leg, Leg] {
  const cum = cumulativeM(leg.points);
  const a = sliceAlong(leg.points, 0, atM, cum);
  const b = sliceAlong(leg.points, atM, cum.at(-1)!, cum);
  if (leg.kind !== "kept")
    return [
      { ...leg, points: a },
      { ...leg, points: b },
    ];
  const cut = leg.from + atM;
  return [
    { ...leg, points: a, to: cut },
    { ...leg, points: b, from: cut },
  ];
}

/** A routed stretch made a leg from `from` to `to` (either absent to leave that end where the
 *  route put it), so the line stays joined where the trail it found starts a few metres off. */
function legOf(r: Stretch, from?: LatLon, to?: LatLon): Leg {
  const pts = [...r.points];
  if (from && !same(from, pts[0]!)) pts.unshift(from);
  if (to && !same(to, pts.at(-1)!)) pts.push(to);
  return { points: pts, kind: r.onTrail ? "trail" : "free" };
}

/**
 * An edit in progress: the line as legs between anchors, and its history. A gesture is
 * begun, changes the legs any number of times as it goes (each answer the router gives a
 * drag), and is then committed as one step to undo, or cancelled back to where it began.
 */
export class RouteEditor {
  legs: Leg[];
  private past: Leg[][] = [];
  private future: Leg[][] = [];
  private held: Leg[] | null = null;
  /** counts every change kept, undone or redone: what's saved is behind it, or level with it */
  step = 0;

  /** `days`: each segment's, in the line's order (shared/routeDays) */
  constructor(
    readonly oldLine: readonly LatLon[],
    days: readonly PieceDays[] = [],
  ) {
    this.legs = keptLegs(oldLine);
    this.segments().forEach((s, k) => this.putDays(s, days[k] ?? []));
  }

  /** The legs of each segment the route would be saved as, by index: a gap still open parts it
   *  as a jump does (apart). */
  segments(): { from: number; to: number }[] {
    return this.spans((l) => l.kind === "jump" || l.kind === "gap");
  }
  /** the runs of legs between those that part the line */
  private spans(parts: (l: Leg) => boolean): { from: number; to: number }[] {
    const out: { from: number; to: number }[] = [];
    this.legs.forEach((l, i) => {
      if (parts(l)) return;
      const last = out.at(-1);
      if (last?.to === i) last.to = i + 1;
      else out.push({ from: i, to: i + 1 });
    });
    return out;
  }
  /** each segment's days */
  days(): number[][] {
    return this.segments().map((s) => daysOf(this.legs.slice(s.from, s.to)));
  }
  /** Segment k walked on these days, and no others. */
  setDays(k: number, days: PieceDays) {
    const s = this.segments()[k];
    if (s) this.putDays(s, days, true);
  }
  /** Segment k taken for these days', without its being said: what the edit supposes of a line
   *  until somebody says (shared/routeDays editDays). */
  presumeDays(k: number, days: PieceDays) {
    const s = this.segments()[k];
    if (s) this.putDays(s, days);
  }
  private putDays({ from, to }: { from: number; to: number }, days: PieceDays, said?: boolean) {
    for (let i = from; i < to; i++) this.legs[i] = { ...this.legs[i]!, days, said };
  }
  /** Whether this edit said any segment's days (setDays). A line only drawn, rubbed or cut
   *  leaves them to fall out of the trip's days, where the list does. */
  get daysEdited(): boolean {
    return this.legs.some((l) => l.said);
  }

  /** the places the legs run between: a jump's two are the ends of the legs either side of it */
  anchors(): LatLon[] {
    return this.legs.length ? [this.legs[0]!.points[0]!, ...this.legs.map((l, i) => l.points.at(-1) ?? this.legs[i + 1]!.points[0]!)] : [];
  }

  /** how far along the line each anchor stands: one more than there are legs, the last its length */
  anchorsAlong(): number[] {
    const out = [0];
    for (const l of this.legs) out.push(out.at(-1)! + lengthOf(l.points));
    return out;
  }

  /** the line as it now stands, its legs end to end, a jump marked where one piece starts */
  line(): LatLon[] {
    const out: LatLon[] = [];
    this.legs.forEach((l, k) => {
      const starts = this.legs[k - 1]?.kind === "jump";
      l.points.forEach((p, i) => {
        if (starts && i === 0) out.push({ ...p, jump: true });
        else if (!out.length || !same(out.at(-1)!, p)) out.push(p);
      });
    });
    return out;
  }

  /** the anchors each piece runs between, in order: one pair on a route of one line */
  ends(): { from: number; to: number }[] {
    return this.spans((l) => l.kind === "jump");
  }

  /** The legs with every gap still open left open: a stretch rubbed out of the middle and not
   *  joined up parts the route into two pieces, which is how they're saved. */
  apart(): Leg[] {
    return this.legs.map((l) => (l.kind === "gap" ? { kind: "jump", points: [] } : l));
  }

  /** The legs made whole after some are taken out: gaps side by side are one gap, a piece ends
   *  where a gap reaches its end, and an emptied piece takes its jump with it. */
  private tidy() {
    const out: Leg[] = [];
    /** a piece ends on a leg of its own, not on a gap or on the jump an emptied piece left */
    const trim = () => {
      const last = out.at(-1)?.kind;
      if (last === "gap" || last === "jump") out.pop();
    };
    for (const l of this.legs) {
      const before = out.at(-1);
      if (l.kind === "jump") {
        trim();
        if (out.length) out.push(l);
      } else if (l.kind !== "gap") out.push(l);
      else if (before?.kind === "gap") out[out.length - 1] = { kind: "gap", points: [before.points[0]!, l.points.at(-1)!] };
      else if (!stops(before)) out.push(l);
    }
    trim();
    this.legs = out;
  }

  /** whether anything has been changed: a line only split is the line it was */
  get edited(): boolean {
    if (this.daysEdited) return true;
    // the old line whole and in order, its own jumps in it and no others
    let to = 0;
    for (const l of this.legs) {
      if (l.kind === "jump" && l.at != null) continue;
      if (l.kind !== "kept" || Math.abs(l.from - to) > 0.5) return true;
      to = l.to;
    }
    return to < lengthOf(this.oldLine) - 0.5;
  }
  /** the stretches rubbed out and not yet joined up: saved as they are, each parts the route
   *  into two pieces (apart) */
  get gaps(): number {
    return this.legs.filter((l) => l.kind === "gap").length;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  begin() {
    this.held = this.legs.map((l) => ({ ...l, points: [...l.points] }));
  }
  /** the gesture kept, as one step back; one that changed nothing is no step */
  commit() {
    const was = this.held;
    this.held = null;
    if (!was || sameLegs(was, this.legs)) return;
    this.past.push(was);
    this.future = [];
    this.step++;
  }
  /** the gesture undone, as if it never began */
  cancel() {
    if (this.held) this.legs = this.held;
    this.held = null;
  }
  undo() {
    const was = this.past.pop();
    if (!was) return;
    this.future.push(this.legs);
    this.legs = was;
    this.step++;
  }
  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.legs);
    this.legs = next;
    this.step++;
  }

  /**
   * A new anchor `alongM` along the line (a press on it), between the two either side. The
   * line is the same; there is one more place to move it from. Returns the anchor's index.
   *
   * Where the line jumps, one distance is two anchors: the end of the piece before it, as
   * everywhere (pointAlong), and past it, if by less than a metre, the start of the next.
   */
  insertAt(alongM: number): number {
    if (!this.legs.length) return 0;
    const starts = this.anchorsAlong();
    let k = 0;
    // past an anchor by more than line() can drop between two legs that meet (same)
    while (k < this.legs.length - 1 && alongM > starts[k + 1]! + 0.01) k++;
    const len = starts[k + 1]! - starts[k]!;
    const at = Math.max(0, Math.min(len, alongM - starts[k]!));
    if (at < 1) return k;
    if (len - at < 1) return k + 1;
    this.legs.splice(k, 1, ...splitLeg(this.legs[k]!, at));
    return k + 1;
  }

  /** The gap `alongM` along the line lies in, or within a metre of: its leg's index, or -1. */
  gapAt(alongM: number): number {
    const starts = this.anchorsAlong();
    return this.legs.findIndex((l, i) => l.kind === "gap" && alongM >= starts[i]! - 1 && alongM <= starts[i + 1]! + 1);
  }

  /** The points a move of anchor k to `p` is routed through: its neighbours and `p`. A
   *  piece's end has one neighbour, as the route's own has: nothing is routed over a jump. */
  through(k: number, p: LatLon): LatLon[] {
    const a = this.anchors();
    return [...(stops(this.legs[k - 1]) ? [] : [a[k - 1]!]), p, ...(stops(this.legs[k]) ? [] : [a[k + 1]!])];
  }

  /** Anchor k moved, its legs replaced by what the router answered for through(k, p). The
   *  anchor goes where the route put it: onto the trail it found. */
  move(k: number, routed: readonly Stretch[]) {
    const a = this.anchors();
    let i = 0;
    const put = (at: number, leg: Leg) => (this.legs[at] = { ...leg, ...daysFrom([this.legs[at]!]) });
    if (!stops(this.legs[k - 1])) put(k - 1, legOf(routed[i++]!, a[k - 1]));
    if (!stops(this.legs[k])) put(k, legOf(routed[i]!, undefined, a[k + 1]));
  }

  /** The points taking anchor k out is routed through: its two neighbours. Null for an end,
   *  the route's or a piece's, which stays. */
  around(k: number): LatLon[] | null {
    if (stops(this.legs[k - 1]) || stops(this.legs[k])) return null;
    const a = this.anchors();
    return [a[k - 1]!, a[k + 1]!];
  }

  /** Anchor k taken out, its two legs one, as the router answered for around(k). */
  remove(k: number, routed: Stretch) {
    const a = this.anchors();
    this.legs.splice(k - 1, 2, { ...legOf(routed, a[k - 1], a[k + 1]), ...daysFrom(this.legs.slice(k - 1, k + 1)) });
  }

  /** An end anchor taken out, the route's or a piece's, with the leg that led to it: the walk
   *  starts at the next anchor, or ends at the one before. One of one leg keeps both its ends. */
  removeEnd(k: number) {
    const i = stops(this.legs[k - 1]) ? k : k - 1;
    if (stops(this.legs[i - 1]) && stops(this.legs[i + 1])) return;
    this.legs.splice(i, 1);
    this.tidy();
  }

  /** The line between anchors ka and kb (ka before kb) replaced by these stretches, joined to
   *  both: a stretch drawn by hand from the route back onto it. */
  replace(ka: number, kb: number, routed: readonly Stretch[]) {
    if (!routed.length || kb <= ka) return;
    const a = this.anchors();
    const last = routed.length - 1;
    const days = daysFrom(this.legs.slice(ka, kb));
    this.legs.splice(ka, kb - ka, ...routed.map((r, i) => ({ ...legOf(r, i === 0 ? a[ka] : undefined, i === last ? a[kb] : undefined), ...days })));
  }

  /**
   * The line from `fromM` to `toM` along it rubbed out. Off an end, the walk ends sooner; from
   * the middle, it leaves a gap whose ends are joined up again by a line drawn or routed
   * between them (replace) or left apart, and a gap the rubbing reaches is the same gap made
   * wider. Off a piece's end, that piece ends sooner; across a jump, both its pieces do.
   */
  erase(fromM: number, toM: number) {
    const total = this.anchorsAlong().at(-1)!;
    const a = Math.max(0, Math.min(fromM, toM));
    const b = Math.min(total, Math.max(fromM, toM));
    if (b - a < 1) return;
    const ka = a < 1 ? 0 : this.insertAt(a);
    const kb = total - b < 1 ? this.legs.length : this.insertAt(b);
    const at = this.anchors();
    const jump = this.legs.slice(ka, kb).findLast((l) => l.kind === "jump");
    this.legs.splice(ka, kb - ka, jump ?? { points: [at[ka]!, at[kb]!], kind: "gap" });
    this.tidy();
  }

  /** The walk made longer: these stretches on from its end, or leading to its start. `k`: the
   *  anchor they leave from or lead to, for a piece's end (ends) rather than the route's. */
  extend(routed: readonly Stretch[], at: "start" | "end", k = at === "end" ? this.legs.length : 0) {
    if (!routed.length) return;
    const a = this.anchors()[k];
    const last = routed.length - 1;
    this.legs.splice(k, 0, ...routed.map((r, i) => (at === "end" ? legOf(r, i === 0 ? a : undefined) : legOf(r, undefined, i === last ? a : undefined))));
  }

  /** A piece made a loop: these stretches from its end back round to its start, joined to both. */
  closeLoop({ from, to }: { from: number; to: number }, routed: readonly Stretch[]) {
    const a = this.anchors();
    const last = routed.length - 1;
    this.legs.splice(to, 0, ...routed.map((r, i) => legOf(r, i === 0 ? a[to] : undefined, i === last ? a[from] : undefined)));
  }
  /** The piece whose last leg came to its start, as near as the trails had it, joined to it. */
  meet({ from, to }: { from: number; to: number }) {
    const start = this.anchors()[from]!;
    const leg = this.legs[to - 1]!;
    if (!same(leg.points.at(-1)!, start)) this.legs[to - 1] = { ...leg, points: [...leg.points, start] };
  }
  /** Whether the last segment has a way back to add: it ends somewhere other than where it began. */
  get canDoubleBack(): boolean {
    const s = this.segments().at(-1);
    return !!s && approxM(this.legs[s.from]!.points[0]!, this.legs[s.to - 1]!.points.at(-1)!) > BACK_AT_START_M;
  }
  /** An out and back made of the last segment: the way it came, from its end to its start. */
  doubleBack() {
    const s = this.segments().at(-1);
    if (!s || !this.canDoubleBack) return;
    const back = this.legs.slice(s.from, s.to).reverse();
    this.extend(
      back.map((l) => ({ points: [...l.points].reverse(), onTrail: l.kind !== "free" })),
      "end",
      s.to,
    );
  }

  /** A line drawn clear of the route: a piece of its own, after the others, joined to none. */
  addPiece(routed: readonly Stretch[]) {
    if (!routed.length) return;
    if (this.legs.length) this.legs.push({ kind: "jump", added: true, points: [] });
    this.legs.push(...routed.map((r) => legOf(r)));
  }
}

// ---- what the edit did ----

/** A stretch of the new line that isn't the old one, and the old stretch it replaced. */
export interface Run {
  points: LatLon[];
  /** the old line's stretch it took the place of, in that line's metres */
  oldFrom: number;
  oldTo: number;
  /** the same, in the old trail's metres, where the old profile is read */
  oldTrailFrom: number;
  oldTrailTo: number;
  /** its own stretch of the new line, in that line's metres before it is thinned to store */
  newFrom: number;
  newTo: number;
  /** whether each end joins the old line, where heights can be matched to the old ones */
  joinsStart: boolean;
  joinsEnd: boolean;
}

export interface Reshaped {
  /** the stored line, simplified to its budget (routeGeometryFromPoints) */
  geometry: string;
  /** the trail's length: the kept stretches at the old line's scale, the new ones as drawn */
  trailM: number;
  runs: Run[];
  /** old line metres, in increasing order → the stored new line's metres */
  carry: (oldLineM: readonly number[]) => number[];
  /** old trail metres → the new trail's: where a day's end goes */
  carryTrail: (oldTrailM: number) => number;
  /** each new trail metre's height, from the old profile or the run's (spliceHeights) */
  pieces: Piece[];
  /** where the old line jumped, in the old trail's metres (jumpsOnTrailM) */
  oldJumps: number[];
}

/**
 * Where an edit's line goes, after every change of it. `oldLine` is the line the edit began on,
 * the same array for the whole edit, and each save is worked out from the list as it was then.
 * "before": everything undone, so the list has what it had. "none": the route rubbed out whole.
 */
export type SaveRoute = (oldLine: readonly LatLon[], r: Reshaped | "before" | "none", days?: readonly PieceDays[]) => Promise<void>;

/** A stretch of the new line, in the trail's new metres, and where its heights come from. */
type Piece = { newFrom: number; newTo: number } & ({ kind: "old"; oldFrom: number; oldTo: number } | { kind: "new"; run: number });

/** The edit's legs made into the line to store, and the way from the old line's places to it. */
export function reshape(oldLine: readonly LatLon[], legs: readonly Leg[], oldTrailM: number | undefined): Reshaped {
  const oldCum = cumulativeM(oldLine);
  const oldLineM = oldCum.at(-1) ?? 0;
  const oldScale = lineToTrail(oldLineM, oldTrailM);

  // the full new line, each leg's start in its metres, and the runs of legs that are new
  const line: LatLon[] = [];
  /** whether each point of the line is one the old stored line already had: its vertices, not
   *  the points the legs were cut at (keptLegs, insertAt), which it never stored */
  const old: number[] = [];
  const vertex = new Set(oldLine.map((p) => `${p.lat},${p.lon}`));
  /** each leg's stretch of the full new line, in that line's metres, and where it starts in the
   *  new trail's: a kept leg at the old scale, a new one as drawn */
  const spans: { from: number; to: number; trailFrom: number }[] = [];
  const runs: Run[] = [];
  const pieces: Piece[] = [];
  /** how far the legs so far have come: along the full new line, and in the new trail's metres */
  let at = 0;
  let trailAt = 0;
  let keptTo = 0;
  let open: { points: LatLon[]; from: number; trailFrom: number; joinsStart: boolean } | null = null;
  /** a run from `newFrom` along the new line to where the legs have come */
  const addRun = (points: LatLon[], oldFrom: number, oldTo: number, newFrom: number, joinsStart: boolean, joinsEnd: boolean) => {
    runs.push({ points, oldFrom, oldTo, oldTrailFrom: oldFrom * oldScale, oldTrailTo: oldTo * oldScale, newFrom, newTo: at, joinsStart, joinsEnd });
  };
  /** The old line up to `oldTo` is behind: the new legs gathered so far are a run that took its
   *  place, and with none, a stretch rubbed off a piece's end is a run of no points, its pins
   *  carried to the end it left and its climb taken off the walk's (spliceHeights). */
  const close = (oldTo: number, joinsEnd: boolean) => {
    if (open) {
      addRun(open.points, keptTo, oldTo, open.from, open.joinsStart, joinsEnd);
      pieces.push({ kind: "new", run: runs.length - 1, newFrom: open.trailFrom, newTo: trailAt });
      open = null;
    } else if (oldTo > keptTo + 0.5) addRun([], keptTo, oldTo, at, !joinsEnd, joinsEnd);
    keptTo = oldTo;
  };
  legs.forEach((leg, k) => {
    if (leg.kind === "jump") {
      spans.push({ from: at, to: at, trailFrom: trailAt });
      // how much of the old line is behind it: as far as where it stood, or, for a new one, as
      // the next stretch kept
      const next = legs.slice(k + 1).find((l) => l.kind === "kept");
      close(Math.max(keptTo, leg.at ?? next?.from ?? oldLineM), false);
      return;
    }
    const jumped = legs[k - 1]?.kind === "jump";
    const pts = leg.points.filter((p, i) => i > 0 || jumped || !line.length || !same(line.at(-1)!, p));
    if (jumped) pts[0] = { ...pts[0]!, jump: true };
    const len = lengthOf(leg.points);
    const trailLen = leg.kind === "kept" ? len * oldScale : len;
    spans.push({ from: at, to: at + len, trailFrom: trailAt });
    if (leg.kind === "kept") {
      close(leg.from, true);
      pieces.push({ kind: "old", newFrom: trailAt, newTo: trailAt + trailLen, oldFrom: leg.from * oldScale, oldTo: leg.to * oldScale });
      keptTo = leg.to;
    } else {
      open ??= { points: [], from: at, trailFrom: trailAt, joinsStart: !stops(legs[k - 1]) };
      for (const p of leg.points) if (!open.points.length || !same(open.points.at(-1)!, p)) open.points.push(p);
    }
    line.push(...pts);
    for (const p of pts) old.push(leg.kind === "kept" && vertex.has(`${p.lat},${p.lon}`) ? 1 : 0);
    at += len;
    trailAt += trailLen;
  });
  close(oldLineM, false);

  // the stored line, and where each of its points stands on the full one
  const fullCum = cumulativeM(line);
  const kept = keptForGeometry(line, Uint8Array.from(old));
  const stored = kept.map((i) => line[i]!);
  const storedCum = cumulativeM(stored);
  const keptAt = kept.map((i) => fullCum[i]!);
  const toStored = (m: number) => {
    const { i, f } = segmentAt(keptAt, Math.max(0, Math.min(keptAt.at(-1)!, m)));
    return storedCum[i]! + (storedCum[i + 1]! - storedCum[i]!) * f;
  };

  // a place on the full line as a whole metre along the stored one, on the piece it is on:
  // rounded past a jump, a pin at one area's trailhead was at the other area's finish
  const fullJumps = jumpsAlongM(line, fullCum);
  const storedJumps = jumpsAlongM(stored, storedCum);
  const stand = (full: number) => metreOn(pieceAt(fullJumps, full), storedJumps, toStored(full));

  // an old place → the full new line's metres: along its kept leg, or onto the run that
  // replaced its stretch, at the nearest point of that run
  const onFull = (m: number): number => {
    for (let k = 0; k < legs.length; k++) {
      const l = legs[k]!;
      const span = spans[k]!;
      if (l.kind === "kept" && m >= l.from - 0.5 && m <= l.to + 0.5) return span.from + Math.max(0, Math.min(span.to - span.from, m - l.from));
    }
    const run = runs.find((r) => m >= r.oldFrom && m <= r.oldTo);
    if (!run) return m <= 0 ? 0 : fullCum.at(-1)!;
    const p = pointAlong(oldLine, m, oldCum)!;
    return snapAlong(line, p, fullCum, run.newFrom, run.newTo)?.alongM ?? run.newFrom;
  };

  const fullToTrail = (m: number): number => {
    const k = Math.max(
      0,
      spans.findIndex((s) => m <= s.to + 0.5),
    );
    const span = spans[k];
    return span ? span.trailFrom + Math.max(0, m - span.from) * (legs[k]!.kind === "kept" ? oldScale : 1) : 0;
  };

  return {
    geometry: normalizeRouteGeometry(encodePolyline(stored)) ?? "",
    trailM: Math.round(trailAt),
    runs,
    pieces,
    oldJumps: jumpsOnTrailM(oldLine, oldTrailM, oldCum),
    // the ends stay the ends, wherever the edit took them: a trailhead is where the walk starts
    carry: (ms) => {
      let floor = 0;
      const end = Math.round(storedCum.at(-1) ?? 0);
      return ms.map((m) => {
        const to = m <= AT_END_M ? 0 : m >= oldLineM - AT_END_M ? end : stand(onFull(m));
        return (floor = Math.max(floor, to));
      });
    },
    carryTrail: (t) => {
      const m = t / oldScale;
      if (m <= AT_END_M) return 0;
      // the end, and short of any piece drawn clear of the route: a day that ended where the old
      // route did still does, and doesn't take the new piece in
      if (m >= oldLineM - AT_END_M) return spans[legs.findIndex((l) => l.kind === "jump" && l.added)]?.trailFrom ?? trailAt;
      return Math.min(trailAt, fullToTrail(onFull(m)));
    },
  };
}

/**
 * The new line's profile and climb: the old profile where the line is the old one, and the
 * ground's heights (shared/trails/terrain) along each new run, lifted to meet the old
 * heights where it joins the old line, since the file's heights and the terrain's can sit a
 * few metres apart. The climb is the old one less what the replaced stretches climbed and
 * plus what the runs climb, both measured on the terrain, so the file's own figure stands
 * for everything the edit didn't touch.
 *
 * `runHeights[i]` is the ground's heights every CLIMB_SAMPLE_M along run i, and `oldHeights[i]`
 * those along the old stretch it replaced, a list for each piece of the route that stretch was
 * on: a line drawn from one piece to the next takes away what was walked, and no jump.
 */
export function spliceHeights(
  r: Reshaped,
  old: { profile: readonly number[]; trailM: number; ascentM: number; descentM: number },
  runHeights: readonly (readonly number[])[],
  oldHeights: readonly (readonly (readonly number[])[])[],
): { profile: number[]; ascentM: number; descentM: number } {
  const oldAt = (t: number, after = false) => elevationAt(old.profile, old.trailM, t, r.oldJumps, after);
  // each run's heights, offset along its length to meet the old line's at its joined ends
  const lifted = r.runs.map((run, i) => {
    const h = runHeights[i]!;
    const startOff = run.joinsStart ? oldAt(run.oldTrailFrom) - h[0]! : null;
    const endOff = run.joinsEnd ? oldAt(run.oldTrailTo, true) - h.at(-1)! : null;
    const a = startOff ?? endOff ?? 0;
    const b = endOff ?? startOff ?? 0;
    return h.map((v, k) => v + a + ((b - a) * k) / Math.max(1, h.length - 1));
  });
  const at = (t: number) => {
    const piece = r.pieces.find((p) => t <= p.newTo) ?? r.pieces.at(-1)!;
    const f = piece.newTo > piece.newFrom ? (t - piece.newFrom) / (piece.newTo - piece.newFrom) : 0;
    if (piece.kind === "old") return oldAt(piece.oldFrom + (piece.oldTo - piece.oldFrom) * f, f < 0.5);
    const h = lifted[piece.run]!;
    return heightAt(h, f * (h.length - 1));
  };
  const profile = Array.from({ length: PROFILE_SAMPLES }, (_, i) => Math.round(at((r.trailM * i) / (PROFILE_SAMPLES - 1))));
  let { ascentM, descentM } = old;
  r.runs.forEach((_, i) => {
    const now = totalClimb(runHeights[i]!);
    ascentM += now.ascentM;
    descentM += now.descentM;
    for (const heights of oldHeights[i] ?? []) {
      const was = totalClimb(heights);
      ascentM -= was.ascentM;
      descentM -= was.descentM;
    }
  });
  return { profile, ascentM: Math.max(0, Math.round(ascentM)), descentM: Math.max(0, Math.round(descentM)) };
}

/**
 * What an edit carries to the new line: every pin to its own place on it (Reshaped.carry),
 * and each day cut by its typed distance re-measured between its two ends' new places, so a
 * day whose stretch was redrawn takes the new stretch's length and every other keeps its own.
 * A day placed by its walk's ends needs nothing: it is found on the new line where its ends
 * meet it, as on the old.
 *
 * `days` are the typed ones' stretches, in the old trail's metres, and their new lengths the
 * new trail's (Reshaped.carryTrail): a kept stretch keeps its length to the metre. The pins
 * are on the old stored line, as Waypoint.alongM is.
 */
export function carryPlan(
  r: Reshaped,
  pins: readonly Waypoint[],
  days: readonly { id: string; fromM: number; toM: number }[],
): { pins: Waypoint[]; days: { id: string; distanceM: number }[] } {
  const sorted = [...pins].sort((a, b) => a.alongM - b.alongM);
  const at = r.carry(sorted.map((p) => p.alongM));
  return {
    pins: sorted.map((p, i) => ({ ...p, alongM: at[i]! })),
    days: days.map((d) => ({ id: d.id, distanceM: Math.max(1, Math.round(r.carryTrail(d.toM) - r.carryTrail(d.fromM))) })),
  };
}
