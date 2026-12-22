/**
 * A pin on the route map, for deciding which ones stand: its tier (0 a night; 1 a hike end,
 * the trailhead, the trail end, the route's ends and finish; 2 a waypoint; 3 a place) and
 * where its tip is on screen, in pixels.
 */
export interface MapMark {
  tier: number;
  /** which mark of the walk's own ends it is: the route's (its end pins, its finish), or the
   *  finish as a place its last trail end was picked at */
  end?: "route" | "finish";
  x: number;
  y: number;
}

/** Whose turn it is, as indexes into `marks`: a tier at a time, and in the order given within one. */
const byTier = (marks: readonly MapMark[]) => marks.map((_, i) => i).sort((a, b) => marks[a]!.tier - marks[b]!.tier || a - b);

/**
 * Which pins shrink to a dot, one answer a mark (Ryan, 2026-12-07, agreeing to: "always
 * show nights and hike ends, then your waypoints, then places, and shrink a lower-priority
 * pin to a dot when it would overlap another"). A tier at a time, and in the order given
 * within one, a pin stands unless its drop would land within `reachPx` of a pin already
 * standing that it gives way to, and then it's a dot at its point:
 *  - a night gives way to nothing;
 *  - a hike end only to a night: the trail end and the hotel in one town are one place to
 *    the eye, and the hotel is the one that says where the day leaves you (Ryan,
 *    2026-12-07: "night wins"). Two hike ends both stand, but for the finish as a place,
 *    which gives way to the route's own end: one row says both, and two flags on
 *    one spot said it twice. On a loop that end is the trailhead's boot;
 *  - a waypoint or a place to anything standing.
 * A dot blocks nothing, so a run of places along a street dots every other one rather than
 * all but the first.
 *
 * Tips rather than the drops' middles: every pin hangs the same way off its tip, so the
 * distance between two tips is the distance between their drops.
 */
export function pinsToDot(marks: readonly MapMark[], reachPx: number): boolean[] {
  const standing: MapMark[] = [];
  const dot = marks.map(() => false);
  for (const i of byTier(marks)) {
    const m = marks[i]!;
    const yieldsTo = (s: MapMark) => (m.tier === 1 ? s.tier === 0 || (m.end === "finish" && s.end === "route") : m.tier > 1);
    if (standing.some((s) => yieldsTo(s) && Math.hypot(s.x - m.x, s.y - m.y) < reachPx)) dot[i] = true;
    else standing.push(m);
  }
  return dot;
}

/** A pin's drawn shape, for knowing what its name would cover: the width of the disc centred on its
 *  spot, the gap from the disc to the name beside it, and a dot's size. */
export interface PinShape {
  disc: number;
  gap: number;
  dot: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The map a name has to stay on: its size, and what floats over it (its buttons, its credit). */
export interface NameFrame {
  w: number;
  h: number;
  keepOut?: readonly Box[];
}
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Which side of its pin a name stands on, or none where neither side has room. */
export type NameSide = "right" | "left" | null;

/**
 * Which pins wear their name beside them, and on which side: as a phone's own map names its
 * points, to the right of the icon and level with it, or to its left where the right is taken
 * (Ryan, 2026-12-08: "don't [they] put the label off of the icon, too?"). The name is the least
 * of what a pin draws, so it gives way to everything: a pin that stands, a dot, and a name
 * already placed. The pins' own order decides whose name goes down first, as it decides which
 * pins stand (pinsToDot), so on a crowded street the night keeps its name and the bakery beside
 * it loses one. A pin shrunk to its dot has no name, and nor does a mark without one (`name`
 * unset) or one not yet measured.
 *
 * Given the map's `frame`, a name also stays on it and out from under its buttons, turning to the
 * pin's other side at the map's right edge rather than running off it (Ryan, 2026-12-08: "fit
 * won't always fit names inside").
 */
export function namesToShow(
  marks: readonly (MapMark & { name?: { w: number; h: number } })[],
  dots: readonly boolean[],
  pin: PinShape,
  frame?: NameFrame,
): NameSide[] {
  const drawn: Box[] = marks.map((m, i) => {
    const px = dots[i] ? pin.dot : pin.disc;
    return { x: m.x - px / 2, y: m.y - px / 2, w: px, h: px };
  });
  const placed: Box[] = [];
  const side: NameSide[] = marks.map(() => null);
  const onMap = (box: Box) =>
    !frame || (box.x >= 0 && box.y >= 0 && box.x + box.w <= frame.w && box.y + box.h <= frame.h && !frame.keepOut?.some((k) => overlaps(box, k)));
  const clear = (box: Box) => onMap(box) && !drawn.some((d) => overlaps(box, d)) && !placed.some((p) => overlaps(box, p));
  for (const i of byTier(marks)) {
    const m = marks[i]!;
    if (dots[i] || !m.name?.w) continue;
    const { w, h } = m.name;
    const y = m.y - h / 2;
    const right = { x: m.x + pin.disc / 2 + pin.gap, y, w, h };
    const left = { x: m.x - pin.disc / 2 - pin.gap - w, y, w, h };
    const box = clear(right) ? right : clear(left) ? left : null;
    if (!box) continue;
    placed.push(box);
    side[i] = box === right ? "right" : "left";
  }
  return side;
}
