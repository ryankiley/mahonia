/**
 * The engine as one long-lived thing that answers questions: snap this line, route through
 * these points. It keeps what it has read, so a drag that asks forty times a second over the
 * same few tiles fetches them once and builds their network once. The browser runs one in a
 * worker (app/workers/trails.worker.ts); tests run one in place with a fake fetch.
 */
import type { LatLon } from "../routeCodec";
import { fetchTiles, tilesAlong, tileTemplate, type Tile, type Way } from "./tiles";
import { buildNetwork, type TrailNetwork } from "./network";
import { matchLine, sketchAt, TRACK, type Matched, type Stretch } from "./match";
import { anchorReachAt, routeBetween } from "./route";
import { TOO_LONG } from "./limits";

/** Past a candidate's reach, the margin of network a search may route through: a way round
 *  a bend can leave the line's own strip. */
const MARGIN_M = 100;
/** Routed between two points, the network reaches this far past the box round them, so the
 *  way between them may swing out round a ridge. */
const ROUTE_MARGIN_M = 600;
/** The most tiles kept read, about a long day's walk across and back (a tile is 1.7 km). */
const MAX_TILES = 400;
/** The most tiles one network is built over before the session starts a fresh one. */
const MAX_NET_TILES = 160;
/** The most tiles a whole line is snapped over: the Tour du Mont Blanc, 170 km, takes about
 *  a hundred (2.3 MB). Past this the line is kept as it is rather than fetching half a
 *  country's paths. */
export const MAX_SNAP_TILES = 300;


export type Preset = "track" | "sketch";

export interface ServiceFetch {
  /** the tile host's origin, MAP_STYLE_ORIGIN */
  origin: string;
  fetch?: typeof fetch;
}

const keyOf = (t: Tile) => `${t.x}/${t.y}`;

export class TrailService {
  private readonly fetchFn: typeof fetch;
  private template: Promise<string> | null = null;
  /** read tiles, oldest first */
  private readonly ways = new Map<string, Way[]>();
  private net: TrailNetwork | null = null;
  private netTiles = new Set<string>();

  constructor(private readonly opts: ServiceFetch) {
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  /** The network over `tiles`, reusing the last one if it already covers them. Grows the
   *  last one while it stays small, so a session working one valley keeps one network. */
  private async networkFor(tiles: readonly Tile[], signal?: AbortSignal): Promise<TrailNetwork> {
    const keys = tiles.map(keyOf);
    if (this.net && keys.every((k) => this.netTiles.has(k))) return this.net;
    const grown = new Set([...this.netTiles, ...keys]);
    const use = grown.size <= Math.max(MAX_NET_TILES, keys.length) ? grown : new Set(keys);
    const wanted = [...use].map((k) => {
      const [x, y] = k.split("/").map(Number);
      return { x: x!, y: y! };
    });
    const missing = wanted.filter((t) => !this.ways.has(keyOf(t)));
    if (missing.length) {
      this.template ??= tileTemplate(this.opts.origin, this.fetchFn, signal).catch((e) => {
        // a failed TileJSON is asked again next time, not remembered
        this.template = null;
        throw e;
      });
      const read = await fetchTiles(await this.template, missing, this.fetchFn, signal);
      missing.forEach((t, i) => this.ways.set(keyOf(t), read[i]!));
      // the oldest go first, never one this network is about to be built from
      for (const k of this.ways.keys()) {
        if (this.ways.size <= MAX_TILES) break;
        if (!use.has(k)) this.ways.delete(k);
      }
    }
    const all: Way[] = [];
    for (const k of use) for (const w of this.ways.get(k) ?? []) all.push(w);
    this.net = buildNetwork(all);
    this.netTiles = use;
    return this.net;
  }

  /** A line onto the trails: a recorded or planned track, or a line drawn by hand, where a
   *  pixel of the map was `mPerPx` metres (sketchAt). */
  async snap(points: readonly LatLon[], preset: Preset, mPerPx?: number, signal?: AbortSignal): Promise<Matched> {
    const p = preset === "sketch" ? sketchAt(mPerPx) : TRACK;
    const tiles = tilesAlong(points, p.reachM + MARGIN_M);
    if (tiles.length > MAX_SNAP_TILES) throw new Error(TOO_LONG);
    const net = await this.networkFor(tiles, signal);
    return matchLine(net, points, p);
  }

  /**
   * One leg per pair of consecutive points, along the trails. A leg marked `free` is the
   * straight line between its two points, asked for as such (⌥ held while dragging). The
   * points were placed where a pixel of the map was `mPerPx` metres (anchorReachAt).
   */
  async route(anchors: readonly LatLon[], free: readonly boolean[] = [], mPerPx?: number, signal?: AbortSignal): Promise<Stretch[]> {
    if (anchors.length < 2) return [];
    // the box round the points, and a margin round that: the strip along the straight line
    // between two points far apart would miss the trail that goes round. Points so far apart
    // that the box is too big take the strip, and past that, straight lines.
    let tiles = tilesAlong(boxRing(anchors), ROUTE_MARGIN_M);
    if (tiles.length > MAX_NET_TILES) tiles = tilesAlong(anchors, ROUTE_MARGIN_M);
    if (tiles.length > MAX_NET_TILES) return anchors.slice(1).map((p, k) => ({ points: [anchors[k]!, p], onTrail: false }));
    const net = await this.networkFor(tiles, signal);
    const legs = routeBetween(net, anchors, anchorReachAt(mPerPx));
    return legs.map((leg, k) => (free[k] ? { points: [anchors[k]!, anchors[k + 1]!], onTrail: false } : leg));
  }
}

/** The outline of the box round some points, as a closed line, so tilesAlong covers its edges. */
function boxRing(points: readonly LatLon[]): LatLon[] {
  let s = Infinity;
  let n = -Infinity;
  let w = Infinity;
  let e = -Infinity;
  for (const p of points) {
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
    w = Math.min(w, p.lon);
    e = Math.max(e, p.lon);
  }
  const ring = [
    { lat: s, lon: w },
    { lat: s, lon: e },
    { lat: n, lon: e },
    { lat: n, lon: w },
    { lat: s, lon: w },
  ];
  // and its inside: a box wider than two tiles has tiles in the middle no edge touches
  const rows = Math.ceil(((n - s) * 111_000) / 1000);
  for (let r = 1; r < rows; r++) {
    const lat = s + ((n - s) * r) / rows;
    ring.push({ lat, lon: w }, { lat, lon: e });
  }
  return ring;
}
