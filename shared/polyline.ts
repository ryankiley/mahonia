// The route's shape as coordinates — the app's first stored geography.
//
// Everything else about a route is a scalar: a length, a climb, 240 elevation samples with
// no position in them. This is different in kind, and the difference matters: a recorded
// GPX starts where the person parked, which is frequently where they live. So the encoding
// is bounded hard, validated like a hostile input, and kept off every read path that isn't
// the owner's (see rowToSnapshot).
//
// Google's encoded-polyline format, precision 5 (~1.1 m). Standard, decoded by everything,
// and roughly four characters per point on a simplified track. Precision 4 would save ~15%
// and introduce visible jitter on switchbacks; the savings belong in simplification
// instead, which is where they actually are.

/** ~1.1 m. The published default for this format, and finer than any hiking use needs. */
const PRECISION = 1e5;

/**
 * A point budget, not a length budget. 512 points across a 64 km route is one every 125 m,
 * which is sub-pixel when the whole route is on screen — and coarsens honestly as you zoom,
 * the same trade `trailProfile` already makes.
 */
export const MAX_ROUTE_POINTS = 512;

/**
 * A character bound as well, and it is NOT the same guard.
 *
 * A string cap alone does not bound the point count: 8192 characters of single-character
 * deltas decode to roughly 4,000 points. Both limits are checked, because either one alone
 * is a hole. (This is the lesson MAX_PROFILE_LEN only half-learned.)
 */
export const MAX_GEOMETRY_LEN = 8192;

export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * How close a route's two ends have to be before it's the same place twice.
 *
 * 50 m is deliberately generous. A loop is walked, not computed: the track restarts at
 * whichever bit of the car park the GPS reacquired in, and a there-and-back doubles the
 * last hundred metres of trail without meaning to. Both should read as "you finish where
 * you started". A tighter threshold calls a genuine loop a point-to-point and stacks two
 * markers a few metres apart, which reads as a rendering fault rather than a fact.
 *
 * The cost of being wrong the other way is one deletable pin, so this errs loose.
 */
export const LOOP_CLOSE_M = 50;

/**
 * A point as a person would paste it somewhere else: "45.3712, -121.7093".
 *
 * FIVE DECIMALS, which is about a metre — the same resolution the stored polyline has, so
 * this can't imply a precision the geometry doesn't carry. Six would be a centimetre and a
 * lie; four would be eleven metres and would move a spring off its own bank.
 *
 * Plain decimal degrees and a comma, because that is what every other tool takes: paste it
 * into a phone's maps app, a GPS, a search box. Degrees-minutes-seconds looks more like
 * navigation and is more work to use.
 */
export function formatLatLon(p: LatLon): string {
  return `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
}

/** Whether the route ends where it began — so a loop gets ONE end marker, not two on top
 *  of each other. */
export function isLoop(points: readonly LatLon[]): boolean {
  if (points.length < 3) return false;
  return approxM(points[0]!, points[points.length - 1]!) <= LOOP_CLOSE_M;
}

function encodeSigned(value: number, out: string[]): void {
  let v = value < 0 ? ~(value << 1) : value << 1;
  while (v >= 0x20) {
    out.push(String.fromCharCode((0x20 | (v & 0x1f)) + 63));
    v >>= 5;
  }
  out.push(String.fromCharCode(v + 63));
}

/** Points → the stored string. Deltas, so a route's own length barely matters to the size. */
export function encodePolyline(points: readonly LatLon[]): string {
  const out: string[] = [];
  let lastLat = 0;
  let lastLon = 0;
  for (const p of points) {
    const lat = Math.round(p.lat * PRECISION);
    const lon = Math.round(p.lon * PRECISION);
    encodeSigned(lat - lastLat, out);
    encodeSigned(lon - lastLon, out);
    lastLat = lat;
    lastLon = lon;
  }
  return out.join("");
}

/**
 * The stored string → points, or `[]` for anything that isn't one.
 *
 * Refuses rather than repairs. A malformed run of characters is not a route with a bad
 * point in it; it is not a route, and drawing a line through a salvaged fragment of one
 * would put a confident shape on screen that nothing produced.
 */
export function decodePolyline(raw: string): LatLon[] {
  const out: LatLon[] = [];
  let i = 0;
  /** The next signed delta, or null when the string can't supply one. */
  const delta = (): number | null => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (i >= raw.length) return null; // truncated mid-value
      byte = raw.charCodeAt(i++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (shift > 35) return null; // a value no coordinate delta can need
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  let lat = 0;
  let lon = 0;
  while (i < raw.length) {
    const dLat = delta();
    const dLon = dLat == null ? null : delta();
    if (dLat == null || dLon == null) return [];
    lat += dLat;
    lon += dLon;
    out.push({ lat: lat / PRECISION, lon: lon / PRECISION });
  }
  return out;
}

/**
 * The single gate every write path runs a route through — the same posture parseProfile
 * takes with elevations, and for the same reason: this value reaches the DB from a GPX
 * read in a browser, from a JSON backup somebody hand-edited, and from a `setMeta` op a
 * hostile client can post directly.
 *
 * Out-of-range coordinates are REFUSED, never clamped. Clamping a bad latitude to 0 puts a
 * pin in the Gulf of Guinea and draws a line to it — junk rendered as terrain is worse
 * than nothing rendered at all.
 *
 * Returns the CANONICAL re-encoding rather than the input, so a hand-edited value can
 * never round-trip back out in a shape this codec didn't produce.
 */
export function normalizeRouteGeometry(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > MAX_GEOMETRY_LEN) return undefined;
  const points = decodePolyline(raw);
  if (points.length < 2 || points.length > MAX_ROUTE_POINTS) return undefined;
  for (const p of points) if (!validLatLon(p.lat, p.lon)) return undefined;
  return encodePolyline(points);
}

/** Metres in one degree of latitude. The two measurements below both scale by it, and
 *  they have to agree or a perpendicular distance stops matching the length it's judged
 *  against. */
const M_PER_DEG = 111_320;

/** Metres between two points — the flat-earth approximation, which is exact enough at the
 *  scale a simplification tolerance cares about and far cheaper than haversine per candidate. */
function approxM(a: LatLon, b: LatLon): number {
  const dx = (b.lon - a.lon) * M_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dy = (b.lat - a.lat) * M_PER_DEG;
  return Math.hypot(dx, dy);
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
 */
function simplify(points: readonly LatLon[], toleranceM: number): LatLon[] {
  if (points.length < 3) return [...points];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = 0;
    let at = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = perpM(points[i]!, points[lo]!, points[hi]!).distM;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at !== -1 && worst > toleranceM) {
      keep[at] = 1;
      stack.push([lo, at], [at, hi]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/**
 * A track's points → the stored geometry, simplified until it fits the budget.
 *
 * The tolerance doubles until the point count is under the cap. That always ends: a
 * tolerance wider than the track itself keeps only its two ends, so even a route whose
 * every point is a genuine corner fits after enough doublings.
 *
 * It STARTS TIGHT and loosens, rather than starting at a value that always fits. Measured
 * against the real Timberline export (3,522 points), 15 m produced 339 points — two-thirds
 * of the budget, with 31 m of worst-case deviation. There is no prize for coming in under
 * the cap: the budget exists to be spent on fidelity, and the loosening loop below is what
 * protects the bound. 6 m is finer than a consumer GPS fix, so the first pass costs nothing
 * a phone could have known.
 */
export function routeGeometryFromPoints(points: readonly LatLon[]): string | undefined {
  if (points.length < 2) return undefined;
  let tolerance = 6;
  let simplified = simplify(points, tolerance);
  while (simplified.length > MAX_ROUTE_POINTS) {
    tolerance *= 2;
    simplified = simplify(points, tolerance);
  }
  return normalizeRouteGeometry(encodePolyline(simplified));
}

/** Cumulative metres along the route at each point — the spine `alongM` is measured on. */
export function cumulativeM(points: readonly LatLon[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + approxM(points[i - 1]!, points[i]!));
  return out;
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
type Cum = readonly number[];

/**
 * A distance along the route → the point there, interpolated between samples.
 *
 * This is what lets a waypoint store a single number instead of a coordinate: its position
 * is derived, so the only geography in the database is the route itself.
 */
export function pointAlong(points: readonly LatLon[], alongM: number, cum?: Cum): LatLon | null {
  if (points.length < 2) return points[0] ?? null;
  cum ??= cumulativeM(points);
  const total = cum[cum.length - 1]!;
  if (!(total > 0)) return points[0]!;
  const target = Math.max(0, Math.min(total, alongM));
  const { i, f } = segmentAt(cum, target);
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
 */
export function sliceAlong(points: readonly LatLon[], fromM: number, toM: number, cum?: Cum): LatLon[] {
  if (points.length < 2 || !(toM > fromM)) return [];
  cum ??= cumulativeM(points);
  const total = cum[cum.length - 1]!;
  const lo = Math.max(0, Math.min(total, fromM));
  const hi = Math.max(0, Math.min(total, toM));
  if (!(hi > lo)) return [];
  const head = pointAlong(points, lo, cum);
  const tail = pointAlong(points, hi, cum);
  if (!head || !tail) return [];
  // the stored points strictly inside the span; the ends are interpolated, not snapped
  const inner = points.filter((_, i) => cum[i]! > lo && cum[i]! < hi);
  return [head, ...inner, tail];
}

/** The nearest point ON the route to a coordinate, as a distance along it. Placement uses
 *  this so a pin can only ever sit on the line. */
export function nearestAlongM(points: readonly LatLon[], at: LatLon, cum?: Cum): number {
  if (points.length < 2) return 0;
  cum ??= cumulativeM(points);
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const { distM, t } = perpM(at, points[i]!, points[i + 1]!);
    if (distM < bestD) {
      bestD = distM;
      // `t` is perpM's OWN projection, reused rather than re-derived — see the note there
      // for what re-deriving it from the distance a→at cost. The segment's length comes
      // off `cum`, which is built from the same approxM, so the two can't disagree.
      best = cum[i]! + (cum[i + 1]! - cum[i]!) * t;
    }
  }
  return Math.round(best);
}

/** How much nearer a later pass of the route has to be to win over an earlier one. */
const SAME_PASS_M = 150;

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
 */
export function snapAlong(
  points: readonly LatLon[],
  at: LatLon,
  cum?: Cum,
  afterM = 0,
): { alongM: number; offM: number } | null {
  if (points.length < 2) return null;
  cum ??= cumulativeM(points);
  const seg: { alongM: number; distM: number }[] = [];
  let nearest = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    if (cum[i + 1]! <= afterM) {
      seg.push({ alongM: -1, distM: Infinity });
      continue;
    }
    const { distM, t } = perpM(at, points[i]!, points[i + 1]!);
    seg.push({ alongM: Math.max(afterM, cum[i]! + (cum[i + 1]! - cum[i]!) * t), distM });
    nearest = Math.min(nearest, distM);
  }
  if (!Number.isFinite(nearest)) return null;
  // the first run of segments that come within reach of the nearest, and its nearest
  let best: { alongM: number; distM: number } | null = null;
  for (const s of seg) {
    if (s.distM <= nearest + SAME_PASS_M) {
      if (!best || s.distM < best.distM) best = s;
    } else if (best) break;
  }
  return { alongM: Math.round(best!.alongM), offM: Math.round(best!.distM) };
}

/** Coordinates outside the Earth are malformed input, not an unusual route. The route
 *  normaliser, the GPX reader and the FIT reader all refuse them by this one test. */
export function validLatLon(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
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
