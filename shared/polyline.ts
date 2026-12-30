// The route's shape as coordinates — the app's first stored geography — and the walks
// along it: a point at a distance, a stretch, the nearest place on it, a day's ends.
//
// The stored form itself (the encoded polyline, its bounds, the length along it) lives in
// routeCodec.ts, which the reducer imports alone so that only it rides the editor's first
// load; this file re-exports it, so a route's geometry is still imported from here.

import { approxM, cumulativeM, encodePolyline, type LatLon, M_PER_DEG, MAX_GEOMETRY_LEN, normalizeRouteGeometry, pieceStarts } from "./routeCodec";

export {
  cumulativeM,
  decodePolyline,
  encodePolyline,
  haversineM,
  isLoop,
  type LatLon,
  LOOP_CLOSE_M,
  MAX_GEOMETRY_LEN,
  MAX_HIKE_GEOMETRY_LEN,
  MAX_ROUTE_PIECES,
  MAX_ROUTE_POINTS,
  normalizeRouteGeometry,
  pieceStarts,
  validLatLon,
} from "./routeCodec";

// ---- a route in pieces (routeCodec's PIECES) ----

/** `from` to `to`, parted at each of `cuts` (in order, between the two): its stretches, end to
 *  end. For whatever is read piece by piece: points, samples or metres. */
export function cutAt(from: number, cuts: readonly number[], to: number): [from: number, to: number][] {
  const edges = [from, ...cuts, to];
  return edges.slice(1).map((edge, k) => [edges[k]!, edge]);
}

/** The route's pieces, each its own points in order, whatever else a point carries (a file's
 *  heights) kept and the `jump` left off. */
export function routePieces<T extends LatLon>(points: readonly T[]): Omit<T, "jump">[][] {
  if (!points.length) return [];
  return cutAt(0, pieceStarts(points), points.length).map(([a, b]) => {
    const { jump: _jump, ...first } = points[a]!;
    return [first, ...points.slice(a + 1, b)];
  });
}

/** Pieces, as routePieces gives them → one route's points, the first point of every piece after
 *  the first marked as a jump. A piece of fewer than two points is no line, and is left out. */
export function joinPieces<T extends LatLon>(pieces: readonly (readonly T[])[]): T[] {
  return pieces
    .filter((piece) => piece.length > 1)
    .flatMap((piece, k) => (k ? [{ ...piece[0]!, jump: true as const }, ...piece.slice(1)] : piece));
}

/** Where along the route each piece after the first starts, in the line's metres: the places
 *  the line breaks. Empty on a route of one piece. */
export const jumpsAlongM = (points: readonly LatLon[], cum: Cum = cumulativeM(points)): number[] => pieceStarts(points).map((i) => cum[i]!);

/** Which piece a distance is on, by index, `jumpsM` being where the route breaks. At a break,
 *  the one that ends there (pointAlong). */
export const pieceAt = (jumpsM: readonly number[], alongM: number): number => jumpsM.filter((j) => alongM > j).length;

/**
 * How far into its own piece a distance along the route is: what's read out where the route
 * breaks, since each piece is a walk of its own and a sum across the drive between two is a
 * distance nobody walks. On a route of one piece, the distance as it is. A day's `end` at a
 * break, to the metre its range is rounded to, is the end of the piece before it.
 */
export function intoPiece(jumpsM: readonly number[], alongM: number, at?: "end"): number {
  const slack = at === "end" ? -1 : 0;
  return Math.max(0, alongM - (jumpsM[pieceAt(jumpsM, alongM + slack) - 1] ?? 0));
}

/**
 * A distance along the route as a whole metre, still on its own piece (by index, `jumpsM`
 * being where the route breaks).
 *
 * Where the route jumps, one distance is the end of one piece and the start of the next
 * (pointAlong), and rounding to it, or past it, moved a tap at the second area's trailhead to
 * the first area's finish. So a place at a piece's start is its first whole metre, and one at
 * its end the last before the jump.
 */
export function metreOn(piece: number, jumpsM: readonly number[], alongM: number): number {
  const m = Math.round(alongM);
  const [from, to] = [jumpsM[piece - 1], jumpsM[piece]];
  if (from != null && m <= from) return Math.floor(from) + 1;
  return to != null && m > to ? Math.floor(to) : m;
}

/**
 * Perpendicular distance from `p` to the segment `a`–`b`, in metres — AND `t`, the clamped
 * fraction along that segment where the foot of the perpendicular lands.
 *
 * Both fall out of the same dot product, so both are returned rather than left for a caller
 * to re-derive. That is not tidiness. nearestAlongM used to work the along-segment position
 * out separately, from the straight-line distance a→p, which is the HYPOTENUSE of this
 * projection and the offset — so every point that wasn't already on the line was pushed
 * forward along the route by up to its own distance from it, and never back. A tap 60 m
 * wide of the route recorded a pin up to 60 m further along than the ground you tapped.
 */
function perpM(p: LatLon, a: LatLon, b: LatLon): { distM: number; t: number } {
  const ab = approxM(a, b);
  if (ab === 0) return { distM: approxM(p, a), t: 0 };
  const k = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180)) * M_PER_DEG;
  const ax = a.lon * k;
  const ay = a.lat * M_PER_DEG;
  const bx = b.lon * k;
  const by = b.lat * M_PER_DEG;
  const px = p.lon * k;
  const py = p.lat * M_PER_DEG;
  const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / (ab * ab)));
  return { distM: Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay))), t };
}

/**
 * Douglas–Peucker, iterative rather than recursive so a 3,500-point track can't blow the
 * stack.
 *
 * DP and not the even-by-distance resampling the elevation profile uses, and the reason is
 * real: even sampling spends its budget uniformly, so it under-samples exactly the corners
 * that make a route recognisable and over-samples the straights. DP keeps the corners.
 *
 * What it answers is each point's WEIGHT: the widest tolerance that still keeps it. A point
 * is kept at a tolerance when it is the farthest from its stretch's chord, by more than the
 * tolerance, and so was every split above it; so its weight is the least of those distances
 * down to it, and the points kept at any tolerance are the ones weighing more. One pass
 * answers every tolerance, where finding the one that fits used to be a pass each. A
 * stretch whose farthest point is within `floor` is not split further (nobody asks for a
 * tolerance under it), and its points weigh nothing.
 *
 * A route in pieces is thinned piece by piece, so every piece keeps both its ends (they
 * weigh Infinity) and no piece is bent toward another.
 *
 * AND IT HAS A BUDGET, because its worst case is the square of the points: a line whose
 * every split peels off one point, which no trail is and a file written to be one can be
 * (a megabyte of zigzag held the server for a minute). The scans are counted, and past
 * what a real track of this many points takes several times over, the stretches still
 * open are halved instead of scanned, each half weighing half its parent: the rest of the
 * line is kept evenly, which is all an even budget of work can say about it.
 */
function keepWeights(points: readonly LatLon[], floor: number): Float64Array {
  const weight = new Float64Array(points.length);
  const stack = cutAt(0, pieceStarts(points), points.length).map(([a, b]): [number, number, number] => [a, b - 1, Infinity]);
  for (const [lo, hi] of stack) weight[lo] = weight[hi] = Infinity;
  const budget = SCANS_PER_POINT * points.length + 500_000;
  let scanned = 0;
  while (stack.length) {
    const [lo, hi, cap] = stack.pop()!;
    if (hi - lo < 2) continue;
    let worst = 0;
    let at = -1;
    if (scanned > budget) {
      // every stretch here was split from a scanned one, so its cap is a distance
      at = (lo + hi) >> 1;
      worst = cap / 2;
    } else {
      scanned += hi - lo - 1;
      for (let i = lo + 1; i < hi; i++) {
        const d = perpM(points[i]!, points[lo]!, points[hi]!).distM;
        if (d > worst) {
          worst = d;
          at = i;
        }
      }
    }
    if (at !== -1 && worst > floor) {
      const here = Math.min(cap, worst);
      weight[at] = here;
      stack.push([lo, at, here], [at, hi, here]);
    }
  }
  return weight;
}
/** A recorded track's splits run a few dozen deep, each level a scan of every point; fifty
 *  thousand points of one measured 25 scans a point. */
const SCANS_PER_POINT = 150;

/** Which of the points Douglas–Peucker keeps at this tolerance, as a mask (keepWeights). */
function keepMask(points: readonly LatLon[], toleranceM: number): Uint8Array {
  return Uint8Array.from(keepWeights(points, toleranceM), (w) => (w > toleranceM ? 1 : 0));
}

/** The most points a line is simplified from. A file of more (ten megabytes of track is a
 *  third of a million) is first thinned evenly to this, every piece keeping its ends: the
 *  stored line holds a fraction of it either way (MAX_GEOMETRY_LEN), and what is given up is
 *  a corner cut by less than the gap between two fixes. */
const SIMPLIFY_MAX = 30_000;

/** The points a long line is simplified from, by index (SIMPLIFY_MAX), or null for a line
 *  short enough to be simplified whole. */
function thinnedForSimplify(points: readonly LatLon[]): number[] | null {
  if (points.length <= SIMPLIFY_MAX) return null;
  const step = Math.ceil(points.length / SIMPLIFY_MAX);
  const out: number[] = [];
  for (const [a, b] of cutAt(0, pieceStarts(points), points.length)) {
    for (let i = a; i < b - 1; i += step) out.push(i);
    out.push(b - 1);
  }
  return out;
}

/** The finest a line is stored at: only the points that don't bend it are dropped, the ones
 *  every 10 m along a trail's straight stretches (shared/trails/network's DENSIFY_M). Under
 *  the map's own tiles' precision (about 0.4 m), so a line read off the map's trails lies on
 *  the line the map draws at every zoom. */
export const FINEST_M = 0.25;

/**
 * A track's points → the stored geometry, as fine as the format holds and loosened only past
 * its bound.
 *
 * The tolerance STARTS AT THE ENCODING'S PRECISION and grows by half until the line fits
 * `maxLen` characters. That always ends: a tolerance wider than the track itself keeps only
 * its two ends. There is no prize for coming in under the bound: it exists to keep a list's
 * size honest, and everything under it is spent on the line lying where the trail does. A
 * recorded track keeps its wander at this, as the file has it; snapping (shared/trails) is
 * what puts a line on the trail, and then the trail's own shape is what is kept.
 */
export function routeGeometryFromPoints(points: readonly LatLon[], maxLen = MAX_GEOMETRY_LEN): string | undefined {
  // a piece of one point is no line (a track a file held one fix of): left out, not refused
  const line = joinPieces(routePieces(points));
  if (line.length < 2) return undefined;
  return normalizeRouteGeometry(encodePolyline(keptForGeometry(line, undefined, maxLen).map((i) => line[i]!)), maxLen);
}

/**
 * The indices of the points routeGeometryFromPoints keeps, in order: for a caller that has
 * to say where a place along the full line lands on the stored one (shared/routeEdit).
 *
 * `fixed` marks points already stored, an edited route's untouched stretches: those are kept
 * as they are while the line fits, and only the new stretches are thinned, at FINEST_M.
 * Simplifying the whole line again would thin every stretch the edit never touched, a little
 * more with every edit. Past the bound, old and new are loosened alike, so neither is starved
 * for the other.
 */
export function keptForGeometry(all: readonly LatLon[], fixed?: Uint8Array, maxLen = MAX_GEOMETRY_LEN): number[] {
  // a line with nothing fixed is one simplification at every tolerance: thinned first if it
  // is very long, weighed once, and the weights read at each tolerance tried
  const from = fixed ? null : thinnedForSimplify(all);
  const points = from ? from.map((i) => all[i]!) : all;
  const weights = fixed ? null : keepWeights(points, FINEST_M);
  const whole = (t: number) => (weights ? Uint8Array.from(weights, (w) => (w > t ? 1 : 0)) : keepMask(points, t));
  const around = fixed && stretchKeeper(points, fixed);
  const fits = (m: Uint8Array) => encodePolyline(points.filter((_, i) => m[i])).length <= maxLen;
  let t = FINEST_M;
  let keep = around ? around(t, 0) : whole(t);
  while (!fits(keep)) {
    t *= 1.5;
    // past half the earth's girth every stretch is down to its ends: a line cut into more
    // stretches than fit is thinned whole
    keep = around && t < 2e7 ? around(t, t) : whole(t);
  }
  const out: number[] = [];
  keep.forEach((k, i) => k && out.push(from ? from[i]! : i));
  return out;
}

/**
 * The line's stretches weighed apart, once, and what is kept of them at a pair of
 * tolerances: the fixed stretches at `tOld` (0 keeps every point), the others at `tNew`. A
 * stretch's two ends are always kept. Weighed once because the caller tries tolerance after
 * tolerance until the line fits, and a stretch's weights answer all of them (keepWeights).
 */
function stretchKeeper(points: readonly LatLon[], fixed: Uint8Array): (tNew: number, tOld: number) => Uint8Array {
  const n = points.length;
  // an edge is fixed when both its ends are; a stretch is a run of edges of one kind (a
  // stretch across a jump is thinned piece by piece, both the jump's ends kept: keepWeights)
  const edgeFixed = (i: number) => !!fixed[i] && !!fixed[i + 1];
  const stretches: { a: number; b: number; kind: boolean; weights?: Float64Array }[] = [];
  let a = 0;
  while (a < n - 1) {
    const kind = edgeFixed(a);
    let b = a + 1;
    while (b < n - 1 && edgeFixed(b) === kind) b++;
    stretches.push({ a, b, kind });
    a = b;
  }
  return (tNew, tOld) => {
    const out = new Uint8Array(n);
    if (n < 3) return out.fill(1);
    for (const s of stretches) {
      const t = s.kind ? tOld : tNew;
      if (t <= 0) {
        out.fill(1, s.a, s.b + 1);
        continue;
      }
      // no tolerance asked for is under the finest, so nothing under it needs weighing
      s.weights ??= keepWeights(points.slice(s.a, s.b + 1), FINEST_M);
      s.weights.forEach((w, i) => w > t && (out[s.a + i] = 1));
    }
    // and a fixed point with no fixed neighbour, alone between two new ones, kept all the same
    if (tOld <= 0) fixed.forEach((f, i) => f && (out[i] = 1));
    return out;
  };
}

/**
 * The walkers below each take an optional `cum` — cumulativeM(points), computed ONCE by
 * a caller that walks the same route many times — and derive it themselves when it's
 * absent, so a one-off call stays a one-off call.
 *
 * The map resolves every pin, every day boundary, every leg and every pointermove of a
 * drag against the same 512 points, and each of those was re-summing the whole route
 * first: a slice was three passes (its own and two for its ends), a drag step about
 * four. The spine only changes when the geometry does, so a component keeps it as a
 * computed keyed on that and threads it through. Nothing about the answer changes —
 * tests/polyline.test.ts pins that the two paths agree.
 */
export type Cum = readonly number[];

/**
 * A distance along the route → the point there, interpolated between samples.
 *
 * This is what lets a waypoint store a single number instead of a coordinate: its position
 * is derived, so the only geography in the database is the route itself.
 *
 * Where a route in pieces jumps, one distance is two places: the end of one piece and the
 * start of the next (routeCodec's PIECES). The end, unless `after`: a stretch that starts
 * there starts on the next piece.
 */
export function pointAlong(points: readonly LatLon[], alongM: number, cum?: Cum, after = false): LatLon | null {
  if (points.length < 2) return points[0] ?? null;
  cum ??= cumulativeM(points);
  const total = cum[cum.length - 1]!;
  if (!(total > 0)) return points[0]!;
  const target = Math.max(0, Math.min(total, alongM));
  let { i, f } = segmentAt(cum, target);
  // on to the first segment that runs beyond it, so never the zero metres of a jump
  if (after && target < total) while (!(cum[i + 1]! > target)) [i, f] = [i + 1, 0];
  const a = points[i]!;
  const b = points[i + 1]!;
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

/**
 * The stretch of route between two distances, with both ends interpolated.
 *
 * The map draws one line per day, and the days have to MEET: cutting at the nearest stored
 * point instead would leave a gap of up to the sampling interval — around 125 m at the
 * simplification cap, which at whole-route zoom is a visible dropout in the middle of the
 * line. So both ends are exact points, and consecutive legs share their endpoint.
 *
 * Returns fewer than two points for an empty span, which the caller reads as "draw nothing"
 * — a day with no distance typed yet has no stretch to colour.
 *
 * On a route in pieces, a stretch that starts where a piece does starts on it, one that ends
 * where a piece does ends on it, and a stretch across a jump keeps the jump on the point after
 * it, for the drawing to break at (routePieces).
 */
export function sliceAlong(points: readonly LatLon[], fromM: number, toM: number, cum?: Cum): LatLon[] {
  if (points.length < 2 || !(toM > fromM)) return [];
  cum ??= cumulativeM(points);
  const total = cum[cum.length - 1]!;
  // an end within half a metre of a jump is at it: a day's metres come here scaled
  // (lineToTrail), and a rounding error either side of a jump is the other piece
  const jumps = jumpsAlongM(points, cum);
  const onJump = (m: number) => jumps.find((j) => Math.abs(j - m) < 0.5) ?? m;
  const lo = onJump(Math.max(0, Math.min(total, fromM)));
  const hi = onJump(Math.max(0, Math.min(total, toM)));
  if (!(hi > lo)) return [];
  const head = pointAlong(points, lo, cum, true);
  const tail = pointAlong(points, hi, cum);
  if (!head || !tail) return [];
  // the stored points strictly inside the span; the ends are interpolated, not snapped
  const inner = points.filter((_, i) => cum[i]! > lo && cum[i]! < hi);
  return [head, ...inner, tail];
}

/** The nearest point ON the route to a coordinate, as a distance along it. Placement uses
 *  this so a pin can only ever sit on the line, and never on a jump between two pieces,
 *  which is no line. */
export function nearestAlongM(points: readonly LatLon[], at: LatLon, cum?: Cum): number {
  if (points.length < 2) return 0;
  cum ??= cumulativeM(points);
  let best = 0;
  let bestI = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    if (points[i + 1]!.jump) continue;
    const { distM, t } = perpM(at, points[i]!, points[i + 1]!);
    if (distM < bestD) {
      bestD = distM;
      // `t` is perpM's OWN projection, reused rather than re-derived — see the note there
      // for what re-deriving it from the distance a→at cost. The segment's length comes
      // off `cum`, which is built from the same approxM, so the two can't disagree.
      best = cum[i]! + (cum[i + 1]! - cum[i]!) * t;
      bestI = i;
    }
  }
  return roundOnPiece(points, cum, bestI, best);
}

/** A place on edge `i` of the route as a whole metre along it, on that edge's piece (metreOn). */
function roundOnPiece(points: readonly LatLon[], cum: Cum, i: number, alongM: number): number {
  const piece = pieceStarts(points).filter((start) => start <= i).length;
  return metreOn(piece, jumpsAlongM(points, cum), alongM);
}

/** Where each piece of a route runs, in the TRAIL's metres (jumpsOnTrailM): one, for a line whole. */
export const piecesOnTrail = (points: readonly LatLon[], trailM: number) => cutAt(0, jumpsOnTrailM(points, trailM), trailM);

/** How much nearer a later pass of the route has to be to win over an earlier one. */
const SAME_PASS_M = 150;

/**
 * Where a route in pieces breaks (routeCodec's PIECES), in the TRAIL's metres, as the days
 * and the profile are measured (lineToTrail): empty on a route of one piece.
 */
export function jumpsOnTrailM(points: readonly LatLon[], trailM: number | undefined, cum?: Cum): number[] {
  if (!pieceStarts(points).length) return [];
  cum ??= cumulativeM(points);
  const scale = lineToTrail(cum.at(-1) ?? 0, trailM);
  return jumpsAlongM(points, cum).map((m) => m * scale);
}

/**
 * Trail metres per metre of the stored line. A day's distance, the elevation profile and
 * the trail's length are the trail's own metres, measured on the full track; the stored
 * line is that track SIMPLIFIED to fit its budget, so it measures short of them (151.7 km
 * of line for a 165.9 km Tour du Mont Blanc), and a pin's distance along is the line's,
 * since it was placed on it. Whatever crosses between the two scales by this; 1 without
 * a trail length to say otherwise.
 */
export function lineToTrail(lineM: number, trailM: number | undefined): number {
  return lineM > 0 && trailM != null && trailM > 0 ? trailM / lineM : 1;
}

/**
 * Where a place meets the route, at or after `afterM`: the distance along it, and how far
 * off the line the place is. For a day's walk, whose ends are places picked by name
 * rather than taps on the line (TripDay entries' from and to).
 *
 * A route can pass a place twice: a loop starts and finishes in the same village, and an
 * out-and-back passes everything twice. nearestAlongM takes whichever pass happens to be
 * a metre nearer; this takes the FIRST pass that comes within SAME_PASS_M of the nearest,
 * so a loop's first morning starts at its start, and `afterM` (where the walk starts, for
 * where it ends) is what sends the last afternoon to its finish. Within that pass, the
 * nearest point.
 *
 * `untilM` closes the stretch at the other end, for a search inside one day's ground: where
 * a phone says you are, on the day the date or the picked chip says you're walking.
 */
export const snapAlong = (points: readonly LatLon[], at: LatLon, cum?: Cum, afterM = 0, untilM = Infinity): Pass | null =>
  passesAlong(points, at, cum, afterM, untilM)[0] ?? null;

/** where a route passes a place: the distance along it, and how far off the line the place is */
export type Pass = { alongM: number; offM: number };

/** Every time the route passes a place, in order (snapAlong, which is the first): each run of it
 *  that comes within SAME_PASS_M of the nearest, at that run's nearest point. */
export function passesAlong(points: readonly LatLon[], at: LatLon, cum?: Cum, afterM = 0, untilM = Infinity): Pass[] {
  if (points.length < 2) return [];
  cum ??= cumulativeM(points);
  const seg: { alongM: number; distM: number }[] = [];
  let nearest = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    // nothing is walked across a jump, so nothing meets the route there
    if (cum[i + 1]! <= afterM || cum[i]! >= untilM || points[i + 1]!.jump) {
      seg.push({ alongM: -1, distM: Infinity });
      continue;
    }
    const [a, b, length] = [points[i]!, points[i + 1]!, cum[i + 1]! - cum[i]!];
    const perp = perpM(at, a, b);
    const metre = cum[i]! + length * perp.t;
    const alongM = Math.min(untilM, Math.max(afterM, metre));
    // held to the stretch asked for, it's as far off as that point of the segment is
    const f = (alongM - cum[i]!) / length;
    const distM = alongM === metre ? perp.distM : approxM(at, { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f });
    seg.push({ alongM, distM });
    nearest = Math.min(nearest, distM);
  }
  if (!Number.isFinite(nearest)) return [];
  // each run of segments that come within reach of the nearest, by its own nearest. Two long
  // legs either side of a turnaround out of reach are two passes, though nothing comes between
  const reach = nearest + SAME_PASS_M;
  const passes: Pass[] = [];
  let best = -1;
  for (let i = 0; i <= seg.length; i++) {
    const near = i < seg.length && seg[i]!.distM <= reach;
    if (best >= 0 && (!near || approxM(at, points[i]!) > reach)) {
      passes.push({ alongM: roundOnPiece(points, cum, best, seg[best]!.alongM), offM: Math.round(seg[best]!.distM) });
      best = -1;
    }
    if (near && (best < 0 || seg[i]!.distM < seg[best]!.distM)) best = i;
  }
  return passes;
}

/**
 * Where `target` falls along a cumulative-distance array: the segment index `i` (the
 * point lies between cum[i] and cum[i+1]) and the fraction `f` across it, 0 for a
 * zero-length segment. The walk starts at `from` and only moves forward, so a caller
 * sampling in increasing order hands its last `i` back in and the whole pass stays
 * linear — pointAlong and the GPX profile resamplers each carried this loop.
 */
export function segmentAt(cum: ArrayLike<number>, target: number, from = 0): { i: number; f: number } {
  let i = from;
  while (i < cum.length - 2 && cum[i + 1]! < target) i++;
  const span = cum[i + 1]! - cum[i]!;
  return { i, f: span > 0 ? (target - cum[i]!) / span : 0 };
}

/** segmentAt every `stepM` along the array, from its start to short of its end. */
export function stepsAlong(cum: ArrayLike<number>, stepM: number): { i: number; f: number }[] {
  const steps: { i: number; f: number }[] = [];
  const total = cum[cum.length - 1] ?? 0;
  for (let target = 0; target < total; target += stepM) steps.push(segmentAt(cum, target, steps.at(-1)?.i));
  return steps;
}
