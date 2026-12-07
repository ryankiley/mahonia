<script setup lang="ts">
import { IconArrowUpRight, IconDrop, IconFootsteps, IconRacingFlag, IconSun } from "~/icons/central";
import { StairsGlyph } from "~/icons/mahonia";
import { carryFromLabel, factLinesFor } from "~/utils/dayFactLines";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { dayDate, dayStay, dayTimeline, isWalk, nightKindOf, walkOf } from "~~/shared/tripDay";
import { formatClockSpan } from "~~/shared/clockTime";
import { locatedPlaces, placeKindOf, placeOf, TRAIL_END, TRAILHEAD } from "~~/shared/places";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import { formatDistance, formatDistancePadded, heightWithUnit, resolveDistanceUnit } from "~~/shared/trailDistance";
import type { DayEntry, ListSnapshot } from "~~/shared/types";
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
const props = defineProps<{ list: ListSnapshot }>();

const days = computed(() => [...(props.list.days ?? [])].sort(bySortOrder));
const snapshot = toRef(props, "list");
const distanceUnit = computed(() => resolveDistanceUnit(props.list.trailDistanceUnit));

const {
  climbFor,
  dayCarries,
  dayColors,
  dayDistancesM,
  dayEnds,
  dayProfiles,
  descentFor,
  facts,
  finishIndex,
  grouped,
  onTrail,
  profile,
  ranges,
  routeFinishM,
  routeM,
  traceAt,
  traceM,
  waypoints,
} = useTrailPlanRoute({ snapshot, stored: days, days });
const { dayForecasts, daySunTimes } = useRouteReadings({
  geometry: () => props.list.routeGeometry,
  ranges: () => ranges.value,
  startDate: () => props.list.startDate,
  trailM: () => props.list.trailDistanceM,
});

const nightOf = (i: number) =>
  i === finishIndex.value ? { label: "Finish", icon: IconRacingFlag } : nightKindMeta(nightKindOf(days.value[i]));
const nightKinds = computed(() => days.value.map(nightKindOf));
/** each day's places that know where they are, for the map's stars */
const mapPlaces = computed(() => locatedPlaces(days.value));
/** each day's date, "Monday, July 6", or null on a list with no dates */
const dayDates = computed(() => days.value.map((_, i) => dayDate(i, props.list.startDate)));

const dayFactLines = computed(() =>
  facts.value.map((f, i) => (f && dayDistancesM.value[i] ? factLinesFor(f, distanceUnit.value) : [])),
);
/** where each walking day's trail ends, as a height, as the editor's */
const campHeights = computed(() =>
  facts.value.map((f, i) => (f && dayDistancesM.value[i] ? heightWithUnit(f.campM, distanceUnit.value) : null)),
);

/** a day off, or, on a list with a route, one the route doesn't reach and nothing was
 *  typed into: the editor's walksNowhere (TrailPlanPanel), which says why */
const walksNowhere = (i: number) => {
  const d = days.value[i];
  return !!d?.rest || (!!props.list.routeGeometry && !d?.distanceM && climbFor(i) == null);
};

/** each day's rows in the order they happen, the walk among them, as the editor lists
 *  them (shared/tripDay dayTimeline) */
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d.entries, d.id, walks(i))));
/** a day with a walk to list: one that goes some way or climbs, its figures under its row */
const walks = (i: number) => !walksNowhere(i) && (!!dayDistancesM.value[i] || climbFor(i) != null);
/** a day whose list is worth showing: any row, the walk's included, since its figures are
 *  under it, or pins */
const listsDay = (i: number) => !!grouped.value.byDay[i]?.length || !!timelines.value[i]?.length;
/** a day whose hotel has a row of its own, so the night under the day's name would say
 *  where you sleep twice (the editor's nightFolded), the finish's day as any other */
const nightFolded = (i: number) => !!dayStay(days.value[i]);
/** whether a day's distance is read off its chart under the hike, whose scale ends at it
 *  (the editor's distanceOnChart): placed by its ends, so the line doesn't say it again */
const distanceOnChart = (i: number) => !!(ranges.value[i]?.placed && dayProfiles.value[i]);
/** whether the hike's first line, its figures, has one to show */
const hikeFigs = (i: number) => (!!dayDistancesM.value[i] && !distanceOnChart(i)) || climbFor(i) != null || descentFor(i) != null;
/** whether the hike's row has facts to carry: what the ground is like, the longest carry,
 *  where the trail ends on a day whose night folded into its hotel's row */
const hikeFacts = (i: number) => !!(dayFactLines.value[i]?.length || dayCarries.value[i] || endsAtFact(i));
/** where the trail ends, as a height among the hike's facts: on a day whose night folded
 *  into its hotel's row, where the trail end has no row of its own to carry it */
const endsAtFact = (i: number) => {
  const walk = walkOf(days.value[i]);
  return endsHere(i) && !(walk && listsTrailEnd(walk));
};
/** the trail's end's height, said where the night's row folded into the hotel's */
const endsHere = (i: number) => !!(nightFolded(i) && campHeights.value[i]);
/** a timeline row's sub-line after where it is (placeOf), part by part: its time, its
 *  note. The walk's figures are a block under it (hikeFacts). */
function subParts(e: DayEntry): { t: string; c: string }[] {
  return [
    e.time ? { t: formatClockSpan(e.time, e.until), c: "trip__when" } : null,
    e.note ? { t: e.note, c: "trip__placenote" } : null,
  ].filter((p): p is { t: string; c: string } => !!p);
}

/** whether the hike's trail end has a row: a place or a note for it */
const listsTrailEnd = (e: DayEntry) => !!(e.to || e.endNote);
/** whether the hike has either end to list, so its row reads Trailhead */
const listsEnds = (e: DayEntry) => !!e.from || listsTrailEnd(e);
/** the trail end's sub-line after where it is, part by part, as a row's (subParts): its
 *  height where the night's row folded into the hotel's, its note */
function endParts(e: DayEntry, i: number): { t: string; c: string; sr?: string }[] {
  return [
    endsHere(i) ? { t: campHeights.value[i]!, c: "trip__ffig", sr: "Height " } : null,
    e.endNote ? { t: e.endNote, c: "trip__placenote" } : null,
  ].filter((p): p is { t: string; c: string; sr?: string } => !!p);
}

const asHeight = (m: number) => heightWithUnit(m, distanceUnit.value);
const distanceAt = (m: number) => formatDistancePadded(m, distanceUnit.value);
const tripId = useId();
</script>

<template>
  <section class="trip" :aria-labelledby="tripId">
    <h2 :id="tripId" class="trip__h">The trip</h2>
    <TrailProfile
      v-if="profile.length && days.length"
      :profile="profile"
      :day-distances-m="dayDistancesM"
      :ranges="ranges"
      :distance-unit="distanceUnit"
      :total-distance-m="routeM"
      :ascent-m="list.trailAscentM"
      :descent-m="list.trailDescentM"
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
    />
    <!-- the day colours, keyed, as the editor keys them under its map -->
    <DayKey
      v-if="list.routeGeometry && days.length"
      class="trip__key"
      :days="days"
      :colors="dayColors"
      :distances-m="dayDistancesM"
      :walks-nowhere="walksNowhere"
      :unit="distanceUnit"
      :format="(m) => formatDistance(m, distanceUnit)"
    />

    <!-- ONE GRID for every day: the names, then where each place is along the route in a
         column shared down the whole list (subgrids), so every distance ends where every
         other does. -->
    <ol v-if="days.length" class="trip__days">
      <li v-for="(d, i) in days" :key="d.id" class="trip__day">
        <!-- the editor's heading, as it reads there: the owner's title, then the number
             and date on a quiet line under it. A day with no title is named by its
             number, so the line under it is the date alone. -->
        <!-- The forecast where the day ends rides on that line, after the date it is a
             forecast for, as it does in the editor. -->
        <span class="trip__name">
          <span v-if="d.title"><span class="visually-hidden">Day {{ i + 1 }}: </span>{{ d.title }}</span>
          <span v-else>Day {{ i + 1 }}</span>
          <span v-if="d.title || dayDates[i] || dayForecasts[i]" class="trip__date">
            {{ [d.title ? `Day ${i + 1}` : "", dayDates[i] ?? ""].filter(Boolean).join(" · ")
            }}<template v-if="dayForecasts[i]">{{ d.title || dayDates[i] ? " · " : "" }}<a
              class="link trip__forecast"
              :href="dayForecasts[i]!.href"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`Forecast where day ${i + 1} ends, on ${dayForecasts[i]!.site}`"
            >See forecast<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a></template>
          </span>
        </span>

        <!-- where the day ends, under the name: the owner's name for it in its kind's
             glyph (the flag on the day the walk finishes), and where that is on the
             route. The kind is spoken, since the glyph isn't. Not on a day whose hotel
             has a row of its own in the list below (nightFolded). -->
        <span v-if="(d.label || dayEnds[i]) && !nightFolded(i)" class="trip__row trip__night">
          <span class="trip__what">
            <SvgIcon :icon="nightOf(i).icon" size="sm" aria-hidden="true" />
            <span v-if="d.label"><span class="visually-hidden">{{ nightOf(i).label }}: </span>{{ d.label }}</span>
            <span v-else class="trip__unnamed">{{ nightOf(i).label }}</span>
          </span>
          <span v-if="dayEnds[i]" class="trip__at">
            <span class="trip__atdist">{{ distanceAt(dayEnds[i]!.alongM) }}</span>
          </span>
          <span v-if="campHeights[i]" class="trip__sub">
            <span class="trip__ffig">{{ campHeights[i] }}</span>
          </span>
        </span>
        <p v-if="d.note" class="trip__note"><PhoneText :text="d.note" /></p>

        <!-- THE DAY'S OWN FIGURES, as the editor's (plan__data): a day off says so, in the
             words its owner ticked, as does a day past the route's end with nothing in it;
             any other has the light there is to walk in. How far, the climb and the ground
             are the hike's, under its row in the list below (Ryan, 2026-12-06: "details
             like the hike info all being in the hike area"). -->
        <div v-if="walksNowhere(i) || daySunTimes[i]" class="trip__facts">
          <p v-if="walksNowhere(i)" class="trip__fact">
            <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
            <span>No walking</span>
          </p>
          <p v-else-if="daySunTimes[i]" class="trip__fact">
            <SvgIcon :icon="IconSun" size="sm" aria-hidden="true" />
            <span v-if="daySunTimes[i]!.rise">
              Sunrise <span class="trip__ffig">{{ daySunTimes[i]!.rise }}</span>, sunset
              <span class="trip__ffig">{{ daySunTimes[i]!.set }}</span>
            </span>
            <span v-else>{{ daySunTimes[i]!.text }}</span>
          </p>
        </div>

        <!-- THE DAY IN THE ORDER IT HAPPENS, as the editor lists it: the places on the
             day that aren't on the route (TripDay.entries), the walk among them with the
             pins it passes right after it, each row's glyph on a dotted line down the
             left, at a gear row's glyph size, and its time leading its sub-line -->
        <ol v-if="listsDay(i)" class="trip__pins trip__pins--day">
          <template v-for="e in timelines[i]" :key="e.id">
            <li class="trip__row" :class="{ trip__onhike: isWalk(e) && listsTrailEnd(e) }">
              <span class="trip__what">
                <SvgIcon :icon="isWalk(e) ? HIKE_END_ICON.trailhead : PLACE_KIND_META[placeKindOf(e)].icon" class="trip__node" aria-hidden="true" />
                <!-- its common name, as the editor's row reads it: the hike's Trailhead
                     where it has ends, its trail end a row of its own after its pins -->
                <span>{{ isWalk(e) && listsEnds(e) ? TRAILHEAD : e.label }}</span>
              </span>
              <!-- the sub-line a shared gear row has (ReadonlyItemRow's .item__rosub): where
                   it is, first, upright in the gear type's voice and a way out to Google
                   Maps where it knows where it is, with the arrow every link out of the
                   page wears (Forecast's); then its time; then the note in the aside
                   voice. -->
              <span v-if="placeOf(e) || subParts(e).length" class="trip__sub">
                <TripPlaceAt v-if="placeOf(e)" :place="placeOf(e)!" /><template v-for="(part, k) in subParts(e)" :key="k">{{ k || placeOf(e) ? " · " : "" }}<span :class="part.c"><PhoneText :text="part.t" /></span></template>
              </span>
              <!-- THE HIKE'S FIGURES AND GROUND, under its row and not at the top of the
                   day, as the editor's TWO QUIET LINES have them (Ryan, 2026-12-06:
                   "details like the hike info all being in the hike area"). The first is
                   how far, where the chart under them doesn't end at it, the climb and
                   the descent; the editor's walking time is its own, worked out from the
                   owner's pack. The second is the ground: the high point, the steepest
                   stretch, the longest carry, and where the trail ends on a day whose
                   hotel has its own row. Each behind its glyph (Ryan, 2026-12-06: "I also
                   miss the icons we had"). -->
              <div v-if="isWalk(e) && (hikeFigs(i) || hikeFacts(i))" class="trip__hikefigs">
                <p v-if="hikeFigs(i)" class="trip__hikeline">
                  <span v-if="dayDistancesM[i] && !distanceOnChart(i)" class="trip__fact">
                    <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
                    <span><span class="visually-hidden">Distance </span><span class="trip__ffig">{{ formatDistance(dayDistancesM[i]!, distanceUnit) }}</span></span>
                  </span>
                  <!-- `!= null`: a day that genuinely climbs nothing still has a climb to report -->
                  <span v-if="climbFor(i) != null" class="trip__fact">
                    <SvgIcon :icon="StairsGlyph" size="sm" aria-hidden="true" />
                    <span><span class="visually-hidden">Climb </span><span class="trip__ffig">{{ asHeight(climbFor(i)!) }}</span></span>
                  </span>
                  <span v-if="descentFor(i) != null" class="trip__fact">
                    <SvgIcon :icon="StairsGlyph" size="sm" class="trip__down" aria-hidden="true" />
                    <span><span class="visually-hidden">Descent </span><span class="trip__ffig">{{ asHeight(descentFor(i)!) }}</span></span>
                  </span>
                </p>
                <p v-if="hikeFacts(i)" class="trip__hikeline">
                  <span v-for="line in dayFactLines[i]" :key="line.key" class="trip__fact">
                    <SvgIcon :icon="line.icon" size="sm" :class="{ trip__down: line.down }" aria-hidden="true" />
                    <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="trip__ffig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
                  </span>
                  <span v-if="dayCarries[i]" class="trip__fact">
                    <SvgIcon :icon="IconDrop" size="sm" aria-hidden="true" />
                    <span>Longest carry <span class="trip__ffig">{{ formatDistance(dayCarries[i]!.toM - dayCarries[i]!.fromM, distanceUnit) }}</span>, from {{ carryFromLabel(dayCarries[i]!, distanceUnit) }}</span>
                  </span>
                  <span v-if="endsAtFact(i)" class="trip__fact">
                    <SvgIcon :icon="HIKE_END_ICON.trailend" size="sm" aria-hidden="true" />
                    <span>Ends at <span class="trip__ffig">{{ campHeights[i] }}</span></span>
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
              <li v-for="w in grouped.byDay[i]" :key="w.id" class="trip__row" :class="{ trip__onhike: listsTrailEnd(e) }">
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
                <span class="trip__at">
                  <span class="trip__atdist">{{ distanceAt(onTrail(w.alongM)) }}</span>
                </span>
              </li>
              <!-- the hike's trail end, its own row, and its height where the night's
                   row folded into the hotel's -->
              <li v-if="listsTrailEnd(e)" class="trip__row trip__trailend">
                <span class="trip__what">
                  <SvgIcon :icon="HIKE_END_ICON.trailend" class="trip__node" aria-hidden="true" />
                  <span>{{ TRAIL_END }}</span>
                </span>
                <span class="trip__sub">
                  <TripPlaceAt v-if="e.to" :place="e.to" /><template v-for="(part, k) in endParts(e, i)" :key="k">{{ k || e.to ? " · " : "" }}<span :class="part.c"><span v-if="part.sr" class="visually-hidden">{{ part.sr }}</span><PhoneText :text="part.t" /></span></template>
                </span>
              </li>
            </template>
          </template>
        </ol>
      </li>
    </ol>

    <!-- the ground no day has claimed, and the pins on it -->
    <section v-if="list.routeGeometry && grouped.rest.length" class="trip__rest">
      <h3 class="trip__name">Rest of the route</h3>
      <ol class="trip__pins">
        <li v-for="w in grouped.rest" :key="w.id" class="trip__row">
          <span class="trip__what">
            <SvgIcon :icon="waypointKindMeta(w.kind).icon" size="sm" :style="{ color: waypointKindMeta(w.kind).color }" aria-hidden="true" />
            <span v-if="w.label"><span class="visually-hidden">{{ waypointKindMeta(w.kind).label }}: </span>{{ w.label }}</span>
            <span v-else class="trip__unnamed">{{ waypointKindMeta(w.kind).label }}</span>
          </span>
          <span class="trip__at">
            <span class="trip__atdist">{{ distanceAt(onTrail(w.alongM)) }}</span>
          </span>
        </li>
      </ol>
    </section>
  </section>
</template>

<style scoped lang="scss">
.trip {
  margin-top: var(--space-6);
  display: flex;
  flex-direction: column;
}
.trip__h {
  margin: 0 0 var(--space-2);
  font-size: var(--text-base);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--tracking-tight);
  color: var(--foreground-tertiary);
}
/* the map stands the editor's block gap (.plan) clear of the profile's figures above it */
.trip > :deep(.routemap) {
  margin-top: var(--space-4);
}
.trip__key {
  margin-top: var(--space-3);
}

/* THE COLUMNS. The list is the grid: the name takes what's left, and where a place is
   along the route the width of the widest on ANY day. Every day and every row inside it
   is a subgrid of this one, so the column is a column the whole way down. Without subgrid
   each day keeps its own columns, as the gear rows do. */
.trip__days {
  margin: var(--space-5) 0 0;
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-4);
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
  .trip__day,
  .trip__pins,
  .trip__pins > .trip__row {
    grid-template-columns: subgrid;
  }
}
/* a day is a row of the gear list's rhythm: padding inside, a hairline between */
.trip__day {
  row-gap: var(--space-1);
  padding-block: var(--space-3);
  border-top: 1px solid var(--border-primary);
}
.trip__name {
  grid-column: 1 / -1;
  margin: 0;
  display: flex;
  flex-direction: column;
  font-size: inherit;
  font-weight: var(--font-weight-semibold);
}
.trip__date {
  color: var(--foreground-tertiary);
  font-weight: var(--font-weight-regular);
}
.trip__what > svg,
.trip__fact > svg {
  flex: none;
  align-self: center;
}
.trip__fact > svg,
.trip__night .trip__what > svg {
  color: var(--foreground-tertiary);
}
/* the descending stairs: the climb's glyph, mirrored */
.trip__down {
  scale: -1 1;
}

/* A place on the route — the night, or a pin: its glyph and name in the name's column,
   and where it is (coordinate, then distance along the route) across the figures'
   columns, flush right, so every distance ends where the figures end. */
.trip__row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: baseline;
}
.trip__what {
  grid-column: 1;
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 0;
  color: var(--foreground-secondary);
}
.trip__unnamed {
  color: var(--foreground-tertiary);
}
/* a line under a row, flush with its name past the glyph: a place's note, the night's
   height (the editor's .wprow__sub) */
.trip__sub {
  grid-column: 1 / -1;
  padding-left: calc(var(--icon-sm) + var(--space-1));
  color: var(--foreground-tertiary);
}
/* a place's sub-line takes a shared gear row's two voices: where it is, an upright quiet
   label (TripPlaceAt), and the note, the italic aside */
.trip__placenote {
  font-style: italic;
}
.trip__at {
  grid-column: 2 / -1;
  justify-self: end;
  display: flex;
  gap: var(--space-3);
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.trip__note {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--foreground-tertiary);
  font-style: italic;
}
/* the facts run as the editor's do: glyph-and-phrase pairs along a line that wraps,
   stacked on a phone */
.trip__facts {
  grid-column: 1 / -1;
  margin-top: var(--space-1);
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-5);
}
.trip__fact {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--foreground-tertiary);
}
.trip__ffig {
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
.trip__forecast {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
}
.trip__pins {
  margin: var(--space-1) 0 0;
  row-gap: var(--space-1);
}
/* A DAY'S TIMELINE, as the editor's (TrailPlanPanel's .plan__wplist--day): each row's
   glyph, at a gear row's size (Ryan, 2026-12-06: "timeline icons should match our icon
   size we use for gear items"), on a dotted line, a segment a row from under its glyph to
   over the next's. The sub-lines start where the names do.
   ITS MEASURES ARE THE EDITOR'S (Ryan, 2026-12-06: "same padding layouts as edit view"):
   the glyph's track, where a name and its sub-lines and the hairline over it start, and a
   row's padding (folder__items'). */
.trip__pins--day {
  --rail-w: calc((var(--icon-btn) + var(--icon)) / 2);
  --name-x: calc(var(--rail-w) + var(--space-3));
  row-gap: 0;
}
.trip__pins--day .trip__what {
  gap: calc(var(--name-x) - var(--icon));
}
.trip__pins--day .trip__sub,
.trip__hikefigs {
  padding-left: var(--name-x);
}
/* the day's own chart under the hike's ground, shorter than the route's, its sub-lines' inset */
.trip__dayprofile {
  grid-column: 1 / -1;
  /* a margin, not padding: the readout over it is placed by the chart's own width */
  margin: 0 0 0 var(--name-x);
}
/* the hike's two lines, its figures and its ground, as clear of the trailhead's sub-line
   as the editor's are (.plan__hikefigs), each ONE line that wraps between its facts at any
   width, never inside one */
.trip__hikefigs {
  grid-column: 1 / -1;
  margin-top: var(--space-4);
}
.trip__hikeline {
  margin: 0;
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-4);
}
/* on the first line's middle, however many lines the name takes */
.trip__pins--day .trip__what > .trip__node {
  align-self: flex-start;
  margin-top: calc((1lh - var(--icon)) / 2);
}
.trip__pins--day > .trip__row {
  position: relative;
  padding-block: var(--space-2);
}
/* from under a row's glyph, the middle of its first line, to over the next row's */
.trip__pins--day > .trip__row:not(:last-child)::before {
  --rail-clear: calc(var(--icon) / 2 + var(--space-1));
  --rail-mid: calc(var(--space-2) + 0.5lh);
  content: "";
  position: absolute;
  left: calc(var(--icon) / 2 - 1px);
  top: calc(var(--rail-mid) + var(--rail-clear));
  bottom: calc(var(--rail-clear) - var(--rail-mid));
  border-left: 2px dotted var(--border-strong);
  pointer-events: none;
}
/* the hike, from its trailhead's row through its pins to its trail end's: one walk, one
   light wavy line, the editor's (tokens.scss --wave-mask) */
.trip__pins--day > .trip__onhike::before {
  left: calc(var(--icon) / 2 - var(--wave-w) / 2);
  width: var(--wave-w);
  border-left: 0;
  background: var(--border-strong);
  padding-block: var(--wave-r);
  mask: var(--wave-mask);
}
/* THE HAIRLINES START AT THE NAME, as the editor's do, and none over the trail end: the
   hike's two ends are one walk */
.trip__pins--day > .trip__row + .trip__row::after {
  content: "";
  position: absolute;
  top: 0;
  left: var(--name-x);
  right: 0;
  border-top: 1px solid var(--border-primary);
}
.trip__pins--day > .trip__row.trip__trailend::after {
  content: none;
}
/* a row's time, its sub-line's first part: a figure, upright */
.trip__when {
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
.trip__node {
  color: var(--foreground-tertiary);
}
.trip__rest {
  margin-top: var(--space-5);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-primary);
  display: grid;
  grid-template-columns: 1fr auto;
  column-gap: var(--space-4);
  row-gap: var(--space-1);
}

/* under a thumb the editor's rail is as wide as its touch-sized buttons; the names here
   start where the editor's do */
@media (pointer: coarse) {
  .trip__pins--day {
    --rail-w: calc((var(--touch-target) + var(--icon)) / 2);
  }
}
/* A phone: a place's distance drops under its name. */
@media (max-width: $bp-stack) {
  /* the editor's phone gap between a glyph and its name */
  .trip__pins--day {
    --name-x: calc(var(--rail-w) + var(--space-2));
  }
  .trip__days,
  .trip__rest {
    grid-template-columns: 1fr;
  }
  .trip__what {
    grid-column: 1 / -1;
  }
  .trip__at {
    grid-column: 1 / -1;
    justify-self: start;
  }
  .trip__facts {
    flex-direction: column;
  }
}
</style>
