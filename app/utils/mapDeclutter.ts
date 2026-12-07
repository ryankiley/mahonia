/**
 * A pin on the route map, for deciding which ones stand: its tier (0, the trip's own marks:
 * nights, the finish, the route's and the hike's ends; 1, the walker's waypoints; 2,
 * places) and where its tip is on screen, in pixels.
 */
export interface MapMark {
  tier: number;
  x: number;
  y: number;
}

/**
 * Which pins shrink to a dot, one answer a mark (Ryan, 2026-12-07, agreeing to: "always
 * show nights and hike ends, then your waypoints, then places, and shrink a lower-priority
 * pin to a dot when it would overlap another"). Tier 0 always stands. Everything else, a
 * tier at a time and in the order given within one, stands unless its drop would land
 * within `reachPx` of a pin already standing, and then it's a dot at its point. A dot
 * blocks nothing, so a run of places along a street dots every other one rather than all
 * but the first.
 *
 * Tips rather than the drops' middles: every pin hangs the same way off its tip, so the
 * distance between two tips is the distance between their drops.
 */
export function pinsToDot(marks: readonly MapMark[], reachPx: number): boolean[] {
  const order = marks.map((_, i) => i).sort((a, b) => marks[a]!.tier - marks[b]!.tier || a - b);
  const standing: MapMark[] = [];
  const dot = marks.map(() => false);
  for (const i of order) {
    const m = marks[i]!;
    if (m.tier > 0 && standing.some((s) => Math.hypot(s.x - m.x, s.y - m.y) < reachPx)) dot[i] = true;
    else standing.push(m);
  }
  return dot;
}
