import type { DayPatch } from "~~/shared/ops";
import { dayColorSequence } from "~~/shared/categories";
import { dayEnds as endsForDays, lastOwnedDayIndex, nextOwnedDay, shownHeightM } from "~~/shared/tripPlan";
import { sameRanges, tripDayRanges, type TripDayRange } from "~~/shared/tripDay";
import { cumulativeM, decodePolyline, lineToTrail } from "~~/shared/polyline";
import { dayFactsForRanges } from "~~/shared/dayFacts";
import { dryCarries, longestCarryForDay } from "~~/shared/dryCarry";
import { dayClimbsForRanges, parseProfile, profileStretch } from "~~/shared/profile";
import { routeLengthM } from "~~/shared/trailDistance";
import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import type { ComputedRef, Ref } from "vue";

/**
 * The route-facing state of a trip plan.
 *
 * The panel has a sizeable visual surface, but this cluster is not presentation: it
 * decides which stretch a day owns, where a waypoint belongs, and which two stored
 * days a dragged boundary updates. Keeping it here makes that state independently
 * readable and keeps the panel responsible for laying the answer out.
 */
/** a day's stretch of the route's profile, for the chart on its hike (DayProfile): the
 *  heights, where along the route it starts, and its length, as the one cut the chart takes */
export interface DayProfileStretch {
  profile: number[];
  fromM: number;
  lengthsM: [number];
}

interface TrailPlanRouteController {
  updateDay: (id: string, patch: DayPatch) => void;
}

interface TrailPlanRouteInput {
  snapshot: Readonly<Ref<ListSnapshot>>;
  stored: Readonly<ComputedRef<TripDay[]>>;
  days: Readonly<ComputedRef<(TripDay | null)[]>>;
  /** absent on a share link, whose reader moves nothing: onBoundary does nothing then */
  controller?: TrailPlanRouteController;
}

export function useTrailPlanRoute({ snapshot, stored, days, controller }: TrailPlanRouteInput) {
  // Each day's stretch: between its walk's two ends where both were picked, and otherwise
  // on from the day before for its typed distance (shared/tripDay tripDayRanges). A blank
  // day owns no ground. The neutral tail is deliberately left unassigned until someone
  // gives it a distance, rather than inventing an even allocation.
  const routePoints = computed(() => decodePolyline(snapshot.value.routeGeometry ?? ""));
  // A row's name, note or time changes its day's entries, which this reads for the walk's
  // ends, and moves no day's ground: the same stretches keep the same array, so the map's
  // day lines, the profile and every reading off them don't redraw for it.
  const ranges = computed<TripDayRange[]>((was) => {
    const next = tripDayRanges(days.value, routePoints.value, snapshot.value.trailDistanceM);
    return was && sameRanges(was, next) ? was : next;
  });
  /**
   * A pin's distance along, in the days' metres. A pin is placed on the stored line and
   * keeps the line's metres; the days, the profile and the trail's length are the
   * trail's, which the simplified line measures short of (shared/polyline lineToTrail).
   * Every comparison of a pin with a day goes through this.
   */
  const scale = computed(() =>
    lineToTrail(routePoints.value.length > 1 ? cumulativeM(routePoints.value).at(-1)! : 0, snapshot.value.trailDistanceM),
  );
  const onTrail = (alongM: number) => alongM * scale.value;
  /** how far each day walks: its stretch's length where its ends placed it, else typed */
  const dayDistancesM = computed(() =>
    ranges.value.map((r, i) => (r.placed ? r.toM - r.fromM : (days.value[i]?.distanceM ?? 0))),
  );
  const dayColors = computed(() => dayColorSequence(days.value.length));

  const restFromM = computed(() => ranges.value.at(-1)?.toM ?? 0);
  const hasRest = computed(() => (snapshot.value.trailDistanceM ?? 0) > restFromM.value + 1);

  // A waypoint's chainage is its order. There is no independent sort order to
  // maintain or allow to drift from the line it describes.
  const waypoints = computed(() =>
    [...(snapshot.value.waypoints ?? [])].sort((a, b) => a.alongM - b.alongM),
  );

  /** Waypoints grouped by the day stretch that contains them (or unclaimed ground). */
  const grouped = computed(() => {
    const byDay: Waypoint[][] = ranges.value.map(() => []);
    const rest: Waypoint[] = [];
    const dayFor = (lineM: number) => {
      const alongM = onTrail(lineM);
      // Half-open ranges put a boundary pin at the beginning of its following day.
      const i = ranges.value.findIndex(
        (range) => range.toM > range.fromM && alongM >= range.fromM && alongM < range.toM,
      );
      if (i >= 0) return i;
      // The final endpoint has no following day, so it belongs to the final owned one.
      if (restFromM.value > 0 && Math.abs(alongM - restFromM.value) < 1)
        return lastOwnedDayIndex(dayDistancesM.value);
      return -1;
    };
    for (const waypoint of waypoints.value) {
      const i = dayFor(waypoint.alongM);
      if (i >= 0) byDay[i]!.push(waypoint);
      // past the last day's end; a pin on ground a bus skipped between two placed days
      // belongs to no day and to no tail either, and stays on the map
      else if (onTrail(waypoint.alongM) >= restFromM.value) rest.push(waypoint);
    }
    return { byDay, rest };
  });

  const traceM = ref<number | null>(null);
  /** the cursor read where it's drawn, by the map's own watcher: a page that passed the
   *  value would re-render whole on every pointer move over a chart */
  const traceAt = () => traceM.value;

  /**
   * A boundary trades ground between adjacent owned days. The final boundary instead
   * trades against the unclaimed tail. One update per affected day is the persistent
   * outcome of an entire drag, never a stream of pointer-move writes.
   */
  function onBoundary({ index, alongM }: { index: number; alongM: number }) {
    const from = ranges.value[index]?.fromM;
    const id = stored.value[index]?.id;
    if (!controller || from == null || !id) return;

    // Capture both original boundaries before an update recomputes the live ranges.
    const nextIndex = nextOwnedDay(dayDistancesM.value, index);
    const next = nextIndex >= 0 ? ranges.value[nextIndex] : undefined;
    const nextId = nextIndex >= 0 ? stored.value[nextIndex]?.id : undefined;
    controller.updateDay(id, { distanceM: Math.max(1, Math.round(alongM - from)) });
    if (next && nextId)
      controller.updateDay(nextId, { distanceM: Math.max(1, Math.round(next.toM - alongM)) });
  }

  const endPinsAtM = computed(() =>
    waypoints.value.filter((waypoint) => waypoint.kind === "end").map((waypoint) => onTrail(waypoint.alongM)),
  );
  const dayEnds = computed(() =>
    endsForDays({
      ranges: ranges.value,
      dayDistancesM: dayDistancesM.value,
      hasRest: hasRest.value,
      endPinsAtM: endPinsAtM.value,
    }),
  );
  // The sentence beneath a day still needs to call its last stop a finish when an
  // end pin renders that finish in its own row. Deliberately omit those pins here:
  // this answers the day's semantic end, not whether the panel should repeat it.
  const finishDayIndex = computed(() => hasRest.value ? -1 : lastOwnedDayIndex(dayDistancesM.value));
  const routeFinishM = computed(() =>
    dayEnds.value.find((end) => end?.kind === "finish")?.alongM ?? null,
  );

  // ---- what each day's ground is like ----
  // The editor's Trip tab and the share page's Trip view say a day the same way, so both
  // read it from here rather than each working it out and drifting apart.
  const profile = computed(() => parseProfile(snapshot.value.trailProfile));
  /** the route's length, or the days' together when they walk further than it */
  const routeM = computed(() => routeLengthM(snapshot.value.trailDistanceM, dayDistancesM.value));
  /** each day's stretch of the profile and how long it is, for the chart on its hike row;
   *  null on a day with no ground on it */
  const dayProfiles = computed(() =>
    ranges.value.map((r): DayProfileStretch | null => {
      const stretch = profileStretch(profile.value, routeM.value, r.fromM, r.toM);
      return stretch.length ? { profile: stretch, fromM: r.fromM, lengthsM: [Math.min(r.toM, routeM.value) - r.fromM] } : null;
    }),
  );
  /**
   * Each day's climb and descent, READ OFF the profile rather than typed: the route already
   * knows them, so asking twice is asking for a disagreement. A typed value still wins
   * (the day's ascentM is the override, as the trail's own distance is), and a derived one
   * says nothing until the day has a distance to take its share of the route by: without
   * that, a blank day read "0 ft", a measurement of flat ground where there is only an
   * unanswered question (shownHeightM).
   */
  const climbs = computed(() =>
    dayClimbsForRanges(profile.value, ranges.value, snapshot.value.trailDistanceM, snapshot.value.trailAscentM),
  );
  const climbFor = (i: number) =>
    shownHeightM(days.value[i]?.ascentM, dayDistancesM.value[i] || undefined, climbs.value[i]?.ascentM);
  // Nothing in the app writes TripDay.descentM, so without the derived figure every day fell
  // back to "descends what it climbs", which is wrong on a route that ends lower than it starts.
  const descentFor = (i: number) =>
    shownHeightM(days.value[i]?.descentM, dayDistancesM.value[i] || undefined, climbs.value[i]?.descentM);
  /** the camp's altitude, the high point, the longest climb and the steepest stretch
   *  (shared/dayFacts), null on a day with no ground */
  const facts = computed(() =>
    dayFactsForRanges(profile.value, snapshot.value.trailDistanceM, ranges.value, snapshot.value.trailAscentM),
  );
  /**
   * The day the walk finishes, for its facts line and its night row: with a profile, the
   * facts line's finish (finishDayIndex, none while route lies past the last day); without
   * one, nothing says otherwise, so the last day ends the trip.
   */
  const finishIndex = computed(() => (profile.value.length ? finishDayIndex.value : days.value.length - 1));
  // The longest stretch between water each day walks any part of (shared/dryCarry), from
  // the pins already on the route; the route's ends count as water, since you leave the
  // trailhead with it. The editor adds the hours, which are its pace model's.
  const waterPins = computed(() => waypoints.value.filter((waypoint) => waypoint.kind === "water"));
  const carries = computed(() =>
    dryCarries(waterPins.value.map((w) => ({ ...w, alongM: onTrail(w.alongM) })), routeM.value),
  );
  const dayCarries = computed(() => ranges.value.map((range) => longestCarryForDay(carries.value, range)));

  return {
    climbFor,
    dayCarries,
    descentFor,
    facts,
    finishIndex,
    profile,
    routeM,
    dayColors,
    dayDistancesM,
    dayProfiles,
    dayEnds,
    finishDayIndex,
    grouped,
    hasRest,
    onBoundary,
    onTrail,
    ranges,
    restFromM,
    routePoints,
    routeFinishM,
    traceM,
    traceAt,
    waypoints,
  };
}
