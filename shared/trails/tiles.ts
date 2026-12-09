/**
 * The map's own paths and roads, read out of the vector tiles the trip map already draws.
 *
 * OpenFreeMap serves OpenStreetMap as OpenMapTiles vector tiles. At z14, the deepest zoom it
 * serves, the `transportation` layer carries every path, track and road with its class, and
 * that is the only zoom where most footpaths are there at all (z13 holds about a sixth of
 * them). So the trail engine reads z14 and nothing else, into the grid's global units
 * (grid.ts).
 */
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { EXTENT, tileUrl, TRAIL_ZOOM, type Tile } from "./grid";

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

/**
 * The tile URL template, read from the tileset's TileJSON. OpenFreeMap versions its planet
 * in the path (`/planet/20261122_124456_pt/{z}/{x}/{y}.pbf`) and moves it on each weekly
 * build, so the template is asked for rather than written down. It must stay on the origin
 * it was asked of: the page's connect-src names that host and no other.
 */
export async function tileTemplate(origin: string, fetchFn: typeof fetch): Promise<string> {
  const res = await fetchFn(`${origin}/planet`, { credentials: "omit" });
  if (!res.ok) throw new Error(`tilejson ${res.status}`);
  const json = (await res.json()) as { tiles?: unknown };
  const template = Array.isArray(json.tiles) ? json.tiles[0] : undefined;
  if (typeof template !== "string" || new URL(template).origin !== new URL(origin).origin)
    throw new Error("tilejson names no tiles on its own origin");
  return template;
}

/** How many tiles are asked for at once. */
const FETCHES = 8;

/**
 * Fetch and read tiles, a few at a time. A tile with nothing in it (open sea) comes back
 * as an empty list; any other failure fails the whole read, because a network with a hole
 * in it would route around the hole and say nothing.
 */
export async function fetchTiles(template: string, tiles: readonly Tile[], fetchFn: typeof fetch): Promise<Way[][]> {
  const out: Way[][] = new Array(tiles.length);
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const i = next++;
      const t = tiles[i]!;
      const res = await fetchFn(tileUrl(template, TRAIL_ZOOM, t.x, t.y), { credentials: "omit" });
      if (res.status === 204 || res.status === 404) {
        out[i] = [];
        continue;
      }
      if (!res.ok) throw new Error(`tile ${t.x}/${t.y}: ${res.status}`);
      out[i] = readTile(new Uint8Array(await res.arrayBuffer()), t);
    }
  };
  await Promise.all(Array.from({ length: Math.min(FETCHES, tiles.length) }, worker));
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
