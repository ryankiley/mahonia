// Vector tiles built in code for the trail engine's tests: lines laid out in metres, cut into
// z14 tiles the way a tile server cuts them (each tile keeping a 64-unit margin of its
// neighbours' ground, crossing points rounded onto the grid), and encoded as real Mapbox
// Vector Tile bytes, so the tests read them through the same decoder the app does.
import { fromVectorTileJs, type VectorTileFeatureLike } from "@maplibre/vt-pbf";
import { cumulativeM, M_PER_DEG, type LatLon } from "../../shared/routeCodec";
import { EXTENT, fromGlobal, toGlobal, TRAIL_ZOOM } from "../../shared/trails/grid";
import { readTile, type Way } from "../../shared/trails/tiles";
import { buildNetwork } from "../../shared/trails/network";

/** The margin real tiles carry, in tile units. */
const BUFFER = 64;

/** A tile over Chamonix; its north-west corner is the origin the tests lay lines out from. */
export const TILE = (() => {
  const [x, y] = toGlobal({ lat: 45.92, lon: 6.87 });
  return { x: Math.floor(x / EXTENT), y: Math.floor(y / EXTENT) };
})();
const CORNER = fromGlobal(TILE.x * EXTENT, TILE.y * EXTENT);
const COS = Math.cos((CORNER.lat * Math.PI) / 180);

/** A point `east` and `north` metres from the tile's north-west corner: east 0 is the tile's
 *  west edge, north 0 its north edge, and the tile is east of the one and south of the other. */
export function at(east: number, north: number): LatLon {
  return { lat: CORNER.lat + north / M_PER_DEG, lon: CORNER.lon + east / (M_PER_DEG * COS) };
}

/** The other way: a point's metres east and north of the corner. */
export function en(p: LatLon): { e: number; n: number } {
  return { e: (p.lon - CORNER.lon) * M_PER_DEG * COS, n: (p.lat - CORNER.lat) * M_PER_DEG };
}

/** A straight line east from the corner, a point every `step` metres. */
export const east = (toM: number, step = 50): LatLon[] => Array.from({ length: toM / step + 1 }, (_, i) => at(i * step, 0));

/** A line's length in metres, as the app measures it. */
export const lengthM = (pts: readonly LatLon[]) => cumulativeM(pts).at(-1)!;

/** Metres from a point to a line, both as LatLon. */
export function distToLine(p: LatLon, line: readonly LatLon[]): number {
  const q = en(p);
  let best = Infinity;
  for (let k = 1; k < line.length; k++) {
    const a = en(line[k - 1]!);
    const b = en(line[k]!);
    const dx = b.e - a.e;
    const dy = b.n - a.n;
    const t = Math.max(0, Math.min(1, ((q.e - a.e) * dx + (q.n - a.n) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(q.e - a.e - t * dx, q.n - a.n - t * dy));
  }
  return best;
}

export interface TestWay {
  pts: LatLon[];
  cls?: string;
  layer?: number;
  brunnel?: string;
  access?: string;
  foot?: string;
}

/** A line through `points`, with a vertex every `stepM` metres, as OpenStreetMap draws a
 *  trail: many short segments rather than a few long ones. */
export function dense(points: LatLon[], stepM = 20): LatLon[] {
  const out: LatLon[] = [points[0]!];
  for (let k = 1; k < points.length; k++) {
    const a = en(points[k - 1]!);
    const b = en(points[k]!);
    const n = Math.max(1, Math.round(Math.hypot(b.e - a.e, b.n - a.n) / stepM));
    for (let j = 1; j <= n; j++) out.push(at(a.e + ((b.e - a.e) * j) / n, a.n + ((b.n - a.n) * j) / n));
  }
  return out;
}

/** Each segment of a line clipped to a box: the pieces inside it. Liang–Barsky. */
function clip(pts: [number, number][], x0: number, y0: number, x1: number, y1: number): [number, number][][] {
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    let inside = true;
    const p = [-dx, dx, -dy, dy];
    const q = [ax - x0, x1 - ax, ay - y0, y1 - ay];
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) {
        if (q[k]! < 0) inside = false;
        continue;
      }
      const r = q[k]! / p[k]!;
      if (p[k]! < 0) {
        if (r > t1) inside = false;
        else if (r > t0) t0 = r;
      } else if (r < t0) inside = false;
      else if (r < t1) t1 = r;
    }
    if (!inside) {
      if (cur.length > 1) out.push(cur);
      cur = [];
      continue;
    }
    if (!cur.length || t0 > 0) {
      if (cur.length > 1) out.push(cur);
      cur = [[ax + t0 * dx, ay + t0 * dy]];
    }
    cur.push([ax + t1 * dx, ay + t1 * dy]);
    if (t1 < 1) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** The z14 tiles a set of lines covers, as encoded bytes keyed "x/y". */
export function encodeTiles(ways: readonly TestWay[]): Map<string, Uint8Array> {
  const byTile = new Map<string, { props: Record<string, string | number>; pieces: [number, number][][] }[]>();
  for (const w of ways) {
    const g = w.pts.map(toGlobal);
    const xs = g.map((p) => p[0]);
    const ys = g.map((p) => p[1]);
    const props: Record<string, string | number> = { class: w.cls ?? "path" };
    if (w.layer !== undefined) props.layer = w.layer;
    if (w.brunnel) props.brunnel = w.brunnel;
    if (w.access) props.access = w.access;
    if (w.foot) props.foot = w.foot;
    for (let tx = Math.floor((Math.min(...xs) - BUFFER) / EXTENT); tx <= Math.floor((Math.max(...xs) + BUFFER) / EXTENT); tx++)
      for (let ty = Math.floor((Math.min(...ys) - BUFFER) / EXTENT); ty <= Math.floor((Math.max(...ys) + BUFFER) / EXTENT); ty++) {
        const ox = tx * EXTENT;
        const oy = ty * EXTENT;
        const pieces = clip(g, ox - BUFFER, oy - BUFFER, ox + EXTENT + BUFFER, oy + EXTENT + BUFFER).map((piece) =>
          piece.map(([x, y]) => [Math.round(x - ox), Math.round(y - oy)] as [number, number]),
        );
        if (!pieces.length) continue;
        const key = `${tx}/${ty}`;
        const list = byTile.get(key) ?? [];
        list.push({ props, pieces });
        byTile.set(key, list);
      }
  }
  const out = new Map<string, Uint8Array>();
  for (const [key, features] of byTile) {
    const layer = {
      version: 2,
      name: "transportation",
      extent: EXTENT,
      length: features.length,
      feature: (i: number): VectorTileFeatureLike => ({
        type: 2,
        id: i + 1,
        extent: EXTENT,
        properties: features[i]!.props,
        loadGeometry: () =>
          features[i]!.pieces.map((piece) => piece.map(([x, y]) => ({ x, y }))) as unknown as ReturnType<
            VectorTileFeatureLike["loadGeometry"]
          >,
      }),
    };
    out.set(key, fromVectorTileJs({ layers: { transportation: layer } }));
  }
  return out;
}

/** Every tile's ways, read back through the app's decoder. */
function waysOf(tiles: Map<string, Uint8Array>): Way[] {
  return [...tiles].flatMap(([key, bytes]) => {
    const [x, y] = key.split("/").map(Number);
    return readTile(bytes, { x: x!, y: y! });
  });
}

/** The network a set of lines makes, by way of real tiles. */
export function networkOf(ways: readonly TestWay[]) {
  return buildNetwork(waysOf(encodeTiles(ways)));
}

export const TILE_ORIGIN = "https://tiles.test";

/** A fetch that serves the tiles and a TileJSON naming them, and counts what it was asked. */
export function tileServer(tiles: Map<string, Uint8Array>, opts: { fail?: boolean; template?: string } = {}) {
  const asked: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    if (url === `${TILE_ORIGIN}/planet`)
      return Response.json({ tiles: [opts.template ?? `${TILE_ORIGIN}/planet/20261122_test/{z}/{x}/{y}.pbf`] });
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url);
    if (!m || Number(m[1]) !== TRAIL_ZOOM) return new Response(null, { status: 404 });
    if (opts.fail) return new Response(null, { status: 503 });
    const bytes = tiles.get(`${m[2]}/${m[3]}`);
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 204 });
  }) as typeof fetch;
  return { fetch: fetchFn, asked };
}
