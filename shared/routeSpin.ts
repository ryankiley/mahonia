// A route as a line in three dimensions, turning about its own middle: /trail-spin.
//
// The look is one line on a plain ground, white on black unless picked otherwise. Height is
// the elevation, drawn taller than life so a day's climb reads at a glance. The camera sits
// just above the horizon (4°), so the line's highs and lows stay at almost the same height
// on screen while it turns, and its shape on the map is what comes and goes. One turn every
// ten seconds. Orthographic: nothing grows as it nears you, and the turn alone carries the
// depth. The line is there whole from the first frame, or draws itself on from the trail's
// start to its end while it turns (drawnAt). Drawn on, a way out the walk later comes back
// along goes down faint, and the way back inks it in.
//
// Arithmetic over track points, and one function that draws it on a canvas. The stage
// (app/components/RouteSpin.vue) owns the loop and the size, the page the colours.
import { hexOf, mix, rgbOf } from "./contrast";
import { M_PER_DEG } from "./polyline";
import type { TrackPoint } from "./gpx";
import { filledElevations } from "./profile";

/** One full turn, in milliseconds. */
export const SPIN_PERIOD_MS = 10_000;
/** The lengths a saved video comes in, as whole turns: 10, 20 or 30 seconds. Whole turns
 *  because each ends where it began, so the file loops cleanly on a player that repeats it,
 *  and at the stage's own speed, so the preview is the video. */
export const VIDEO_TURN_CHOICES = [1, 2, 3] as const;
export type VideoTurns = (typeof VIDEO_TURN_CHOICES)[number];
export const isVideoTurns = (v: unknown): v is VideoTurns => VIDEO_TURN_CHOICES.includes(v as VideoTurns);
/** How the line appears: drawn on from the trail's start while it turns, or whole from the
 *  first frame. */
const SPIN_REVEALS = ["draw", "whole"] as const;
export type SpinReveal = (typeof SPIN_REVEALS)[number];
export const isSpinReveal = (v: unknown): v is SpinReveal => SPIN_REVEALS.includes(v as SpinReveal);
/** How long the line takes to draw itself on: the same in a video of any length, so the
 *  length is only how long it then goes on turning whole. Six seconds is a little over half
 *  a turn, and leaves a ten-second video four to show the whole route turning. A line with a
 *  way back to ink in takes longer (SpinModel's drawOnMs)… */
export const DRAW_ON_MS = 6000;
/** …but never more than this, which still leaves a ten-second video two seconds turning whole. */
export const DRAW_ON_MAX_MS = 8000;
/** How far above the horizon the camera sits when there is elevation to look at. */
const PITCH = (4 * Math.PI) / 180;
/** And when there isn't: a flat track seen from 4° is a line, so it is looked down on. A
 *  route with a little height is looked down on part way (pitchFor). */
const FLAT_PITCH = (35 * Math.PI) / 180;
/** The relief, top to bottom, as a share of the route's reach from the middle of its bounds
 *  (the size it was tuned against, kept when the turn moved to a tighter centre)… */
const RELIEF_OF_RADIUS = 1.1;
/** …but never more than this many times its true height. A long, flat route stays flat:
 *  stretched to the same relief as a mountain, its few metres of GPS noise would be peaks. */
const MAX_EXAGGERATION = 12;
/** A point closer than this to the last one kept adds nothing a screen can show (about a
 *  pixel at full size), so it is dropped. A watch's track at one point a second is
 *  thousands of points a mile. */
const THIN_OF_RADIUS = 1 / 800;
/** How much of the frame the line may fill across: less of a wide frame, whose sides are
 *  room to turn in, than of a square or tall one, where the width is all the room there is… */
const FILL_ACROSS_WIDE = 0.6;
const FILL_ACROSS_NARROW = 0.84;
/** …and down. */
const FILL_DOWN = 0.58;
/** The line's weight, as a share of the frame's short side (about 2.5 px at 1080). */
const LINE_OF_SHORT_SIDE = 0.0023;
/** How strongly a way out is drawn, while the line draws itself on, where the walk will come
 *  back along it: faint, so the way back reads as the second pass when it inks it in. A share
 *  of the ink in its own solid colour (faintInk), not the ink at an opacity: see-through, the
 *  faint line showed whatever it crossed through it. */
const FAINT_SHARE = 0.3;

/** The faint line's colour: FAINT_SHARE of the way from the ground to the ink, the tone the ink
 *  at that opacity makes over the ground, but solid. CSS colours, as a colour input or the
 *  browser gives them ("#rrggbb", "rgb(…)"); "#rrggbb" back. */
export function faintInk(ink: string, ground: string): string {
  const rgb = (c: string) => rgbOf(hexOf(c) ?? c);
  return "#" + mix(rgb(ground), rgb(ink), FAINT_SHARE).map((c) => c.toString(16).padStart(2, "0")).join("");
}
/** …but only a way back at least this share of the line: an out-and-back, a lollipop's stem.
 *  A shorter one (the walk to and from a trailhead, a loop closing a little past its start)
 *  sat faint as a stub for the whole draw waiting to be inked, so it is drawn solid. */
const REINK_LEAST_SHARE = 0.05;
/** Heights are averaged over this far either side along the track. A watch's or a phone's
 *  elevation jitters by a few metres from one point to the next, nothing at the size of a
 *  walk, but on a flat route drawn at twelve times life it stood up as a row of spikes. */
const SMOOTH_M = 40;

/** The shapes a video comes in, in pixels: vertical for a phone held upright (a story, a
 *  reel), wide for a screen, square for a feed. */
export const SPIN_FORMATS = {
  vertical: { width: 1080, height: 1920 },
  wide: { width: 1920, height: 1080 },
  square: { width: 1080, height: 1080 },
} as const;
export type SpinFormat = keyof typeof SPIN_FORMATS;
export const isSpinFormat = (v: unknown): v is SpinFormat => typeof v === "string" && v in SPIN_FORMATS;

/** How near the earlier path a point has to be to count as going back over it: across the
 *  ground, and in height. A recorded track's return wanders off its way out, a few metres in
 *  the open and twenty or more under trees, where at 12 m whole stretches of a way back
 *  stayed drawn as a second strand beside the first. The legs of a switchback can sit ten
 *  metres apart across the ground, and are told apart by height, since a climb puts them
 *  metres above one another. */
const RETRACE_ACROSS_M = 25;
const RETRACE_UP_M = 10;
/** How long a stretch on earlier ground has to run before it is one: shorter, it is a
 *  crossing, or a switchback's turn, and keeps its line. */
const RETRACE_MIN_M = 200;
/** How far back along the track the path it is compared with starts, so a point is never
 *  "on" the stretch it is part of. */
const RETRACE_LAG_M = 5 * RETRACE_ACROSS_M;
/** A gap this short between two retraced stretches is the same way back wandering a little
 *  wider for a moment (a recorded track strays more than RETRACE_ACROSS_M now and then): it
 *  joins them, rather than standing alone as a stray dash beside the line. And a way back that
 *  leaves its way out this short of where the walk set out has come home, to finish across the
 *  car park from where it began (spinModel). */
const RETRACE_BRIDGE_M = 250;
/** A watch records a point every second or so, a metre apart; nothing the model does can
 *  see finer than a few. Thinned to this first, a 100k-point track is a third the work. */
const PRE_THIN_M = 3;

export interface SpinModel {
  /** East, north and up, in units of the route's radius: the smallest circle round it, which
   *  it turns about, is 1 across from its middle. */
  e: Float64Array;
  n: Float64Array;
  u: Float64Array;
  /** How far the line reaches above and below its middle. */
  halfHeight: number;
  /** How many times its true height the relief is drawn at. 0 with no elevation. */
  exaggeration: number;
  /** 1 where the line lifts and starts again: after a stretch that went back over ground
   *  the line has already drawn (see retraces). The first point is always a start. */
  starts: Uint8Array;
  /** When a line drawing itself on reaches each point, as a share of the time it takes: 0 at
   *  the first point, 1 at the last, at an even pace along the line. Where it lifts after a
   *  way back, the time it takes to ink in the way out it went back along (inked); a jump
   *  with nothing to ink adds nothing, so the line picks up at the next start without a
   *  pause. */
  along: Float64Array;
  /** For a segment (point i − 1 to point i) that the walk later comes back along (a way back
   *  of REINK_LEAST_SHARE of the line or more), when the pen inks it in, on the `along` timeline: the moment it passes point i − 1 (2i) and point
   *  i (2i + 1). Until then, drawn, it is faint. NaN for a segment that is solid as soon as it
   *  is drawn; left out when the walk never goes back over itself. */
  inked?: Float64Array;
  /** How long the line takes to draw itself on, in milliseconds, when it has a way back to ink
   *  in: longer than DRAW_ON_MS by the inking's time, so new ground goes down at the pace it
   *  would with nothing to ink, up to DRAW_ON_MAX_MS. Inking in the same six seconds took its
   *  time from the rest of the line, and the trail's end rushed. Left out at DRAW_ON_MS. */
  drawOnMs?: number;
  /** The way backs the line lifts across (Reink), inked in or not: left out when there are
   *  none. Each lift's ends are joined to the way out it went back along, where the walk
   *  joined and left it, so the line runs on unbroken. */
  reinks?: readonly Reink[];
}

/** A way back, as the model draws it: the start the line lifts to after it, `at`, and the way
 *  out it went back along, from point `from` to point `to` (so from > to when it went back
 *  the way it came, as nearly every way back does). With `inkTo`, the pen inking it in walks
 *  on past `to` to there: a way back that came home short of the start (spinModel). */
export type Reink = readonly [at: number, from: number, to: number, inkTo?: number];

/**
 * When a line drawing itself on gets to each point, and when each faint segment is inked in
 * (SpinModel's along and inked), and how long it takes (drawOnMs): the pen walks the line at an
 * even pace, and at a lift after a way back (one of REINK_LEAST_SHARE of the line or more) it
 * walks the way out again at the same pace, inking it in, before it picks up at the next start:
 * one pen at one speed, following the walk.
 */
export function spinTimeline(
  m: Pick<SpinModel, "e" | "n" | "u" | "starts">,
  reinks: readonly Reink[],
): Pick<SpinModel, "along" | "inked" | "reinks" | "drawOnMs"> {
  const count = m.e.length;
  const step = (i: number) => (m.starts[i] ? 0 : Math.hypot(m.e[i]! - m.e[i - 1]!, m.n[i]! - m.n[i - 1]!, m.u[i]! - m.u[i - 1]!));
  const span = (from: number, to: number) => {
    let length = 0;
    for (let i = Math.min(from, to) + 1; i <= Math.max(from, to); i++) length += step(i);
    return length;
  };
  /** how far the pen walks inking a way back in */
  const inkLength = ([, from, to, inkTo = to]: Reink) => span(from, inkTo);
  let line = 0;
  for (let i = 1; i < count; i++) line += step(i);
  // an inkTo, when given, lies on past `to` the way the pen is going
  const onPast = ([, from, to, inkTo = to]: Reink) => (from > to ? inkTo >= 0 && inkTo <= to : inkTo >= to && inkTo < count);
  const valid = reinks.filter((r) => r[0] > 0 && r[0] < count && m.starts[r[0]] && r[1] !== r[2] && onPast(r));
  // the ways back long enough to be drawn faint and inked in: by the way out they went back
  // along, not what the pen walks on past it
  const ways = new Map<number, Reink>();
  for (const r of valid) if (span(r[1], r[2]) >= REINK_LEAST_SHARE * line) ways.set(r[0], r);
  const along = new Float64Array(count);
  for (let i = 1; i < count; i++) {
    const way = ways.get(i);
    along[i] = along[i - 1]! + (m.starts[i] ? (way ? inkLength(way) : 0) : step(i));
  }
  const total = along[count - 1]!;
  for (let i = 0; i < count; i++) along[i] = total > 0 ? along[i]! / total : 1;
  // every way back is joined to the line (traceSpin), inked in or not
  const joins = valid.length ? { reinks: valid } : {};
  if (!ways.size || !(total > 0)) return { along, ...joins };
  const inked = new Float64Array(2 * count).fill(Number.NaN);
  const drawOnMs = Math.min(DRAW_ON_MAX_MS, (DRAW_ON_MS * total) / line);
  for (const [at, from, to, inkTo = to] of ways.values()) {
    // the pen at the way out's `from` end when the line lifts, at its `to` end (or `inkTo`)
    // when it starts again
    let t = along[at - 1]!;
    const back = from > to;
    for (let p = from; p !== inkTo; p += back ? -1 : 1) {
      const q = back ? p - 1 : p + 1;
      const segment = Math.max(p, q);
      const next = t + step(segment) / total;
      // a stretch walked more than twice is inked by the first walk back along it
      if (Number.isNaN(inked[2 * segment]!)) {
        inked[2 * segment] = back ? next : t;
        inked[2 * segment + 1] = back ? t : next;
      }
      t = next;
    }
  }
  return { along, inked, ...joins, drawOnMs };
}

/**
 * The stretches of a track that go back over ground it has already covered: the way back of
 * an out-and-back, the stem of a lollipop loop, a spur to a viewpoint and back. Drawn twice,
 * the two passes never quite coincide (a recorded track wanders a few metres either way), and
 * read as a doubled, shimmering strand; drawn once, the line is the shape of the ground walked.
 *
 * Each is [first, last, from, to]: its first and last point, and the points of the way out
 * nearest them, so from > to when it went back the way it came. A point is on earlier ground when it lies within
 * RETRACE_ACROSS_M of a segment walked at least RETRACE_LAG_M before it, and within RETRACE_UP_M
 * of that segment's height (when there is height to compare). A run of such points counts once
 * it is RETRACE_MIN_M long, and two runs a brief wander apart (RETRACE_BRIDGE_M) count as one.
 * Positions in metres; a grid of the path walked so far keeps it linear in the track's length.
 */
export function retraces(
  x: readonly number[],
  y: readonly number[],
  z: readonly number[] | null,
): [first: number, last: number, from: number, to: number][] {
  const count = x.length;
  const along = new Float64Array(count);
  for (let i = 1; i < count; i++) along[i] = along[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  const cell = RETRACE_ACROSS_M;
  const key = (cx: number, cy: number) => cx * 1_000_003 + cy;
  const grid = new Map<number, number[]>();
  /** segment s runs from point s − 1 to point s; filed in every cell its line passes */
  const file = (s: number) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x[s]! - x[s - 1]!, y[s]! - y[s - 1]!) / (cell / 2)));
    for (let k = 0; k <= steps; k++) {
      const px = x[s - 1]! + ((x[s]! - x[s - 1]!) * k) / steps;
      const py = y[s - 1]! + ((y[s]! - y[s - 1]!) * k) / steps;
      const at = key(Math.floor(px / cell), Math.floor(py / cell));
      const list = grid.get(at);
      if (!list) grid.set(at, [s]);
      else if (list.at(-1) !== s) list.push(s);
    }
  };
  /** how far point i lies from segment s across the ground, and which of its ends it is
   *  nearer; Infinity when it is too far off it in height */
  const offSegment = (i: number, s: number): [number, number] => {
    const ax = x[s - 1]!;
    const ay = y[s - 1]!;
    const dx = x[s]! - ax;
    const dy = y[s]! - ay;
    const length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((x[i]! - ax) * dx + (y[i]! - ay) * dy) / length2)) : 0;
    const end = t < 0.5 ? s - 1 : s;
    if (z && Math.abs(z[i]! - (z[s - 1]! + t * (z[s]! - z[s - 1]!))) > RETRACE_UP_M) return [Infinity, end];
    return [Math.hypot(x[i]! - ax - t * dx, y[i]! - ay - t * dy), end];
  };

  const runs: [number, number, number, number][] = [];
  let filed = 0;
  let from = -1;
  let wayFrom = -1;
  let wayTo = -1;
  const close = (to: number) => {
    if (from >= 0 && to > from + 1 && along[to]! - along[from]! >= RETRACE_MIN_M) runs.push([from, to, wayFrom, wayTo]);
    from = -1;
  };
  /** the nearest point of the path filed so far that point i lies on, in its cell or the
   *  eight round it, or -1 */
  const onEarlierPath = (i: number) => {
    const cx = Math.floor(x[i]! / cell);
    const cy = Math.floor(y[i]! / cell);
    let nearest = RETRACE_ACROSS_M;
    let at = -1;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const s of grid.get(key(cx + dx, cy + dy)) ?? []) {
          const [off, end] = offSegment(i, s);
          if (off <= nearest) [nearest, at] = [off, end];
        }
      }
    }
    return at;
  };
  for (let i = 0; i < count; i++) {
    while (filed + 1 < count && along[filed + 1]! <= along[i]! - RETRACE_LAG_M) file(++filed);
    const on = onEarlierPath(i);
    if (on >= 0) {
      if (from < 0) [from, wayFrom] = [i, on];
      wayTo = on;
    } else if (from >= 0) close(i - 1);
  }
  close(count - 1);
  // join stretches only a brief wander apart
  const joined: [number, number, number, number][] = [];
  for (const run of runs) {
    const prev = joined.at(-1);
    if (prev && along[run[0]]! - along[prev[1]]! < RETRACE_BRIDGE_M) [prev[1], prev[3]] = [run[1], run[3]];
    else joined.push(run);
  }
  return joined;
}

/**
 * The smallest circle round a set of points: its centre and radius (Welzl's algorithm, in
 * its incremental form). The points are taken in a fixed shuffled order, so it runs in about
 * linear time however the track was walked (in walking order, a track heading steadily
 * outward is its worst case), and gives the same circle every time.
 */
function smallestCircle(x: readonly number[], y: readonly number[]): { cx: number; cy: number; r: number } {
  const order = Array.from(x, (_, i) => i);
  let seed = 0x2545f491;
  for (let i = order.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  let cx = 0;
  let cy = 0;
  let r = -1;
  const outside = (i: number) => Math.hypot(x[i]! - cx, y[i]! - cy) > r + 1e-9 * (1 + r);
  const across = (a: number, b: number) => {
    cx = (x[a]! + x[b]!) / 2;
    cy = (y[a]! + y[b]!) / 2;
    r = Math.hypot(x[a]! - cx, y[a]! - cy);
  };
  const through = (a: number, b: number, c: number) => {
    const [ax, ay, bx, by, qx, qy] = [x[a]!, y[a]!, x[b]!, y[b]!, x[c]!, y[c]!];
    const d = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by));
    if (Math.abs(d) < 1e-12) {
      // three in a line: the circle across the two farthest apart
      const ab = Math.hypot(ax - bx, ay - by);
      const ac = Math.hypot(ax - qx, ay - qy);
      const bc = Math.hypot(bx - qx, by - qy);
      if (ab >= ac && ab >= bc) across(a, b);
      else if (ac >= bc) across(a, c);
      else across(b, c);
      return;
    }
    const a2 = ax * ax + ay * ay;
    const b2 = bx * bx + by * by;
    const q2 = qx * qx + qy * qy;
    cx = (a2 * (by - qy) + b2 * (qy - ay) + q2 * (ay - by)) / d;
    cy = (a2 * (qx - bx) + b2 * (ax - qx) + q2 * (bx - ax)) / d;
    r = Math.hypot(ax - cx, ay - cy);
  };
  for (let p = 0; p < order.length; p++) {
    const i = order[p]!;
    if (!outside(i)) continue;
    cx = x[i]!;
    cy = y[i]!;
    r = 0;
    for (let q = 0; q < p; q++) {
      const j = order[q]!;
      if (!outside(j)) continue;
      across(i, j);
      for (let t = 0; t < q; t++) if (outside(order[t]!)) through(i, j, order[t]!);
    }
  }
  return { cx, cy, r };
}

/**
 * A track as the line /trail-spin turns. Null when there is no line to draw: fewer than two
 * points, or all of them in one place.
 *
 * It turns about the centre of the smallest circle round the track, and that circle's radius
 * is the model's unit. A turn is as wide as that circle at its widest moment, and on a phone,
 * or in a vertical or square video, the width is what limits how big the line can be drawn;
 * about the middle of the track's bounds it swept a wider circle (Timberline's, 7% wider).
 * Flat-earth arithmetic is plenty at the size of a walk. A track across the 180th meridian
 * (Taveuni in Fiji straddles it, as do the Aleutians and Chukotka) is taken the short way
 * round: its longitudes jump from 179.9 to -179.9, and read as they come the loop was as wide
 * as the world and drew as one straight line.
 */
export function spinModel(points: readonly TrackPoint[]): SpinModel | null {
  if (points.length < 2) return null;
  // each longitude the short way round from the one before, so a jump across 180° is a step
  const lons = new Float64Array(points.length);
  for (let i = 0; i < points.length; i++) {
    let lon = points[i]!.lon;
    if (i) lon += Math.round((lons[i - 1]! - lon) / 360) * 360;
    lons[i] = lon;
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  points.forEach((p, i) => {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, lons[i]!);
    maxLon = Math.max(maxLon, lons[i]!);
  });
  const lat0 = (minLat + maxLat) / 2;
  const lon0 = (minLon + maxLon) / 2;
  const perDegEast = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const east = points.map((_, i) => (lons[i]! - lon0) * perDegEast);
  const north = points.map((p) => (p.lat - lat0) * M_PER_DEG);
  const { cx, cy, r: radius } = smallestCircle(east, north);
  if (!(radius > 0)) return null;
  let reach = 0;
  for (let i = 0; i < east.length; i++) reach = Math.max(reach, Math.hypot(east[i]!, north[i]!));

  // Thinned to a point every few metres before anything walks the track point by point.
  const kept: number[] = [0];
  for (let i = 1; i < east.length; i++) {
    const k = kept.at(-1)!;
    if (i === east.length - 1 || Math.hypot(east[i]! - east[k]!, north[i]! - north[k]!) >= PRE_THIN_M) kept.push(i);
  }
  const x = kept.map((i) => east[i]!);
  const y = kept.map((i) => north[i]!);
  const ele = filledElevations(points);
  const z = ele.length ? smoothHeights(x, y, kept.map((i) => ele[i]!)) : null;

  // a loop, not Math.min(...z): a long watch track is more arguments than a call can take
  let lowest = Infinity;
  let highest = -Infinity;
  for (const v of z ?? []) {
    lowest = Math.min(lowest, v);
    highest = Math.max(highest, v);
  }
  const relief = z ? highest - lowest : 0;
  const exaggeration = relief > 0 ? Math.min((RELIEF_OF_RADIUS * reach) / relief, MAX_EXAGGERATION) : 0;
  const mid = (lowest + highest) / 2;

  // A retraced stretch keeps its two ends, so the line runs up to where it starts and picks
  // up again where it ends, and leaves out everything between.
  const skip = new Uint8Array(x.length);
  const restart = new Uint8Array(x.length);
  const ways = retraces(x, y, z);
  for (const [first, last] of ways) {
    skip.fill(1, first + 1, last);
    restart[last] = 1;
  }

  const e: number[] = [];
  const n: number[] = [];
  const u: number[] = [];
  const starts: number[] = [];
  /** the model point each track point is drawn as: itself, or the last one kept before it */
  const drawnAs = new Int32Array(x.length);
  const lastIndex = x.length - 1;
  for (let i = 0; i < x.length; i++) {
    drawnAs[i] = Math.max(0, e.length - 1);
    if (skip[i]) continue;
    const pe = (x[i]! - cx) / radius;
    const pn = (y[i]! - cy) / radius;
    const pu = exaggeration && z ? ((z[i]! - mid) * exaggeration) / radius : 0;
    const k = e.length - 1;
    // a stretch's ends are kept however close they sit to the point before
    const end = i === lastIndex || restart[i] === 1 || skip[i + 1] === 1;
    if (k >= 0 && !end && Math.hypot(pe - e[k]!, pn - n[k]!, pu - u[k]!) < THIN_OF_RADIUS) continue;
    e.push(pe);
    n.push(pn);
    u.push(pu);
    starts.push(k < 0 || restart[i] ? 1 : 0);
    drawnAs[i] = e.length - 1;
  }
  const line = { e: Float64Array.from(e), n: Float64Array.from(n), u: Float64Array.from(u), starts: Uint8Array.from(starts) };
  // A way back that leaves its way out within RETRACE_BRIDGE_M of where the walk set out has
  // come home, to finish across the car park. The way out's first stretch is ground walked once,
  // so it was solid as soon as drawn: a black tick at the end of the faint line for as long as
  // the way out took to draw (a Coros track up San Gorgonio, 2026-11-28, 28 m off its start).
  // The pen inks it with the rest, walking on to the start. No lift can come before it: a
  // retraced stretch ends RETRACE_LAG_M + RETRACE_MIN_M along at the soonest.
  const walked = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++) walked[i] = walked[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  const reinks = ways.map(([, last, from, to]): Reink => {
    const way = [drawnAs[last]!, drawnAs[from]!, drawnAs[to]!] as const;
    return from > to && walked[to]! < RETRACE_BRIDGE_M ? [...way, 0] : way;
  });
  return {
    ...line,
    halfHeight: (relief * exaggeration) / 2 / radius,
    exaggeration,
    ...spinTimeline(line, reinks),
  };
}

/** Each height averaged with those within SMOOTH_M of it along the track, over a track in metres. */
function smoothHeights(x: readonly number[], y: readonly number[], z: readonly number[]): number[] {
  const along = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++) along[i] = along[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  const out: number[] = [];
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < z.length; i++) {
    while (hi < z.length && along[hi]! <= along[i]! + SMOOTH_M) sum += z[hi++]!;
    while (along[lo]! < along[i]! - SMOOTH_M) sum -= z[lo++]!;
    out.push(sum / (hi - lo));
  }
  return out;
}

/** The turn's height on screen, as a share of its radius, it never stands below: a route with
 *  no height at all, seen from FLAT_PITCH. */
const LEAST_STANDING = Math.sin(FLAT_PITCH);

/** The camera's angle above the horizon for this line: PITCH, unless the line is too flat to
 *  stand LEAST_STANDING tall seen from there (a route whose height was capped at
 *  MAX_EXAGGERATION, or a file with none), when it looks down just far enough that it does.
 *  A mountain keeps the low camera; a flat route is looked down on, and the two meet with
 *  no step between. */
export const pitchFor = (m: Pick<SpinModel, "halfHeight">): number => {
  // standing = h·cos p + sin p = √(1 + h²)·sin(p + atan h)
  const h = m.halfHeight;
  return Math.max(PITCH, Math.asin(Math.min(1, LEAST_STANDING / Math.hypot(1, h))) - Math.atan(h));
};

/** The turn, in radians, this far into the spin. */
export const spinAngle = (ms: number): number => (ms / SPIN_PERIOD_MS) * 2 * Math.PI;
/** The stage `ms` later: its time into the video's loop and its turn. Spinning on its own,
 *  both go on and the time starts again each loop. Held, the hand has the turn, and the line
 *  goes on drawing itself on; it waits at the loop's end rather than starting again under the
 *  hand, and starts again once let go. */
export function stageAfter(
  s: { clock: number; angle: number },
  ms: number,
  loopMs: number,
  held: boolean,
): { clock: number; angle: number } {
  if (held) return { clock: Math.min(s.clock + ms, loopMs), angle: s.angle };
  return { clock: (s.clock + ms) % loopMs, angle: s.angle + spinAngle(ms) };
}

/** How long a video of `turns` full turns runs, in milliseconds and in seconds. */
export const videoMs = (turns: number): number => turns * SPIN_PERIOD_MS;
export const videoSeconds = (turns: number): number => videoMs(turns) / 1000;

/** How much of the line is drawn `ms` into a video (or the stage's loop of one): all of it
 *  when it appears whole; drawn on, none at the start and all of it after `drawOnMs` (the
 *  model's, DRAW_ON_MS unless it has a way back to ink in), easing
 *  in and out (smoothstep) so the pen sets off and arrives rather than starting and stopping
 *  dead. */
export function drawnAt(reveal: SpinReveal, ms: number, drawOnMs = DRAW_ON_MS): number {
  if (reveal === "whole" || ms >= drawOnMs) return 1;
  if (ms <= 0) return 0;
  const t = ms / drawOnMs;
  return t * t * (3 - 2 * t);
}

/** Where a route starts: an eighth of a turn in, so its first frame isn't the flat
 *  north-facing view that every other picture of it already is. The stage opens here, and
 *  the page's link preview is the whole line at this angle. */
export const SPIN_START_ANGLE = Math.PI / 4;

/** Model units to pixels for a turn that stays inside `box`, centred: fixed for the whole
 *  turn, from the line's widest possible extent rather than any one frame's, so the line
 *  never breathes in and out as it turns. */
function spinScale(m: SpinModel, box: { width: number; height: number }): number {
  const pitch = pitchFor(m);
  const tallest = m.halfHeight * Math.cos(pitch) + Math.sin(pitch);
  return Math.min(box.width / 2, box.height / 2 / tallest);
}

/**
 * The line as the camera sees it, turned by `angle` about the vertical: x to the right and
 * y UP, in the model's units, two numbers a point. At angle 0 the camera looks north, so a
 * camera straight overhead would see the map the right way up.
 *
 * A growing angle turns the route CLOCKWISE seen from above: its far side travels right
 * across the screen and its near side left (a summit, highest while farthest away, moves
 * rightward then).
 */
export function projectSpin(m: SpinModel, angle: number, pitch: number, out?: Float64Array): Float64Array {
  const xy = out && out.length === m.e.length * 2 ? out : new Float64Array(m.e.length * 2);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const up = Math.cos(pitch);
  const away = Math.sin(pitch);
  for (let i = 0; i < m.e.length; i++) {
    const e = m.e[i]!;
    const n = m.n[i]!;
    xy[2 * i] = e * cos + n * sin;
    // how far from the camera, which a camera above the horizon sees as height
    const depth = n * cos - e * sin;
    xy[2 * i + 1] = m.u[i]! * up + depth * away;
  }
  return xy;
}

/** The canvas a frame is drawn on, in device pixels, and what it's drawn in. */
export interface SpinFrame {
  width: number;
  height: number;
  ink: string;
  /** The colour behind the line: painted over the whole frame first, and the faint line's
   *  colour is mixed from it (faintInk). */
  ground: string;
  /** Clear the frame to transparent instead of painting the ground. The stage does: the page
   *  behind it is already that colour, and filling a full-screen canvas every frame was most
   *  of what the GPU did to draw the stage (3.3 of 3.6 ms a frame at a 5K size in Chrome,
   *  2026-11-28). The video's frames need the ground. */
  clear?: boolean;
  /** The thinnest the line may get, in device pixels. A small stage would otherwise draw
   *  the video's weight scaled down to a hairline. */
  minLine?: number;
  /** The box, centred on the turn, that the whole turn stays inside, in device pixels. A
   *  video's is a share of its frame (FILL_ACROSS_*, FILL_DOWN); the stage's is the room the
   *  page's bars leave round the middle of the screen. */
  fit?: { width: number; height: number };
  /** How far down the frame the turn's middle sits, in device pixels: the frame's middle
   *  unless said. The stage's frame is the room between the bars, and its turn sits on the
   *  middle of the screen, which the room needn't be centred on. */
  middleY?: number;
  /** How far the line has got drawing itself on, as a share of the time it takes (drawnAt,
   *  on the model's along timeline): all the way unless said. */
  drawn?: number;
}

/** How far into [from, to] the moment `t` is, as a share: 0 before it, 1 after. */
const share = (t: number, from: number, to: number) => (to > from ? Math.min(1, Math.max(0, (t - from) / (to - from))) : t >= to ? 1 : 0);

/**
 * The part of the line `drawn` (SpinModel's along timeline) into its drawing on, as one path:
 * what is solid by then, or with `faint`, what is drawn but not yet inked in. Each segment is
 * drawn from point i − 1 as the pen walks it, and inked in from whichever end the way back
 * reaches first. Whether it traced anything.
 */
export function traceSpin(
  ctx: CanvasRenderingContext2D,
  m: Pick<SpinModel, "e" | "starts" | "along" | "inked" | "reinks">,
  drawn: number,
  x: (i: number) => number,
  y: (i: number) => number,
  faint: boolean,
): boolean {
  let open = -1; // the point the path's last line ended on, or -1 when it ended between two
  let traced = false;
  /** the line from point a to point b, from and to as shares of the way */
  const piece = (a: number, b: number, from: number, to: number) => {
    if (to <= from) return;
    const [ax, ay, bx, by] = [x(a), y(a), x(b), y(b)];
    if (from > 0 || open !== a) ctx.moveTo(ax + (bx - ax) * from, ay + (by - ay) * from);
    ctx.lineTo(ax + (bx - ax) * to, ay + (by - ay) * to);
    open = to === 1 ? b : -1;
    traced = true;
  };
  /** when point p is first on the solid line: when the pen draws it, or where the line there
   *  is faint, when it's inked in */
  const solidAt = (p: number) => {
    let at = Infinity;
    for (const i of [p, p + 1]) {
      if (i < 1 || i >= m.e.length || m.starts[i]) continue;
      const a = m.inked?.[2 * i] ?? Number.NaN;
      at = Math.min(at, Number.isNaN(a) ? m.along[p]! : p === i ? m.inked![2 * i + 1]! : a);
    }
    return at === Infinity ? m.along[p]! : at;
  };
  ctx.beginPath();
  for (let i = 1; i < m.e.length && m.along[i - 1]! <= drawn; i++) {
    if (m.starts[i]) {
      // a lift across a way back: onto the way out as the pen sets off back along it, and off
      // it to the next start once it has; each join once the line at its far end is solid, or
      // a short way back on a stretch still faint (a longer way back inks it later) left two
      // black ticks on the grey
      const way = faint ? undefined : m.reinks?.find((r) => r[0] === i);
      if (way) {
        if (drawn >= solidAt(way[1])) piece(i - 1, way[1], 0, 1);
        if (drawn >= m.along[i]! && drawn >= solidAt(way[2])) piece(way[2], i, 0, 1);
      }
      continue;
    }
    const walked = share(drawn, m.along[i - 1]!, m.along[i]!);
    const a = m.inked?.[2 * i] ?? Number.NaN;
    const b = m.inked?.[2 * i + 1] ?? Number.NaN;
    // the inked share, from the end the pen came in at
    const [inFrom, inTo] = Number.isNaN(a) ? [0, walked] : a <= b ? [0, share(drawn, a, b)] : [1 - share(drawn, b, a), 1];
    if (!faint) piece(i - 1, i, inFrom, inTo);
    else if (!Number.isNaN(a)) {
      // drawn, less what is inked: before it, and after it
      piece(i - 1, i, 0, Math.min(walked, inFrom));
      piece(i - 1, i, inTo, walked);
    }
  }
  return traced;
}

/**
 * One frame. Returns the projected points, to be handed back as `scratch` next frame so a
 * spin at 60 frames a second doesn't allocate at 60 frames a second.
 */
export function drawSpin(
  ctx: CanvasRenderingContext2D,
  m: SpinModel,
  angle: number,
  { width, height, ink, ground, clear = false, minLine = 1, fit, middleY = height / 2, drawn = 1 }: SpinFrame,
  scratch?: Float64Array,
): Float64Array {
  if (clear) {
    ctx.clearRect(0, 0, width, height);
  } else {
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, width, height);
  }
  const box = fit ?? { width: width * (width > height ? FILL_ACROSS_WIDE : FILL_ACROSS_NARROW), height: height * FILL_DOWN };
  const scale = spinScale(m, box);
  const xy = projectSpin(m, angle, pitchFor(m), scratch);
  if (drawn <= 0) return xy;
  const x = (i: number) => width / 2 + xy[2 * i]! * scale;
  const y = (i: number) => middleY - xy[2 * i + 1]! * scale;
  ctx.lineWidth = Math.max(minLine, Math.min(width, height) * LINE_OF_SHORT_SIDE);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // While it draws on, the way out of a way back goes down faint first, and the solid line,
  // drawn over it, inks it in. Whole, every segment is solid and the faint pass draws nothing.
  if (m.inked && drawn < 1) {
    ctx.strokeStyle = faintInk(ink, ground);
    if (traceSpin(ctx, m, drawn, x, y, true)) ctx.stroke();
  }
  ctx.strokeStyle = ink;
  if (traceSpin(ctx, m, drawn, x, y, false)) ctx.stroke();
  return xy;
}
