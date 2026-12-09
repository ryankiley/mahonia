/**
 * The walkable network: every path, track and quiet road out of a set of tiles, as one graph.
 *
 * Nodes are vertices on the tiles' shared global grid (see grid.ts), so a line's copies in
 * two neighbouring tiles meet wherever they share a vertex in the overlap margin. Where they
 * don't (a long segment crossing the margin with no vertex in it), each copy ends at its
 * tile's clip edge, lying on the other copy; those ends, and an OpenStreetMap path drawn to
 * stop a metre short of the road it meets, are joined by the near-miss pass below.
 *
 * Every edge is then cut to 10 m or less, so a node is never more than 5 m from any point of
 * the network, and matching a line can work on nodes alone.
 */
import { fromGlobal, metresPerUnit, unitsToM } from "./grid";
import type { LatLon } from "../routeCodec";
import type { Way } from "./tiles";

/**
 * What a metre of each class costs a walker, a path being 1: the trail engine's whole notion
 * of "prefer trails". A class not listed (motorway, trunk, rail, ferry, aerialway, transit,
 * raceway, anything under construction) is not walked at all.
 */
const TRAIL_COST: Readonly<Record<string, number>> = {
  path: 1,
  track: 1.1,
  minor: 1.6,
  service: 1.6,
  tertiary: 2.5,
  secondary: 4,
  primary: 8,
};

/** A loose end this close to another line is joined to it. */
const JOIN_M = 4;
/** Two loose ends this close to each other, with no line nearer, are one way broken in two. */
const ENDS_M = 8;
/** A line a node already reaches by this little walking is no junction it lost: a path
 *  doubling back on a switchback passes within a few metres of its own end. */
const SHORT_WAY_M = 25;
/** Any vertex this close to another line is a junction the tile lost, and is joined. */
const ON_M = 1.5;
/** No edge longer than this, so a node is within half of it of every point of the network. */
const DENSIFY_M = 10;
/** The node grid's cell, in global units (about 27 m in the Alps). */
const CELL = 64;

const FOOT_ALLOWED = new Set(["yes", "designated", "permissive"]);
/**
 * A way closed to all (access=no or private, and nothing said of walkers) costs as a busy road
 * does: a route between placed points goes round by a path, a track or a quiet road, but a
 * line drawn or walked along one is still put on it. On the TMB above Les Mottets the path the
 * walk takes is tagged so, and left out, the import kept the file's line wobbling 15 m about
 * it. No dearer: a match's search is in these costs, and at a primary road's it couldn't
 * follow one at all. A way closed to walkers in so many words (foot=no) is left out.
 */
export const CLOSED_COST = 3;

/** A way's cost per metre, or null when it can't be walked. */
export function wayCost(w: Way): number | null {
  const cost = TRAIL_COST[w.cls];
  if (cost === undefined || w.indoor || w.foot === "no") return null;
  if ((w.access === "no" || w.access === "private") && !FOOT_ALLOWED.has(w.foot)) return Math.max(cost, CLOSED_COST);
  return cost;
}

export interface TrailNetwork {
  /** node count */
  n: number;
  /** node positions, global units */
  x: Float64Array;
  y: Float64Array;
  /** 1 / the cheapest class meeting the node: 1 on a path, 1/8 on a primary road */
  pref: Float64Array;
  /** adjacency, compressed: node i's edges are start[i] .. start[i+1] - 1 */
  start: Int32Array;
  to: Int32Array;
  /** an edge's length in metres times its class cost: what routing minimises */
  cost: Float64Array;
  /** nodes by grid cell */
  grid: Map<number, number[]>;
}

const cellKey = (cx: number, cy: number) => (cx + 2) * 4_194_304 + (cy + 2);

/** A coordinate's key: the grid is integers, offset so the margin left of tile 0 stays positive. */
const pointKey = (x: number, y: number) => (Math.round(x) + 4096) * 67_117_056 + (Math.round(y) + 4096);

interface Seg {
  u: number;
  v: number;
  cost: number;
  /** layer and brunnel, so a bridge is never joined to the path beneath it */
  level: string;
}

/** The network of a set of tiles' ways. */
export function buildNetwork(ways: Iterable<Way>): TrailNetwork {
  const xs: number[] = [];
  const ys: number[] = [];
  const ids = new Map<number, number>();
  const node = (x: number, y: number) => {
    const k = pointKey(x, y);
    let i = ids.get(k);
    if (i === undefined) {
      i = xs.length;
      ids.set(k, i);
      xs.push(Math.round(x));
      ys.push(Math.round(y));
    }
    return i;
  };

  // One segment per pair of vertices, however many tiles drew it: the copies in the margins
  // are the same segment, and a road drawn twice keeps its cheaper class.
  const segs: Seg[] = [];
  const segAt = new Map<number, number>();
  /** the nodes some way starts or stops at */
  const ends = new Set<number>();
  for (const w of ways) {
    const cost = wayCost(w);
    if (cost === null) continue;
    const level = `${w.layer}/${w.brunnel}`;
    const first = node(w.pts[0]!, w.pts[1]!);
    let prev = first;
    for (let j = 2; j < w.pts.length; j += 2) {
      const cur = node(w.pts[j]!, w.pts[j + 1]!);
      if (cur === prev) continue;
      const k = Math.min(prev, cur) * 67_108_864 + Math.max(prev, cur);
      const at = segAt.get(k);
      if (at === undefined) {
        segAt.set(k, segs.length);
        segs.push({ u: prev, v: cur, cost, level });
      } else if (cost < segs[at]!.cost) segs[at]!.cost = cost;
      prev = cur;
    }
    if (prev !== first) ends.add(first).add(prev);
  }

  joinNearMisses(xs, ys, segs, ends);
  return densify(xs, ys, segs);
}

/** A value into its key's list. */
function bucket<T>(into: Map<number, T[]>, key: number, v: T): void {
  const list = into.get(key);
  if (list) list.push(v);
  else into.set(key, [v]);
}

/** Everything a grid holds in the cells within `r` (global units) of a point. */
function eachNear(grid: Map<number, number[]>, x: number, y: number, r: number, fn: (v: number) => void): void {
  for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
    for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) for (const v of grid.get(cellKey(cx, cy)) ?? []) fn(v);
}

/** Which edges meet at each node, compressed: node i's are edge[start[i] .. start[i + 1] - 1],
 *  in the edges' own order. */
function incidence(n: number, u: ArrayLike<number>, v: ArrayLike<number>): { start: Int32Array; edge: Int32Array } {
  const start = new Int32Array(n + 1);
  for (let e = 0; e < u.length; e++) {
    start[u[e]! + 1]!++;
    start[v[e]! + 1]!++;
  }
  for (let i = 0; i < n; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, n);
  const edge = new Int32Array(u.length * 2);
  for (let e = 0; e < u.length; e++) {
    edge[fill[u[e]!]!++] = e;
    edge[fill[v[e]!]!++] = e;
  }
  return { start, edge };
}

/** The lines as the near-miss pass reads them: where the nodes are, the segments, and which
 *  segments meet at each node (incidence). */
interface Lines {
  xs: number[];
  ys: number[];
  segs: Seg[];
  start: Int32Array;
  edge: Int32Array;
}
/** A line cut at `t` (0..1) along it, for the node `end` to join there at its own line's cost. */
interface Cut {
  t: number;
  end: number;
  cost: number;
}
/** A loose end that reached no line, with its own segment. */
interface Stray {
  i: number;
  own: Seg;
}

/** An end's edges all leave within 30° of one another: it goes on in one direction only. */
const LOOSE_COS = Math.cos(Math.PI / 6);

/**
 * Restore the junctions the tiles lost, by cutting a line where another meets it.
 *
 * A tile simplifies each line on its own, keeping its shape and not the vertices it shared:
 * a path that stops on a road, two tracks meeting where a path crosses them, a road crossing
 * a track, each a shared node in OpenStreetMap, can come out with the node on one line and
 * the other line passing straight through where it was. So:
 *
 * - any vertex within ON_M of another line on its own level is that junction;
 * - a loose end within JOIN_M of one is too: a way's end with nowhere to go but back (the
 *   clip end of a line cut at a tile's margin, or a path mapped to stop a metre short of the
 *   road it meets). Not the same as a node with one edge: a path ending in the overlap of two
 *   tiles is reached by both tiles' copies of it, so its end has two edges, both going back.
 * - two loose ends within ENDS_M of each other, and of nothing else, are one path the tile
 *   broke in two: a switchback's corner simplified away from both sides of it (Brévent, the
 *   TMB, 6.7 m apart), which left the route straight across the zigzag. A line near an end is
 *   held to JOIN_M still: a path stopping ten metres short of a road may really stop there.
 *
 * Never across levels: a path under a bridge stays under it. Never to a line the node already
 * reaches within SHORT_WAY_M along the lines it's on: a switchback's own next bend is no lost
 * junction, and taking it for one kept the end it doubled back from from the other half of
 * its path. Cutting the other line, rather than linking to its two vertices, keeps a route
 * from taking a shortcut to whichever is nearer.
 */
function joinNearMisses(xs: number[], ys: number[], segs: Seg[], ends: Set<number>): void {
  const n = xs.length;
  const lines: Lines = {
    xs,
    ys,
    segs,
    ...incidence(
      n,
      segs.map((s) => s.u),
      segs.map((s) => s.v),
    ),
  };
  const { start, edge } = lines;
  const grid = segmentGrid(lines);
  /** the node that last looked at each segment, which lies in every cell it crosses */
  const seenBy = new Int32Array(segs.length).fill(-1);
  const cuts = new Map<number, Cut[]>();
  const links: Seg[] = [];
  const strays: Stray[] = [];
  for (let i = 0; i < n; i++) {
    const a = start[i]!;
    const b = start[i + 1]!;
    if (a === b) continue;
    const loose = ends.has(i) && goesOneWay(lines, i);
    const hit = lineNear(lines, grid, seenBy, i, loose ? JOIN_M : ON_M);
    if (!hit) {
      if (loose) strays.push({ i, own: segs[edge[a]!]! });
      continue;
    }
    const s = segs[hit.seg]!;
    // the join costs what the node's own line on that level does
    let own = segs[edge[a]!]!;
    for (let k = a; k < b; k++) if (segs[edge[k]!]!.level === s.level) own = segs[edge[k]!]!;
    const L = Math.hypot(xs[s.v]! - xs[s.u]!, ys[s.v]! - ys[s.u]!);
    // Within a unit of either end, the end IS that vertex: link, don't cut.
    if (hit.t * L < 1) links.push({ u: i, v: s.u, cost: own.cost, level: own.level });
    else if ((1 - hit.t) * L < 1) links.push({ u: i, v: s.v, cost: own.cost, level: own.level });
    else bucket(cuts, hit.seg, { t: hit.t, end: i, cost: own.cost });
  }
  links.push(...pairStrays(xs, ys, strays), ...cutLines(xs, ys, segs, cuts));
  segs.push(...links);
}

/** Whether a node's edges all leave it the same way: a way's end with nowhere to go but back. */
function goesOneWay({ xs, ys, segs, start, edge }: Lines, i: number): boolean {
  let fx = 0;
  let fy = 0;
  for (let k = start[i]!; k < start[i + 1]!; k++) {
    const s = segs[edge[k]!]!;
    const o = s.u === i ? s.v : s.u;
    const dx = xs[o]! - xs[i]!;
    const dy = ys[o]! - ys[i]!;
    const L = Math.hypot(dx, dy);
    // a neighbour within a couple of units is the same point, rounded differently
    if (L < 2) continue;
    if (!fx && !fy) {
      fx = dx / L;
      fy = dy / L;
    } else if ((dx * fx + dy * fy) / L < LOOSE_COS) return false;
  }
  return true;
}

/** The segments, by every grid cell their boxes touch. */
function segmentGrid({ xs, ys, segs }: Lines): Map<number, number[]> {
  const grid = new Map<number, number[]>();
  segs.forEach((s, i) => {
    const x0 = Math.floor(Math.min(xs[s.u]!, xs[s.v]!) / CELL);
    const x1 = Math.floor(Math.max(xs[s.u]!, xs[s.v]!) / CELL);
    const y0 = Math.floor(Math.min(ys[s.u]!, ys[s.v]!) / CELL);
    const y1 = Math.floor(Math.max(ys[s.u]!, ys[s.v]!) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) bucket(grid, cellKey(cx, cy), i);
  });
  return grid;
}

/** The nodes within SHORT_WAY_M of node i along the lines, by a small Dijkstra. */
function reachedFrom({ xs, ys, segs, start, edge }: Lines, i: number): Set<number> {
  const dist = new Map<number, number>([[i, 0]]);
  const queue = [i];
  while (queue.length) {
    queue.sort((p, q) => dist.get(q)! - dist.get(p)!);
    const u = queue.pop()!;
    const du = dist.get(u)!;
    for (let k = start[u]!; k < start[u + 1]!; k++) {
      const sg = segs[edge[k]!]!;
      const v = sg.u === u ? sg.v : sg.u;
      const dv = du + unitsToM(xs[u]!, ys[u]!, xs[v]!, ys[v]!);
      if (dv <= SHORT_WAY_M && dv < (dist.get(v) ?? Infinity)) {
        dist.set(v, dv);
        queue.push(v);
      }
    }
  }
  return new Set(dist.keys());
}

/**
 * The line nearest node i within `reachM`: a segment on one of the node's own levels that it
 * isn't an end of, and none of whose ends it reaches by a short walk. Where along it, 0..1.
 */
function lineNear(lines: Lines, grid: Map<number, number[]>, seenBy: Int32Array, i: number, reachM: number): { seg: number; t: number } | null {
  const { xs, ys, segs, start, edge } = lines;
  const px = xs[i]!;
  const py = ys[i]!;
  const levels = new Set<string>();
  for (let k = start[i]!; k < start[i + 1]!; k++) levels.add(segs[edge[k]!]!.level);
  let best = reachM / metresPerUnit(py);
  let seg = -1;
  let at = 0;
  let near: Set<number> | null = null;
  eachNear(grid, px, py, best, (si) => {
    if (seenBy[si] === i) return;
    seenBy[si] = i;
    const s = segs[si]!;
    // A copy of the same line lying under the end (the overlap margin again) is joined
    // like any other: two parallel edges are harmless, a dead-end stub is a spur.
    if (s.u === i || s.v === i || !levels.has(s.level)) return;
    const ax = xs[s.u]!;
    const ay = ys[s.u]!;
    const dx = xs[s.v]! - ax;
    const dy = ys[s.v]! - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
    if (d >= best) return;
    near ??= reachedFrom(lines, i);
    if (near.has(s.u) || near.has(s.v)) return;
    best = d;
    seg = si;
    at = t;
  });
  return seg === -1 ? null : { seg, t: at };
}

/** Each stray end linked to the nearest other on its level within ENDS_M, where each is the
 *  other's nearest. */
function pairStrays(xs: number[], ys: number[], strays: Stray[]): Seg[] {
  const grid = new Map<number, number[]>();
  strays.forEach((e, k) => bucket(grid, cellKey(Math.floor(xs[e.i]! / CELL), Math.floor(ys[e.i]! / CELL)), k));
  const nearest = strays.map((e) => {
    const px = xs[e.i]!;
    const py = ys[e.i]!;
    let best = ENDS_M / metresPerUnit(py);
    let hit = -1;
    eachNear(grid, px, py, best, (k) => {
      const o = strays[k]!;
      if (o.i === e.i || o.own.level !== e.own.level) return;
      const d = Math.hypot(xs[o.i]! - px, ys[o.i]! - py);
      if (d < best) [best, hit] = [d, k];
    });
    return hit;
  });
  const links: Seg[] = [];
  nearest.forEach((k, j) => {
    if (k <= j || nearest[k] !== j) return;
    const a = strays[j]!;
    const b = strays[k]!;
    links.push({ u: a.i, v: b.i, cost: Math.max(a.own.cost, b.own.cost), level: a.own.level });
  });
  return links;
}

/** Cut each line where others join it: a node at each cut, the joining end linked to it, and
 *  the line's pieces in place of it. The segment itself becomes its last piece. */
function cutLines(xs: number[], ys: number[], segs: Seg[], cuts: Map<number, Cut[]>): Seg[] {
  const links: Seg[] = [];
  for (const [si, list] of cuts) {
    const s = segs[si]!;
    list.sort((a, b) => a.t - b.t);
    let prev = s.u;
    const ax = xs[s.u]!;
    const ay = ys[s.u]!;
    const dx = xs[s.v]! - ax;
    const dy = ys[s.v]! - ay;
    for (const c of list) {
      const mid = xs.length;
      xs.push(ax + c.t * dx);
      ys.push(ay + c.t * dy);
      links.push({ u: prev, v: mid, cost: s.cost, level: s.level }, { u: c.end, v: mid, cost: c.cost, level: s.level });
      prev = mid;
    }
    s.u = prev;
  }
  return links;
}

/** Cut every segment to DENSIFY_M or less and lay the graph out flat. */
function densify(xs: number[], ys: number[], segs: Seg[]): TrailNetwork {
  const eu: number[] = [];
  const ev: number[] = [];
  /** an edge's cost, and its class's cost a metre */
  const ecost: number[] = [];
  const eper: number[] = [];
  for (const s of segs) {
    if (s.u === s.v) continue;
    const ax = xs[s.u]!;
    const ay = ys[s.u]!;
    const bx = xs[s.v]!;
    const by = ys[s.v]!;
    const L = unitsToM(ax, ay, bx, by);
    const k = Math.max(1, Math.ceil(L / DENSIFY_M));
    let prev = s.u;
    for (let j = 1; j <= k; j++) {
      let cur = s.v;
      if (j < k) {
        cur = xs.length;
        xs.push(ax + ((bx - ax) * j) / k);
        ys.push(ay + ((by - ay) * j) / k);
      }
      eu.push(prev);
      ev.push(cur);
      ecost.push((L / k) * s.cost);
      eper.push(s.cost);
      prev = cur;
    }
  }

  const n = xs.length;
  const { start, edge } = incidence(n, eu, ev);
  const to = new Int32Array(edge.length);
  const cost = new Float64Array(edge.length);
  const pref = new Float64Array(n);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (start[i] === start[i + 1]) continue;
    let cheapest = Infinity;
    for (let k = start[i]!; k < start[i + 1]!; k++) {
      const e = edge[k]!;
      to[k] = eu[e] === i ? ev[e]! : eu[e]!;
      cost[k] = ecost[e]!;
      cheapest = Math.min(cheapest, eper[e]!);
    }
    pref[i] = 1 / cheapest;
    bucket(grid, cellKey(Math.floor(xs[i]! / CELL), Math.floor(ys[i]! / CELL)), i);
  }
  return { n, x: Float64Array.from(xs), y: Float64Array.from(ys), pref, start, to, cost, grid };
}

/** Where a node is. */
export function nodeAt(net: TrailNetwork, i: number): LatLon {
  return fromGlobal(net.x[i]!, net.y[i]!);
}

/** Nodes within `radiusM` of a point (global units), each with its distance in metres. */
export function nodesNear(net: TrailNetwork, x: number, y: number, radiusM: number): { i: number; d: number }[] {
  const mpu = metresPerUnit(y);
  const out: { i: number; d: number }[] = [];
  eachNear(net.grid, x, y, radiusM / mpu, (i) => {
    const d = Math.hypot(net.x[i]! - x, net.y[i]! - y) * mpu;
    if (d <= radiusM) out.push({ i, d });
  });
  return out;
}

/**
 * Cheapest-path search over the network, reusable: its arrays are the network's size and are
 * reset by what the last search touched, not refilled, since a match runs thousands of short
 * searches over a network of a few hundred thousand nodes.
 */
export class Searcher {
  readonly dist: Float64Array;
  readonly prev: Int32Array;
  private touched: number[] = [];
  private readonly settledAt: Int32Array;
  private stamp = 0;
  private hk: number[] = [];
  private hv: number[] = [];

  constructor(private readonly net: TrailNetwork) {
    this.dist = new Float64Array(net.n).fill(Infinity);
    this.prev = new Int32Array(net.n).fill(-1);
    this.settledAt = new Int32Array(net.n);
  }

  /**
   * Costs from `from` to every node within `limit`, stopping early once every target is
   * settled. With `toward`, an A* search: the heuristic is the straight-line metres to it,
   * which never overestimates, since every class costs at least 1 a metre.
   */
  run(from: number, limit: number, targets?: readonly number[], toward?: number): void {
    const { net, dist, prev } = this;
    for (const i of this.touched) {
      dist[i] = Infinity;
      prev[i] = -1;
    }
    this.touched = [from];
    this.stamp++;
    let waiting = 0;
    if (targets) {
      for (const t of targets) if (this.settledAt[t] !== -this.stamp) {
        this.settledAt[t] = -this.stamp;
        waiting++;
      }
    }
    const h =
      toward === undefined
        ? () => 0
        : (i: number) => unitsToM(net.x[i]!, net.y[i]!, net.x[toward]!, net.y[toward]!);
    dist[from] = 0;
    this.hk.length = 0;
    this.hv.length = 0;
    this.push(h(from), from);
    while (this.hk.length) {
      const [, u] = this.pop();
      if (this.settledAt[u] === this.stamp) continue;
      if (this.settledAt[u] === -this.stamp && --waiting === 0) {
        this.settledAt[u] = this.stamp;
        return;
      }
      this.settledAt[u] = this.stamp;
      if (u === toward) return;
      const du = dist[u]!;
      if (du > limit) return;
      for (let e = net.start[u]!; e < net.start[u + 1]!; e++) {
        const v = net.to[e]!;
        const nd = du + net.cost[e]!;
        if (nd < dist[v]!) {
          if (dist[v] === Infinity) this.touched.push(v);
          dist[v] = nd;
          prev[v] = u;
          this.push(nd + h(v), v);
        }
      }
    }
  }

  /** The nodes from the last search's start to `to`, or null when it wasn't reached. */
  path(to: number): number[] | null {
    if (this.dist[to] === Infinity) return null;
    const out: number[] = [];
    for (let u = to; u !== -1; u = this.prev[u]!) out.push(u);
    return out.reverse();
  }

  /** The cheapest way from `from` to `to`, or null when none costs `limit` or less. */
  pathWithin(from: number, to: number, limit: number): number[] | null {
    this.run(from, limit, undefined, to);
    return this.dist[to]! <= limit ? this.path(to) : null;
  }

  private push(k: number, v: number): void {
    const { hk, hv } = this;
    let i = hk.length;
    hk.push(k);
    hv.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p]! <= k) break;
      hk[i] = hk[p]!;
      hv[i] = hv[p]!;
      i = p;
    }
    hk[i] = k;
    hv[i] = v;
  }

  private pop(): [number, number] {
    const { hk, hv } = this;
    const top: [number, number] = [hk[0]!, hv[0]!];
    const k = hk.pop()!;
    const v = hv.pop()!;
    const n = hk.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const m = r < n && hk[r]! < hk[l]! ? r : l;
        if (hk[m]! >= k) break;
        hk[i] = hk[m]!;
        hv[i] = hv[m]!;
        i = m;
      }
      hk[i] = k;
      hv[i] = v;
    }
    return top;
  }
}
