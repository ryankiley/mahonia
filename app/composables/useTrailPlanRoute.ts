import { dayGaps, hasDayGaps } from "~~/shared/dayGaps";
import { guessDayTimes, type HikeHours } from "~~/shared/dayTimes";
import { dayHolds } from "~~/shared/tripDates";
import type { DayPatch } from "~~/shared/ops";
import { linksTrail } from "~~/shared/trailLink";
import { dayColorSequence } from "~~/shared/categories";
import { dayEnds as endsForDays, lastOwnedDayIndex, nextOwnedDay } from "~~/shared/tripPlan";
import { dayDate, dayStay, dayTimeline, isWalk, nightIsTrailEnd, nightKindOf, sameRanges, walkIdOf, type TripDayRange } from "~~/shared/tripDay";
import { locatedPlaces, trailEndIdOf, type MapPlace } from "~~/shared/places";
import { cumulativeM, decodePolyline, intoPiece, jumpsOnTrailM, lineToTrail, pointAlong, type LatLon } from "~~/shared/polyline";
import { stopOnHike } from "~~/shared/stopOnHike";
import { carryHours, dryCarries, longestCarryForDay, type DryCarry } from "~~/shared/dryCarry";
import { dayRangesOf, hikePinsOf, hikeStretches, isPerHike, ownPins, pinsByDay, trailLines, walksOf, type TrailLine } from "~~/shared/hikes";
import { daySum, hikeReadings, sameReading, type DayProfileStretch, type HikeReading } from "~~/shared/hikeReadings";
import { parseProfile } from "~~/shared/profile";
import { heightWithUnit, ownTrailM, resolveDistanceUnit, routeLengthM, rowDistance } from "~~/shared/trailDistance";
import { carryLine, factLinesFor, type FactLine } from "~/utils/dayFactLines";
import type { DayFacts } from "~~/shared/dayFacts";
import type { DayEntry, ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import type { ComputedRef, Ref } from "vue";

/** How near a day's start or end the route's own trailhead or end pin has to be for the
 *  day's row to say it: a readout's step, the precision a row's distance reads to. */
const ROUTE_END_FOLD_M = 100;

/** A day's rows as its Trailhead and Trail end read them (useTrailPlanRoute's folds). */
export interface DayFold {
  /** the pins its rows list: the route's own ends, where its Trailhead and Trail end say them, left out */
  pins: Waypoint[];
  /** its last hike's row, at whose Trail end the day's walking stops */
  lastWalkId?: string;
  /** how far into the day the last hike's Trail end is: the night's place on the route where it
   *  carries the night, else the route's own end's where that stands for it; null where that is
   *  the whole trip, which the page opens with */
  trailEndM: number | null;
  /** whether the last hike's Trail end carries the day's night, which then has no row of its own */
  night: boolean;
  /** whether that Trail end is the finish */
  finish: boolean;
}

/** Where a day's walking is half done and where it ends, or null where nothing says. */
export interface DayPlaces {
  middle: LatLon | null;
  end: LatLon | null;
}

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
  days: Readonly<ComputedRef<(TripDay | null)[]>>;
  /** absent on a share link, whose reader moves nothing: onBoundary does nothing then */
  controller?: TrailPlanRouteController;
  /** a day's row key, which names its untouched walk (walkIdOf): the editor's, whose
   *  unstored days have no id of their own; the day's id otherwise */
  keyOf?: (d: TripDay | null, i: number) => string;
}

/**
 * The route-facing state of a trip plan.
 *
 * The panel has a sizeable visual surface, but this cluster is not presentation: it
 * decides which stretch a day owns, where a waypoint belongs, and which two stored
 * days a dragged boundary updates. Keeping it here makes that state independently
 * readable and keeps the panel responsible for laying the answer out.
 */
export function useTrailPlanRoute({ snapshot, days, controller, keyOf }: TrailPlanRouteInput) {
  // A trip of several trails sets the list's own route aside (shared/hikes): its hikes
  // walk their own, and nothing is drawn or measured along the other.
  const perHike = computed(() => isPerHike(snapshot.value));
  const routePoints = computed(() => (perHike.value ? [] : decodePolyline(snapshot.value.routeGeometry ?? "")));
  /** the list's own trail's length, on a list that follows one */
  const trailM = computed(() => (perHike.value ? undefined : ownTrailM(snapshot.value)));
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
  const lineCum = computed(() => cumulativeM(routePoints.value));
  const scale = computed(() => lineToTrail(lineCum.value.at(-1) ?? 0, trailM.value));
  const onTrail = (alongM: number) => alongM * scale.value;
  /** where a pin stands on the earth: its distance is the line's own (Waypoint.alongM) */
  const pinAt = (alongM: number) => pointAlong(routePoints.value, alongM, lineCum.value);
  /** where a route in pieces breaks, in the days' metres; empty on a route of one line */
  const jumpsM = computed<number[]>((was) => steady(was, jumpsOnTrailM(routePoints.value, trailM.value, lineCum.value)));
  /**
   * How far into day `i`'s walking a place on the route is, which is what its row says (Ryan,
   * 2026-12-22, on a 24.4 mi under a chart that ends at 11.3: "are these numbers right"). It
   * counts as the day's own chart does: from where the day starts, and again from each break
   * in the route (shared/polyline intoPiece).
   */
  const intoDay = (i: number, alongM: number, at?: "end") =>
    Math.min(intoPiece(jumpsM.value, alongM, at), Math.max(0, alongM - (ranges.value[i]?.fromM ?? 0)));
  /** a pin as its row reads it: into its day, or along its piece of the route on ground no day has */
  const pinM = (w: Waypoint, day?: number) =>
    day == null ? intoPiece(jumpsM.value, onTrail(w.alongM)) : intoDay(day, onTrail(w.alongM));
  /** whether day `i` has a stretch of a drawn route */
  const hasGround = (i: number) => routePoints.value.length > 1 && (ranges.value[i]?.toM ?? 0) > (ranges.value[i]?.fromM ?? 0);
  /** where a stop goes on day `i`'s hike, or null where it isn't on the way (shared/stopOnHike);
   *  `rows` are the day's others, and `hours` how long its hikes walk */
  const stopOnDay = (i: number, stop: Parameters<typeof stopOnHike>[0], rows: readonly DayEntry[], hours?: HikeHours) =>
    hasGround(i)
      ? stopOnHike(stop, {
          points: routePoints.value,
          cum: lineCum.value,
          scale: scale.value,
          hike: hikePinsOf(ranges.value[i], grouped.value.byDay[i] ?? [], onTrail),
          rows,
          hours,
        })
      : null;
  /**
   * Where each day's walking is half done and where it ends, on the earth, for its Sun and its
   * weather (useRouteReadings); null for a day that owns no ground. On a trip of several trails
   * that's the day's last hike with a trail of its own: the list's own route is set aside, and
   * a distance along a hike's trail says nothing about a place on that one.
   */
  const dayPlaces = computed<DayPlaces[]>(() => {
    const placed = (points: readonly LatLon[], cum: ReturnType<typeof cumulativeM>, length: number | undefined, r: TripDayRange) => {
      const toTrail = lineToTrail(cum.at(-1) ?? 0, length);
      const at = (m: number) => pointAlong(points, m / toTrail, cum);
      return { middle: at((r.fromM + r.toM) / 2), end: at(r.toM) };
    };
    const none = { middle: null, end: null };
    if (!perHike.value)
      return ranges.value.map((r) => (r.toM > r.fromM ? placed(routePoints.value, lineCum.value, trailM.value, r) : none));
    return days.value.map((_, i) => {
      const s = stretches.value.findLast((x) => x.day === i && x.toM > x.fromM);
      const line = s?.routeId ? routeLines.value.get(s.routeId) : undefined;
      return s && line ? placed(line.points, cumulativeM(line.points), line.trailM, s) : none;
    });
  });
  // ---- each hike, and each day as its hikes together ----
  // The editor's Trip tab and the share page's Trip view say a day the same way, so both
  // read it from here rather than each working it out and drifting apart.
  const profile = computed(() => (perHike.value ? [] : parseProfile(snapshot.value.trailProfile)));
  /** the list's own trail, on a list that follows one */
  const mainLine = computed((): TrailLine | undefined =>
    perHike.value
      ? undefined
      : { points: routePoints.value, trailM: trailM.value, jumpsM: jumpsM.value, profile: profile.value, ascentM: snapshot.value.trailAscentM },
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
  /** how far each day walks, its hikes together: a stretch's length where its ends placed
   *  it, else the distance typed */
  const dayDistancesM = computed<number[]>((was) => steady(was, dayHikes.value.map((hs) => daySum(hs, "distanceM") ?? 0)));
  // by the count alone, which is all the colours are read from: `days` is a new array on
  // every edit that adds, takes away or reorders a day, and most of those keep the count
  const dayCount = computed(() => days.value.length);
  const dayColors = computed(() => dayColorSequence(dayCount.value));

  const restFromM = computed(() => ranges.value.at(-1)?.toM ?? 0);
  const hasRest = computed(() => (trailM.value ?? 0) > restFromM.value + 1);

  const waypoints = computed(() => ownPins(snapshot.value));

  /** Waypoints grouped by the day stretch that contains them (or unclaimed ground). */
  const grouped = computed(() => pinsByDay(waypoints.value, ranges.value, dayDistancesM.value, onTrail));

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
    const id = days.value[index]?.id;
    if (!controller || from == null || !id) return;

    // Capture both original boundaries before an update recomputes the live ranges.
    const nextIndex = nextOwnedDay(dayDistancesM.value, index);
    const next = nextIndex >= 0 ? ranges.value[nextIndex] : undefined;
    const nextId = nextIndex >= 0 ? days.value[nextIndex]?.id : undefined;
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
  /** the length the route's profile is sampled over, which a day's climb is read off: the
   *  trail's, or with none known, the days' (the chart, useHere's climb to the day's end) */
  const profileM = computed(() => trailM.value || routeM.value);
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
  /** where each walking day's trail ends, as a height in metres: its night's, and its weather's */
  const campM = computed(() => facts.value.map((f, i) => (f && dayDistancesM.value[i] ? f.campM : null)));

  // ---- a day as both views read it out ----
  const distanceUnit = computed(() => resolveDistanceUnit(snapshot.value.trailDistanceUnit));
  /** those ends as they read, for the night's row or the hike's */
  const campHeights = computed(() => campM.value.map((m) => (m == null ? null : heightWithUnit(m, distanceUnit.value))));
  /** each day's date, "Monday, July 6", or null on a list with no dates */
  const dayDates = computed(() => days.value.map((_, i) => dayDate(i, snapshot.value.startDate)));
  /** each day's night, by index, for the map's pins */
  const nightKinds = computed(() => days.value.map(nightKindOf));
  /**
   * A day with no hike: an arrival, a day off, or one nobody has filled in yet. A day starts so
   * and gets its hike by adding one, or by being given any of one: a distance, a climb, a line
   * drawn for it, a trail link, an end (Ryan, 2026-12-21: "Start days empty"). Marked `rest`, it
   * has none whatever else it holds. A hike stored only by moving the rows round it was never
   * added: it still has the id made for it (walkIdOf), and says nothing.
   */
  const walksNowhere = (i: number) =>
    !!days.value[i]?.rest || (!linksTrail(days.value[i]) && !dayDistancesM.value[i] && climbFor(i) == null && !saysWhere(i) && !walksOf(days.value[i]).some((w) => !w.id.endsWith(walkIdOf("")) || w.time || w.note || w.endNote));
  /** whether a day's hike was given an end of its own: not the trailhead it was handed from
   *  the day before's trail end, which says nothing of a walk */
  const saysWhere = (i: number) => {
    const handed = walksOf(days.value[i - 1]).at(-1)?.to?.label;
    return walksOf(days.value[i]).some((w) => !!w.to?.label || (!!w.from?.label && w.from.label !== handed));
  };
  /** whether a day's distance is read off the chart under its hike row, whose scale ends at
   *  it (Ryan, 2026-12-06: "remove this one since it's on the graph"): placed by its ends or
   *  walking a line drawn for it, so it's a readout and not a field to type */
  const distanceOnChart = (i: number) => !!((ranges.value[i]?.placed || ranges.value[i]?.piece) && dayProfiles.value[i] && !dayProfiles.value[i]!.jumpsM.length);
  /**
   * The day the walk finishes, for its facts line and its night row: with a profile, the
   * facts line's finish (finishDayIndex, none while route lies past the last day); without
   * one, nothing says otherwise, so the last day ends the trip.
   */
  const finishIndex = computed(() => (profile.value.length ? finishDayIndex.value : days.value.length - 1));
  /** a day with its ground on the route, whose end is where that ground ends (dayEnds) */
  const routed = (i: number) => !!snapshot.value.routeGeometry && !!dayDistancesM.value[i];
  /**
   * Whether day `i` ends anywhere its rows say. Not on the day you leave on, the trip's last
   * after the finish with no night named, which ends at home (Ryan, 2026-12-06: "do we need
   * to always have a place to sleep?"); one named keeps it, so nothing typed disappears. Not
   * on a routed day whose finish its end pin already marks (dayEnds).
   */
  const endsWithRow = (i: number) => {
    const last = i === days.value.length - 1 && i > finishIndex.value && !days.value[i]?.label;
    return !last && !(routed(i) && !dayEnds.value[i]);
  };
  /**
   * Whether day `i`'s night is already named by a place on it (shared/tripDay dayStay): it
   * lists no night row, since the hotel's row says where you sleep, and the trail end's height
   * goes in the hike's rows. The finish's day too: its flag row under the hotel's said the same
   * place again (Ryan, 2026-12-06: "I don't know where this came from either"). Not a day whose
   * finish an end pin marks, which had no such row to fold.
   */
  const nightFolded = (i: number) => endsWithRow(i) && !!dayStay(days.value[i]);
  /** how far into day `i` its night is; null with no route, where it would be the days' miles
   *  added up, which says nothing about where the lodge is */
  const nightM = (i: number): number | null => {
    const end = routed(i) ? dayEnds.value[i] : null;
    return end ? intoDay(i, end.alongM, "end") : null;
  };
  /** whether day `i` ends the walk: its end the finish, or with no end of its own, the route's */
  const finishesOn = (i: number) => !endsWithRow(i) || (routed(i) ? dayEnds.value[i]!.kind === "finish" : i === finishIndex.value);
  /** the route's own trailhead and end, as seedRouteEnds places them: the first trailhead on
   *  it and the last end. A file's trailhead, or a copy's spare end, is a pin like any other. */
  const ownEnds = computed(() => ({
    start: waypoints.value.find((w) => w.kind === "trailhead"),
    end: waypoints.value.findLast((w) => w.kind === "end"),
  }));

  /** Each day's rows in the order they happen (shared/tripDay's dayTimeline): the list the day
   *  shows. The walk is there on any day that has a hike (walksNowhere). The walk nobody has
   *  touched takes its id from the day's row key, not the day's id, so a blank day made real by
   *  its first distance keeps the row, and the field, that distance was typed into (keyOf). */
  const timelines = computed(() =>
    days.value.map((d, i) => dayTimeline(d?.entries, keyOf ? keyOf(d, i) : (d?.id ?? String(i)), !walksNowhere(i))),
  );
  /** the runs of empty days between two that hold something (shared/dayGaps) */
  const gapsWith = (folded?: (i: number) => boolean) =>
    hasDayGaps(snapshot.value) ? dayGaps(days.value.map((d, i) => (!!d && dayHolds(d)) || !walksNowhere(i)), folded) : [];
  /**
   * THE DAY'S ENDS IN THE ROWS THAT ALREADY SAY THEM (DayFold), for each day's timeline. The
   * route's own trailhead and end, within ROUTE_END_FOLD_M of a day's start or stop, are said by
   * its first Trailhead and last Trail end and have no rows of their own (Ryan, 2026-12-20:
   * Trailhead, Trailhead 0.0 mi, End 8.5 mi, Trail end, four rows for two places); so does the
   * night with no name of its own, where no hotel's row says it (shared/tripDay nightIsTrailEnd).
   * The editor and the share page both lay their days out from this.
   */
  const folds = computed<DayFold[]>(() =>
    days.value.map((d, i) => {
      const pins = grouped.value.byDay[i] ?? [];
      const walks = (timelines.value[i] ?? []).filter(isWalk);
      const last = walks.at(-1);
      // a pin is only folded into a hike's row, on a day with one
      const near = (w: Waypoint | undefined, m: number | undefined) =>
        w && last && m != null && pins.includes(w) && Math.abs(onTrail(w.alongM) - m) <= ROUTE_END_FOLD_M ? w : undefined;
      const start = near(ownEnds.value.start, ranges.value[i]?.fromM);
      const end = near(ownEnds.value.end, ranges.value[i]?.toM);
      const night = !!last && endsWithRow(i) && !dayStay(d) && nightIsTrailEnd(d, last);
      const endM = (night && routed(i) ? dayEnds.value[i]?.alongM : undefined) ?? (end ? onTrail(end.alongM) : null);
      const finish = (night || !!end) && finishesOn(i);
      const trailEndM = endM == null ? null : intoDay(i, endM, "end");
      return {
        pins: start || end ? pins.filter((w) => w !== start && w !== end) : pins,
        lastWalkId: last?.id,
        // the finish of a day that walks the whole route is the trip's distance, which the
        // page opens with
        trailEndM: finish && trailEndM != null && profileM.value - trailEndM <= ROUTE_END_FOLD_M ? null : trailEndM,
        night,
        finish,
      };
    }),
  );
  /** a day's hike and the pins its rows list, as its times are guessed */
  const hikePins = (i: number) => hikePinsOf(ranges.value[i], folds.value[i]?.pins ?? [], onTrail);
  /**
   * A guess at each untimed row's time, day by day, by its id: the rows', their trail ends'
   * and their pins' (shared/dayTimes guessDayTimes; Ryan, 2026-12-06: "make a proactive guess
   * on time for all rows, if empty"). Never stored. `hours` is how long each day's hikes walk.
   */
  const guessTimes = (hours: Readonly<Ref<readonly HikeHours[]>>) =>
    computed(() => timelines.value.map((r, i) => guessDayTimes(r, hours.value[i], hikePins(i))));
  /** a hike's Trail end where it says more than that: the day's night, or the route's end */
  const trailEndOf = (i: number, walkId: string) => {
    const f = folds.value[i];
    return f && f.lastWalkId === walkId && (f.night || f.finish || f.trailEndM != null) ? f : null;
  };
  /** the height a hike's Trail end says: the day's last hike's, where that is the day's end, or
   *  the trail's on a day whose night is in its hotel's row, which says none. Read off the last
   *  hike's stretch. */
  const trailEndHeight = (i: number, walkId: string) =>
    trailEndOf(i, walkId) || (nightFolded(i) && folds.value[i]?.lastWalkId === walkId) ? campHeights.value[i] : null;
  /** each day's places that know where they are, for the map's pins, a trail end's saying
   *  what its row does: the finish, else the night, else the trail end alone */
  const mapPlaces = computed(() =>
    locatedPlaces(days.value).map((p): MapPlace => {
      if (p.kind !== "trailend") return p;
      const i = p.day - 1;
      const walk = walksOf(days.value[i]).find((w) => trailEndIdOf(w.id) === p.id);
      const f = walk && trailEndOf(i, walk.id);
      if (f?.finish) return { ...p, end: "finish" };
      return f?.night ? { ...p, end: nightKindOf(days.value[i]) ?? "camp" } : p;
    }),
  );
  /** where a day's carry starts, as its rows count: how far into the day, or on the day before */
  const carryStart = (carry: DryCarry, i: number): string => {
    if (carry.fromM >= ranges.value[i]!.fromM) {
      const at = rowDistance(intoDay(i, carry.fromM), distanceUnit.value);
      return at && `at ${at}`;
    }
    const from = ranges.value.findIndex((r) => carry.fromM >= r.fromM && carry.fromM < r.toM);
    return from < 0 ? "" : `on day ${from + 1}`;
  };
  // The longest stretch between water each day walks any part of (shared/dryCarry), from
  // the pins already on the route; the route's ends count as water, since you leave the
  // trailhead with it.
  const waterPins = computed(() => waypoints.value.filter((waypoint) => waypoint.kind === "water"));
  const carries = computed(() =>
    dryCarries(waterPins.value.map((w) => ({ ...w, alongM: onTrail(w.alongM) })), routeM.value, jumpsM.value),
  );
  /**
   * What each walking day's hike says of itself, in lines (app/utils/dayFactLines): its ground,
   * where no chart of the day shows it (the chart has the high point and every grade: Ryan,
   * 2026-12-22, removing redundancy: "removing the text in the row"), and its longest carry.
   * `hours` is how long each day walks, the page's own.
   */
  const factLines = (hours: Readonly<Ref<readonly (number | null | undefined)[]>>) =>
    computed(() =>
      ranges.value.map((range, i): FactLine[] => {
        const f = facts.value[i];
        const carry = longestCarryForDay(carries.value, range);
        return [
          ...(f && dayDistancesM.value[i] && !dayProfiles.value[i] ? factLinesFor(f, distanceUnit.value) : []),
          ...(carry ? [carryLine(carry, carryHours(carry, ranges.value, hours.value), distanceUnit.value, carryStart(carry, i))] : []),
        ];
      }),
    );

  return {
    climbFor,
    dayHikes,
    dayPlaces,
    endsWithRow,
    finishesOn,
    nightFolded,
    folds,
    gapsWith,
    guessTimes,
    mapPlaces,
    timelines,
    trailEndHeight,
    trailEndOf,
    perHike,
    descentFor,
    facts,
    campM,
    campHeights,
    factLines,
    dayDates,
    distanceUnit,
    nightKinds,
    walksNowhere,
    distanceOnChart,
    profile,
    profileM,
    jumpsM,
    dayColors,
    dayDistancesM,
    dayProfiles,
    dayEnds,
    finishDayIndex,
    grouped,
    hasRest,
    nightM,
    pinM,
    onBoundary,
    onTrail,
    pinAt,
    ranges,
    restFromM,
    routePoints,
    routeFinishM,
    stopOnDay,
    traceM,
    traceAt,
    waypoints,
  };
}
