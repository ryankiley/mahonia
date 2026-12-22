<script setup lang="ts">
import { IconDrop, IconExclamationTriangle, IconFootsteps, IconSun, IconSunriseArrowUp, IconSunsetArrowDown } from "~/icons/central";
import { StairsGlyph } from "~/icons/mahonia";
import { carryFromLabel } from "~/utils/dayFactLines";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { linksTrail, parseHikeLink } from "~~/shared/trailLink";
import { dayTimeline, isWalk, shownDayCount } from "~~/shared/tripDay";
import { formatClockSpan, formatClockTime } from "~~/shared/clockTime";
import { formatHours, guessDayTimes } from "~~/shared/dayTimes";
import { walkerLoad, walkingHoursByDay } from "~~/shared/tripLoad";
import { clockIcon } from "~/utils/clockIcon";
import { placeKindOf, placeOf, TRAIL_END, trailEndIdOf, TRAILHEAD } from "~~/shared/places";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import {
  distanceFieldValue,
  formatDistance,
  formatDistancePadded,
  heightStepFor,
  heightUnitFor,
  heightValue,
  resolveDistanceUnit,
} from "~~/shared/trailDistance";
import type { DayEntry, Item, ListSnapshot, TripDay } from "~~/shared/types";
import { bySortOrder } from "~~/shared/weights";

// The share page's Trip view: everything the route says about the trip, as the editor's
// Trip tab reads it (Ryan, 2026-12-06: "show all the route info the editor sees"), with
// nothing to change. The profile, the map with each day's leg, night and pins, then the
// days: their figures, where each one ends, the note, what the ground is like, and the
// pins along it.
//
// Its own component, loaded when a reader opens Trip, so the gear view a share link
// opens on doesn't carry the route's arithmetic. It reads the same helpers the editor's
// panel does (useTrailPlanRoute, useRouteReadings, dayFactLines) rather than the panel
// itself, which is built on the editor's list and would bring it along.
// `onScreen`: whether the reader is looking at it, which the share page keeps it mounted
// behind the gear without (ReadonlyListView)
const props = defineProps<{
  list: ListSnapshot;
  /** every item on the list: `list` holds only the picked person's (useReadonlyList) */
  allItems: Item[];
  onScreen: boolean;
}>();

const stored = computed(() => [...(props.list.days ?? [])].sort(bySortOrder));
/** As many days as the dates say, as the editor shows them (shared/tripDay shownDayCount):
 *  a day nobody has typed into yet is still a day of the trip, an empty one. */
const days = computed<TripDay[]>(() =>
  Array.from({ length: shownDayCount(props.list, stored.value.length) }, (_, i) => stored.value[i] ?? { id: `ghost-${i}`, sortOrder: i }),
);
// the day picked under the map, for the map, the profile and the days below (DayKey),
// let go of when the reader turns to the gear, as the editor's is
const focusDay = useDayFocus(
  () => days.value.length,
  () => props.onScreen,
);
const snapshot = toRef(props, "list");
const distanceUnit = computed(() => resolveDistanceUnit(props.list.trailDistanceUnit));

const {
  campHeights,
  campM,
  climbFor,
  dayCarries,
  dayColors,
  dayDates,
  dayDistancesM,
  dayFactLines,
  dayHikes,
  dayEnds,
  dayPlaces,
  dayProfiles,
  descentFor,
  distanceOnChart,
  endsWithRow,
  finishesOn,
  foldDays,
  grouped,
  nightAway,
  nightFolded,
  nightKinds,
  onTrail,
  profile,
  profileM,
  jumpsM,
  ranges,
  routeFinishM,
  routePoints,
  traceAt,
  traceM,
  walksNowhere,
  waypoints,
} = useTrailPlanRoute({ snapshot, days });
// "Show my location", for a reader walking the trip from its share link: the phone's
// position, on this device only (app/composables/useHere)
const { here, toggle: toggleHere } = useHere({
  snapshot,
  days,
  routePoints,
  ranges,
  profile,
  profileM,
  jumpsM,
  unit: distanceUnit,
  focusDay,
});
const { daySunTimes, dayWeather } = useRouteReadings({
  places: () => dayPlaces.value,
  startDate: () => props.list.startDate,
  dayHeights: () => campM.value,
  unit: () => distanceUnit.value,
});

const FINISH = { label: "Finish", icon: HIKE_END_ICON.trailend };
/** the glyph and name of day `i`'s night row: the finish's flag, unless the night is away from
 *  the trail, or the night's kind */
const nightOf = (i: number) => (finishesOn(i) && !nightAway(i) ? FINISH : nightKindMeta(nightKinds.value[i]));
/** the list with everyone's gear, whoever is picked on Gear: nothing here says whose pack it
 *  would be, so the figures are the editor's on its Everyone view */
const everyone = computed(() => ({ ...props.list, items: props.allItems }));
const load = computed(() => walkerLoad(everyone.value, null));
/**
 * How long each day walks, the editor's figure: its pace is the gradient's and the pack's,
 * the pack the list's carried weight eaten down day by day (the editor's packMg). Not its
 * calories, which are the owner's body weight's, and that stays theirs (bodyWeightPrivacy).
 */
const dayHours = computed(() => walkingHoursByDay(everyone.value, dayHikes.value));
const tripHours = computed(() => dayHours.value.reduce<number>((sum, h) => sum + (h ?? 0), 0));

/** each day's rows in the order they happen, the walk among them, as the editor lists
 *  them (shared/tripDay dayTimeline) */
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d.entries, d.id, walks(i))));
/** a day with a walk to list: one that goes some way, climbs or names its trail, its figures under its row */
const walks = (i: number) => !walksNowhere(i) && (!!dayDistancesM.value[i] || climbFor(i) != null || linksTrail(days.value[i]));
/** each day's ends in the rows that say them, as the editor lays them out (useTrailPlanRoute foldDays) */
const { folds, mapPlaces, trailheadAt, trailEndOf, trailEndHeight } = foldDays(timelines);
/** a day whose night has a row, the list's last: one that ends anywhere its rows say
 *  (endsWithRow), names its night or has a place on the route, and whose hotel or trail end
 *  doesn't already say where you sleep */
const listsNight = (i: number) =>
  days.value[i]?.night === "transit" ||
  (endsWithRow(i) && !!(days.value[i]?.label || dayEnds.value[i]) && !nightFolded(i) && !folds.value[i]!.night);
/** the glyph a hike's Trail end wears where it ends the day: the night it carries, or the
 *  finish's flag. Null where the row is the trail end alone. */
const trailEndMeta = (e: DayEntry, i: number) => {
  const end = trailEndOf(i, e.id);
  if (end?.finish) return FINISH;
  return end?.night ? nightKindMeta(nightKinds.value[i]) : null;
};
/** a day whose list is worth showing: any row, the walk's included, since its figures are
 *  under it, pins, or its night */
const listsDay = (i: number) => !!grouped.value.byDay[i]?.length || !!timelines.value[i]?.length || listsNight(i);
/** whether the hike's first line, its figures, has one to show */
const hikeFigs = (i: number) => (!!dayDistancesM.value[i] && !distanceOnChart(i)) || !!dayHours.value[i] || climbFor(i) != null || descentFor(i) != null;
/** whether the hike's row has facts to carry: what the ground is like, the longest carry,
 *  where the trail ends on a day whose night folded into its hotel's row */
const hikeFacts = (i: number) => !!(dayFactLines.value[i]?.length || dayCarries.value[i] || endsAtFact(i));
/** where the trail ends, as a height among the hike's facts: on a day whose night folded
 *  into its hotel's row, where the trail end has no row of its own to carry it */
const endsAtFact = (i: number) => {
  const walk = timelines.value[i]?.find(isWalk);
  return nightFolded(i) && !!campHeights.value[i] && !(walk && listsTrailEnd(walk, i));
};
/** a part of a row's sub-line: its words, its class, what a screen reader hears before
 *  them, and whether it's an estimate, which wears a "~" for the eye */
type SubPart = { t: string; c: string; sr?: string; approx?: boolean };
const isPart = (p: SubPart | null): p is SubPart => !!p;
/**
 * EVERY TIME THE EDITOR SHOWS (Ryan, 2026-12-07: "show all time on shared page"): each
 * day's guesses by row id, the editor's dayGuesses (shared/dayTimes guessDayTimes), for a
 * row with no time typed and for when the hike reaches its trail end. The same walking
 * time as the editor's, so the same clock.
 */
const dayGuesses = computed(() => timelines.value.map((rows, i) => guessDayTimes(rows, dayHours.value[i])));
/** a row's time: as typed, or the editor's guess at it, a step quieter behind its "~" */
function timePart(e: DayEntry, i: number): SubPart | null {
  // a hike's is its start: its end is its trail end's (arrivalPart)
  if (e.time) return { t: formatClockSpan(e.time, isWalk(e) ? undefined : e.until), c: "trip__when" };
  const g = dayGuesses.value[i]?.get(e.id);
  return g ? { t: formatClockTime(g.time), c: "trip__when trip__guess", sr: "About ", approx: true } : null;
}
/** when the hike reaches its trail end: as typed, or worked out from the trailhead's time and
 *  the walking time, a guess's shade, as the editor's */
function arrivalPart(walk: DayEntry, i: number): SubPart | null {
  const g = dayGuesses.value[i]?.get(trailEndIdOf(walk.id));
  if (!g) return null;
  if (walk.time && walk.until) return { t: formatClockTime(g.time), c: "trip__when", sr: "Reached at " };
  return { t: formatClockTime(g.time), c: "trip__when trip__guess", sr: "Reached about ", approx: true };
}
/** a timeline row's sub-line after where it is (placeOf), part by part: its time, its
 *  note. The walk's figures are a block under it (hikeFacts). */
function subParts(e: DayEntry, i: number): SubPart[] {
  return [timePart(e, i), e.note ? { t: e.note, c: "trip__placenote" } : null].filter(isPart);
}

/** whether the hike's trail end has a row: a place, a note, or when it's reached */
const listsTrailEnd = (e: DayEntry, i: number) => !!(e.to || e.endNote || arrivalPart(e, i) || trailEndOf(i, e.id));
/** where a row is, said under its name: not the hike's, whose name is where it starts */
const rowPlace = (e: DayEntry) => (isWalk(e) ? undefined : placeOf(e));
/** what a trail end's glyph says, spoken: the night or the finish it is, or the trail end */
const trailEndSaid = (e: DayEntry, i: number) => trailEndMeta(e, i)?.label ?? (e.to ? TRAIL_END : null);
/** the trail end's sub-line after where it is, part by part, as a row's (subParts): when
 *  it's reached, its height where no night's row says it, its note */
function endParts(e: DayEntry, i: number): SubPart[] {
  const height = trailEndHeight(i, e.id);
  return [
    arrivalPart(e, i),
    height ? { t: height, c: "tripday__fig", sr: "Height " } : null,
    e.endNote ? { t: e.endNote, c: "trip__placenote" } : null,
  ].filter(isPart);
}

/** the hike's own trail page (DayEntry.trailUrl), on a trip of several */
const trailOf = (e: DayEntry) => (isWalk(e) ? parseHikeLink(e.trailUrl, e.trailLabel) : null);

/** a height's figure and its unit apart, the unit in the lesser ink, as the editor's */
const heightFig = (m: number) => heightValue(m, distanceUnit.value, heightStepFor(distanceUnit.value));
const heightUnit = computed(() => heightUnitFor(distanceUnit.value));
/** a distance's figure as the editor's hike line reads it (its distanceValue) */
const distanceFig = (m: number) => distanceFieldValue(m, distanceUnit.value, { pad: true });
const distanceAt = (m: number) => formatDistancePadded(m, distanceUnit.value);
const tripId = useId();
</script>

<template>
  <section class="trip" :aria-labelledby="tripId">
    <!-- the page's outline keeps it (a screen reader's heading list); the eye doesn't
         need it, with the tab just picked saying Trip (Ryan, 2026-12-07: "delete this title") -->
    <h2 :id="tripId" class="visually-hidden">The trip</h2>
    <TripFigures :list="list" :days="days" :load="load" :hours="tripHours" />
    <TrailProfile
      v-if="profile.length && days.length"
      :profile="profile"
      :day-distances-m="dayDistancesM"
      :ranges="ranges"
      :distance-unit="distanceUnit"
      :total-distance-m="profileM"
      :jumps-m="jumpsM"
      :ascent-m="list.trailAscentM"
      :descent-m="list.trailDescentM"
      :focus-day="focusDay"
      :here-m="here.fix?.kind === 'on' ? here.fix.alongM : null"
      @trace="traceM = $event"
    />
    <LazyRouteMap
      v-if="list.routeGeometry"
      readonly
      :geometry="list.routeGeometry"
      :day-distances-m="dayDistancesM"
      :ranges="ranges"
      :trail-m="list.trailDistanceM"
      :waypoints="waypoints"
      :trace-at="traceAt"
      :finish-m="routeFinishM"
      :night-kinds="nightKinds"
      :places="mapPlaces"
      :distance-unit="distanceUnit"
      :focus-day="focusDay"
      :here="here"
      @locate="toggleHere"
    />
    <!-- the day colours, keyed, as the editor keys them under its map, and the chips that
         put the map on one day -->
    <DayKey
      v-if="list.routeGeometry && days.length"
      :days="days"
      :colors="dayColors"
      :distances-m="dayDistancesM"
      :walks-nowhere="walksNowhere"
      :unit="distanceUnit"
      :format="(m) => formatDistance(m, distanceUnit)"
      :selected="focusDay"
      @pick="focusDay = $event"
    />

    <!-- ONE GRID for every day: where each place is along the route in a column shared
         down the whole list (subgrids), so every distance ends where every other does.
         The days stand a folder's gap apart with no rule between, as the editor's do
         (atoms/tripday.scss, the look the two views share). -->
    <ol v-if="days.length" class="trip__days tripday__days">
      <!-- a day picked in the chips above narrows the days to it, as on the editor's -->
      <li v-for="(d, i) in days" v-show="focusDay == null || focusDay === i" :key="d.id" class="trip__day tripday__day">
        <!-- THE EDITOR'S DAY, group for group (atoms/tripday.scss): the heading, a
             folder's header as the editor's is, the owner's title and then the number and
             date on a quiet line under it; the note; the day's own figures; then the list.
             A day with no title is named by its number, so the line under it is the date
             alone. -->
        <header class="folder__head folder__head--plain">
          <div class="folder__title">
            <h3 v-if="d.title" class="folder__name tripday__heading"><span class="visually-hidden">Day {{ i + 1 }}: </span>{{ d.title }}</h3>
            <h3 v-else class="folder__name tripday__heading">Day {{ i + 1 }}</h3>
          </div>
        </header>
        <p v-if="d.title || dayDates[i]" class="tripday__date">{{ [d.title ? `Day ${i + 1}` : "", dayDates[i] ?? ""].filter(Boolean).join(" · ") }}</p>
        <p v-if="d.note" class="tripday__noteline trip__note"><NoteText :text="d.note" /></p>

        <!-- THE DAY'S OWN FIGURES, the editor's cells (plan__data), on a day with a hike: the light there is to walk in, the sun coming up and going
             down each before its time, and its weather where the day ends: what its date is
             usually like, its forecast, or once it's over what it had. How far, the climb and the ground are the hike's, under its row in
             the list below. The editor's burn is the owner's own (their body weight), so it
             isn't here. -->
        <div v-if="!walksNowhere(i) && (daySunTimes[i] || dayWeather[i])" class="tripday__data">
            <span v-if="daySunTimes[i]" class="tripday__cell">
              <template v-if="daySunTimes[i]!.rise">
                <SvgIcon :icon="IconSunriseArrowUp" class="tripday__gl" aria-hidden="true" />
                <span class="t-num"><span class="visually-hidden">Sunrise </span>{{ daySunTimes[i]!.rise }}</span>
                <span class="tripday__drop">
                  <SvgIcon :icon="IconSunsetArrowDown" class="tripday__gl" aria-hidden="true" />
                  <span class="t-num"><span class="visually-hidden">Sunset </span>{{ daySunTimes[i]!.set }}</span>
                </span>
              </template>
              <template v-else>
                <SvgIcon :icon="IconSun" class="tripday__gl" aria-hidden="true" />
                <span class="t-num">{{ daySunTimes[i]!.text }}</span>
              </template>
            </span>
            <!-- what the date is usually like there, its forecast once it's close enough, and
                 what it had once it's over: the editor's line and glyph, "Usually" marking a
                 typical line, and on a day close enough to have a forecast the link to the
                 full one, underlined -->
            <span v-if="dayWeather[i]" class="tripday__cell">
              <a
                v-if="dayWeather[i]!.href"
                class="tripday__forecast"
                :href="dayWeather[i]!.href!"
                target="_blank"
                rel="noopener noreferrer"
                :aria-label="dayWeather[i]!.label"
              >
                <SvgIcon v-if="dayWeather[i]!.icon" :icon="dayWeather[i]!.icon!" class="tripday__gl" aria-hidden="true" />
                <span class="t-num prose-link">{{ dayWeather[i]!.line }}</span>
              </a>
              <template v-else>
                <SvgIcon :icon="dayWeather[i]!.icon!" class="tripday__gl" aria-hidden="true" />
                <span class="visually-hidden">{{ dayWeather[i]!.label }}</span>
                <span class="t-num" aria-hidden="true">{{ dayWeather[i]!.line }}</span>
              </template>
            </span>
            <!-- a warning in force there, as the editor shows it -->
            <span v-if="dayWeather[i]?.alert" class="tripday__cell tripday__alert">
              <SvgIcon :icon="IconExclamationTriangle" class="tripday__gl" aria-hidden="true" />
              <span class="t-num">{{ dayWeather[i]!.alert }}</span>
            </span>
        </div>

        <!-- THE DAY IN THE ORDER IT HAPPENS, as the editor lists it: the places on the
             day that aren't on the route (TripDay.entries), the walk among them with the
             pins it passes right after it, then the night it ends in, each row's glyph on
             a dotted line down the left, at a gear row's glyph size, and its time leading
             its sub-line -->
        <ol v-if="listsDay(i)" class="trip__pins tripday__rail tripday__list">
          <template v-for="e in timelines[i]" :key="e.id">
            <li class="trip__row" :class="{ tripday__onhike: isWalk(e) && listsTrailEnd(e, i) }">
              <span class="trip__what">
                <SvgIcon :icon="isWalk(e) ? HIKE_END_ICON.trailhead : PLACE_KIND_META[placeKindOf(e)].icon" class="trip__node" aria-hidden="true" />
                <!-- its common name, as the editor's row reads it: the hike's is where it
                     starts, or Trailhead while that isn't said and it has another end to
                     list, its trail end a row of its own after its pins. The glyph says
                     which end it is, so it's spoken. -->
                <span v-if="isWalk(e) && e.from"><span class="visually-hidden">{{ TRAILHEAD }}: </span><TripPlaceAt :place="e.from" name /></span>
                <span v-else>{{ isWalk(e) && listsTrailEnd(e, i) ? TRAILHEAD : e.label }}</span>
              </span>
              <!-- where the route's own trailhead stands for it, how far along (folds) -->
              <span v-if="isWalk(e) && trailheadAt(i, e.id) != null" class="trip__at">{{ distanceAt(trailheadAt(i, e.id)!) }}</span>
              <!-- the sub-line a shared gear row has (ReadonlyItemRow's .item__rosub): where
                   it is, first, upright in the gear type's voice and a way out to Google
                   Maps where it knows where it is, with the arrow every link out of the
                   page wears (Forecast's); then its time; then the note in the aside
                   voice. -->
              <span v-if="rowPlace(e) || subParts(e, i).length" class="trip__sub tripday__parts">
                <span v-if="rowPlace(e)" class="tripday__part"><TripPlaceAt :place="rowPlace(e)!" /></span>
                <span v-for="(part, k) in subParts(e, i)" :key="k" class="tripday__part" :class="part.c"><span v-if="part.sr" class="visually-hidden">{{ part.sr }}</span><span v-if="part.approx" aria-hidden="true">~</span><NoteText :text="part.t" /></span>
              </span>
              <!-- THE HIKE'S FIGURES AND GROUND, under its row and not at the top of the
                   day, as the editor's TWO QUIET LINES have them (Ryan, 2026-12-06:
                   "details like the hike info all being in the hike area"). The first is
                   how far, where the chart under them doesn't end at it, the walking
                   time, the climb and the descent. The second is the ground: the high point, the steepest
                   stretch, the longest carry, and where the trail ends on a day whose
                   hotel has its own row. Each behind its glyph (Ryan, 2026-12-06: "I also
                   miss the icons we had"). -->
              <div v-if="isWalk(e) && (hikeFigs(i) || hikeFacts(i) || trailOf(e))" class="tripday__hikefigs trip__hikefigs">
                <p v-if="hikeFigs(i) || trailOf(e)" class="tripday__hikeline tripday__hikeline--figs">
                  <HikeTrailLink v-if="trailOf(e)" :link="trailOf(e)!" />
                  <!-- together, so they drop under the link as one where they don't fit beside it -->
                  <span v-if="hikeFigs(i)" class="tripday__hikefigsrow">
                    <span v-if="dayDistancesM[i] && !distanceOnChart(i)" class="tripday__hikepart">
                      <SvgIcon :icon="IconFootsteps" class="tripday__gl" aria-hidden="true" />
                      <span><span class="visually-hidden">Distance </span><span class="tripday__fig">{{ distanceFig(dayDistancesM[i]!) }}</span> {{ distanceUnit }}</span>
                    </span>
                    <!-- the editor's walking time, its glyph the clock its band reads -->
                    <span v-if="dayHours[i]" class="tripday__hikepart">
                      <SvgIcon :icon="clockIcon(dayHours[i]!)" class="tripday__gl" aria-hidden="true" />
                      <span><span class="visually-hidden">Walking time </span><span class="tripday__fig">{{ formatHours(dayHours[i]!) }}</span></span>
                    </span>
                    <!-- `!= null`: a day that genuinely climbs nothing still has a climb to report -->
                    <span v-if="climbFor(i) != null" class="tripday__hikepart">
                      <SvgIcon :icon="StairsGlyph" class="tripday__gl" aria-hidden="true" />
                      <span><span class="visually-hidden">Climb </span><span class="tripday__fig">{{ heightFig(climbFor(i)!) }}</span> {{ heightUnit }}</span>
                    </span>
                    <span v-if="descentFor(i) != null" class="tripday__hikepart">
                      <SvgIcon :icon="StairsGlyph" class="tripday__gl tripday__gl--down" aria-hidden="true" />
                      <span><span class="visually-hidden">Descent </span><span class="tripday__fig">{{ heightFig(descentFor(i)!) }}</span> {{ heightUnit }}</span>
                    </span>
                  </span>
                </p>
                <p v-if="hikeFacts(i)" class="tripday__hikeline">
                  <span v-for="line in dayFactLines[i]" :key="line.key" class="tripday__hikepart">
                    <SvgIcon :icon="line.icon" class="tripday__gl" :class="{ 'tripday__gl--down': line.down }" aria-hidden="true" />
                    <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="tripday__fig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
                  </span>
                  <span v-if="dayCarries[i]" class="tripday__hikepart">
                    <SvgIcon :icon="IconDrop" class="tripday__gl" aria-hidden="true" />
                    <span>Longest carry <span class="tripday__fig">{{ formatDistance(dayCarries[i]!.toM - dayCarries[i]!.fromM, distanceUnit) }}</span>, from {{ carryFromLabel(dayCarries[i]!, distanceUnit) }}</span>
                  </span>
                  <span v-if="endsAtFact(i)" class="tripday__hikepart">
                    <SvgIcon :icon="HIKE_END_ICON.trailend" class="tripday__gl" aria-hidden="true" />
                    <span>Ends at <span class="tripday__fig">{{ campHeights[i] }}</span></span>
                  </span>
                </p>
              </div>
              <!-- the day's own profile under its ground, as the editor's hike row has it -->
              <DayProfile
                v-if="isWalk(e) && dayProfiles[i]"
                class="trip__dayprofile"
                :stretch="dayProfiles[i]!"
                :color="dayColors[i]"
                :distance-unit="distanceUnit"
                @trace="traceM = $event"
              />
            </li>
            <!-- the pins on this day's stretch, in the order you pass them: on the walk -->
            <template v-if="isWalk(e)">
              <li v-for="w in folds[i]!.pins" :key="w.id" class="trip__row" :class="{ tripday__onhike: listsTrailEnd(e, i) }">
                <span class="trip__what">
                  <SvgIcon
                    :icon="waypointKindMeta(w.kind).icon"
                    class="trip__node"
                    :style="{ color: waypointKindMeta(w.kind).color }"
                    aria-hidden="true"
                  />
                  <span v-if="w.label"><span class="visually-hidden">{{ waypointKindMeta(w.kind).label }}: </span>{{ w.label }}</span>
                  <span v-else class="trip__unnamed">{{ waypointKindMeta(w.kind).label }}</span>
                </span>
                <span class="trip__at">{{ distanceAt(onTrail(w.alongM)) }}</span>
              </li>
              <!-- the hike's trail end, its own row, and its height where the night's
                   row folded into the hotel's -->
              <li v-if="listsTrailEnd(e, i)" class="trip__row tripday__trailend">
                <span class="trip__what">
                  <!-- the night it ends in, or the finish, in its glyph, spoken since the
                       glyph isn't (trailEndMeta) -->
                  <SvgIcon :icon="trailEndMeta(e, i)?.icon ?? HIKE_END_ICON.trailend" class="trip__node" aria-hidden="true" />
                  <span><span v-if="trailEndSaid(e, i)" class="visually-hidden">{{ trailEndSaid(e, i) }}: </span><TripPlaceAt v-if="e.to" :place="e.to" name /><template v-else>{{ TRAIL_END }}</template></span>
                </span>
                <span v-if="trailEndOf(i, e.id)?.trailEndM != null" class="trip__at">{{ distanceAt(trailEndOf(i, e.id)!.trailEndM!) }}</span>
                <span v-if="endParts(e, i).length" class="trip__sub tripday__parts">
                  <span v-for="(part, k) in endParts(e, i)" :key="k" class="tripday__part" :class="part.c"><span v-if="part.sr" class="visually-hidden">{{ part.sr }}</span><span v-if="part.approx" aria-hidden="true">~</span><NoteText :text="part.t" /></span>
                </span>
              </li>
            </template>
          </template>
          <!-- WHERE THE DAY ENDS, the list's last row as it is the editor's: the owner's
               name for it in its kind's glyph (the flag on the day the walk finishes), where
               that is on the route, and its height. The kind is spoken, since the glyph
               isn't. Not on a day whose hotel has a row of its own (nightFolded). -->
          <li v-if="listsNight(i)" class="trip__row trip__night">
            <span class="trip__what">
              <SvgIcon :icon="nightOf(i).icon" class="trip__node" aria-hidden="true" />
              <span v-if="d.label"><span class="visually-hidden">{{ nightOf(i).label }}: </span>{{ d.label }}</span>
              <span v-else class="trip__unnamed">{{ nightOf(i).label }}</span>
            </span>
            <!-- only on a route, as the editor's: without one it's the days' miles added up,
                 which says nothing about where the lodge is -->
            <span v-if="list.routeGeometry && dayEnds[i] && !nightAway(i)" class="trip__at">{{ distanceAt(dayEnds[i]!.alongM) }}</span>
            <span v-if="campHeights[i] && !nightAway(i)" class="trip__sub">
              <span class="tripday__fig">{{ campHeights[i] }}</span>
            </span>
          </li>
        </ol>
      </li>
    </ol>

    <!-- the ground no day has claimed, and the pins on it; no day's, so not while one is picked -->
    <section v-if="list.routeGeometry && grouped.rest.length && focusDay == null" class="trip__rest">
      <h3 class="folder__name tripday__heading trip__restname">Rest of the route</h3>
      <ol class="trip__pins trip__pins--norail tripday__rail tripday__list">
        <li v-for="w in grouped.rest" :key="w.id" class="trip__row">
          <span class="trip__what">
            <SvgIcon :icon="waypointKindMeta(w.kind).icon" class="trip__node" :style="{ color: waypointKindMeta(w.kind).color }" aria-hidden="true" />
            <span v-if="w.label"><span class="visually-hidden">{{ waypointKindMeta(w.kind).label }}: </span>{{ w.label }}</span>
            <span v-else class="trip__unnamed">{{ waypointKindMeta(w.kind).label }}</span>
          </span>
          <span class="trip__at">{{ distanceAt(onTrail(w.alongM)) }}</span>
        </li>
      </ol>
    </section>
  </section>
</template>

<style scoped lang="scss">
@use "~/assets/styles/atoms/tripday";

.trip {
  /* the figures the editor's gap (.editor__views) under the headline, inside the page's wider one */
  margin-top: calc(var(--space-5) - var(--space-6));
  display: flex;
  flex-direction: column;
}
/* the chart and the map each stand the editor's block gap (.plan) clear of what's above them */
.trip > :is(.tprofile-wrap, :deep(.routemap)) {
  margin-top: var(--space-4);
}

/* THE COLUMNS. A day is the grid: the name takes what's left, and where a place is
   along the route the width of the widest in that day. Every row inside a day is a
   subgrid of it, so the column is a column the whole way down the day. Not down the
   whole trip, as it was while each day was a subgrid of the list: a day that is skipped
   off screen (below) is contained, and a contained box can't lend its tracks to a
   parent's. Nothing moved for it: what stands in the column is set against its right
   edge, which is every day's. Without subgrid each row keeps its own columns, as the
   gear rows do. */
.trip__days {
  /* a folder's gap under the day key, the gap the days keep between them, as the
     editor's itinerary starts a --folder-gap below its legend */
  margin: var(--folder-gap, var(--space-6)) 0 0;
  display: grid;
  grid-template-columns: 1fr;
}
.trip__day,
.trip__pins,
.trip__pins > .trip__row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-4);
  align-items: baseline;
}
@supports (grid-template-columns: subgrid) {
  .trip__pins,
  .trip__pins > .trip__row {
    grid-template-columns: subgrid;
  }
}
/* A DAY IS A FOLDER, as the editor's is: no rule between days and no padding of its
   own (Ryan, 2026-12-06: "remove the hairlines between days in shared"), its groups
   spaced by atoms/tripday.scss, the steps the editor's day takes. Each takes the whole
   row of the day's grid. */
.trip__day {
  row-gap: 0;
  /* Off screen it isn't rendered (.tripday__day). The days are four fifths of this view and
     every one but the first starts below the map: opening Trip laid all twelve of a
     twelve-day walk out inside the press, 125ms of style and layout in WebKit against 25
     with the ones off screen skipped. What its box reaches past: a link's focus ring at
     either end of a line, and above the heading. */
  --day-guess: 830;
}
.trip__day > * {
  grid-column: 1 / -1;
}

/* A place on the route — the night, or a pin: its glyph and name in the name's column,
   and how far along the route it is in the figures', flush right, so every distance ends
   where the figures end. A row's name is in the ink the editor's names are typed in. */
.trip__what {
  grid-column: 1;
  display: flex;
  align-items: baseline;
  gap: calc(var(--name-x) - var(--icon));
  min-width: 0;
  color: var(--foreground-primary);
}
.trip__unnamed {
  color: var(--foreground-tertiary);
}
/* a line under a row, flush with its name past the glyph: a place's note, the night's
   height (the editor's .wprow__sub). Set in by a margin, not padding, so a box that clips
   (.tripday__parts) clips at the name's edge. */
.trip__sub {
  grid-column: 1 / -1;
  margin-left: var(--name-x);
  color: var(--foreground-tertiary);
}
/* a place's sub-line takes a shared gear row's two voices: where it is, an upright quiet
   label (TripPlaceAt), and the note, the italic aside */
.trip__placenote {
  font-style: italic;
}
.tripday__part {
  min-width: 0;
}
.trip__at {
  grid-column: 2 / -1;
  justify-self: end;
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* the day's note in the item note's voice, the editor's caption field's: the lightest
   ink, italic (its size and its step from the heading: .tripday__noteline) */
.trip__note {
  color: var(--foreground-tertiary);
  font-style: italic;
}
/* A DAY'S TIMELINE, as the editor's (atoms/tripday.scss .tripday__rail): each row's
   glyph, at a gear row's size (Ryan, 2026-12-06: "timeline icons should match our icon
   size we use for gear items"), on a dotted line, a segment a row from under its glyph to
   over the next's. The sub-lines start where the names do.
   ITS MEASURES ARE THE EDITOR'S (Ryan, 2026-12-06: "same padding layouts as edit view"):
   the glyph's track, where a name and its sub-lines and the hairline over it start, and a
   row's padding (folder__items'). */
.trip__pins {
  --rail-w: calc((var(--icon-btn) + var(--icon)) / 2);
  --name-x: calc(var(--rail-w) + var(--space-3));
  /* a row's glyph's middle, down from its top: the middle of its first line */
  --rail-mid: calc(var(--space-2) + 0.5lh);
  row-gap: 0;
}
/* the ground no day claims lists its pins as a day does, less the dotted line, as the
   editor's rest of the route does */
.trip__pins--norail.tripday__rail > li::before {
  content: none;
}
/* the day's own chart under the hike's ground, shorter than the route's, its sub-lines' inset */
.trip__dayprofile {
  grid-column: 1 / -1;
  /* a margin, not padding: the readout over it is placed by the chart's own width */
  margin: 0 0 0 var(--name-x);
}
/* the hike's two lines take the row's whole width; their steps and type are the
   editor's (atoms/tripday.scss .tripday__hikefigs) */
.trip__hikefigs {
  grid-column: 1 / -1;
  margin-left: var(--name-x);
}
.trip__pins > .trip__row {
  padding-block: var(--space-2);
}
/* a row's time, its sub-line's first part: a figure, upright */
.trip__when {
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
/* a guessed time, a step quieter than one typed, as the editor's (.plan__guess) */
.trip__guess {
  color: var(--foreground-tertiary);
}
/* a row's glyph, on the first line's middle, however many lines the name takes */
.trip__node {
  flex: none;
  align-self: flex-start;
  margin-top: calc((1lh - var(--icon)) / 2);
  color: var(--foreground-tertiary);
}
/* the ground no day claims, a day's gap under the last day and no rule, its heading a
   step back of a day's, as the editor's (.plan__rest) */
.trip__rest {
  margin-top: var(--folder-gap, var(--space-6));
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-4);
}
.trip__rest > * {
  grid-column: 1 / -1;
}
.trip__restname {
  color: var(--foreground-tertiary);
}

/* under a thumb the editor's rail is as wide as its touch-sized buttons; the names here
   start where the editor's do */
@media (pointer: coarse) {
  .trip__pins {
    --rail-w: calc((var(--touch-target) + var(--icon)) / 2);
  }
}
/* A phone: a place's distance drops under its name. */
@media (max-width: $bp-stack) {
  /* the editor's phone gap between a glyph and its name */
  .trip__pins {
    --name-x: calc(var(--rail-w) + var(--space-2));
  }
  .trip__day,
  .trip__rest {
    grid-template-columns: 1fr;
  }
  .trip__what {
    grid-column: 1 / -1;
  }
  .trip__at {
    grid-column: 1 / -1;
    justify-self: start;
    margin-left: var(--name-x);
  }
}
</style>
