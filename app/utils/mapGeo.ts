// The little geometry the trip map does itself: boxes round what it frames, where a fit would put
// a point, the circle of a phone's doubt, and a line as its sources take one. MapLibre takes a box
// as [[west, south], [east, north]], longitude first.

import type { Feature, FeatureCollection, LineString, MultiLineString } from "geojson";
import { routePieces } from "~~/shared/polyline";

export type LngLatBox = [[number, number], [number, number]];
type At = { lat: number; lon: number };

/** What a map's source holds: these, or nothing yet. */
export const collection = (features: Feature[] = []): FeatureCollection => ({ type: "FeatureCollection", features });

/**
 * A line for a map's source, with what its layers read off it: one LineString, or a
 * MultiLineString of its pieces where it jumps (shared/routeCodec's PIECES), so nothing is drawn,
 * and no arrow stands, between one piece and the next.
 */
export function lineFeature(
  points: readonly (At & { jump?: true })[],
  properties: Record<string, unknown> = {},
): Feature<LineString | MultiLineString> {
  const lines = routePieces(points)
    .filter((piece) => piece.length > 1)
    .map((piece) => piece.map((p) => [p.lon, p.lat]));
  const geometry: LineString | MultiLineString =
    lines.length === 1 ? { type: "LineString", coordinates: lines[0]! } : { type: "MultiLineString", coordinates: lines };
  return { type: "Feature", properties, geometry };
}

/** the turn of a longitude nearest another's: Portland's -123 is 237 beside Tokyo */
const lonBy = (lon: number, by: number) => lon + 360 * Math.round((by - lon) / 360);

/** The box round some points, or null for none. The short way round the world, so a flight over the
 *  Pacific isn't framed on Europe: past the date line its east edge runs over 180, as MapLibre reads. */
export function boxOf(points: readonly At[]): LngLatBox | null {
  if (!points.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    w = Math.min(w, p.lon);
    e = Math.max(e, p.lon);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  if (e - w > 180) {
    // open the box at the widest stretch of the world with nothing in it
    const lons = points.map((p) => p.lon).sort((a, b) => a - b);
    let gap = 360 - (e - w);
    lons.forEach((lon, i) => {
      const last = lons[i - 1];
      if (last !== undefined && lon - last > gap) [gap, w, e] = [lon - last, lon, last + 360];
    });
  }
  return [
    [w, s],
    [e, n],
  ];
}

/**
 * Two corners to frame a place by, even about its own point, or the point where it's no more
 * than one. The ground a place is said to cover can run far off to one side (Kyushu's takes in
 * the islands down to Taiwan), and framed as it stands put the place itself at the map's edge.
 * So each way it reaches as far as its nearer side, or a quarter of its further one, which is
 * what keeps a town whose point is on its shore from being framed as a street.
 */
export function aroundSpot(at: At & { box?: readonly [number, number, number, number] }): At[] {
  if (!at.box) return [at];
  const [w, s, e, n] = at.box;
  const reach = (a: number, b: number) => Math.max(Math.min(a, b), Math.max(a, b) / 4);
  const [x, y] = [reach(at.lon - w, e - at.lon), reach(at.lat - s, n - at.lat)];
  return [
    { lon: at.lon - x, lat: at.lat - y },
    { lon: at.lon + x, lat: at.lat + y },
  ];
}

/** The box grown by `ratio` of its own size on every side, as "near it" is judged. */
export function padBox([[w, s], [e, n]]: LngLatBox, ratio: number): LngLatBox {
  const dx = (e - w) * ratio;
  const dy = (n - s) * ratio;
  return [
    [w - dx, s - dy],
    [e + dx, n + dy],
  ];
}

export function boxHas([[w, s], [e, n]]: LngLatBox, p: At): boolean {
  const lon = lonBy(p.lon, (w + e) / 2);
  return lon >= w && lon <= e && p.lat >= s && p.lat <= n;
}

/** The box taken out to hold a point too. */
export function boxWith([[w, s], [e, n]]: LngLatBox, p: At): LngLatBox {
  const lon = lonBy(p.lon, (w + e) / 2);
  return [
    [Math.min(w, lon), Math.min(s, p.lat)],
    [Math.max(e, lon), Math.max(n, p.lat)],
  ];
}

/**
 * Where `p` lands on a map `size` big whose camera stands over `at` at `zoom`, turned to `bearing`,
 * as MapLibre projects it (Web Mercator, 512px a tile at zoom 0, turned about the middle), worked
 * out without moving the map: where a fit would put a pin, before it is made.
 */
export function screenAt(cam: { at: At; zoom: number; bearing: number }, p: At, size: { w: number; h: number }): { x: number; y: number } {
  const world = 512 * 2 ** cam.zoom;
  const dx = (mercX(lonBy(p.lon, cam.at.lon)) - mercX(cam.at.lon)) * world;
  const dy = (mercY(p.lat) - mercY(cam.at.lat)) * world;
  const b = (-cam.bearing * Math.PI) / 180;
  return { x: size.w / 2 + dx * Math.cos(b) - dy * Math.sin(b), y: size.h / 2 + dx * Math.sin(b) + dy * Math.cos(b) };
}
/** Web Mercator, as a fraction of the world: 0..1 across and down */
export const mercX = (lon: number) => (lon + 180) / 360;
export const mercY = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);

/** Metres in a degree of latitude, near enough everywhere for drawing a circle. */
const M_PER_DEG = 111_320;

/**
 * A circle `radiusM` round a point, as a closed ring of [lon, lat]: the phone's circle of doubt,
 * drawn on the map, so it grows and shrinks with the zoom as the ground does. A degree of
 * longitude shortens toward the poles, so the ring is wider in degrees than it is tall.
 */
export function circleRing(at: At, radiusM: number, steps = 64): [number, number][] {
  const dLat = radiusM / M_PER_DEG;
  const dLon = radiusM / (M_PER_DEG * Math.max(Math.cos((at.lat * Math.PI) / 180), 1e-6));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    ring.push([at.lon + dLon * Math.cos(t), at.lat + dLat * Math.sin(t)]);
  }
  return ring;
}
