// The route's stored form: the codec, its bounds, and the length along it — what the
// reducer needs to take a route in (shared/ops.ts), and so all of the route's geometry
// that rides the editor's first load.
//
// Split out of polyline.ts, as profile.ts was split out of gpx.ts, and for the same
// reason: the reducer imported four functions from polyline.ts and so every visitor
// downloaded the walkers along the route too, which only the trip planner and the map
// run. polyline.ts re-exports all of this, so its importers are unchanged; the reducer
// imports from here. Nothing here may import from polyline.ts.
//
// Everything else about a route is a scalar: a length, a climb, 240 elevation samples with
// no position in them. This is different in kind, and the difference matters: a recorded
// GPX starts where the person parked, which is frequently where they live. So the encoding
// is bounded hard, validated like a hostile input, and kept off every read path that isn't
// the owner's (see rowToSnapshot).
//
// Google's encoded-polyline format, at precision 6 (~0.1 m), as OSRM and Valhalla write it.
// It was precision 5 (~1.1 m), the format's published default, until routes came to follow
// the map's own trails (Ryan, 2026-12-08, looking at Brévent's switchbacks at the closest zoom:
// "can we get more exact on following the trail? this looks close but simplified / off").
// At 5 the stored line sat a median 0.37 m and up to 1.1 m off the trail it was matched to,
// two or three pixels at zoom 17, the trail's dashes showing beside it; at 6, 0.05 m and 0.56.
// It costs about half again in characters. No route stored at 5 was kept.

/** ~0.1 m: finer than the map's own tiles (about 0.4 m), so the line is the trail's. */
const PRECISION = 1e6;

import { isLatLon } from "./coord";

/**
 * The route's bound, in characters: what it weighs on the wire, where it rides every load and
 * every autosave's echo (the list is written without an account, so it is bounded like a
 * hostile input). It is not a fidelity budget. A line is stored with every point that bends
 * it (routeGeometryFromPoints: 0.25 m), and loosened only past this.
 *
 * Measured on the whole Tour du Mont Blanc snapped to the map's trails: 45.3 KB, 12,101 points,
 * a median 0.05 m off the matched line. So a multi-day route sits on the map's own trail line
 * at every zoom, and only a thru-hike is loosened. It was 8,192 characters and 512 points,
 * which held the TMB 48 m off its trail.
 */
export const MAX_GEOMETRY_LEN = 65_536;

/**
 * A hike's own route (a Route, one of up to MAX_ROUTES on a list): a day's walk, so a quarter
 * of the list's, some 60 km of trail at full fidelity. Twenty of them stay inside a request.
 */
export const MAX_HIKE_GEOMETRY_LEN = 16_384;

/**
 * The points a line may decode to: half its characters, since a point takes two at the least
 * (a zero delta each way). A guard on the decoder's work, which the length bound already
 * implies; the length is what's spent.
 */
export const MAX_ROUTE_POINTS = MAX_GEOMETRY_LEN / 2;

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
export function decodePolyline(raw: string, precision = PRECISION): LatLon[] {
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
    out.push({ lat: lat / precision, lon: lon / precision });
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
export function normalizeRouteGeometry(raw: unknown, maxLen = MAX_GEOMETRY_LEN): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > maxLen) return undefined;
  const points = decodePolyline(raw);
  if (points.length < 2 || points.length > maxLen / 2) return undefined;
  for (const p of points) if (!validLatLon(p.lat, p.lon)) return undefined;
  return encodePolyline(points);
}

/** Metres in one degree of latitude. The two measurements below both scale by it, and
 *  they have to agree or a perpendicular distance stops matching the length it's judged
 *  against. */
export const M_PER_DEG = 111_320;

const EARTH_R_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in metres: a track's length as the file
 *  reader measures it, and how far a phone is from a route on another continent, where
 *  approxM's flat earth is off by a sixth. */
export function haversineM(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Metres between two points — the flat-earth approximation, which is exact enough at the
 *  scale a simplification tolerance cares about and far cheaper than haversine per candidate. */
export function approxM(a: LatLon, b: LatLon): number {
  const dx = (b.lon - a.lon) * M_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dy = (b.lat - a.lat) * M_PER_DEG;
  return Math.hypot(dx, dy);
}


/** Cumulative metres along the route at each point — the spine `alongM` is measured on. */
export function cumulativeM(points: readonly LatLon[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + approxM(points[i - 1]!, points[i]!));
  return out;
}

/** Coordinates outside the Earth are malformed input, not an unusual route. The route
 *  normaliser, the GPX reader and the FIT reader all refuse them by the test a place's
 *  coordinate is held to (shared/coord isLatLon). */
export const validLatLon: (lat: number, lon: number) => boolean = isLatLon;
