import type { DayPatch } from "~~/shared/ops";
import { dayColorSequence } from "~~/shared/categories";
import { dayEnds as endsForDays, lastOwnedDayIndex, nextOwnedDay } from "~~/shared/tripPlan";
import { sameRanges, type TripDayRange } from "~~/shared/tripDay";
import { cumulativeM, decodePolyline, lineToTrail } from "~~/shared/polyline";
import { dryCarries, longestCarryForDay } from "~~/shared/dryCarry";
import { dayRangesOf, hikeStretches, isPerHike, trailLines, type TrailLine } from "~~/shared/hikes";
import { daySum, hikeReadings, sameReading, type DayProfileStretch, type HikeReading } from "~~/shared/hikeReadings";
import { parseProfile } from "~~/shared/profile";
import { routeLengthM } from "~~/shared/trailDistance";
import type { DayFacts } from "~~/shared/dayFacts";
import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import type { ComputedRef, Ref } from "vue";

/** How near a day's start or end the route's own trailhead or end pin has to be for the
 *  day's row to say it: a readout's step, the precision the distance column reads to. */
const ROUTE_END_FOLD_M = 100;

/**
 * The route-facing state of a trip plan.
 *
 * The panel has a sizeable visual surface, but this cluster is not presentation: it
 * decides which stretch a day owns, where a waypoint belongs, and which two stored
 * days a dragged boundary updates. Keeping it here makes that state independently
 * readable and keeps the panel responsible for laying the answer out.
 */
export type { DayProfileStretch };

/**
 * `next`, with `was`'s own element wherever the two say the same thing, and `was` itself when
 * every one of them does.
 *
 * A day's rows are read again whenever any of them changes, because a day's walk is among
 * them, and so every reading below was a new array after a row's name, note or time had moved
 * no ground at all. Each new array is a change to whatever reads it: the map took one as a new
 * route and drew it again from the start (its day lines, their layers, its day-end pins), and
 * the route's chart and each day's own chart drew their paths again. Kept where they say the
 * same, so what's drawn from them is drawn again only when it changes.
 */
function steady<T>(was: readonly T[] | undefined, next: T[], same: (a: T, b: T) => boolean = Object.is): T[] {
  if (!was) return next;
  const out = next.map((x, k) => (k < was.length && same(was[k]!, x) ? was[k]! : x));
  return out.length === was.length && out.every((x, k) => x === was[k]) ? (was as T[]) : out;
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
  /** a day's row key, which names its untouched walk (walkIdOf): the editor's, whose
   *  unstored days have no id of their own; the day's id otherwise */
  keyOf?: (d: TripDay | null, i: number) => string;
}

export function useTrailPlanRoute({ snapshot, stored, days, controller, keyOf }: TrailPlanRouteInput) {
  // A trip of several trails sets the list's own route aside (shared/hikes): its hikes
  // walk their own, and nothing is drawn or measured along the other.
  const perHike = computed(() => isPerHike(snapshot.value));
  const routePoints = computed(() => (perHike.value ? [] : decodePolyline(snapshot.value.routeGeometry ?? "")));
  /** the list's own trail's length, on a list that follows one */
  const trailM = computed(() => (perHike.value ? undefined : snapshot.value.trailDistanceM));
  const routeLines = computed(() => trailLines(snapshot.value.routes));
  // Each hike's stretch (shared/hikes hikeStretches). On a one-trail list, between its
  // walk's two ends where both were picked, and otherwise on from the one before for its
  // typed distance: a blank day owns no ground, and the neutral tail is deliberately left
  // unassigned until someone gives it a distance, rather than inventing an even allocation.
  const stretches = computed(() =>
    hikeStretches(days.value, { main: routePoints.value, trailM: trailM.value, routes: routeLines.value }, keyOf),
  );
  // Each day's stretch of a one-trail list's route, its hikes' together. A row's name,
  // note or time changes its day's entries, which the stretches read for the walk's ends,
  // and moves no day's ground: the same stretches keep the same array, so the map's day
  // lines, the profile and every reading off them don't redraw for it.
  const ranges = computed<TripDayRange[]>((was) => {
    const next = dayRangesOf(stretches.value, days.value.length);
    return was && sameRanges(was, next) ? was : next;
  });
  /**
   * A pin's distance along, in the days' metres. A pin is placed on the stored line and
   * keeps the line's metres; the days, the profile and the trail's length are the
   * trail's, which the simplified line measures short of (shared/polyline lineToTrail).
   * Every comparison of a pin with a day goes through this.
   */
  const scale = computed(() =>
    lineToTrail(routePoints.value.length > 1 ? cumulativeM(routePoints.value).at(-1)! : 0, trailM.value),
  );
  const onTrail = (alongM: number) => alongM * scale.value;
  // ---- each hike, and each day as its hikes together ----
  // The editor's Trip tab and the share page's Trip view say a day the same way, so both
  // read it from here rather than each working it out and drifting apart.
  const profile = computed(() => (perHike.value ? [] : parseProfile(snapshot.value.trailProfile)));
  /** the list's own trail, on a list that follows one */
  const mainLine = computed((): TrailLine | undefined =>
    perHike.value
      ? undefined
      : { points: routePoints.value, trailM: trailM.value, profile: profile.value, ascentM: snapshot.value.trailAscentM },
  );
  /**
   * What each hike is like, read off the trail it walks (shared/hikeReadings): how far,
   * what it climbs and drops, the facts of its ground and its stretch of the chart. A
   * climb is READ OFF the profile rather than typed: the route already knows it, so asking
   * twice is asking for a disagreement. A typed value still wins, and a derived one says
   * nothing until the hike has a distance to take its share of the route by (shownHeightM).
   */
  const hikes = computed<HikeReading[]>((was) =>
    steady(was, hikeReadings(days.value, stretches.value, { main: mainLine.value, routes: routeLines.value }), sameReading),
  );
  /** each day's hikes' readings, in the order they happen */
  const dayHikes = computed<HikeReading[][]>((was) => {
    const out: HikeReading[][] = days.value.map(() => []);
    stretches.value.forEach((s, k) => out[s.day]!.push(hikes.value[k]!));
    return steady(was, out, (a, b) => a.length === b.length && a.every((r, k) => r === b[k]));
  });
  /** a hike's reading, by its walk's id as the day's rows give it */
  const hikeOf = (walkId: string): HikeReading | undefined => {
    const k = stretches.value.findIndex((s) => s.walkId === walkId);
    return k < 0 ? undefined : hikes.value[k];
  };
  /** how far each day walks, its hikes together: a stretch's length where its ends placed
   *  it, else the distance typed */
  const dayDistancesM = computed<number[]>((was) => steady(was, dayHikes.value.map((hs) => daySum(hs, "distanceM") ?? 0)));
  // by the count alone, which is all the colours are read from: `days` is a new array on
  // every edit that adds, takes away or reorders a day, and most of those keep the count
  const dayCount = computed(() => days.value.length);
  const dayColors = computed(() => dayColorSequence(dayCount.value));

  const restFromM = computed(() => ranges.value.at(-1)?.toM ?? 0);
  const hasRest = computed(() => (trailM.value ?? 0) > restFromM.value + 1);

  // The pins on the list's own route, in order: a hike's are on its own trail
  // (Waypoint.routeId). A waypoint's chainage is its order. There is no independent sort
  // order to maintain or allow to drift from the line it describes.
  const waypoints = computed(() =>
    perHike.value ? [] : (snapshot.value.waypoints ?? []).filter((w) => !w.routeId).sort((a, b) => a.alongM - b.alongM),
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

  /**
   * THE ROUTE'S OWN ENDS, in the rows that already say them (Ryan, 2026-12-20: day 1 listed
   * Trailhead, Trailhead 0.0 mi, End 8.5 mi and Trail end, four rows for two places). The
   * route's trailhead pin on the ground a day starts from is that day's Trailhead, and its
   * end pin where a day stops is that day's Trail end: each lends the row its distance, and
   * its own row goes from the day. Within a readout's step (ROUTE_END_FOLD_M), the precision
   * the column reads to. A route end anywhere else on a day (a day typed past where a drawn
   * route stops) is a place of its own, and keeps its row. Both stay on the map.
   */
  const foldedEnds = computed(() =>
    ranges.value.map((r, i) => {
      const pins = grouped.value.byDay[i] ?? [];
      if (!(r.toM > r.fromM)) return { start: undefined, end: undefined };
      const near = (w: Waypoint, m: number) => Math.abs(onTrail(w.alongM) - m) <= ROUTE_END_FOLD_M;
      return {
        start: pins.find((w) => w.kind === "trailhead" && near(w, r.fromM)),
        end: pins.find((w) => w.kind === "end" && near(w, r.toM)),
      };
    }),
  );
  /** each day's pins as its rows list them: the route's ends its Trailhead and Trail end
   *  carry (foldedEnds) left out */
  const dayPins = computed(() =>
    grouped.value.byDay.map((pins, i) => {
      const { start, end } = foldedEnds.value[i] ?? {};
      return start || end ? pins.filter((w) => w !== start && w !== end) : pins;
    }),
  );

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

  /** the route's length, or the days' together when they walk further than it */
  const routeM = computed(() => routeLengthM(trailM.value, dayDistancesM.value));
  /** each day's stretch of the profile, for the chart on its hike row: its one hike's,
   *  null on a day with no ground on it or more than one hike to chart */
  const dayProfiles = computed<(DayProfileStretch | null)[]>((was) =>
    steady(was, dayHikes.value.map((hs) => (hs.length === 1 ? hs[0]!.profile : null))),
  );
  // Each day's climb and descent, its hikes' together. Nothing in the app writes
  // TripDay.descentM, so without the derived figure every day fell back to "descends what
  // it climbs", which is wrong on a route that ends lower than it starts.
  const climbFor = (i: number) => daySum(dayHikes.value[i] ?? [], "ascentM");
  const descentFor = (i: number) => daySum(dayHikes.value[i] ?? [], "descentM");
  /** the camp's altitude, the high point, the longest climb and the steepest stretch
   *  (shared/dayFacts) of where each day's walking ends, null on a day with no ground */
  const facts = computed<(DayFacts | null)[]>((was) => steady(was, dayHikes.value.map((hs) => hs.at(-1)?.facts ?? null)));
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
    dayHikes,
    dayPins,
    foldedEnds,
    hikeOf,
    perHike,
    stretches,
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
