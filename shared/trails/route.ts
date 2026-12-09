/**
 * A route through points someone placed: each one onto the nearest trail, and the trails
 * between them. What dragging the line, and the anchors a drawn line leaves, are built on.
 */
import type { LatLon } from "../routeCodec";
import { fromGlobal, toGlobal } from "./tiles";
import { nodesNear, Searcher, unitsToM, type TrailNetwork } from "./network";
import type { Stretch } from "./match";

/** How far from a placed point a trail is looked for, close in. */
const ANCHOR_REACH_M = 60;
/** How far a press lands from the trail it means, in the map's pixels: a fingertip. */
const PLACED_OFF_PX = 20;
/** The reach at most, however far out the map is. */
const MAX_ANCHOR_REACH_M = 400;

/** The reach for a point placed where a pixel of the map is `mPerPx` metres: a line dragged
 *  onto a trail at zoom 12 lands a fingertip, some 250 m, from it, and is still meant for it. */
export function anchorReachAt(mPerPx?: number): number {
  if (!mPerPx || !(mPerPx > 0)) return ANCHOR_REACH_M;
  return Math.min(MAX_ANCHOR_REACH_M, Math.max(ANCHOR_REACH_M, PLACED_OFF_PX * mPerPx));
}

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
 * The most a way along the trails between two places may cost before it is no way between
 * them: five times the straight line, and a kilometre. A straight stroke up a slope means its
 * switchbacks, five times as long; past this the two are joined by a straight line instead.
 */
export const wayLimit = (straightM: number) => 5 * straightM + 1000;

/**
 * One leg per pair of consecutive anchors: the cheapest way along the trails, or a straight
 * line, marked off the trail, where an anchor has no trail near it or no way joins the two
 * within wayLimit of the distance between them. `searcher` is the network's own, kept by a
 * caller that asks again and again (the service, on every move of a drag).
 */
export function routeBetween(net: TrailNetwork, anchors: readonly LatLon[], reachM = ANCHOR_REACH_M, searcher = new Searcher(net)): Stretch[] {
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
      const path = searcher.pathWithin(a, b, wayLimit(unitsToM(net.x[a]!, net.y[a]!, net.x[b]!, net.y[b]!)));
      if (path) {
        legs.push({ points: path.map((i) => fromGlobal(net.x[i]!, net.y[i]!)), onTrail: true });
        continue;
      }
    }
    legs.push({ points: [at(k - 1), at(k)], onTrail: false });
  }
  return legs;
}
