import { isRouteEnd } from "~~/shared/ops";
import { counted } from "~~/shared/tidyText";
import type { ListSnapshot } from "~~/shared/types";

type Pinned = Pick<ListSnapshot, "waypoints">;

/** How many waypoints a new line for the list's route takes with it (the reducer's
 *  routeGeometry case): the ones somebody placed. Its two ends come back with the new line,
 *  and a pin on a hike's own route isn't on this one. */
export const placedWaypoints = (list: Pinned): number =>
  (list.waypoints ?? []).filter((w) => !w.routeId && !isRouteEnd(w)).length;

/** The question before a map file takes the place of a route: the header's and the Trip tab's. */
export function replaceRouteAsk(list: Pinned, fileName: string) {
  const n = placedWaypoints(list);
  const lost = n ? ` ${counted(n, "waypoint")} on the old route ${n === 1 ? "is" : "are"} removed.` : "";
  return {
    title: "Replace the route?",
    message: `The route in “${fileName}” takes the place of the one on the map, for the whole trip.${lost}`,
    confirmLabel: "Replace route",
  };
}
