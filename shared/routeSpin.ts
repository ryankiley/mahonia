// A route as a line in three dimensions, turning about its own middle: /trail-spin.
//
// The look is one line on a plain ground, white on black unless picked otherwise. Height is
// the elevation, drawn taller than life so a day's climb reads at a glance. The camera sits
// just above the horizon (4°), so the line's highs and lows stay at almost the same height
// on screen while it turns, and its shape on the map is what comes and goes. One turn every
// ten seconds. Orthographic: nothing grows as it nears you, and the turn alone carries the
// depth. The line is there whole from the first frame, or draws itself on from the trail's
// start to its end while it turns (drawnAt). Where the walk came back along a way it had
// already gone (an out-and-back, a loop's stem, a spur to a viewpoint), the way back is drawn on
// its own path, lifted just above the way out, so the two passes sit stacked like a ribbon and
// the pen follows the walk out and back (LIFT_OF_RADIUS). A track that carries a heart rate (a
// watch's FIT, most recorded GPX and TCX) can be drawn in it instead of one ink: cool where
// the heart was easy, hot where it worked (heartStops).
//
// Arithmetic over track points, and where a frame puts them (spinView). The GPU draws it
// (shared/spinGl.ts); the stage (app/components/RouteSpin.vue) owns the loop and the size, the
// page the colours.
import { rgbOf, schemeOn, type Rgb } from "./contrast";
import type { TrackPoint } from "./gpx";
import type { GlView } from "./spinGl";
import { filledElevations } from "./profile";
import { heightMarks, type HeightUnit, type SpinMark } from "./spinMarks";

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
 *  lifted way back takes longer (SpinModel's drawOnMs)… */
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
/** The line's weight, as a share of the frame's short side (about 3.1 px at 1080), one weight
 *  in its heart rate or in one ink. It was 0.0023; the heart rate's line was drawn a quarter
 *  heavier, because a video keeps colour at half its resolution (4:2:0) and a line two or three
 *  pixels wide had its colour averaged with the ground beside it (measured 2026-11-28: 11% darker
 *  and greyer than on the canvas, while solid patches came back within a few levels; 1.5 times
 *  kept more colour but lost the line Ryan liked). Then Ryan made that weight the one weight:
 *  the line doesn't change weight when the heart rate goes on or off. */
const LINE_OF_SHORT_SIDE = 0.0023 * 1.25;
/** How far a way back is drawn above the way out it came back along, in units of the route's
 *  radius: its own path on the map, lifted, so the two passes read as two strands stacked one
 *  over the other rather than one strand over itself (Ryan's pick, 2026-11-28, over drawing the
 *  way out faint and inking it in, and over unfolding it past the turnaround). About an eighth
 *  of the radius: on a mountain, whose relief is drawn at 1.1 radii, a little over a tenth of
 *  its height, the gap Ryan saw and chose; the same gap on a flat route. */
const LIFT_OF_RADIUS = 0.13;
/** A way back rises to its lift over this far from where it peels off the way out, and comes
 *  back down over the same before it rejoins, or a third of its length when it's shorter, so
 *  the strand leaves the line and lands back on it rather than stepping. */
const LIFT_EASE_M = 400;
/** Only a way back at least this share of the walk is lifted: an out-and-back, a lollipop's
 *  stem, a long spur. A shorter one (the walk to and from a trailhead, a loop closing a little
 *  past its start) would be a stub of a second strand, so it is left out and its ends joined,
 *  and the line runs on as if the walk hadn't gone back. */
const LIFT_LEAST_SHARE = 0.05;
/** The most strands lifted over one way out. Each walk over the same ground is lifted above the one
 *  before it, but laps of a track would be a tower, so the rest stay on the top one. */
const LIFTS_MOST = 4;
/** Heights are averaged over this far either side along the track. A watch's or a phone's
 *  elevation jitters by a few metres from one point to the next, nothing at the size of a
 *  walk, but on a flat route drawn at twelve times life it stood up as a row of spikes. */
const SMOOTH_M = 40;
/** Heart rates are averaged over this far either side along the track: a heart answers a
 *  climb over a minute or two, not a metre, and read point by point the line flickered
 *  between colours wherever a reading jumped a few beats. */
const SMOOTH_HR_M = 100;
/** The share of the line that has to carry a heart rate for the line to be drawn in one. Less,
 *  and the colours would be a few stretches of a line that is mostly the plain ink. */
const HEART_LEAST_SHARE = 0.25;
/** The ramp runs from the line's own easiest heart rate to its hardest, read as the 5th and
 *  95th percentile of it, so one reading off a slipping strap can't stretch it… */
const HEART_TAIL = 0.05;
/** …and across this many beats at least: a steady walk that sat at 120 ± 4 isn't a line from
 *  blue to red, and is drawn in the ramp's middle. */
const HEART_LEAST_SPAN = 20;
/** The ramp, coolest to hottest, by the ground it is drawn on. Vivid all the way, never pastel
 *  and never dark: points along OKLCH at as much chroma as sRGB holds there, hue from blue
 *  through violet, magenta and red to orange (Ryan, 2026-11-28: "vibrant and saturated"). On a
 *  dark ground it ends in a bright amber and grows lighter all the way, so a harder heart is the
 *  brighter line too. On a light ground the same hues sit where each is most vivid and it ends in
 *  a pure orange: darkened to hold 3:1 against white they read dark and muddy, and Ryan chose
 *  colour over that floor ("dont worry about 3:1"), so there the order is the hue's alone. */
const HEART_RAMPS = {
  light: ["#167afa", "#8341fe", "#d805d9", "#fc0180", "#fe2535", "#ff591a", "#ff7e21"],
  dark: ["#2d69de", "#8a4af5", "#d420d5", "#ff3571", "#ff6e4b", "#fe9052", "#ffb164"],
} as const;
/** The same stops for a screen that shows Display P3: each at its sRGB stop's OKLCH lightness
 *  and hue, at as much chroma as P3 holds there, 10 to 40% more (the dark ground's blue the
 *  most, then the reds), written as P3's own red, green and blue (2026-11-29). */
const HEART_RAMPS_P3 = {
  light: ["#2c75ff", "#7b3aff", "#cc00d9", "#f1007e", "#f90029", "#f95300", "#fb7a00"],
  dark: ["#2059ff", "#843bff", "#cb00d9", "#ff006a", "#ff6439", "#ff8a3d", "#ffaf54"],
} as const;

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
 *  joins them, rather than standing alone as a stray dash beside the line. */
const RETRACE_BRIDGE_M = 250;
/** A watch records a point every second or so, a metre apart; nothing the model does can
 *  see finer than a few. Thinned to this first, a 100k-point track is a third the work. */
const PRE_THIN_M = 3;

/** How far into [from, to] `t` is, as a share: 0 before it, 1 after. NaN stays NaN. */
const share = (t: number, from: number, to: number) => (to > from ? Math.min(1, Math.max(0, (t - from) / (to - from))) : t >= to ? 1 : 0);
/** A share eased in and out: setting off and arriving rather than starting and stopping dead. */
const smoothstep = (t: number) => t * t * (3 - 2 * t);
/** The lowest and highest of some values, with a loop: a long watch track is more arguments
 *  than Math.min(...values) can take. */
function extent(values: Iterable<number>): [low: number, high: number] {
  let [low, high] = [Infinity, -Infinity];
  for (const v of values) [low, high] = [Math.min(low, v), Math.max(high, v)];
  return [low, high];
}
/** How far along a track each of its points is, in its own units, across the ground. */
function alongOf(x: readonly number[], y: readonly number[]): Float64Array {
  const along = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++) along[i] = along[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!);
  return along;
}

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
  /** 1 where the line starts again: on the way out, after a short way back left out of it. The
   *  first point is always a start. */
  starts: Uint8Array;
  /** When a line drawing itself on reaches each point, as a share of the time it takes: 0 at
   *  the first point, 1 at the last, at an even pace along the line, a lifted way back
   *  included. A break adds nothing, so the line picks up at the next start without a pause. */
  along: Float64Array;
  /** How long the line takes to draw itself on, in milliseconds, when it has a way back lifted
   *  above the way out: longer than DRAW_ON_MS by the way back's share, so new ground goes down
   *  at the pace it would alone, up to DRAW_ON_MAX_MS. Drawn in the same six seconds, a way
   *  back took its time from the rest of the line, and the trail's end rushed. Left out at
   *  DRAW_ON_MS. */
  drawOnMs?: number;
  /** How hard the heart was working at each point, 0 at the line's easiest (its 5th percentile)
   *  to 1 at its hardest (its 95th), NaN where there's no reading near enough. Left out when
   *  the track carries no heart rate, or too little of one (HEART_LEAST_SHARE). */
  heat?: Float32Array;
  /** The heart rates heat's 0 and 1 stand for, in beats a minute: what the coolest and the
   *  hottest colour mean. Given with heat. */
  heartRate?: { low: number; high: number };
  /** The points a label can mark, its highs and lows and on a route with few the bends in its
   *  climbs and the round heights they pass, with the trail's height at each
   *  (shared/spinMarks.ts), for each unit a label reads in: the two differ only in the round
   *  heights, round in that unit. Left out for a route with no height to speak of. */
  marks?: Record<HeightUnit, SpinMark[]>;
}

/**
 * When a line drawing itself on gets to each point (SpinModel's along), and how long it takes
 * (drawOnMs): the pen walks the line at an even pace, the ways back lifted over the way out
 * (the segments ending at a point `back` marks) included, and goes straight on at a break.
 * One pen at one speed, following the walk; a line with a way back takes longer to draw, so
 * its new ground goes down at the pace it would alone.
 */
export function spinTimeline(
  m: Pick<SpinModel, "e" | "n" | "u" | "starts">,
  back?: Uint8Array,
): Pick<SpinModel, "along" | "drawOnMs"> {
  const count = m.e.length;
  const along = new Float64Array(count);
  let ground = 0;
  for (let i = 1; i < count; i++) {
    const step = m.starts[i] ? 0 : Math.hypot(m.e[i]! - m.e[i - 1]!, m.n[i]! - m.n[i - 1]!, m.u[i]! - m.u[i - 1]!);
    along[i] = along[i - 1]! + step;
    if (!back?.[i]) ground += step;
  }
  const total = along[count - 1]!;
  for (let i = 0; i < count; i++) along[i] = total > 0 ? along[i]! / total : 1;
  return total > ground && ground > 0 ? { along, drawOnMs: Math.min(DRAW_ON_MAX_MS, (DRAW_ON_MS * total) / ground) } : { along };
}

/**
 * The stretches of a track that go back over ground it has already covered: the way back of
 * an out-and-back, the stem of a lollipop loop, a spur to a viewpoint and back. Drawn where they
 * were walked, the two passes never quite coincide (a recorded track wanders a few metres either
 * way) and read as a doubled, shimmering strand, so a long one is drawn lifted clear of its way
 * out (liftsOf) and a short one is left out of the line.
 *
 * Each is [first, last, from, to]: its first and last point, and the points of the way out
 * nearest them, so from > to when it went back the way it came. A point is on earlier ground when it lies within
 * RETRACE_ACROSS_M of a segment walked at least RETRACE_LAG_M before it, and within RETRACE_UP_M
 * of that segment's height (when there is height to compare). A run of such points counts once
 * it is RETRACE_MIN_M long, and two runs a brief wander apart (RETRACE_BRIDGE_M) count as one.
 * Positions in metres; a grid of the path walked so far keeps it linear in the track's length.
 * Given `among`, it looks only at those points, as if the rest hadn't been walked (liftsOf).
 */
export function retraces(
  x: readonly number[],
  y: readonly number[],
  z: readonly number[] | null,
  along = alongOf(x, y),
  among: (i: number) => boolean = () => true,
): [first: number, last: number, from: number, to: number][] {
  const count = x.length;
  const cell = RETRACE_ACROSS_M;
  const key = (cx: number, cy: number) => cx * 1_000_003 + cy;
  const grid = new Map<number, number[]>();
  /** segment s runs from point s − 1 to point s; filed in every cell its line passes */
  const file = (s: number) => {
    if (!among(s - 1) || !among(s)) return;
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
    const on = among(i) ? onEarlierPath(i) : -1;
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

/** The ellipsoid GPS gives its positions on (WGS84): its radius at the equator, in metres, and
 *  its eccentricity squared, how far it is flattened toward the poles. */
const WGS84_A = 6_378_137;
const WGS84_E2 = 0.006_694_379_990_14;

/** How many metres a degree of latitude (north) and of longitude (east) span at this latitude, on
 *  that ellipsoid. A sphere makes the two one number, 111,320 m, which drew every route a little
 *  too tall north to south for its width: 0.7% at the equator, 0.3% at 45°, up to 1.6 px across a
 *  vertical video (measured on ten real trails, 2026-11-29). */
export function metresPerDegree(lat: number): { north: number; east: number } {
  const phi = (lat * Math.PI) / 180;
  const w = 1 - WGS84_E2 * Math.sin(phi) ** 2;
  const radian = Math.PI / 180;
  return { north: ((WGS84_A * (1 - WGS84_E2)) / w ** 1.5) * radian, east: (WGS84_A / Math.sqrt(w)) * Math.cos(phi) * radian };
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
 * Flat-earth arithmetic about the track's middle is plenty at the size of a walk, with a degree
 * measured where the track is (metresPerDegree). A track across the 180th meridian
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
  const [minLat, maxLat] = extent(points.map((p) => p.lat));
  const [minLon, maxLon] = extent(lons);
  const lat0 = (minLat + maxLat) / 2;
  const lon0 = (minLon + maxLon) / 2;
  const perDeg = metresPerDegree(lat0);
  const east = points.map((_, i) => (lons[i]! - lon0) * perDeg.east);
  const north = points.map((p) => (p.lat - lat0) * perDeg.north);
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
  const along = alongOf(x, y);
  const ele = filledElevations(points);
  const z = ele.length ? smoothAlong(along, kept.map((i) => ele[i]!), SMOOTH_M) : null;
  const beats = heartRates(points, kept, along);

  const [lowest, highest] = z ? extent(z) : [0, 0];
  const relief = highest - lowest;
  const exaggeration = relief > 0 ? Math.min((RELIEF_OF_RADIUS * reach) / relief, MAX_EXAGGERATION) : 0;

  // The stretches that went back over ground already walked (retraces). A long one is lifted
  // above the way out (liftsOf). A short one keeps its two ends and leaves out everything
  // between, and the line runs on from its first point to the way out where the walk turned back
  // along it, and picks up from the way out where the walk left it into its last: points of the
  // line's own (joinFrom, joinTo), so it never breaks where the walk didn't.
  const { lift, short } = liftsOf(x, y, z, along);
  const skip = new Uint8Array(x.length);
  const joinFrom = new Int32Array(x.length).fill(-1);
  const joinTo = new Int32Array(x.length).fill(-1);
  for (const [first, last, from, to] of short) {
    skip.fill(1, first + 1, last);
    joinFrom[first] = from;
    joinTo[last] = to;
  }

  const e: number[] = [];
  const n: number[] = [];
  const u: number[] = [];
  const starts: number[] = [];
  const lifted: number[] = [];
  const pointBeats: number[] = [];
  // the trail's own height at each point, in metres, for its labels: the lift is only drawn
  const metres: number[] = [];
  const at = (i: number) => [
    (x[i]! - cx) / radius,
    (y[i]! - cy) / radius,
    (exaggeration && z ? (z[i]! * exaggeration) / radius : 0) + lift[i]!,
  ];
  const push = (i: number, start: boolean, [pe, pn, pu] = at(i)) => {
    e.push(pe!);
    n.push(pn!);
    u.push(pu!);
    starts.push(start ? 1 : 0);
    lifted.push(lift[i]! > 0 ? 1 : 0);
    if (beats) pointBeats.push(beats[i]!);
    if (z) metres.push(z[i]!);
  };
  const lastIndex = x.length - 1;
  for (let i = 0; i < x.length; i++) {
    if (skip[i]) continue;
    const point = at(i);
    const k = e.length - 1;
    // a stretch's ends are kept however close they sit to the point before
    const end = i === lastIndex || joinFrom[i]! >= 0 || joinTo[i]! >= 0;
    if (k >= 0 && !end && Math.hypot(point[0]! - e[k]!, point[1]! - n[k]!, point[2]! - u[k]!) < THIN_OF_RADIUS) continue;
    if (joinTo[i]! >= 0) push(joinTo[i]!, true);
    // the line's first point is the track's, which is never a way back's last (joinTo)
    push(i, k < 0, point);
    if (joinFrom[i]! >= 0) push(joinFrom[i]!, false);
  }
  // Heights about the line's own middle, the lift included, so the turn sits centred on it.
  const [low, high] = extent(u);
  for (let i = 0; i < u.length; i++) u[i] = u[i]! - (low + high) / 2;
  const line = { e: Float64Array.from(e), n: Float64Array.from(n), u: Float64Array.from(u), starts: Uint8Array.from(starts) };
  const back = Uint8Array.from(lifted);
  const timeline = spinTimeline(line, back);
  const marksIn = (unit: HeightUnit) => heightMarks(metres, line.e, line.n, timeline.along, back, unit);
  const marks = exaggeration ? { ft: marksIn("ft"), m: marksIn("m") } : null;
  return {
    ...line,
    halfHeight: (high - low) / 2,
    exaggeration,
    ...timeline,
    ...heatOf(pointBeats),
    ...(marks?.ft.length ? { marks } : {}),
  };
}

/**
 * How far above its height each of the thinned track's points is drawn (lift, in units of the
 * radius), and the ways back too short to lift (short), from the track's retraces.
 * A way back of LIFT_LEAST_SHARE of the walk or more is drawn LIFT_OF_RADIUS up, easing up
 * from where it peels off the way out and back down to where it rejoins it (LIFT_EASE_M), so it
 * runs as a second strand over the first and lands back on the line where the walk does.
 * Ground walked again after that (out, back and out once more, a third lap, a trunk to two tops)
 * is a way back over what was just lifted, found and lifted the same way, or the third strand
 * would lie on the second.
 */
function liftsOf(x: readonly number[], y: readonly number[], z: readonly number[] | null, along: Float64Array) {
  const walk = along[along.length - 1]!;
  const lift = new Float64Array(along.length);
  /** how many times each point has been lifted */
  const times = new Uint8Array(along.length);
  const short: ReturnType<typeof retraces> = [];
  for (let n = 0; n < LIFTS_MOST; n++) {
    for (const way of retraces(x, y, z, along, (i) => times[i] === n)) {
      const [first, last] = way;
      const length = along[last]! - along[first]!;
      if (length < LIFT_LEAST_SHARE * walk) {
        // one over a strand already lifted stays on it
        if (n === 0) short.push(way);
        continue;
      }
      const ramp = Math.min(LIFT_EASE_M, length / 3);
      for (let i = first; i <= last; i++) {
        const [from, to] = [along[i]! - along[first]!, along[last]! - along[i]!];
        lift[i]! += LIFT_OF_RADIUS * smoothstep(share(from, 0, ramp)) * smoothstep(share(to, 0, ramp));
        times[i] = n + 1;
      }
    }
  }
  return { lift, short };
}

/**
 * The heart rate at each of the thinned track's points (`kept`, into `points`): the mean of the
 * readings it stands for (itself and the points thinned away before it), then averaged with
 * those within SMOOTH_HR_M along the track. NaN where there's none near; null for a track with
 * no heart rate at all.
 */
function heartRates(points: readonly TrackPoint[], kept: readonly number[], along: Float64Array): number[] | null {
  if (!points.some((p) => p.hr != null)) return null;
  const means = kept.map((at, k) => {
    let sum = 0;
    let count = 0;
    for (let i = k ? kept[k - 1]! + 1 : 0; i <= at; i++) {
      const hr = points[i]!.hr;
      if (hr == null) continue;
      sum += hr;
      count++;
    }
    return count ? sum / count : Number.NaN;
  });
  return smoothAlong(along, means, SMOOTH_HR_M);
}

/** The line's heat and what its ends mean (SpinModel's heat and heartRate), from the heart rate
 *  at each of its points: nothing when too little of the line has one. */
function heatOf(beats: readonly number[]): Pick<SpinModel, "heat" | "heartRate"> {
  const known = beats.filter((b) => !Number.isNaN(b)).sort((a, b) => a - b);
  if (!beats.length || known.length < HEART_LEAST_SHARE * beats.length) return {};
  const at = (share: number) => known[Math.min(known.length - 1, Math.floor(share * known.length))]!;
  let low = at(HEART_TAIL);
  let high = at(1 - HEART_TAIL);
  if (high - low < HEART_LEAST_SPAN) {
    const middle = (low + high) / 2;
    [low, high] = [middle - HEART_LEAST_SPAN / 2, middle + HEART_LEAST_SPAN / 2];
  }
  const heat = Float32Array.from(beats, (b) => share(b, low, high));
  return { heat, heartRate: { low: Math.round(low), high: Math.round(high) } };
}

/** Each value averaged with those within `reach` metres of it along the track (`along`, how far
 *  along it each point is). A NaN is no reading: left out of every average, and NaN where
 *  there's none in reach. */
function smoothAlong(along: Float64Array, z: readonly number[], reach: number): number[] {
  const out: number[] = [];
  let lo = 0;
  let hi = 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < z.length; i++) {
    for (; hi < z.length && along[hi]! <= along[i]! + reach; hi++) {
      if (Number.isNaN(z[hi])) continue;
      sum += z[hi]!;
      count++;
    }
    for (; along[lo]! < along[i]! - reach; lo++) {
      if (Number.isNaN(z[lo])) continue;
      sum -= z[lo]!;
      count--;
    }
    out.push(count ? sum / count : Number.NaN);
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
/** Let go, how long the stage turns at least before its loop starts again: let go just as its
 *  time ran out, it turns on a while first rather than a new drawing starting the instant the
 *  finger lifts. The turn itself carries on at once (Ryan, 2026-11-28). */
export const GRACE_AFTER_HOLD_MS = 2000;
/** The stage's loop `ms` later: its time into the video's loop, and how much of its grace after
 *  a hold is left. On its own, the time goes on and starts again each loop. Held (by a hand, or
 *  by a throw still settling into its spin), the line goes on drawing itself on, waiting at the
 *  loop's end rather than starting again; let go, it waits there until GRACE_AFTER_HOLD_MS is
 *  over. The turn is the stage's own (RouteSpin, app/utils/spinThrow). */
export function stageAfter(
  s: { clock: number; grace?: number },
  ms: number,
  loopMs: number,
  held: boolean,
): { clock: number; grace: number } {
  const grace = held ? GRACE_AFTER_HOLD_MS : Math.max(0, (s.grace ?? 0) - ms);
  return { clock: grace > 0 ? Math.min(s.clock + ms, loopMs) : (s.clock + ms) % loopMs, grace };
}

/** How long a video of `turns` full turns runs, in milliseconds and in seconds. */
export const videoMs = (turns: number): number => turns * SPIN_PERIOD_MS;
export const videoSeconds = (turns: number): number => videoMs(turns) / 1000;

/** How much of the line is drawn `ms` into a video (or the stage's loop of one): all of it
 *  when it appears whole; drawn on, none at the start and all of it after `drawOnMs` (the
 *  model's, DRAW_ON_MS unless it has a lifted way back), easing
 *  in and out (smoothstep) so the pen sets off and arrives rather than starting and stopping
 *  dead. */
export function drawnAt(reveal: SpinReveal, ms: number, drawOnMs = DRAW_ON_MS): number {
  return reveal === "whole" ? 1 : smoothstep(share(ms, 0, drawOnMs));
}

/** Where a route starts: an eighth of a turn in, so its first frame isn't the flat
 *  north-facing view that every other picture of it already is. The stage opens here, and
 *  the page's link preview is the whole line at this angle. */
export const SPIN_START_ANGLE = Math.PI / 4;

/** Model units to pixels for a turn that stays inside `box`, centred: fixed for the whole
 *  turn, from the line's widest possible extent rather than any one frame's, so the line
 *  never breathes in and out as it turns. */
function spinScale(m: SpinModel, box: { width: number; height: number }, pitch: number): number {
  // seen from below the horizon as tall as from as far above it, and over the top (upside
  // down) as from as far short of it
  const tallest = m.halfHeight * Math.abs(Math.cos(pitch)) + Math.abs(Math.sin(pitch));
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
 *
 * The GPU's drawing projects the same way in its vertex shader (spinGl); this is the CPU's
 * twin, for the link preview's still (scripts/spinCard.ts).
 */
export function projectSpin(m: SpinModel, angle: number, pitch: number): Float64Array {
  const xy = new Float64Array(m.e.length * 2);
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

/** The canvas a frame is drawn on, in device pixels, and where the turn sits on it. */
export interface SpinFrame {
  width: number;
  height: number;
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
  /** The camera's angle above the horizon, in radians: negative below it, and past a right
   *  angle over the top, where the line is seen upside down. The line's own (pitchFor) unless
   *  said. The stage says it while a hand has the camera tilted, and the turn
   *  is sized to stay inside the box from there: seen from farther above or below it stands
   *  taller on screen, so it is drawn smaller. */
  pitch?: number;
}

/** The heart rate's ramp on this ground ("#rrggbb", as the page's colours are), coolest first:
 *  HEART_RAMPS' stops for a light ground or a dark one, which the GPU blends through, in the
 *  colour space it draws in (spinGl's colorSpace): HEART_RAMPS_P3's on a P3 canvas. */
export function heartStops(ground: string, space: PredefinedColorSpace = "srgb"): Rgb[] {
  return (space === "display-p3" ? HEART_RAMPS_P3 : HEART_RAMPS)[schemeOn(rgbOf(ground))].map(rgbOf);
}

/** Where a frame puts the line, for the GPU to draw it there (spinGl's GlView, less the turn
 *  and how much is drawn): the canvas, device pixels to the route's radius, where its middle
 *  falls, the camera's height and the line's width. */
export function spinView(
  m: SpinModel,
  { width, height, minLine = 1, fit, middleY = height / 2, pitch = pitchFor(m) }: SpinFrame,
): Omit<GlView, "angle" | "drawn"> {
  const box = fit ?? { width: width * (width > height ? FILL_ACROSS_WIDE : FILL_ACROSS_NARROW), height: height * FILL_DOWN };
  return {
    width,
    height,
    scale: spinScale(m, box, pitch),
    cx: width / 2,
    cy: middleY,
    pitch,
    lineWidth: Math.max(minLine, Math.min(width, height) * LINE_OF_SHORT_SIDE),
  };
}
