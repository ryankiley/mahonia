/**
 * What a route's reshaping does to the things placed along it. A pin is a distance along the
 * line (Waypoint.alongM), so a line that changes shape moves every distance after the change;
 * these work out where each thing now is.
 */
import type { LatLon } from "./routeCodec";
import { cumulativeM } from "./routeCodec";
import { nearestAlongM, pointAlong } from "./polyline";
import type { Waypoint } from "./types";

/** Within this of an end of the old line, a pin is AT that end, and stays at the new one's. */
const AT_END_M = 1;

/**
 * Each pin carried onto a new line by its place: the point it stood at on the old line, onto
 * the nearest point of the new. For a line that moved a little everywhere (snapped, or put
 * back to the file's), where nearest is right. A pin at either end stays at that end.
 */
export function carryPinsByPlace(oldLine: readonly LatLon[], newLine: readonly LatLon[], pins: readonly Waypoint[]): Waypoint[] {
  const oldCum = cumulativeM(oldLine);
  const newCum = cumulativeM(newLine);
  const oldEnd = oldCum.at(-1) ?? 0;
  const newEnd = Math.round(newCum.at(-1) ?? 0);
  return pins.map((w) => {
    if (w.alongM <= AT_END_M) return { ...w, alongM: 0 };
    if (w.alongM >= oldEnd - AT_END_M) return { ...w, alongM: newEnd };
    const at = pointAlong(oldLine, w.alongM, oldCum);
    return { ...w, alongM: at ? nearestAlongM(newLine, at, newCum) : Math.min(w.alongM, newEnd) };
  });
}
