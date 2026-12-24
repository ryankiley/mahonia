// What a day of a trip is CALLED.
//
// Extracted from the planning panel the moment a second view needed it: a shared list
// shows the itinerary too, and a day named "Tuesday, Day 2" in the editor that reads
// "Day 2" to whoever you sent the link to is the kind of drift nobody notices until it
// is everywhere.

import { DAY_MS, tripDays, utcMidnight } from "./calendar";
import { clockMinutes } from "./clockTime";
import { naturalTime, newRowIndex, type HikeHours, type HikePins } from "./dayTimes";
import { isFlight, placeKindOf } from "./places";
import { cumulativeM, jumpsAlongM, type LatLon, lineToTrail, snapAlong } from "./polyline";
import { saysPieces } from "./routeDays";
import { dayRanges, type DayRange } from "./tripPlan";
import { isFlightRow, landsLater } from "./flights";
import { DAY_WALK, SLEEP_KINDS, type DayEntry, type ListMeta, type TripDay } from "./types";
import { MAX_DAYS } from "./ops";
import { sameText } from "./tidyText";

/**
 * How many days a trip shows: as many as its dates cover, or with no dates as many as it
 * holds (`stored`). The dates decide; a day stored past the end date stays stored, and comes
 * back with the date. Never past the reducer's ceiling: a date picker can describe a two-year
 * trip, and a row past MAX_DAYS took typing the reducer dropped. The editor's Trip tab, the
 * share page's and the connector all count the trip by this.
 */
export function shownDayCount(meta: Pick<ListMeta, "startDate" | "endDate">, stored: number): number {
  return Math.min(MAX_DAYS, tripDays(meta.startDate, meta.endDate) ?? stored);
}

/**
 * "Monday, Day 2" once the trip has dates, "Day 2" before that.
 *
 * The weekday is the thing people actually plan against ("the big climb is Tuesday"),
 * and the app already knows it: the day count comes from the dates, so day `i` IS
 * start + i.
 *
 * Anchored at UTC midnight and read back in UTC, matching how the dates are stored. A
 * local-midnight Date would name the wrong weekday for anyone west of UTC — the same
 * reason the dates are TEXT columns rather than timestamps (see shared/calendar.ts).
 */
export function dayLabel(index: number, startDate: string | undefined): string {
  const n = `Day ${index + 1}`;
  const at = dayInstant(index, startDate);
  return at == null ? n : `${WEEKDAY.format(at)}, ${n}`;
}

/**
 * A day's date, "Monday, July 6", or null on a list with no dates. The heading is the
 * day's number and the owner's title for it ("Day 2 · Over the Col de Voza"), so the
 * weekday the label above leads with moves under it, with the date it was standing in
 * for. Read in UTC, as dayLabel reads it.
 */
export function dayDate(index: number, startDate: string | undefined): string | null {
  const at = dayInstant(index, startDate);
  return at == null ? null : DATE.format(at);
}

/** day `index`'s UTC midnight, or null on a list with no (readable) start date */
function dayInstant(index: number, startDate: string | undefined): number | null {
  if (!startDate) return null;
  const ms = utcMidnight(startDate);
  return Number.isNaN(ms) ? null : ms + index * DAY_MS;
}

// Built once: a toLocaleDateString call builds a formatter of its own every time, and a
// trip reads one per day per render.
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

// ---- A DAY IN THE ORDER IT HAPPENS ----
//
// A day's rows are its places and its walk, in the order they happen: breakfast and the
// taxi, the walk, the shuttle at 4:30, the hotel (Ryan, 2026-12-06: "hike is after
// breakfast or hotel", and Macs Adventure's itinerary, a dotted line down the day). The
// stored order IS that order; a time on a row only says where a row lands when it's given
// one. Kept here, beside the day's name, because the editor, the share page and the
// connector all read a day this way.

/** the day's walk among its rows (DAY_WALK) */
export const isWalk = (e: Pick<DayEntry, "kind">) => e.kind === DAY_WALK;

/** What the walk is called until it's renamed: a hike (Ryan, 2026-12-06: "walks are
 *  'hikes'"). */
export const WALK_LABEL = "Hike";

/** The id of a day's walk before it's stored: the same on every render and every view, so
 *  the row keeps its focus while the first edit stores it. */
export const walkIdOf = (dayId: string) => `${dayId}.walk`;

/**
 * Where the walk stands on a day nobody has placed it on: before the first row of the
 * afternoon (a time from noon on, or, untimed, one its words put there: the hotel, lunch,
 * dinner, a restaurant that doesn't say which meal), else last. The morning's rows (the
 * taxi, the 6:30 bag pickup, breakfast) stay above it.
 */
export function defaultWalkIndex(entries: readonly DayEntry[]): number {
  const noon = 12 * 60;
  const i = entries.findIndex((e) => (e.time ? clockMinutes(e.time) : (naturalTime(e) ?? (placeKindOf(e) === "food" ? noon : 0))) >= noon);
  return i < 0 ? entries.length : i;
}

/**
 * A day's rows as they read, top to bottom: its places, and its walk on a day that walks,
 * where it was put or, never put, where defaultWalkIndex says. A day with no walking shows
 * no walk, but a stored one is kept, for the day its distance comes back.
 */
export function dayTimeline(entries: readonly DayEntry[] | undefined, dayId: string, walking: boolean): DayEntry[] {
  const list = entries ?? [];
  const stored = list.some(isWalk);
  if (!walking) return stored ? list.filter((e) => !isWalk(e)) : [...list];
  if (stored) return [...list];
  const at = defaultWalkIndex(list);
  return [...list.slice(0, at), { id: walkIdOf(dayId), label: WALK_LABEL, kind: DAY_WALK }, ...list.slice(at)];
}

/**
 * The rows with row `id` moved to where its time puts it: after every row timed at or
 * before it and before every row timed after. A row already somewhere its time allows
 * stays put, so a time only ever moves a row that it contradicts; untimed rows keep their
 * places around it.
 */
export function placeByTime(entries: readonly DayEntry[], id: string): DayEntry[] {
  const at = entries.findIndex((e) => e.id === id);
  const t = entries[at]?.time;
  if (!t) return [...entries];
  // what follows a flight that's down the same day follows its landing, by the clock there
  const over = (e: DayEntry) => (isFlightRow(e) && !landsLater(e) && e.landTime) || e.time;
  const down = over(entries[at]!)!;
  const fits = entries.every((e, j) => !e.time || j === at || (j < at ? over(e)! <= t : e.time >= down));
  if (fits) return [...entries];
  const rest = entries.filter((_, j) => j !== at);
  let to = 0;
  rest.forEach((e, j) => {
    if (e.time && over(e)! <= t) to = j + 1;
  });
  if (to === 0) to = rest.findIndex((e) => !!e.time && e.time > t);
  return [...rest.slice(0, to), entries[at]!, ...rest.slice(to)];
}

/** A new row put where the day has it: where its time says (placeByTime), or with none where
 *  its words do (newRowIndex). The Trip tab and the connector both add one by this. */
export function placeNewRow(rows: readonly DayEntry[], row: DayEntry, walkHours?: HikeHours, hike?: HikePins): DayEntry[] {
  const at = newRowIndex(rows, row, walkHours, hike);
  return placeByTime([...rows.slice(0, at), row, ...rows.slice(at)], row.id);
}

/**
 * Row `id` moved by hand: before row `beforeId`, or last when that's null, among the same
 * day's rows or, given `into`, another day's (Ryan, 2026-12-07: "reorder items easily. same
 * way as gear packing view"). A time stays on the row, saying when; a drag only says where.
 * The rows are a day's as they're edited, its walk among them. Null when nothing would
 * change, and for a walk sent to another day: the walk is the day's own.
 */
export function moveDayRow(
  rows: readonly DayEntry[],
  id: string,
  beforeId: string | null,
  into?: readonly DayEntry[],
): { from: DayEntry[]; into?: DayEntry[] } | null {
  const moved = rows.find((e) => e.id === id);
  if (!moved || beforeId === id || (into && isWalk(moved))) return null;
  const rest = rows.filter((e) => e !== moved);
  const insert = (list: readonly DayEntry[]): DayEntry[] | null => {
    const at = beforeId == null ? list.length : list.findIndex((e) => e.id === beforeId);
    return at < 0 ? null : [...list.slice(0, at), moved, ...list.slice(at)];
  };
  if (into) {
    const next = insert(into);
    return next && { from: rest, into: next };
  }
  const next = insert(rest);
  return next && next.some((e, k) => e !== rows[k]) ? { from: next } : null;
}

/**
 * What kind of night a day ends in: as picked, or, never picked, the one its place to sleep
 * makes (SLEEP_KINDS), since a day that ends at the Hôtel de l'Arve doesn't end in a tent
 * (Ryan, 2026-12-06: "confused seeing hotel and campsites on this list") and one that ends
 * at a campsite doesn't end in a hotel. Undefined is a camp, as stored.
 */
export function nightKindOf(d: Pick<TripDay, "night" | "entries"> | null | undefined): TripDay["night"] {
  if (d?.night) return d.night;
  // the hotel a day flew off from isn't its night
  const stay = fliesOff(d) ? undefined : dayStay(d);
  return stay ? SLEEP_KINDS[placeKindOf(stay) as keyof typeof SLEEP_KINDS] : undefined;
}

/** whether a row is where the night is spent: a hotel, a hut, a campsite */
const sleepsAt = (e: DayEntry) => !isWalk(e) && placeKindOf(e) in SLEEP_KINDS;

/**
 * Where a day's night is spent, when its rows say: the LAST place to stay among them, the
 * one the day ends at. The first was read before, so a morning's "Check out" at last
 * night's hotel, or a refuge stopped at for lunch, named the night ahead of the bed.
 * A day that has one doesn't also list a night row, which said where you sleep a second
 * time under it (Ryan, 2026-12-06: "why do some of these days have two sleep info
 * areas?"); the trail's end it read, its height and its air, go under the hike instead.
 * The finish isn't a night, so the last walking day keeps its flag.
 */
export function dayStay(d: Pick<TripDay, "night" | "entries"> | null | undefined): DayEntry | undefined {
  // a night in transit is spent at none of them: the hotel is the one checked out of
  return d?.night === "transit" ? undefined : d?.entries?.findLast(sleepsAt);
}

/**
 * Whether a day flies off and says nothing after: no landing, nowhere to stay. Its night isn't
 * the hotel it left that morning or its trail end. A flight with a landing says for itself:
 * the night is on board where it lands on a later day.
 */
export function fliesOff(d: Pick<TripDay, "entries"> | null | undefined): boolean {
  const last = d?.entries?.findLast((e) => sleepsAt(e) || isFlight(e));
  if (last && isFlightRow(last)) return landsLater(last) > 0;
  return !!last && placeKindOf(last) === "departure";
}

/**
 * Whether a day's night is the flight it leaves on, whose own row says so: "Overnight flight"
 * under it said the same thing twice (Ryan, 2026-12-22: "feels like redundant info in a way").
 * A night named, or picked as anywhere on the ground, is somewhere else, and keeps its row.
 */
export const nightIsFlight = (d: Pick<TripDay, "night" | "label" | "entries"> | null | undefined): boolean =>
  fliesOff(d) && !d?.label?.trim() && (!d?.night || d.night === "transit");

/**
 * CAMP JOINS TRAIL END (Ryan, 2026-12-20, from the first-use walkthrough: "Trail end" and
 * "Where you sleep" asked a newcomer for one name twice): whether a day's night is where its
 * last hike ends, so the trail end's row says it and the night has no row of its own. A night
 * with no name, or the trail end's; one named anywhere else is a place of its own. The editor
 * and the share page both read the day by this.
 */
export const nightIsTrailEnd = (d: Pick<TripDay, "label"> | null | undefined, lastWalk: Pick<DayEntry, "to">) =>
  !d?.label?.trim() || sameText(d.label, lastWalk.to?.label ?? "");

// ---- WHERE A DAY WALKS ----

/** the day's walk, when it is stored: the one row a day's ends are kept on */
export const walkOf = (d: Pick<TripDay, "entries"> | null | undefined): DayEntry | undefined => d?.entries?.find(isWalk);

/** A walk's two ends, where both were picked from the place search; null otherwise. */
export function hikeEnds(d: Pick<TripDay, "entries"> | null | undefined): { from: LatLon; to: LatLon } | null {
  const w = walkOf(d);
  const { from, to } = w ?? {};
  if (from?.lat == null || from.lon == null || to?.lat == null || to.lon == null) return null;
  return { from: { lat: from.lat, lon: from.lon }, to: { lat: to.lat, lon: to.lon } };
}

/** How far off the route a walk's end may be and still say where on it the day is: a
 *  village's centre, or the bus stop the trail leaves from, is rarely on the line. As far
 *  as a sight or water picked for a day may be and still be one the hike passes (the
 *  editor's pinOnRoute): a lighthouse down a short spur, a summit a little off the path. */
export const END_OFF_ROUTE_M = 2000;
/** a day shorter than this between its ends is two picks of one place, not a walk, and a
 *  shorter stretch nobody walks is the day before's (foldLeftovers) */
const MIN_WALK_M = 200;

/** A day's stretch of the route, `placed` where its walk's two ends put it there, `piece`
 *  where it walks a piece of a route in pieces, or its share of one, having no distance of its
 *  own, and `assigned` where it says which it walks (TripDay.pieces) */
export type TripDayRange = DayRange & { placed?: true; piece?: true; assigned?: true };

/** whether two days' stretches are the same ground, so a reader can keep the old array
 *  and nothing drawn from it redraws */
export const sameRanges = (a: readonly TripDayRange[], b: readonly TripDayRange[]) =>
  a.length === b.length &&
  a.every((r, i) => r.fromM === b[i]!.fromM && r.toM === b[i]!.toM && r.placed === b[i]!.placed && r.piece === b[i]!.piece && r.assigned === b[i]!.assigned);

/**
 * A route's metres along, and where on it each walk end it has been asked about meets it,
 * kept for as long as the route is: by the decoded line itself, which a page keeps as one
 * array until the route changes (and lets go of, so the entry goes with it).
 *
 * The days are cut again on every edit to any of their rows, since the walk is among them,
 * and each cut summed the whole line and walked all of it twice for every day whose ends were
 * picked (snapAlong): about 2.7 ms on a 3,700-point line with four such days, twice an edit
 * (the edit, then the server's answer), on a desktop. A row's name or note moves no end, so
 * the answers are the ones already had. A walk end is the same question when it is the same
 * coordinate looked for from the same point on, and the line is the same line.
 */
type Snap = ReturnType<typeof snapAlong>;
type Spine = { cum: number[]; snaps: Map<string, Snap>; jumps: number[] };
const spines = new WeakMap<readonly LatLon[], Spine>();
/** the most answers kept for one route: an owner moving ends about adds a few each time */
const SNAPS_KEPT = 256;
function spineOf(points: readonly LatLon[]): Spine {
  let spine = spines.get(points);
  if (!spine) {
    const cum = cumulativeM(points);
    spines.set(points, (spine = { cum, snaps: new Map(), jumps: jumpsAlongM(points, cum) }));
  }
  return spine;
}
function snapOnce(points: readonly LatLon[], spine: Spine, at: LatLon, afterM: number): Snap {
  const key = `${at.lat},${at.lon},${afterM}`;
  if (spine.snaps.has(key)) return spine.snaps.get(key)!;
  if (spine.snaps.size >= SNAPS_KEPT) spine.snaps.clear();
  const snap = snapAlong(points, at, spine.cum, afterM);
  spine.snaps.set(key, snap);
  return snap;
}

/**
 * Each day's stretch of the route, and whether its walk's ends placed it.
 *
 * A day whose walk has both ends picked runs between them, each where it meets the route
 * (snapAlong): the trailhead the morning's bus left at, the trail end the cable car goes
 * down from. Its distance is that stretch's. Any other day runs on from where the day
 * before it ended, for its typed distance, as every day did before (dayRanges), so a
 * trip with no ends picked is cut exactly as it was.
 *
 * A start is looked for no earlier than the last placed day's start, and an end after
 * its own start: a loop finishes where it began, and the last afternoon is the finish,
 * not the first morning. An end too far off the route to place, or a pair that would
 * walk backwards, leaves the day on its typed distance.
 *
 * ONE PIECE A DAY, on a route in pieces (routeCodec's PIECES: a file of a track a day, the
 * Kuju one day and Aso the next): a day that walks with no distance of its own walks on to
 * the end of the piece it's on, and from a piece's end, the whole of the next. A route of one
 * line says nothing about where a day stops, so there a blank day owns no ground, as ever. A
 * rest day walks nowhere, and a typed distance is walked as typed, the jump counting nothing.
 * A day that comes within a metre of a piece's end is at it: a typed distance is whole metres
 * and a piece's end isn't, and the half metre over was the next area's first, on the map and in
 * the day's figures.
 *
 * WHERE THE DAYS SAY WHICH PIECES THEY WALK (TripDay.pieces, shared/routeDays), each walks
 * those: from where the days before it left the first, to the end of the last. Days sharing a
 * piece split what's left of it, a typed distance as typed and the rest evenly, until somebody
 * drags the line between them. The other days own no ground, so an arrival with nothing typed
 * doesn't take the first area; nor does a rest day.
 *
 * A VERY SHORT LEFTOVER IS THE DAY'S (foldLeftovers): "3.3" typed for a 3.36-mile route walks
 * all of it, and the next day with nothing typed starts on the next piece, not on the last
 * 100 metres of this one.
 */
export function tripDayRanges(
  days: readonly (Pick<TripDay, "distanceM" | "entries" | "rest" | "pieces"> | null | undefined)[],
  points: readonly LatLon[],
  trailM?: number,
): TripDayRange[] {
  if (points.length < 2) return dayRanges(days.map((d) => d?.distanceM ?? 0));
  const spine = spineOf(points);
  const cum = spine.cum;
  // the ends are found on the line and the days are in the trail's metres (lineToTrail)
  const scale = lineToTrail(cum.at(-1)!, trailM);
  // where each piece ends, in the trail's metres
  const ends = [...spine.jumps, cum.at(-1)!].map((m) => m * scale);
  // one piece is no say in where a day ends
  const pieceEnds = spine.jumps.length ? ends : [];
  const orEnd = (m: number) => pieceEnds.find((end) => Math.abs(end - m) <= 1) ?? m;
  const said = saysPieces(days);
  /** how far along each piece the days so far have come */
  const reached = [0, ...ends.slice(0, -1)];
  /** the pieces day `i` walks, of those the route has */
  const piecesOf = (i: number) => (days[i]?.rest ? [] : (days[i]?.pieces ?? []).filter((k) => k < ends.length));
  const assigned = (i: number, runM: number): TripDayRange => {
    const left = piecesOf(i).filter((k) => ends[k]! - reached[k]! > 1);
    if (!left.length) return { fromM: runM, toM: runM };
    const fromM = reached[left[0]!]!;
    const last = left.at(-1)!;
    const typed = days[i]!.distanceM;
    let toM = ends[last]!;
    if (typed != null) toM = orEnd(Math.min(toM, fromM + typed));
    else {
      // the days still to come on any of these pieces take their share of what's left
      const sharing = days.flatMap((later, j) => (j > i && !hikeEnds(later) && piecesOf(j).includes(last) ? [later!.distanceM] : []));
      const typedLater = sharing.reduce<number>((m, v) => m + (v ?? 0), 0);
      const blanks = 1 + sharing.filter((v) => v == null).length;
      if (sharing.length) toM = fromM + Math.max(0, toM - fromM - typedLater) / blanks;
    }
    return { fromM, toM, assigned: true, ...(typed == null ? { piece: true } : {}) };
  };
  /** the pieces a stretch walked, walked that far */
  const reach = (r: TripDayRange) => {
    for (const k of ends.keys()) if (r.fromM < ends[k]! - 1 && r.toM > reached[k]!) reached[k] = Math.min(ends[k]!, r.toM);
    return r;
  };
  let run = 0;
  let floor = 0;
  const ranges = days.map((d, i): TripDayRange => {
    const picked = hikeEnds(d);
    const a = picked ? snapOnce(points, spine, picked.from, floor) : null;
    const b = a && a.offM <= END_OFF_ROUTE_M ? snapOnce(points, spine, picked!.to, a.alongM) : null;
    if (a && b && b.offM <= END_OFF_ROUTE_M && b.alongM - a.alongM >= MIN_WALK_M) {
      run = orEnd(b.alongM * scale);
      floor = a.alongM;
      return reach({ fromM: orEnd(a.alongM * scale), toM: run, placed: true });
    }
    if (said) {
      const r = reach(assigned(i, run));
      run = r.toM;
      return r;
    }
    if (d?.distanceM == null && !d?.rest) {
      const k = pieceEnds.findIndex((e) => e > run);
      const over = k >= 0 && run > (pieceEnds[k - 1] ?? 0) && pieceEnds[k]! - run < MIN_WALK_M;
      const end = pieceEnds[over ? k + 1 : k];
      if (end != null) {
        const fromM = over ? pieceEnds[k]! : run;
        run = end;
        return { fromM, toM: run, piece: true };
      }
    }
    const fromM = run;
    run = orEnd(run + (d?.distanceM ?? 0));
    return { fromM, toM: run };
  });
  return foldLeftovers(ranges, ends);
}

/**
 * The days' stretches with each very short leftover (under MIN_WALK_M) at the end of a piece,
 * or of the route, given to the day that stopped just before it, where no other day walks it.
 * A distance is typed to a tenth of a mile and a line isn't that round, so a day typed to the
 * end left a sliver over, which was listed as "Rest of the route" and kept the day from
 * finishing (Ryan, 2026-12-21). The day keeps the distance typed.
 */
function foldLeftovers(ranges: TripDayRange[], ends: readonly number[]): TripDayRange[] {
  const out = [...ranges];
  ends.forEach((end, k) => {
    const start = ends[k - 1] ?? 0;
    const i = out.findLastIndex((r) => r.toM > r.fromM && r.toM > start && r.toM < end && end - r.toM < MIN_WALK_M);
    const day = out[i];
    if (!day || out.some((r) => r.toM > r.fromM && r.fromM < end && r.toM > day.toM)) return;
    out[i] = { ...day, toM: end };
    // the days after it that walk nothing stand where it stops
    for (let j = i + 1; j < out.length && out[j]!.toM === day.toM; j++) out[j] = { ...out[j]!, fromM: end, toM: end };
  });
  return out;
}
