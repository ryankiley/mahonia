/**
 * The map's own paths and roads, read out of the vector tiles the trip map already draws.
 *
 * OpenFreeMap serves OpenStreetMap as OpenMapTiles vector tiles. At z14, the deepest zoom it
 * serves, the `transportation` layer carries every path, track and road with its class, and
 * that is the only zoom where most footpaths are there at all (z13 holds about a sixth of
 * them). So the trail engine reads z14 and nothing else.
 *
 * Every coordinate here is in GLOBAL UNITS: a z14 tile's own 0..4096 grid, offset by the
 * tile's position (tile x times 4096 plus the local x). A tile carries a margin of its
 * neighbours' ground, and the vertices in that margin are the same OpenStreetMap vertices on
 * the same integer grid, so a path's two copies either side of a tile edge share exact
 * coordinates. That is what lets the network be stitched from tiles by coordinate alone.
 */
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { LatLon } from "../routeCodec";

export const TRAIL_ZOOM = 14;
/** A tile's own grid, which OpenMapTiles always uses; a tile that says otherwise is scaled to it. */
export const EXTENT = 4096;
const TILES = 2 ** TRAIL_ZOOM;
const WORLD_UNITS = TILES * EXTENT;
const EQUATOR_M = 40_075_016.686;

export interface Tile {
  x: number;
  y: number;
}

/** One line of the `transportation` layer, as the network needs it. */
export interface Way {
  /** global units, flat: x0, y0, x1, y1, ... */
  pts: number[];
  /** OpenMapTiles' class: path, track, minor, service, tertiary, motorway, rail, ... */
  cls: string;
  /** the OSM layer, so a bridge is never joined to the path it crosses */
  layer: number;
  /** bridge, tunnel or "" */
  brunnel: string;
  access: string;
  foot: string;
  indoor: boolean;
}

/** Web Mercator: a point in global units. */
export function toGlobal(p: LatLon): [number, number] {
  const r = (p.lat * Math.PI) / 180;
  return [
    ((p.lon + 180) / 360) * WORLD_UNITS,
    ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * WORLD_UNITS,
  ];
}

export function fromGlobal(x: number, y: number): LatLon {
  const n = Math.PI * (1 - (2 * y) / WORLD_UNITS);
  return { lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI, lon: (x / WORLD_UNITS) * 360 - 180 };
}

/** Ground metres in one global unit at this height on the map (about 0.42 m in the Alps). */
export function metresPerUnit(y: number): number {
  const n = Math.PI * (1 - (2 * y) / WORLD_UNITS);
  return (EQUATOR_M * Math.cos(Math.atan(Math.sinh(n)))) / WORLD_UNITS;
}

/**
 * The tiles a line needs: every tile within `reachM` of it, so a trail just across a tile
 * edge from the line is there to be found. Walked in steps no longer than the reach, which is
 * far below a tile's width (1.7 km at 46°N), so no tile the line crosses is skipped.
 */
export function tilesAlong(points: readonly LatLon[], reachM: number): Tile[] {
  const seen = new Map<number, Tile>();
  const add = (x: number, y: number) => {
    const r = reachM / metresPerUnit(y);
    for (const dx of [-r, 0, r])
      for (const dy of [-r, 0, r]) {
        const tx = Math.floor((x + dx) / EXTENT);
        const ty = Math.floor((y + dy) / EXTENT);
        if (tx < 0 || ty < 0 || tx >= TILES || ty >= TILES) continue;
        seen.set(tx * TILES + ty, { x: tx, y: ty });
      }
  };
  const g = points.map(toGlobal);
  for (let i = 0; i < g.length; i++) {
    const [x, y] = g[i]!;
    add(x, y);
    if (i === 0) continue;
    const [px, py] = g[i - 1]!;
    const stepUnits = reachM / metresPerUnit(y);
    const steps = Math.ceil(Math.hypot(x - px, y - py) / stepUnits);
    for (let s = 1; s < steps; s++) add(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps);
  }
  return [...seen.values()];
}

/**
 * The tile URL template, read from the tileset's TileJSON. OpenFreeMap versions its planet
 * in the path (`/planet/20261122_124456_pt/{z}/{x}/{y}.pbf`) and moves it on each weekly
 * build, so the template is asked for rather than written down. It must stay on the origin
 * it was asked of: the page's connect-src names that host and no other.
 */
export async function tileTemplate(origin: string, fetchFn: typeof fetch, signal?: AbortSignal): Promise<string> {
  const res = await fetchFn(`${origin}/planet`, { credentials: "omit", signal });
  if (!res.ok) throw new Error(`tilejson ${res.status}`);
  const json = (await res.json()) as { tiles?: unknown };
  const template = Array.isArray(json.tiles) ? json.tiles[0] : undefined;
  if (typeof template !== "string" || new URL(template).origin !== new URL(origin).origin)
    throw new Error("tilejson names no tiles on its own origin");
  return template;
}

export function tileUrl(template: string, t: Tile): string {
  return template.replace("{z}", String(TRAIL_ZOOM)).replace("{x}", String(t.x)).replace("{y}", String(t.y));
}

/**
 * Fetch and read tiles, a few at a time. A tile with nothing in it (open sea) comes back
 * as an empty list; any other failure fails the whole read, because a network with a hole
 * in it would route around the hole and say nothing.
 */
export async function fetchTiles(
  template: string,
  tiles: readonly Tile[],
  fetchFn: typeof fetch,
  signal?: AbortSignal,
  concurrency = 8,
): Promise<Way[][]> {
  const out: Way[][] = new Array(tiles.length);
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const i = next++;
      const t = tiles[i]!;
      const res = await fetchFn(tileUrl(template, t), { credentials: "omit", signal });
      if (res.status === 204 || res.status === 404) {
        out[i] = [];
        continue;
      }
      if (!res.ok) throw new Error(`tile ${t.x}/${t.y}: ${res.status}`);
      out[i] = readTile(new Uint8Array(await res.arrayBuffer()), t);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tiles.length) }, worker));
  return out;
}

/** The lines of one tile's `transportation` layer, in global units. */
export function readTile(bytes: Uint8Array, t: Tile): Way[] {
  if (bytes.length === 0) return [];
  const layer = new VectorTile(new PbfReader(bytes)).layers.transportation;
  if (!layer) return [];
  const scale = EXTENT / layer.extent;
  const ox = t.x * EXTENT;
  const oy = t.y * EXTENT;
  const out: Way[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 2) continue;
    const p = f.properties;
    const base = {
      cls: String(p.class ?? ""),
      layer: Number(p.layer ?? 0) || 0,
      brunnel: p.brunnel === "bridge" || p.brunnel === "tunnel" ? p.brunnel : "",
      access: String(p.access ?? ""),
      foot: String(p.foot ?? ""),
      indoor: Boolean(p.indoor),
    };
    for (const ring of f.loadGeometry()) {
      if (ring.length < 2) continue;
      const pts: number[] = [];
      for (const q of ring) pts.push(ox + q.x * scale, oy + q.y * scale);
      out.push({ ...base, pts });
    }
  }
  return out;
}
