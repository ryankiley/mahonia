import type { DayPatch } from "~~/shared/ops";
import { dayColorSequence } from "~~/shared/categories";
import { dayEnds as endsForDays, dayRanges, lastOwnedDayIndex, nextOwnedDay, shownHeightM } from "~~/shared/tripPlan";
import { dayFactsForRanges } from "~~/shared/dayFacts";
import { dryCarries, longestCarryForDay } from "~~/shared/dryCarry";
import { dayClimbs, parseProfile } from "~~/shared/profile";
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
  // A blank day owns no ground. The neutral tail is deliberately left unassigned
  // until someone gives it a distance, rather than inventing an even allocation.
  const dayDistancesM = computed(() => days.value.map((day) => day?.distanceM ?? 0));
  const dayColors = computed(() => dayColorSequence(days.value.length));
  const ranges = computed(() => dayRanges(dayDistancesM.value));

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
    const dayFor = (alongM: number) => {
      // Half-open ranges put a boundary pin at the beginning of its following day.
      const i = ranges.value.findIndex(
        (range) => range.toM > range.fromM && alongM >= range.fromM && alongM < range.toM,
      );
      if (i >= 0) return i;
      // The final endpoint has no following day, so it belongs to the final owned one.
      if (restFromM.value > 0 && alongM === restFromM.value)
        return lastOwnedDayIndex(dayDistancesM.value);
      return -1;
    };
    for (const waypoint of waypoints.value) {
      const i = dayFor(waypoint.alongM);
      if (i >= 0) byDay[i]!.push(waypoint);
      else rest.push(waypoint);
    }
    return { byDay, rest };
  });

  const traceM = ref<number | null>(null);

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
    waypoints.value.filter((waypoint) => waypoint.kind === "end").map((waypoint) => waypoint.alongM),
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
  /**
   * Each day's climb and descent, READ OFF the profile rather than typed: the route already
   * knows them, so asking twice is asking for a disagreement. A typed value still wins
   * (the day's ascentM is the override, as the trail's own distance is), and a derived one
   * says nothing until the day has a distance to take its share of the route by: without
   * that, a blank day read "0 ft", a measurement of flat ground where there is only an
   * unanswered question (shownHeightM).
   */
  const climbs = computed(() =>
    dayClimbs(profile.value, dayDistancesM.value, snapshot.value.trailDistanceM, snapshot.value.trailAscentM),
  );
  const climbFor = (i: number) =>
    shownHeightM(days.value[i]?.ascentM, days.value[i]?.distanceM, climbs.value[i]?.ascentM);
  // Nothing in the app writes TripDay.descentM, so without the derived figure every day fell
  // back to "descends what it climbs", which is wrong on a route that ends lower than it starts.
  const descentFor = (i: number) =>
    shownHeightM(days.value[i]?.descentM, days.value[i]?.distanceM, climbs.value[i]?.descentM);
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
  const carries = computed(() => dryCarries(waterPins.value, routeM.value));
  const dayCarries = computed(() => ranges.value.map((range) => longestCarryForDay(carries.value, range)));

  return {
    climbFor,
    dayCarries,
    descentFor,
    facts,
    finishIndex,
    profile,
    routeM,
    waterPins,
    dayColors,
    dayDistancesM,
    dayEnds,
    finishDayIndex,
    grouped,
    hasRest,
    onBoundary,
    ranges,
    restFromM,
    routeFinishM,
    traceM,
    waypoints,
  };
}
