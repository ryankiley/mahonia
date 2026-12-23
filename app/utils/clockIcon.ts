import type { IconChild, IconNode } from "./icon";

/** Hand lengths in the icon set's 24-unit box, inside Central's dial (radius 9); the
 *  minute hand reads longer, as on a face. */
const MINUTE_HAND = 4.5;
const HOUR_HAND = 3.1;

/** A point on the dial, clockwise from twelve, as an SVG coordinate pair. */
function polar(angle: number, length: number): string {
  return `${(12 + length * Math.sin(angle)).toFixed(2)} ${(12 - length * Math.cos(angle)).toFixed(2)}`;
}

/**
 * A clock face whose hands read the walking time beside it, for the hike's row in the
 * editor and on the share page.
 *
 * The icon set's clock shows one time (`M12 8V12L14.5 14.5`, ten past twelve), so it can't
 * be picked to match a duration. The icon prop takes a plain array though, so the hands
 * are computed here, on Central's own dial in the same 24-unit box the set draws in. Like
 * the set's glyphs, the parts carry no stroke width and take the <svg>'s.
 */
export function clockIcon(hours: number | undefined): IconNode {
  // An empty dial when there is no estimate (a day with no distance yet): the figure
  // beside it prints "—", and a face with no hands states no time, which is the claim.
  const dial: IconChild = ["circle", { cx: "12", cy: "12", r: "9", stroke: "currentColor" }, [2.1, 19.8]];
  if (hours == null) return [dial];
  // Nearest HALF hour, so a 4 h 39 day reads half past four rather than rounding to five.
  // Never fewer than one half: both hands straight up reads as no time at all.
  const halves = Math.max(1, Math.round(hours * 2));
  const onHalf = halves % 2 === 1;
  const h = (halves / 2) % 12 || 12; // 12 rather than 0 at the wrap
  const rad = (deg: number) => deg * (Math.PI / 180);
  // The hour hand CREEPS with the minutes: at half past it sits between the two hours,
  // as a real face does, so a half-hour reads as a half and not as a loose minute hand.
  const hour = polar(rad((h % 12) * 30), HOUR_HAND);
  const minute = polar(onHalf ? rad(180) : 0, MINUTE_HAND);
  return [
    dial,
    ["path", { d: `M${minute}L12 12L${hour}`, stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" }],
  ];
}
