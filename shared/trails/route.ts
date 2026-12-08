/**
 * A route through points someone placed: each one onto the nearest trail, and the trails
 * between them. What dragging the line, and the anchors a drawn line leaves, are built on.
 */
import type { LatLon } from "../routeCodec";
import { fromGlobal, toGlobal } from "./tiles";
import { nodesNear, Searcher, unitsToM, type TrailNetwork } from "./network";
import type { Stretch } from "./match";

/** How far from a placed point a trail is looked for. */
export const ANCHOR_REACH_M = 60;

/**
 * The node a placed point lands on: the nearest, with a path counting nearer than a road at
 * the same distance (distance times the class's cost), so a point dropped between a trail and
 * the road beside it takes the trail. Null when nothing is within reach.
 */
export function landing(net: TrailNetwork, p: LatLon, reachM = ANCHOR_REACH_M): number | null {
  const [x, y] = toGlobal(p);
  let best: number | null = null;
  let score = Infinity;
  for (const c of nodesNear(net, x, y, reachM)) {
    const s = (c.d + 1) / net.pref[c.i]!;
    if (s < score) {
      score = s;
      best = c.i;
    }
  }
  return best;
}

/**
 * One leg per pair of consecutive anchors: the cheapest way along the trails, or a straight
 * line, marked off the trail, where an anchor has no trail near it or no way joins the two
 * within five times the distance between them.
 */
export function routeBetween(net: TrailNetwork, anchors: readonly LatLon[], reachM = ANCHOR_REACH_M): Stretch[] {
  const searcher = new Searcher(net);
  const landed = anchors.map((p) => landing(net, p, reachM));
  const at = (k: number): LatLon => {
    const i = landed[k];
    return i === null || i === undefined ? anchors[k]! : fromGlobal(net.x[i]!, net.y[i]!);
  };
  const legs: Stretch[] = [];
  for (let k = 1; k < anchors.length; k++) {
    const a = landed[k - 1];
    const b = landed[k];
    if (a !== null && a !== undefined && b !== null && b !== undefined) {
      const limit = 5 * unitsToM(net.x[a]!, net.y[a]!, net.x[b]!, net.y[b]!) + 1000;
      searcher.run(a, limit, undefined, b);
      const path = searcher.dist[b]! <= limit ? searcher.path(b) : null;
      if (path) {
        legs.push({ points: path.map((i) => fromGlobal(net.x[i]!, net.y[i]!)), onTrail: true });
        continue;
      }
    }
    legs.push({ points: [at(k - 1), at(k)], onTrail: false });
  }
  return legs;
}
