/**
 * The engine as one long-lived thing that answers questions: snap this line, route through
 * these points. It keeps what it has read, so a drag that asks forty times a second over the
 * same few tiles fetches them once and builds their network once. The browser runs one in a
 * worker (app/workers/trails.worker.ts); tests run one in place with a fake fetch.
 */
import type { LatLon } from "../routeCodec";
import { fetchTiles, tilesAlong, tileTemplate, type Tile, type Way } from "./tiles";
import { buildNetwork, Searcher, type TrailNetwork } from "./network";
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
/** The most tiles two points are routed across: further apart, the leg between them is straight. */
const MAX_ROUTE_TILES = 160;
/** The most tiles a network grows to, a request's new tiles joined to the ones it had, before
 *  the next request starts one afresh over its own. Building is the whole set's work again
 *  (a tenth of a second at this many, half a second at four times it), and a drag along a
 *  route reaches a new tile every few moves. */
const GROW_TILES = 36;
/** The most tiles a whole line is snapped over: the Tour du Mont Blanc, 170 km, takes about
 *  a hundred (2.3 MB). Past this the line is kept as it is rather than fetching half a
 *  country's paths. */
const MAX_SNAP_TILES = 300;

export type Preset = "track" | "sketch";

const keyOf = (t: Tile) => `${t.x}/${t.y}`;

export class TrailService {
  private readonly fetchFn: typeof fetch;
  private template: Promise<string> | null = null;
  /** read tiles, oldest first */
  private readonly ways = new Map<string, Way[]>();
  /** the last network built, the tiles it is of, and its searcher, whose arrays are its size */
  private held: { net: TrailNetwork; searcher: Searcher; tiles: Map<string, Tile> } | null = null;

  /** `origin` is the tile host's, MAP_STYLE_ORIGIN. */
  constructor(private readonly opts: { origin: string; fetch?: typeof fetch }) {
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  /** The network over `tiles`, the last one if it already covers them. A small one grows to
   *  take them in, so a session working one valley keeps one network. */
  private async networkFor(tiles: readonly Tile[]): Promise<{ net: TrailNetwork; searcher: Searcher }> {
    const asked = new Map(tiles.map((t) => [keyOf(t), t]));
    if (this.held && [...asked.keys()].every((k) => this.held!.tiles.has(k))) return this.held;
    const grown = new Map([...(this.held?.tiles ?? []), ...asked]);
    const use = grown.size <= GROW_TILES ? grown : asked;
    const missing = [...use.values()].filter((t) => !this.ways.has(keyOf(t)));
    if (missing.length) {
      this.template ??= tileTemplate(this.opts.origin, this.fetchFn).catch((e) => {
        // a failed TileJSON is asked again next time, not remembered
        this.template = null;
        throw e;
      });
      const read = await fetchTiles(await this.template, missing, this.fetchFn);
      missing.forEach((t, i) => this.ways.set(keyOf(t), read[i]!));
      // the oldest go first, never one this network is about to be built from
      for (const k of this.ways.keys()) {
        if (this.ways.size <= MAX_TILES) break;
        if (!use.has(k)) this.ways.delete(k);
      }
    }
    const all: Way[] = [];
    for (const k of use.keys()) for (const w of this.ways.get(k) ?? []) all.push(w);
    const net = buildNetwork(all);
    this.held = { net, searcher: new Searcher(net), tiles: use };
    return this.held;
  }

  /** A line onto the trails: a recorded or planned track, or a line drawn by hand, where a
   *  pixel of the map was `mPerPx` metres (sketchAt). */
  async snap(points: readonly LatLon[], preset: Preset, mPerPx?: number): Promise<Matched> {
    const p = preset === "sketch" ? sketchAt(mPerPx) : TRACK;
    const tiles = tilesAlong(points, p.reachM + MARGIN_M);
    if (tiles.length > MAX_SNAP_TILES) throw new Error(TOO_LONG);
    const { net, searcher } = await this.networkFor(tiles);
    return matchLine(net, points, p, searcher);
  }

  /**
   * One leg per pair of consecutive points, along the trails. The points were placed where
   * a pixel of the map was `mPerPx` metres (anchorReachAt).
   */
  async route(anchors: readonly LatLon[], mPerPx?: number): Promise<Stretch[]> {
    if (anchors.length < 2) return [];
    // the box round the points, and a margin round that: the strip along the straight line
    // between two points far apart would miss the trail that goes round. Points so far apart
    // that the box is too big take the strip, and past that, straight lines.
    let tiles = tilesAlong(boxRing(anchors), ROUTE_MARGIN_M);
    if (tiles.length > MAX_ROUTE_TILES) tiles = tilesAlong(anchors, ROUTE_MARGIN_M);
    if (tiles.length > MAX_ROUTE_TILES) return anchors.slice(1).map((p, k) => ({ points: [anchors[k]!, p], onTrail: false }));
    const { net, searcher } = await this.networkFor(tiles);
    return routeBetween(net, anchors, anchorReachAt(mPerPx), searcher);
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
