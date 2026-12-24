<script setup lang="ts">
import { IconExclamationTriangle, IconFire2, IconFootsteps, IconSun, IconSunriseArrowUp, IconSunsetArrowDown } from "~/icons/central";
import { StairsGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { reusableTemplate } from "~/utils/reusableTemplate";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { parseHikeLink } from "~~/shared/trailLink";
import { isFlightRow, flightName, landingIdOf, landingName, landsApart, landsLater, landsWords, type Landing } from "~~/shared/flights";
import { dayTimeline, isWalk, nightIsFlight, shownDayCount } from "~~/shared/tripDay";
import { formatHours, guessedTime, typedEnd, typedLanding, typedTime } from "~~/shared/dayTimes";
import { hikeHoursByDay, walkerLoad } from "~~/shared/tripLoad";
import { sumHours } from "~~/shared/tripPlan";
import { clockIcon } from "~/utils/clockIcon";
import { pinHref, placeKindOf, placeLeads, placeOf, rowWhat, TRAIL_END, trailEndIdOf, TRAILHEAD } from "~~/shared/places";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import {
  distanceFieldValue,
  formatDistance,
  rowDistance,
  heightStepFor,
  heightUnitFor,
  heightValue,
  resolveDistanceUnit,
} from "~~/shared/trailDistance";
import { LANDS_ON, type DayEntry, type Item, type ListSnapshot, type TripDay, type Waypoint } from "~~/shared/types";
import { bySortOrder, formatKcal } from "~~/shared/weights";
import type { DayHikes, OwnTripFigures } from "~/composables/useTripBurn";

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
  /** The owner's own figures, on their own list alone (ReadingTrip): the picked person's pack,
   *  and the burn, which comes of their body weight. The share page passes nothing, and so
   *  never loads the code that knows it (bodyWeightPrivacy). Called once, in setup. */
  own?: (trip: { days: ComputedRef<TripDay[]>; dayHikes: () => DayHikes }) => OwnTripFigures;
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
  dayColors,
  dayDates,
  dayDistancesM,
  factLines,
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
  pinAt,
  profile,
  profileM,
  nightM,
  pinM,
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
const own = props.own?.({ days, dayHikes: () => dayHikes.value });
const load = computed(() => own?.load.value ?? walkerLoad(everyone.value, null));
/**
 * How long each day walks, the editor's figure: its pace is the gradient's and the pack's,
 * the pack the list's carried weight eaten down day by day (the editor's packMg). Not its
 * calories, which are the owner's body weight's, and that stays theirs (bodyWeightPrivacy).
 */
const hoursByHike = computed(() => own?.hoursByHike.value ?? hikeHoursByDay(everyone.value, dayHikes.value));
const dayHours = computed(() => hoursByHike.value.map(sumHours));
const tripHours = computed(() => dayHours.value.reduce<number>((sum, h) => sum + (h ?? 0), 0));

/** each day's rows in the order they happen, the walk among them, as the editor lists
 *  them (shared/tripDay dayTimeline) */
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d.entries, d.id, !walksNowhere(i))));
/** each day's ends in the rows that say them, as the editor lays them out (useTrailPlanRoute foldDays) */
const { folds, guessTimes, mapPlaces, trailEndOf, trailEndHeight } = foldDays(timelines);
/** a day whose night has a row, the list's last: one that ends anywhere its rows say
 *  (endsWithRow), names its night or has a place on the route, and whose hotel or trail end
 *  doesn't already say where you sleep, nor its flight (nightIsFlight) */
const listsNight = (i: number) =>
  !nightIsFlight(days.value[i]) &&
  (days.value[i]?.night === "transit" ||
    (endsWithRow(i) && !!(days.value[i]?.label || dayEnds.value[i]) && !nightFolded(i) && !folds.value[i]!.night));
/** the glyph a hike's Trail end wears where it ends the day: the night it carries, or the
 *  finish's flag. Null where the row is the trail end alone. */
const trailEndMeta = (e: DayEntry, i: number) => {
  const end = trailEndOf(i, e.id);
  if (end?.finish) return FINISH;
  return end?.night ? nightKindMeta(nightKinds.value[i]) : null;
};
/** a day whose list is worth showing: any row, the walk's included, since its figures are
 *  under it, pins, or its night */
const listsDay = (i: number) => !!grouped.value.byDay[i]?.length || !!timelines.value[i]?.length || !!landings.value[i]?.length || listsNight(i);
/** the flights that land on each day from an earlier one, the rows it opens with, and what a
 *  flight's times and places work out to, as the editor's (useFlights) */
const { landings, travels } = useFlights(days, () => props.list.startDate);
/** whether a flight's landing is under it, and not at the top of a later day */
const landsUnder = (f: DayEntry, i: number) => !landsApart(f, i, days.value.length);
/** a landing's sub-line: when, which day where that's a later one, its note */
const landingParts = ({ flight: f, from }: Landing, day: number): SubPart[] =>
  [
    whenPart(typedLanding(f), "", "Lands"),
    from === day && landsLater(f) ? { t: LANDS_ON[landsLater(f)]!, c: "tripday__fig" } : null,
    notePart(f.endNote),
  ].filter(isPart);
/** whether the hike's first line, its figures, has one to show */
const hikeFigs = (i: number) => (!!dayDistancesM.value[i] && !distanceOnChart(i)) || !!dayHours.value[i] || climbFor(i) != null || descentFor(i) != null;
/** what each day's hike says of itself: its ground and its longest carry */
const dayFactLines = factLines(dayHours);
/** whether the hike's row has facts to carry: what the ground is like, the longest carry,
 *  where the trail ends on a day whose night folded into its hotel's row */
const hikeFacts = (i: number) => !!(dayFactLines.value[i]?.length || endsAtFact(i));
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
 * EVERY TIME THE EDITOR SHOWS (Ryan, 2026-12-07: "show all time on shared page"), in the
 * editor's own words (shared/dayTimes): as typed, or the day's guess at it, a step quieter
 * behind its "~", for its rows, its trail ends and its pins.
 */
const dayGuesses = guessTimes(hoursByHike);
const whenPart = (typed: string, guess: string, sr = ""): SubPart | null => {
  if (typed) return { t: typed, c: "trip__when", ...(sr ? { sr: `${sr} at ` } : {}) };
  return guess ? { t: guess, c: "trip__when trip__guess", sr: sr ? `${sr} about ` : "About ", approx: true } : null;
};
const notePart = (note?: string): SubPart | null => (note ? { t: note, c: "trip__placenote" } : null);
/** how far into its day a row on the route is, first under its name, as the editor's */
const distPart = (m: number | null | undefined): SubPart | null => {
  const t = m == null ? "" : rowDistance(m, distanceUnit.value);
  return t ? { t, c: "tripday__fig" } : null;
};
const timePart = (e: DayEntry, i: number) => whenPart(typedTime(e), guessedTime(dayGuesses.value[i], e.id));
const arrivalPart = (walk: DayEntry, i: number) => whenPart(typedEnd(walk), guessedTime(dayGuesses.value[i], trailEndIdOf(walk.id)), "Reached");
/** a timeline row's sub-line, part by part: what it is, under a place's name, its time, its
 *  note. The walk's figures are a block under it (hikeFacts). */
function subParts(e: DayEntry, i: number): SubPart[] {
  return [whatPart(e), isFlightRow(e) ? whenPart(typedTime(e), "", "Departs") : timePart(e, i), notePart(e.note)].filter(isPart);
}

/** a pin on the route as a row reads it, as the editor's: its name, the way out to where it
 *  stands (pinHref), and its time and note under it */
function pinPlace(w: Waypoint) {
  const at = pinAt(w.alongM);
  return {
    place: { label: w.label || waypointKindMeta(w.kind).label, ...at },
    href: at ? pinHref({ ...at, kind: w.kind, label: w.label }) : undefined,
  };
}
/** `day` is the one it's walked on, whose guess at its time it shows; none on the rest of the route */
const pinParts = (w: Waypoint, day?: number): SubPart[] =>
  [
    distPart(pinM(w, day)),
    whenPart(typedTime(w), day == null ? "" : guessedTime(dayGuesses.value[day], w.id)),
    notePart(w.note),
  ].filter(isPart);
/** a sub-line's parts, and a pin's row, each drawn in more than one list below */
const [DefineParts, SubLineParts] = reusableTemplate<{ parts: SubPart[] }>();
const [DefineLanding, LandingRow] = reusableTemplate<Landing & { day: number }>();
const [DefinePin, PinRow] = reusableTemplate<{ w: Waypoint; day?: number }>();

/** whether the hike's trail end has a row: a place, a note, or when it's reached */
const listsTrailEnd = (e: DayEntry, i: number) => !!(e.to || e.endNote || arrivalPart(e, i) || trailEndOf(i, e.id));
/** where a row not called by its place is: a flight's airport, the bus's stop, the café you meet at */
const placeUnder = (e: DayEntry) => (isFlightRow(e) ? e.from : placeLeads(e) ? undefined : placeOf(e));
/** what a row called by its place is */
const whatPart = (e: DayEntry): SubPart | null => (rowWhat(e) ? { t: rowWhat(e), c: "trip__is" } : null);
/** what a trail end's glyph says, spoken: the night or the finish it is, or the trail end */
const trailEndSaid = (e: DayEntry, i: number) => trailEndMeta(e, i)?.label ?? (e.to ? TRAIL_END : null);
/** the trail end's sub-line, part by part, as a row's (subParts): how far into the day, when
 *  it's reached, its height where no night's row says it, its note */
function endParts(e: DayEntry, i: number): SubPart[] {
  return [
    distPart(trailEndOf(i, e.id)?.trailEndM),
    arrivalPart(e, i),
    heightPart(trailEndHeight(i, e.id)),
    notePart(e.endNote),
  ].filter(isPart);
}

/** a height, as a part */
const heightPart = (t: string | null | undefined): SubPart | null => (t ? { t, c: "tripday__fig", sr: "Height " } : null);
/** the night's sub-line: how far into the day it is, and its height */
const nightParts = (i: number): SubPart[] => (nightAway(i) ? [] : [distPart(nightM(i)), heightPart(campHeights.value[i])].filter(isPart));

/** the hike's own trail page (DayEntry.trailUrl), on a trip of several */
const trailOf = (e: DayEntry) => (isWalk(e) ? parseHikeLink(e.trailUrl, e.trailLabel) : null);

/** a height's figure and its unit apart, the unit in the lesser ink, as the editor's */
const heightFig = (m: number) => heightValue(m, distanceUnit.value, heightStepFor(distanceUnit.value));
const heightUnit = computed(() => heightUnitFor(distanceUnit.value));
/** a distance's figure as the editor's hike line reads it (its distanceValue) */
const distanceFig = (m: number) => distanceFieldValue(m, distanceUnit.value, { pad: true });
const tripId = useId();
</script>

<template>
  <section class="trip" :aria-labelledby="tripId">
    <DefineParts v-slot="{ parts }">
      <span v-for="(part, k) in parts" :key="k" class="tripday__part" :class="part.c"><span v-if="part.sr" class="visually-hidden">{{ part.sr }}</span><span v-if="part.approx" aria-hidden="true">~</span><NoteText :text="part.t" /></span>
    </DefineParts>
    <DefineLanding v-slot="{ flight, from, day }">
      <span class="trip__what">
        <SvgIcon :icon="PLACE_KIND_META.arrival.icon" class="trip__node" aria-hidden="true" />
        <span class="tripday__parts"><span class="tripday__part">{{ landingName(flight) }}</span><span v-if="from !== day && flight.flightNo" class="tripday__part tripday__fig">{{ flight.flightNo }}</span></span>
      </span>
      <span v-if="flight.to || landingParts({ flight, from }, day).length" class="trip__sub tripday__parts"><span v-if="flight.to" class="tripday__part"><TripPlaceAt :place="flight.to" /></span><SubLineParts :parts="landingParts({ flight, from }, day)" /></span>
    </DefineLanding>
    <DefinePin v-slot="{ w, day }">
      <span class="trip__what">
        <SvgIcon :icon="waypointKindMeta(w.kind).icon" class="trip__node" aria-hidden="true" />
        <span :class="{ trip__unnamed: !w.label }"><span v-if="w.label" class="visually-hidden">{{ waypointKindMeta(w.kind).label }}: </span><TripPlaceAt v-bind="pinPlace(w)" name /></span>
      </span>
      <span v-if="pinParts(w, day).length" class="trip__sub tripday__parts"><SubLineParts :parts="pinParts(w, day)" /></span>
    </DefinePin>
    <!-- the page's outline keeps it (a screen reader's heading list); the eye doesn't
         need it, with the tab just picked saying Trip (Ryan, 2026-12-07: "delete this title") -->
    <h2 :id="tripId" class="visually-hidden">The trip</h2>
    <TripFigures :list="list" :days="days" :load="load" :hours="tripHours" :burn-kcal="own?.tripKcal.value" :pickable="!!own" />
    <slot name="people" />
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

    <!-- The days stand a folder's gap apart with no rule between, as the editor's do
         (atoms/tripday.scss, the look the two views share). -->
    <ol v-if="days.length" class="trip__days tripday__days">
      <!-- a day picked in the chips above narrows the days to it, as on the editor's -->
      <li v-for="(d, i) in days" v-show="focusDay == null || focusDay === i" :key="d.id" class="trip__day tripday__day" :data-spot="`day ${i}`">
        <!-- THE EDITOR'S DAY, group for group (atoms/tripday.scss): the heading, a
             folder's header as the editor's is, the owner's title and then the number and
             date on a quiet line under it; the note; the day's own figures; then the list.
             A day with no title is named by its number, so the line under it is the date
             alone. -->
        <FolderHeading>
          <h3 v-if="d.title" class="folder__name"><span class="visually-hidden">Day {{ i + 1 }}: </span>{{ d.title }}</h3>
          <h3 v-else class="folder__name">Day {{ i + 1 }}</h3>
        </FolderHeading>
        <p v-if="d.title || dayDates[i]" class="tripday__date">{{ [d.title ? `Day ${i + 1}` : "", dayDates[i] ?? ""].filter(Boolean).join(" · ") }}</p>
        <p v-if="d.note" class="tripday__noteline trip__note"><NoteText :text="d.note" /></p>

        <!-- THE DAY'S OWN FIGURES, the editor's cells (plan__data), on a day with a hike: the light there is to walk in, the sun coming up and going
             down each before its time, and its weather where the day ends: what its date is
             usually like, its forecast, or once it's over what it had. How far, the climb and the ground are the hike's, under its row in
             the list below. The burn is the owner's own (their body weight), so it's here
             only on their own list (`own`). -->
        <div v-if="!walksNowhere(i) && (daySunTimes[i] || dayWeather[i] || own?.dayKcal(i) != null)" class="tripday__data">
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
            <span v-if="own && own.dayKcal(i) != null" class="tripday__cell">
              <Tooltip :text="own.burnTip.value" preferred-placement="top">
                <button type="button" class="tripday__est" :aria-label="`About ${formatKcal(own.dayKcal(i)!)} kcal burned`">
                  <SvgIcon :icon="IconFire2" class="tripday__gl" aria-hidden="true" />
                  <span class="t-num">~{{ formatKcal(own.dayKcal(i)!) }} <span class="t-muted">kcal</span></span>
                </button>
              </Tooltip>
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
          <li v-for="l in landings[i]" :key="landingIdOf(l.flight.id)" class="trip__row"><LandingRow v-bind="l" :day="i" /></li>
          <template v-for="e in timelines[i]" :key="e.id">
            <li class="trip__row" :class="{ tripday__onhike: (isWalk(e) && listsTrailEnd(e, i)) || (isFlightRow(e) && landsUnder(e, i)) }">
              <span class="trip__what">
                <SvgIcon :icon="isWalk(e) ? HIKE_END_ICON.trailhead : PLACE_KIND_META[placeKindOf(e)].icon" class="trip__node" aria-hidden="true" />
                <!-- where it is, as the editor's row reads it, or what it is: the hike's is where it
                     starts, or Trailhead while that isn't said and it has another end to
                     list, its trail end a row of its own after its pins. The glyph says
                     which end it is, so it's spoken. -->
                <span v-if="isWalk(e) && e.from"><span class="visually-hidden">{{ TRAILHEAD }}: </span><TripPlaceAt :place="e.from" name /></span>
                <span v-else-if="isFlightRow(e)" class="tripday__parts"><span class="tripday__part">{{ flightName(e) }}</span><span v-if="e.flightNo" class="tripday__part tripday__fig"><span class="visually-hidden">Flight number </span>{{ e.flightNo }}</span></span>
                <span v-else-if="isWalk(e)">{{ listsTrailEnd(e, i) ? TRAILHEAD : e.label }}</span>
                <TripPlaceAt v-else-if="placeLeads(e)" :place="placeOf(e)!" name />
                <span v-else>{{ e.label }}</span>
              </span>
              <!-- the sub-line a shared gear row has (ReadonlyItemRow's .item__rosub): what
                   it is, first, upright in the gear type's voice; then its time; then the note in the aside
                   voice. -->
              <span v-if="placeUnder(e) || subParts(e, i).length" class="trip__sub tripday__parts">
                <span v-if="placeUnder(e)" class="tripday__part"><TripPlaceAt :place="placeUnder(e)!" /></span>
                <SubLineParts :parts="subParts(e, i)" />
              </span>
              <!-- how long the flight takes, halfway to its landing, as the editor's -->
              <p v-if="isFlightRow(e) && (travels.has(e.id) || !landsUnder(e, i))" class="tripday__flightfigs tripday__hikefigsrow trip__flightfigs">
                <span v-if="travels.has(e.id)" class="tripday__flightfig"><SvgIcon :icon="clockIcon(travels.get(e.id)!.hours)" class="tripday__gl" aria-hidden="true" /><span class="visually-hidden">Travel time </span>{{ travels.get(e.id)!.text }}</span>
                <span v-if="!landsUnder(e, i)" class="tripday__flightfig"><SvgIcon :icon="PLACE_KIND_META.arrival.icon" class="tripday__gl" aria-hidden="true" />{{ landsWords(e, i) }}</span>
              </p>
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
                :distance-unit="distanceUnit"
                @trace="traceM = $event"
              />
            </li>
            <li v-if="isFlightRow(e) && landsUnder(e, i)" class="trip__row tripday__trailend"><LandingRow :flight="e" :from="i" :day="i" /></li>
            <!-- the pins on this day's stretch, in the order you pass them: on the walk -->
            <template v-if="isWalk(e)">
              <li v-for="w in folds[i]!.pins" :key="w.id" class="trip__row" :class="{ tripday__onhike: listsTrailEnd(e, i) }"><PinRow :w="w" :day="i" /></li>
              <!-- the hike's trail end, its own row, and its height where the night's
                   row folded into the hotel's -->
              <li v-if="listsTrailEnd(e, i)" class="trip__row tripday__trailend">
                <span class="trip__what">
                  <!-- the night it ends in, or the finish, in its glyph, spoken since the
                       glyph isn't (trailEndMeta) -->
                  <SvgIcon :icon="trailEndMeta(e, i)?.icon ?? HIKE_END_ICON.trailend" class="trip__node" aria-hidden="true" />
                  <span><span v-if="trailEndSaid(e, i)" class="visually-hidden">{{ trailEndSaid(e, i) }}: </span><TripPlaceAt v-if="e.to" :place="e.to" name /><template v-else>{{ TRAIL_END }}</template></span>
                </span>
                <span v-if="endParts(e, i).length" class="trip__sub tripday__parts">
                  <SubLineParts :parts="endParts(e, i)" />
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
            <span v-if="nightParts(i).length" class="trip__sub tripday__parts"><SubLineParts :parts="nightParts(i)" /></span>
          </li>
        </ol>
      </li>
    </ol>

    <!-- the ground no day has claimed, and the pins on it; no day's, so not while one is picked -->
    <section v-if="list.routeGeometry && grouped.rest.length && focusDay == null" class="trip__rest">
      <h3 class="folder__name trip__restname">Rest of the route</h3>
      <ol class="trip__pins tripday__rail tripday__rail--bare tripday__list">
        <li v-for="w in grouped.rest" :key="w.id" class="trip__row"><PinRow :w="w" /></li>
      </ol>
    </section>
  </section>
</template>

<style scoped lang="scss">
@use "~/assets/styles/atoms/tripday";
@use "~/assets/styles/atoms/tripparts";

.trip {
  /* the figures the editor's gap (.editor__views) under the headline, inside the page's wider one */
  margin-top: calc(var(--space-5) - var(--space-6));
  display: flex;
  flex-direction: column;
}
/* the chart and the map each stand the editor's block gap (.plan) clear of what's above
   them, and so do the person chips on the owner's own */
.trip > :is(.tprofile-wrap, :deep(.routemap), :deep(.pplbar)) {
  margin-top: var(--space-4);
}

.trip__days {
  /* a folder's gap under the day key, the gap the days keep between them, as the
     editor's itinerary starts a --folder-gap below its legend */
  margin: var(--folder-gap, var(--space-6)) 0 0;
  display: grid;
}
.trip__day,
.trip__pins,
.trip__pins > .trip__row {
  display: grid;
}
/* A DAY IS A FOLDER, as the editor's is: no rule between days and no padding of its
   own (Ryan, 2026-12-06: "remove the hairlines between days in shared"), its groups
   spaced by atoms/tripday.scss, the steps the editor's day takes. */
.trip__day {
  /* Off screen it isn't rendered (.tripday__day). The days are four fifths of this view and
     every one but the first starts below the map: opening Trip laid all twelve of a
     twelve-day walk out inside the press, 125ms of style and layout in WebKit against 25
     with the ones off screen skipped. What its box reaches past: a link's focus ring at
     either end of a line, and above the heading. */
  --day-guess: 830;
}

/* A row of the day: its glyph and its name, and under them how far into the day
   it is. A row's name is in the ink the editor's names are typed in. */
.trip__what {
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
/* the day's note in the item note's voice, the editor's caption field's: the lightest
   ink, italic (its size and its step from the heading: .tripday__noteline) */
.trip__note {
  color: var(--foreground-tertiary);
  font-style: italic;
}
/* A DAY'S TIMELINE, as the editor's (atoms/tripday.scss .tripday__rail): each row's
   glyph, at a gear row's size (Ryan, 2026-12-06: "timeline icons should match our icon
   size we use for gear items"), on a dotted line, a segment a row from under its glyph to
   over the next's. The sub-lines start where the names do. Its measures are
   the editor's (.tripday__list), and so is a row's padding. */
.trip__pins {
  /* a row's glyph's middle, down from its top: the middle of its first line */
  --rail-mid: calc(var(--space-2) + 0.5lh);
}
/* the day's own chart under the hike's ground, shorter than the route's, its sub-lines' inset */
.trip__dayprofile {
  /* a margin, not padding: the readout over it is placed by the chart's own width */
  margin: 0 0 0 var(--name-x);
}
/* the hike's two lines, and a flight's one, take the row's whole width; their steps and type are
   the editor's (atoms/tripday.scss .tripday__hikefigs, .tripday__flightfigs) */
.trip__hikefigs,
.tripday__list .trip__flightfigs {
  margin-left: var(--name-x);
}
.trip__pins > .trip__row {
  padding-block: var(--space-2);
}
/* what a place is, in the editor's ink for it */
.trip__is {
  color: var(--foreground-secondary);
}
/* a row's time: a figure, upright */
.trip__when {
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
/* a guessed time, a step quieter than one typed, as the editor's empty field shows it */
.trip__guess {
  color: var(--foreground-tertiary);
}
/* a row's glyph, on the first line's middle, however many lines the name takes */
.trip__node {
  --icon-slot: 1; /* on the rail, the names in one column */
  flex: none;
  align-self: flex-start;
  margin-top: calc((1lh - var(--icon)) / 2);
  color: var(--foreground-tertiary);
}
/* the ground no day claims, a day's gap under the last day and no rule, its heading a
   step back of a day's, as the editor's (.plan__rest) */
.trip__rest {
  margin-top: var(--folder-gap, var(--space-6));
}
.trip__restname {
  color: var(--foreground-tertiary);
}
</style>
