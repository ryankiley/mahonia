// /trail-spin's labelled highs and lows: the route's turning points in height, each with its
// height beside it, on the stage and in the saved video alike (Ryan's pick from the contour
// studies, 2026-12-13, where it was "Crossings").
//
// Which points: not round contour levels ("not just 1000ft", Ryan) but the trail's own highs and
// lows, each one the trail climbs or drops a good share of its relief to and from (a zigzag over
// the profile), and 65 ft at least, so a bump on a long climb or a lake loop isn't one; and on a
// route with few of those, not only its top and bottom (Ryan: "I don't only want top and
// bottom"), the places where its profile bends most, a steep pitch easing onto a shoulder or a
// gentle approach turning steep; and on one with few even then, the round heights its longest
// climbs pass, a 1000 before a 500, round in the reader's unit (heightMarks; Ryan, 2026-12-13:
// "are we getting enough interesting number points?"). Where they go: just off the line, upright, above a high point and below a low
// one (above a bend that turns down, below one that turns up), never on it: the line runs on
// whole, with no gap cut for a number (Ryan: "place the number 'off' the line so it doesn't
// create gaps"), and never off the frame. How they come: each appears when the pen reaches its
// point and counts up the last few per cent to its height in half a second, in monospaced
// digits so it holds still while it counts (markShown); on a line that appears all at once,
// they're there at their heights from the first frame, with nothing to arrive with (Ryan,
// 2026-12-13). In the line's ink, or black or white on its ground while the line is in its
// heart rate (markInk).
//
// Drawn with Canvas2D over the GPU's line (drawMarks): on a canvas of its own over the stage,
// and onto each of the video's frames after the line (app/utils/spinVideo.ts). So a number is
// always over the line, whichever stretch is nearer the camera; in one ink that can't be seen,
// and the GPU's drawing (shared/spinGl.ts) stays as it was.
//
// Self-contained (no imports), as spinGl is, so the portfolio's hikes tile keeps a copy of this
// file as it is and its drift check compares the two. So the caller says how a height reads
// (in Mahonia, trailDistance's markHeightsIn) and whether the ground is light (contrast's
// schemeOn).

/** A labelled point: which of the model's points (its e, n, u and along), the trail's height
 *  there in metres, and whether its label goes above it (a high, or a bend that turns down) or
 *  below (a low, or a bend that turns up). */
export interface SpinMark {
  at: number;
  metres: number;
  above: boolean;
}

/** The units a label reads a height in, each by the name it writes after the number, and its
 *  size in metres: what a round height is round in. */
export const HEIGHT_UNIT_M = { ft: 0.3048, m: 1 } as const;
export type HeightUnit = keyof typeof HEIGHT_UNIT_M;

/** At most this many labels: more, and they crowd a 1080p frame. */
const MAX_MARKS = 12;
/** A turn in the profile counts when the trail climbs or drops at least this share of its whole
 *  relief either side of it… */
const LEAST_SWING = 0.12;
/** …raised a step at a time until there are no more than MAX_MARKS, and no further than this. */
const MOST_SWING = 0.6;
const SWING_STEP = 0.02;
/** A route with less relief than this, in metres, has no highs and lows worth a number: a flat
 *  walk's GPS noise. */
const LEAST_RELIEF_M = 15;
/** Nor is a turn worth one, or a bend, that the trail climbs or drops less than this many
 *  metres from (about 65 ft), whatever the relief: a share of a lake loop's relief was a 10 ft
 *  bump, and Timothy Lake had eleven numbers between 3240 and 3350ft (2026-12-13). */
const LEAST_SWING_M = 20;
/** Two labels this near across the map (in the model's units, the route's radius) and this near
 *  in height (a share of the relief) are one place, labelled once: a loop's end, back at its
 *  start; a way back over a summit it already passed. About a label's width where the page draws
 *  it, so two that would print over each other are one: a trailhead's two lows, its walk out
 *  starting and its walk in ending a few dozen metres apart, were (Angel's Rest, 2026-12-13). */
const SAME_PLACE = 0.15;
const SAME_HEIGHT = 0.05;
/** A route with fewer highs and lows than this has the bends in its profile labelled too, the
 *  sharpest first, up to it… */
const LEAST_MARKS = 5;
/** On a route still short of LEAST_MARKS once its bends are in, the longest stretch between two
 *  labels that climbs or drops at least this share of the relief, and LEAST_CROSSING_RUN_M, is
 *  split where it passes a round height, near its middle, and again, one at a time until there
 *  are LEAST_MARKS: a long, even climb has no bend to label, and Larch Mountain's 4,000 ft read
 *  as its foot and its top alone (2026-12-13). After the bends, not before: a bend is the
 *  trail's own (Angels Landing's Scout Lookout, a dip before the last climb), a round height
 *  only a ruler's. Not round levels everywhere ("not just 1000ft", Ryan): only a long stretch
 *  that has nothing else. */
const CROSSING_RUN = 0.35;
const LEAST_CROSSING_RUN_M = 100;
/** The round height splits its stretch within this middle share of it, at the roundest of the
 *  steps (in the reader's unit) that has one there: a 1000, then a 500, and so on. */
const CROSSING_MIDDLE = 1 / 3;
const ROUND_STEPS = [5000, 2000, 1000, 500, 250, 100, 50];

/** …a bend being where the trail strays at least this share of its relief from the straight run
 *  between the points either side of it that already shape the profile (Douglas–Peucker over
 *  the profile, measured up and down)… */
const LEAST_BEND = 0.05;
/** …and no nearer along the line than this share of it to a label already there, nor this near
 *  one across the map (in the route's radius) and in height (a share of the relief): seen from
 *  the side the two would print over each other, a trail's way down rejoining its way up a
 *  little off where the way up was labelled. */
const BEND_APART = 0.04;
const BEND_CLEAR = 0.2;
const BEND_CLEAR_HEIGHT = 0.1;

/**
 * The points worth a label, in walking order, from the height in metres at each of a line's
 * points, where each lies across the map (east and north, in the model's units) and how far
 * along the line it is (0 to 1, the model's along).
 *
 * The highs and lows first: a zigzag over the profile, where a turn counts once the trail has
 * gone on to climb or drop at least a share of its relief from it (LEAST_SWING), and
 * LEAST_SWING_M, raised until there are few enough to read. Its first and last points count as
 * the ends of the first and last swing. Then, on a route with fewer than LEAST_MARKS of those,
 * the bends in its profile, sharpest first (profileBends), never on a way back (`back`, 1 at a
 * point the walk came back along: the routeSpin's lifted strand), whose bends are the way out's
 * again, and none within LEAST_SWING_M of the labels either side of it. Then, still short, the
 * round heights (in `unit`, the reader's) that split its longest climbs and drops (roundSplit).
 * A place is labelled once. Empty for a route with too little height (LEAST_RELIEF_M).
 */
export function heightMarks(
  metres: ArrayLike<number>,
  e: ArrayLike<number>,
  n: ArrayLike<number>,
  along: ArrayLike<number>,
  back?: ArrayLike<number>,
  unit: HeightUnit = "ft",
): SpinMark[] {
  const count = metres.length;
  let [low, high] = [Infinity, -Infinity];
  for (let i = 0; i < count; i++) [low, high] = [Math.min(low, metres[i]!), Math.max(high, metres[i]!)];
  const relief = high - low;
  if (!(relief >= LEAST_RELIEF_M)) return [];
  let turns: SpinMark[] = [];
  for (let swing = LEAST_SWING; swing <= MOST_SWING + 1e-9; swing += SWING_STEP) {
    turns = zigzag(metres, Math.max(relief * swing, LEAST_SWING_M));
    if (turns.length <= MAX_MARKS) break;
  }
  const kept: SpinMark[] = [];
  const near = (at: number, across: number, up: number) =>
    kept.some((k) => Math.hypot(e[k.at]! - e[at]!, n[k.at]! - n[at]!) < across && Math.abs(k.metres - metres[at]!) < up * relief);
  const labelled = (at: number) => near(at, SAME_PLACE, SAME_HEIGHT);
  for (const t of turns) if (!labelled(t.at)) kept.push(t);
  if (kept.length >= LEAST_MARKS) return kept;
  for (const bend of profileBends(metres, along, Math.max(relief * LEAST_BEND, LEAST_SWING_M))) {
    if (kept.length >= LEAST_MARKS) break;
    if (back?.[bend.at] || kept.some((k) => Math.abs(along[k.at]! - along[bend.at]!) < BEND_APART) || near(bend.at, BEND_CLEAR, BEND_CLEAR_HEIGHT)) continue;
    if (!apartInHeight(kept, bend.at, metres[bend.at]!)) continue;
    kept.push({ at: bend.at, metres: metres[bend.at]!, above: bend.off > 0 });
  }
  // stretches that took no round height, by where they start
  const tried = new Set<number>();
  while (kept.length < LEAST_MARKS) {
    const byAt = [...kept].sort((a, b) => a.at - b.at);
    const long = Math.max(CROSSING_RUN * relief, LEAST_CROSSING_RUN_M);
    let run: [SpinMark, SpinMark] | null = null;
    for (let k = 1; k < byAt.length; k++) {
      const [a, b] = [byAt[k - 1]!, byAt[k]!];
      const rise = Math.abs(b.metres - a.metres);
      if (rise >= long && !tried.has(a.at) && (!run || rise > Math.abs(run[1].metres - run[0].metres))) run = [a, b];
    }
    if (!run) break;
    const c = roundSplit(run[0], run[1], metres, HEIGHT_UNIT_M[unit]);
    if (c && !back?.[c.at] && !labelled(c.at)) kept.push(c);
    else tried.add(run[0].at);
  }
  return kept.sort((a, b) => a.at - b.at);
}

/**
 * The profile's bends, sharpest first: Douglas–Peucker over height against how far along the line
 * each point is, measured up and down. From the straight run between the line's ends, the point
 * farthest above or below it splits it in two, and each half again, down to `least` metres.
 * Each with how far it is off its run: above it (positive), a bend that turns down, the trail
 * easing after a climb or steepening into a drop; below, one that turns up.
 */
function profileBends(v: ArrayLike<number>, along: ArrayLike<number>, least: number): { at: number; off: number }[] {
  const bends: { at: number; off: number }[] = [];
  const runs: [number, number][] = [[0, v.length - 1]];
  for (let run = runs.pop(); run; run = runs.pop()) {
    const [a, b] = run;
    const span = along[b]! - along[a]!;
    let [far, off] = [-1, 0];
    for (let i = a + 1; i < b; i++) {
      const straight = span > 0 ? v[a]! + ((v[b]! - v[a]!) * (along[i]! - along[a]!)) / span : v[a]!;
      const d = v[i]! - straight;
      if (Math.abs(d) > Math.abs(off)) [far, off] = [i, d];
    }
    if (far < 0 || Math.abs(off) < least) continue;
    bends.push({ at: far, off });
    runs.push([a, far], [far, b]);
  }
  return bends.sort((p, q) => Math.abs(q.off) - Math.abs(p.off));
}

/**
 * Where the trail between labels `a` and `b` first passes a round height near the middle of its
 * climb or drop (CROSSING_MIDDLE), the roundest there is (ROUND_STEPS, `unitM` metres to the
 * reader's unit): its label on the side the trail comes from, below on a climb and above on a
 * drop, clear of where it goes next, and its height the round one. Null where no step has one.
 */
function roundSplit(a: SpinMark, b: SpinMark, v: ArrayLike<number>, unitM: number): SpinMark | null {
  const up = b.metres > a.metres;
  const [lo, hi] = [Math.min(a.metres, b.metres), Math.max(a.metres, b.metres)];
  const edge = ((hi - lo) * (1 - CROSSING_MIDDLE)) / 2;
  const mid = (lo + hi) / 2;
  for (const step of ROUND_STEPS) {
    const size = step * unitM;
    const level = Math.round(mid / size) * size;
    if (level < lo + edge || level > hi - edge) continue;
    for (let i = a.at + 1; i < b.at; i++) if (up ? v[i]! >= level : v[i]! <= level) return { at: i, metres: level, above: !up };
    return null;
  }
  return null;
}

/** Whether a label at `at`, `height` metres up, says something its neighbours along the line
 *  don't: LEAST_SWING_M or more from the labels just before it and just after it. */
function apartInHeight(kept: readonly SpinMark[], at: number, height: number): boolean {
  let [before, after]: (SpinMark | undefined)[] = [undefined, undefined];
  for (const k of kept) {
    if (k.at < at && (!before || k.at > before.at)) before = k;
    if (k.at > at && (!after || k.at < after.at)) after = k;
  }
  return [before, after].every((k) => !k || Math.abs(k.metres - height) >= LEAST_SWING_M);
}

/** The profile's turns that a swing of `delta` metres or more either side sets apart. */
function zigzag(v: ArrayLike<number>, delta: number): SpinMark[] {
  const turns: SpinMark[] = [];
  const mark = (at: number, high: boolean) => turns.push({ at, metres: v[at]!, above: high });
  // 0 until the first swing is found, then 1 climbing and −1 dropping
  let trend = 0;
  let top = 0;
  let bottom = 0;
  let far = 0;
  for (let i = 1; i < v.length; i++) {
    if (trend === 0) {
      if (v[i]! > v[top]!) top = i;
      if (v[i]! < v[bottom]!) bottom = i;
      if (v[top]! - v[bottom]! < delta) continue;
      // the first swing's start is a turn: the lower end of a climb, the upper of a drop
      if (bottom < top) [trend, far] = [1, top];
      else [trend, far] = [-1, bottom];
      mark(trend === 1 ? bottom : top, trend === -1);
    } else if (trend === 1) {
      if (v[i]! > v[far]!) far = i;
      else if (v[far]! - v[i]! >= delta) {
        mark(far, true);
        [trend, far] = [-1, i];
      }
    } else if (v[i]! < v[far]!) far = i;
    else if (v[i]! - v[far]! >= delta) {
      mark(far, false);
      [trend, far] = [1, i];
    }
  }
  if (trend !== 0) mark(far, trend === 1);
  return turns;
}

/** How long a label takes to count up to its height once the pen reaches it… */
export const MARK_COUNT_MS = 500;
/** …and from how far short of it, as a share of it: a few of its last digits turning over, not
 *  a climb from nothing… */
const MARK_COUNT_SHARE = 0.03;
/** …and never fewer than this many of the unit, so a low height still turns over. */
const MARK_COUNT_LEAST = 20;

/** When the pen reaches `along` (a share of the line, as drawnAt has it), in milliseconds into
 *  a line drawn on over `drawOnMs`: smoothstep run backwards. */
const reachedAt = (along: number, drawOnMs: number) => drawOnMs * (0.5 - Math.sin(Math.asin(1 - 2 * Math.min(1, Math.max(0, along))) / 3));

/**
 * The number a label shows `ms` into the video (or the stage's loop of it), or null before the
 * pen has reached it: `height` is where it lands, in the reader's unit and held to the step a
 * height is stated in. It counts up from MARK_COUNT_SHARE short of it to it over MARK_COUNT_MS,
 * slowing into place, from when the pen reaches its point (`along`), turning over every digit
 * on the way. On a line that appears whole it is its height throughout: no pen arrives at it to
 * count with.
 */
export function markShown(height: number, along: number, ms: number, whole: boolean, drawOnMs: number): number | null {
  if (whole) return height;
  const from = reachedAt(along, drawOnMs);
  if (ms < from) return null;
  const p = Math.min(1, (ms - from) / MARK_COUNT_MS);
  const eased = 1 - (1 - p) ** 3;
  const span = Math.max(MARK_COUNT_LEAST, Math.round(Math.abs(height) * MARK_COUNT_SHARE));
  return Math.round(height - span * (1 - eased));
}

/** A label's words: the number and its unit, set close ("7330ft"), as a map sets a height. */
export const markText = (shown: number, unit: string): string => `${shown}${unit}`;

/** The labels' type: the system's monospaced face, so every digit is as wide as every other
 *  and a number holds still while it counts. */
const MARK_FONT = `ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace`;
/** Its size, as a share of the frame's short side: about 24 px in a 1080p video, which a phone
 *  showing it full screen draws a little under 9 points tall. */
const MARK_OF_SHORT_SIDE = 0.022;
/** How far a label sits off its point, beyond half the line's width, in units of its size… */
const MARK_GAP = 0.45;
/** …and how near the frame's edge it may come, in the same units: a point near the edge keeps
 *  its label whole, slid in from where it would centre. */
const MARK_EDGE = 0.5;

/**
 * The labels' ink: the line's own, or, while the line is drawn in its heart rate, black on a
 * light ground and white on a dark one (`light`: black words read on it; Ryan, 2026-12-13): no
 * one colour of the ramp is the line's, and a ramp colour picked for a label would stand for a
 * heart rate it doesn't mean.
 */
export const markInk = (ink: string, light: boolean, heat: boolean): string => (!heat ? ink : light ? "#000000" : "#ffffff");

/** How a label reads a height: `heightOf` turns the trail's metres into the number it lands on,
 *  in the reader's unit and held to the step a height is stated in, and `unit` follows it. */
export interface MarkHeights {
  heightOf: (metres: number) => number;
  unit: string;
}

/** Where a frame puts the line (routeSpin's spinView and the turn): the drawing's own numbers,
 *  in the canvas's pixels. */
export interface MarkView {
  width: number;
  height: number;
  scale: number;
  cx: number;
  cy: number;
  pitch: number;
  angle: number;
  lineWidth: number;
}

/**
 * The labels on a frame of the line: each the model's mark it stands for, shown once the pen
 * reaches it (markShown, `ms` into the loop), just above its point or just below as the mark
 * says, "above" being the way the frame's up points (over the top, it's down the screen).
 * Upright, centred on its point but kept inside the frame, in `ink` (markInk), its height read
 * as `how` says (MarkHeights). `least` is the smallest a label may be, in the canvas's pixels: a
 * phone's stage would draw the video's share of its short side too small to read.
 */
export function drawMarks(
  ctx: CanvasRenderingContext2D,
  line: { e: ArrayLike<number>; n: ArrayLike<number>; u: ArrayLike<number>; along: ArrayLike<number> },
  marks: readonly SpinMark[],
  view: MarkView,
  how: MarkHeights & { ms: number; whole: boolean; drawOnMs: number; ink: string; least?: number },
): void {
  const size = Math.max(how.least ?? 0, Math.min(view.width, view.height) * MARK_OF_SHORT_SIDE);
  ctx.font = `${size}px ${MARK_FONT}`;
  ctx.fillStyle = how.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const digits = ctx.measureText("0123456789").actualBoundingBoxAscent;
  const [cos, sin] = [Math.cos(view.angle), Math.sin(view.angle)];
  const [up, away] = [Math.cos(view.pitch), Math.sin(view.pitch)];
  // which way up is on screen: down it, seen from over the top
  const upward = up < 0 ? -1 : 1;
  const gap = view.lineWidth / 2 + MARK_GAP * size;
  const edge = MARK_EDGE * size;
  const within = (v: number, least: number, most: number) => Math.min(Math.max(v, least), Math.max(least, most));
  for (const m of marks) {
    const height = how.heightOf(m.metres);
    const shown = markShown(height, line.along[m.at]!, how.ms, how.whole, how.drawOnMs);
    if (shown === null) continue;
    const [e, n, u] = [line.e[m.at]!, line.n[m.at]!, line.u[m.at]!];
    // as projectSpin and the GPU's vertex shader put the point
    const x = view.cx + view.scale * (e * cos + n * sin);
    const y = view.cy - view.scale * (u * up + (n * cos - e * sin) * away);
    // padded to the height's own width: the digits count in place, right-aligned, and the
    // label never shifts as one drops away
    const final = markText(height, how.unit);
    const text = markText(shown, how.unit).padStart(final.length, " ");
    const width = ctx.measureText(final).width;
    const over = m.above === (upward > 0);
    const left = within(x - width / 2, edge, view.width - edge - width);
    const baseline = within(over ? y - gap : y + gap + digits, edge + digits, view.height - edge);
    ctx.fillText(text, left, baseline);
  }
}
