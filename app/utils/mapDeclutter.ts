/**
 * A pin on the route map, for deciding which ones stand: its tier (0 a night; 1 a hike end,
 * the trailhead, the trail end, the route's ends and finish; 2 a waypoint; 3 a place) and
 * where its tip is on screen, in pixels.
 */
export interface MapMark {
  tier: number;
  x: number;
  y: number;
}

/**
 * Which pins shrink to a dot, one answer a mark (Ryan, 2026-12-07, agreeing to: "always
 * show nights and hike ends, then your waypoints, then places, and shrink a lower-priority
 * pin to a dot when it would overlap another"). A tier at a time, and in the order given
 * within one, a pin stands unless its drop would land within `reachPx` of a pin already
 * standing that it gives way to, and then it's a dot at its point:
 *  - a night gives way to nothing;
 *  - a hike end only to a night: the trail end and the hotel in one town are one place to
 *    the eye, and the hotel is the one that says where the day leaves you (Ryan,
 *    2026-12-07: "night wins"). Two hike ends both stand;
 *  - a waypoint or a place to anything standing.
 * A dot blocks nothing, so a run of places along a street dots every other one rather than
 * all but the first.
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
    const yieldsTo = (s: MapMark) => (m.tier === 1 ? s.tier === 0 : m.tier > 1);
    if (standing.some((s) => yieldsTo(s) && Math.hypot(s.x - m.x, s.y - m.y) < reachPx)) dot[i] = true;
    else standing.push(m);
  }
  return dot;
}
