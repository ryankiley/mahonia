// HOW FAR A TRIP GOES, and each hike of it. Apart from shared/hikeReadings, which reads the
// climb, the facts and the chart too, and from shared/trailDistance, which the editor's first
// load carries: the editor fetches this once a list has days (useTripLength).

import { shownDays } from "./calendar";
import { hikeStretches, mainLine, trailLines, typedOf, type HikeStretch } from "./hikes";
import { ownTrailM, routeLengthM } from "./trailDistance";

type Day = Parameters<typeof typedOf>[0];

/** how far each hike walks, as shared/hikeReadings says */
export function hikeDistances(days: readonly Day[], stretches: readonly HikeStretch[], oneTrail: boolean): (number | undefined)[] {
  return stretches.map((s) => {
    const typed = typedOf(days[s.day], s.walk, "distanceM");
    if (oneTrail) return s.placed || s.piece ? s.toM - s.fromM : typed;
    return typed ?? (s.routeId ? s.toM - s.fromM : undefined);
  });
}

type Trip = Parameters<typeof ownTrailM>[0];

/**
 * How far the trip goes, in metres; 0 where nothing says. The one trail's length (ownTrailM),
 * or the days' together when they walk further than it: an itinerary can add up to more than
 * its route (a side trip, an out-and-back to water), and a figure somebody typed is never
 * quietly dropped for one read off a file. The days' are what their rows say, a day placed on
 * the route included: counting only the typed ones left a day drawn on the map out of its own
 * trip's total.
 */
export function tripLengthM(list: Trip): number {
  const days = shownDays(list);
  const main = mainLine(list);
  const trailM = ownTrailM(list);
  const stretches = hikeStretches(days, { main: main?.points ?? [], trailM, routes: trailLines(list.routes) });
  return routeLengthM(trailM, hikeDistances(days, stretches, !!main));
}
