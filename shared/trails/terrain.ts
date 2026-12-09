/**
 * HEIGHTS FROM THE GROUND THE MAP STANDS ON, for a line that has none of its own: a file with
 * no elevation in it, a stretch rerouted along the trails, a line drawn by hand.
 *
 * Mapterhorn's elevation tiles, the same the map shades its relief and draws its contours from
 * (app/utils/topoStyle's demTilesUrl): 512-px WebP, each pixel a height in the Terrarium
 * encoding. 30 m on the ground everywhere at zoom 12, its deepest level, which is the grain of
 * the SRTM data every route planner's heights come from. A line is sampled every
 * CLIMB_SAMPLE_M along its length, the spacing the climb arithmetic is calibrated at
 * (shared/profile.ts), each height read bilinearly between the four pixels round it.
 *
 * The image decoding is passed in: the browser's worker turns a WebP into pixels with
 * createImageBitmap and an OffscreenCanvas, and a test hands over pixels it made itself.
 */
import type { LatLon } from "../routeCodec";
import { cumulativeM } from "../routeCodec";
import { segmentAt } from "../polyline";
import { CLIMB_SAMPLE_M, PROFILE_SAMPLES, totalClimb } from "../profile";
import { TOO_LONG } from "./limits";

/** A decoded tile: RGBA, row by row. */
export interface Rgba {
  width: number;
  height: number;
  data: ArrayLike<number>;
}
export type DecodeImage = (bytes: ArrayBuffer) => Promise<Rgba>;

/** The deepest zoom Mapterhorn is asked for (app/utils/topoStyle's DEM_MAXZOOM). */
export const DEM_ZOOM = 12;
const DEM_TILE_PX = 512;
/** The most tiles one line's heights are read from. A long route steps out a zoom level (60 m,
 *  then 120 m on the ground) rather than fetching more; past the shallowest, it isn't read. */
const MAX_DEM_TILES = 48;
const MIN_DEM_ZOOM = 10;
/** Tiles kept decoded, a megabyte each. */
const KEEP_TILES = 32;

/** A Terrarium pixel's height in metres. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

export const demTileUrl = (origin: string, z: number, x: number, y: number) => `${origin}/${z}/${x}/${y}.webp`;

/** A point's place in the world's pixels at zoom z. */
function worldPx(p: LatLon, z: number): [number, number] {
  const size = DEM_TILE_PX * 2 ** z;
  const s = Math.sin((Math.max(-85.0511, Math.min(85.0511, p.lat)) * Math.PI) / 180);
  return [((p.lon + 180) / 360) * size, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size];
}

/** A line's points every `stepM` along it, and its last. */
export function every(points: readonly LatLon[], stepM: number): LatLon[] {
  if (points.length < 2) return [...points];
  const cum = cumulativeM(points);
  const total = cum.at(-1)!;
  const out: LatLon[] = [];
  let j = 0;
  for (let target = 0; target < total; target += stepM) {
    const { i, f } = segmentAt(cum, target, j);
    j = i;
    const a = points[i]!;
    const b = points[i + 1]!;
    out.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f });
  }
  out.push(points.at(-1)!);
  return out;
}

export class Terrain {
  private readonly fetchFn: typeof fetch;
  /** decoded heights by tile, oldest first */
  private readonly tiles = new Map<string, Promise<Float32Array | null>>();

  constructor(private readonly opts: { origin: string; decode: DecodeImage; fetch?: typeof fetch }) {
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private tile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Float32Array | null> {
    const key = `${z}/${x}/${y}`;
    const held = this.tiles.get(key);
    if (held) {
      // touched: to the back of the queue
      this.tiles.delete(key);
      this.tiles.set(key, held);
      return held;
    }
    const read = (async () => {
      const res = await this.fetchFn(demTileUrl(this.opts.origin, z, x, y), { credentials: "omit", signal });
      if (res.status === 204 || res.status === 404) return null;
      if (!res.ok) throw new Error(`elevation ${key}: ${res.status}`);
      const img = await this.opts.decode(await res.arrayBuffer());
      if (img.width !== DEM_TILE_PX || img.height !== DEM_TILE_PX) throw new Error(`elevation ${key}: ${img.width}×${img.height}`);
      const h = new Float32Array(DEM_TILE_PX * DEM_TILE_PX);
      for (let i = 0; i < h.length; i++) h[i] = terrarium(img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!);
      return h;
    })();
    // a failure is asked again next time, not remembered
    read.catch(() => this.tiles.delete(key));
    this.tiles.set(key, read);
    for (const k of this.tiles.keys()) {
      if (this.tiles.size <= KEEP_TILES) break;
      this.tiles.delete(k);
    }
    return read;
  }

  /**
   * The ground's height under each point. Throws when a tile can't be had, or has no
   * heights where a point stands (the open sea), rather than answering with a hole.
   */
  async heightsAt(points: readonly LatLon[], signal?: AbortSignal): Promise<number[]> {
    let z = DEM_ZOOM;
    let px = points.map((p) => worldPx(p, z));
    const tilesOf = (xy: [number, number][]) => new Set(xy.map(([x, y]) => `${Math.floor(x / DEM_TILE_PX)}/${Math.floor(y / DEM_TILE_PX)}`));
    while (tilesOf(px).size > MAX_DEM_TILES) {
      if (z === MIN_DEM_ZOOM) throw new Error(TOO_LONG);
      z--;
      px = points.map((p) => worldPx(p, z));
    }
    const out: number[] = [];
    for (const [wx, wy] of px) {
      const tx = Math.floor(wx / DEM_TILE_PX);
      const ty = Math.floor(wy / DEM_TILE_PX);
      const h = await this.tile(z, tx, ty, signal);
      if (!h) throw new Error(`elevation ${z}/${tx}/${ty}: no heights`);
      // pixel centres, the four round the point, held inside the tile at its edges
      const fx = Math.max(0, Math.min(DEM_TILE_PX - 1, wx - tx * DEM_TILE_PX - 0.5));
      const fy = Math.max(0, Math.min(DEM_TILE_PX - 1, wy - ty * DEM_TILE_PX - 0.5));
      const x0 = Math.min(DEM_TILE_PX - 2, Math.floor(fx));
      const y0 = Math.min(DEM_TILE_PX - 2, Math.floor(fy));
      const ax = fx - x0;
      const ay = fy - y0;
      const at = (x: number, y: number) => h[y * DEM_TILE_PX + x]!;
      const top = at(x0, y0) * (1 - ax) + at(x0 + 1, y0) * ax;
      const bottom = at(x0, y0 + 1) * (1 - ax) + at(x0 + 1, y0 + 1) * ax;
      out.push(top * (1 - ay) + bottom * ay);
    }
    return out;
  }

  /** The ground's height every CLIMB_SAMPLE_M along a line, and at its end. */
  heightsAlong(points: readonly LatLon[], signal?: AbortSignal): Promise<number[]> {
    return this.heightsAt(every(points, CLIMB_SAMPLE_M), signal);
  }
}

/**
 * A line's profile and climb from its heights every CLIMB_SAMPLE_M (Terrain.heightsAlong):
 * PROFILE_SAMPLES heights evenly along it, rounded as a file's are, and the climb measured
 * over the whole series at the spacing its arithmetic is calibrated for.
 */
export function profileOf(series: readonly number[], totalM: number): { profile: number[]; ascentM: number; descentM: number } {
  if (series.length < 2 || !(totalM > 0)) return { profile: [], ascentM: 0, descentM: 0 };
  const cum = series.map((_, i) => Math.min(i * CLIMB_SAMPLE_M, totalM));
  cum[cum.length - 1] = totalM;
  const profile: number[] = [];
  let j = 0;
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const { i: k, f } = segmentAt(cum, (totalM * i) / (PROFILE_SAMPLES - 1), j);
    j = k;
    profile.push(Math.round(series[k]! + (series[k + 1]! - series[k]!) * f));
  }
  return { profile, ...totalClimb(series) };
}
