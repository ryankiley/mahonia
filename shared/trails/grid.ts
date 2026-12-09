/**
 * THE GRID THE TRAIL ENGINE WORKS ON, and the arithmetic of it. Nothing here fetches or decodes
 * anything, so the page may import it; the tile reader (tiles.ts) and the network built from it
 * stay in the worker's chunk.
 *
 * Every coordinate in the engine is in GLOBAL UNITS: a z14 tile's own 0..4096 grid, offset by
 * the tile's position (tile x times 4096 plus the local x). A tile carries a margin of its
 * neighbours' ground, and the vertices in that margin are the same OpenStreetMap vertices on
 * the same integer grid, so a path's two copies either side of a tile edge share exact
 * coordinates. That is what lets the network be stitched from tiles by coordinate alone.
 */
import type { LatLon } from "../routeCodec";

/** The zoom the engine reads, the deepest OpenFreeMap serves (tiles.ts has the why). */
export const TRAIL_ZOOM = 14;
/** A tile's own grid, which OpenMapTiles always uses; a tile that says otherwise is scaled to it. */
export const EXTENT = 4096;
const TILES = 2 ** TRAIL_ZOOM;
/** The world's width in global units. */
export const WORLD_UNITS = TILES * EXTENT;
const EQUATOR_M = 40_075_016.686;

export interface Tile {
  x: number;
  y: number;
}

/** Web Mercator: a point in global units. */
export function toGlobal(p: LatLon): [number, number] {
  const r = (p.lat * Math.PI) / 180;
  return [((p.lon + 180) / 360) * WORLD_UNITS, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * WORLD_UNITS];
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

/** Metres between two points in global units. */
export function unitsToM(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay) * metresPerUnit((ay + by) / 2);
}

/** Ground metres in one pixel of the map (512-px tiles) at this latitude and zoom: how far a
 *  press or a pencil stroke lands from the trail it means grows with it. */
export function metresPerPixel(lat: number, zoom: number): number {
  return (EQUATOR_M * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

/** A tile's address, in a `{z}/{x}/{y}` template. */
export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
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

/** Every tile within `marginM` of the box round some points: what a way between them may
 *  swing out through, which the strip along the straight line from one to the next would miss. */
export function tilesInBox(points: readonly LatLon[], marginM: number): Tile[] {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    const [x, y] = toGlobal(p);
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  // a unit is fewest metres at the box's edge furthest from the equator: the margin in units is widest there
  const r = marginM / Math.min(metresPerUnit(y0), metresPerUnit(y1));
  const tileOf = (units: number) => Math.max(0, Math.min(TILES - 1, Math.floor(units / EXTENT)));
  const out: Tile[] = [];
  for (let x = tileOf(x0 - r); x <= tileOf(x1 + r); x++) for (let y = tileOf(y0 - r); y <= tileOf(y1 + r); y++) out.push({ x, y });
  return out;
}
