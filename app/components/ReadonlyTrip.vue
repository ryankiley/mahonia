<script setup lang="ts">
import { IconArrowUpRight, IconDrop, IconFlag1, IconFootsteps, IconRacingFlag, IconSun } from "~/icons/central";
import { HikingBootGlyph, StairsGlyph } from "~/icons/mahonia";
import { carryFromLabel, factLinesFor } from "~/utils/dayFactLines";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { dayDate, dayStay, dayTimeline, isWalk, nightKindOf, walkOf } from "~~/shared/tripDay";
import { formatClockSpan } from "~~/shared/clockTime";
import { locatedPlaces, placeKindOf, placeOf, TRAIL_END, TRAILHEAD } from "~~/shared/places";
import { PLACE_KIND_META } from "~/utils/placeKinds";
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
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d.entries, d.id, !!dayDistancesM.value[i])));
/** a day whose list is worth showing: pins, places beside the walk, or the walk's ends; a
 *  walk with neither says only what the day's figures above it already do */
const listsDay = (i: number) =>
  !!grouped.value.byDay[i]?.length || !!timelines.value[i]?.some((e) => !isWalk(e) || !!e.from || hasEnd(e)) || hikeFacts(i);
/** a day whose hotel has a row of its own, so the night under the day's name would say
 *  where you sleep twice (the editor's nightFolded); never the finish */
const nightFolded = (i: number) => i !== finishIndex.value && !!dayStay(days.value[i]);
/** whether the hike's row has facts to carry: what the ground is like, the longest carry,
 *  where the trail ends on a day whose night folded into its hotel's row */
const hikeFacts = (i: number) => !!(dayFactLines.value[i]?.length || dayCarries.value[i] || (endsHere(i) && !walkOf(days.value[i])?.to));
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
const hasEnd = (e: DayEntry) => !!(e.to || e.endNote);
/** the trail end's sub-line, part by part: where it is, its height where the night's row
 *  folded into the hotel's, its note */
type EndPart = { at?: NonNullable<DayEntry["to"]>; t?: string; c?: string };
function endParts(e: DayEntry, i: number): EndPart[] {
  const parts: (EndPart | null)[] = [
    e.to ? { at: e.to } : null,
    endsHere(i) ? { t: campHeights.value[i]!, c: "trip__ffig" } : null,
    e.endNote ? { t: e.endNote, c: "trip__placenote" } : null,
  ];
  return parts.filter((p): p is EndPart => !!p);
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
      :trace-m="traceM"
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

    <!-- ONE GRID for every day: the name, then the distance, climb and descent in columns
         shared down the whole list (subgrids), so each figure's glyph stands over the
         same glyph on every other day. A row a day's own flexbox laid out started each
         figure wherever the last one ended, and the footsteps stepped left and right. -->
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
        <!-- a day off reads as one, in the words its owner ticked, in place of figures it
             doesn't have; so does a day past the route's end with nothing in it -->
        <span v-if="walksNowhere(i)" class="trip__fig trip__nowalk">
          <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
          <span>No walking</span>
        </span>
        <template v-else>
          <span class="trip__fig trip__fig--dist">
            <template v-if="dayDistancesM[i]">
              <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
              <span><span class="visually-hidden">Distance </span>{{ formatDistance(dayDistancesM[i]!, distanceUnit) }}</span>
            </template>
          </span>
          <!-- `!= null`: a day that genuinely climbs nothing still has a climb to report -->
          <span class="trip__fig trip__fig--up">
            <template v-if="climbFor(i) != null">
              <SvgIcon :icon="StairsGlyph" size="sm" aria-hidden="true" />
              <span><span class="visually-hidden">Climb </span>{{ asHeight(climbFor(i)!) }}</span>
            </template>
          </span>
          <span class="trip__fig trip__fig--down">
            <template v-if="descentFor(i) != null">
              <SvgIcon :icon="StairsGlyph" size="sm" class="trip__down" aria-hidden="true" />
              <span><span class="visually-hidden">Descent </span>{{ asHeight(descentFor(i)!) }}</span>
            </template>
          </span>
        </template>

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
        <p v-if="d.note" class="trip__note">{{ d.note }}</p>

        <!-- the day's own light; the ground is the hike's, under its row (the editor's
             plan__hikefigs) -->
        <div v-if="daySunTimes[i]" class="trip__facts">
          <p v-if="daySunTimes[i]" class="trip__fact">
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
            <li class="trip__row" :class="{ trip__onhike: isWalk(e) && hasEnd(e) }">
              <span class="trip__what">
                <SvgIcon :icon="isWalk(e) ? HikingBootGlyph : PLACE_KIND_META[placeKindOf(e)].icon" class="trip__node" aria-hidden="true" />
                <!-- its common name, as the editor's row reads it: the hike's Trailhead
                     where it has ends, its trail end a row of its own after its pins -->
                <span>{{ isWalk(e) && (e.from || hasEnd(e)) ? TRAILHEAD : e.label }}</span>
              </span>
              <!-- the sub-line a shared gear row has (ReadonlyItemRow's .item__rosub): where
                   it is, first, upright in the gear type's voice and a way out to Google
                   Maps where it knows where it is, with the arrow every link out of the
                   page wears (Forecast's); then its time; then the note in the aside
                   voice. -->
              <span v-if="placeOf(e) || subParts(e).length" class="trip__sub">
                <TripPlaceAt v-if="placeOf(e)" :place="placeOf(e)!" /><template v-for="(part, k) in subParts(e)" :key="k">{{ k || placeOf(e) ? " · " : "" }}<span :class="part.c">{{ part.t }}</span></template>
              </span>
              <!-- THE HIKE'S GROUND, under its row, as the editor's second line has it
                   (Ryan, 2026-12-06: "two quiet lines"): the high point, the steepest
                   stretch, the longest carry, and where the trail ends on a day whose
                   hotel has its own row, each behind its glyph (Ryan, 2026-12-06: "I also
                   miss the icons we had"). The editor's first line, the hike's figures, is
                   the day's columns beside its name here. -->
              <p v-if="isWalk(e) && hikeFacts(i)" class="trip__hikefacts">
                <span v-for="line in dayFactLines[i]" :key="line.key" class="trip__fact">
                  <SvgIcon :icon="line.icon" size="sm" :class="{ trip__down: line.down }" aria-hidden="true" />
                  <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="trip__ffig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
                </span>
                <span v-if="dayCarries[i]" class="trip__fact">
                  <SvgIcon :icon="IconDrop" size="sm" aria-hidden="true" />
                  <span>Longest carry <span class="trip__ffig">{{ formatDistance(dayCarries[i]!.toM - dayCarries[i]!.fromM, distanceUnit) }}</span>, from {{ carryFromLabel(dayCarries[i]!, distanceUnit) }}</span>
                </span>
                <span v-if="endsHere(i) && !hasEnd(e)" class="trip__fact">
                  <SvgIcon :icon="IconFlag1" size="sm" aria-hidden="true" />
                  <span>Ends at <span class="trip__ffig">{{ campHeights[i] }}</span></span>
                </span>
              </p>
              <!-- the day's own profile under its ground, as the editor's hike row has it -->
              <TrailProfile
                v-if="isWalk(e) && dayProfiles[i]"
                class="trip__dayprofile"
                :profile="dayProfiles[i]!.profile"
                :day-distances-m="dayProfiles[i]!.lengthsM"
                :distance-unit="distanceUnit"
                :total-distance-m="dayProfiles[i]!.lengthsM[0]!"
                :color="dayColors[i]"
                :facts="false"
                @trace="(m) => (traceM = m == null ? null : dayProfiles[i]!.fromM + m)"
              />
            </li>
            <!-- the pins on this day's stretch, in the order you pass them: on the walk -->
            <template v-if="isWalk(e)">
              <li v-for="w in grouped.byDay[i]" :key="w.id" class="trip__row" :class="{ trip__onhike: hasEnd(e) }">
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
              <li v-if="hasEnd(e)" class="trip__row trip__trailend">
                <span class="trip__what">
                  <SvgIcon :icon="IconFlag1" class="trip__node" aria-hidden="true" />
                  <span>{{ TRAIL_END }}</span>
                </span>
                <span class="trip__sub">
                  <template v-for="(part, k) in endParts(e, i)" :key="k">{{ k ? " · " : "" }}<TripPlaceAt v-if="part.at" :place="part.at" /><span v-else :class="part.c"><span v-if="part.c === 'trip__ffig'" class="visually-hidden">Height </span>{{ part.t }}</span></template>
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

/* THE COLUMNS. The list is the grid: the name takes what's left, and the distance, climb
   and descent each take the width of their widest figure on ANY day. Every day and every
   row inside it is a subgrid of this one, so a column is a column the whole way down.
   Without subgrid each day keeps its own columns, as the gear rows do. */
.trip__days {
  margin: var(--space-5) 0 0;
  display: grid;
  grid-template-columns: 1fr auto auto auto;
  column-gap: var(--space-4);
}
.trip__day,
.trip__pins,
.trip__pins > .trip__row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: 1fr auto auto auto;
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
  grid-column: 1;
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
/* each figure starts its column with its glyph, so the glyphs line up down the list */
.trip__fig {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.trip__fig > svg,
.trip__what > svg,
.trip__fact > svg {
  flex: none;
  align-self: center;
}
.trip__fig > svg,
.trip__fact > svg,
.trip__night .trip__what > svg {
  color: var(--foreground-tertiary);
}
.trip__fig--dist { grid-column: 2; }
.trip__fig--up { grid-column: 3; }
.trip__fig--down { grid-column: 4; }
/* the descending stairs: the climb's glyph, mirrored */
.trip__down {
  scale: -1 1;
}
/* a day off says so in the distance's column, its footsteps over the other days' */
.trip__nowalk {
  grid-column: 2 / -1;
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
.trip__hikefacts {
  padding-left: var(--name-x);
}
/* the day's own chart under the hike's ground, shorter than the route's, its sub-lines' inset */
.trip__dayprofile {
  --tprofile-h: calc(64 * var(--px));
  grid-column: 1 / -1;
  /* a margin, not padding: the readout over it is placed by the chart's own width */
  margin: 0 0 0 var(--name-x);
}
/* the hike's ground, ONE line that wraps between its facts at any width, never inside one,
   as clear of the trailhead's sub-line as the editor's figures are (.plan__hikefigs) */
.trip__hikefacts {
  grid-column: 1 / -1;
  margin: var(--space-4) 0 0;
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
   light wavy line, as the editor draws it (TrailPlanPanel's plan__onhike) */
.trip__pins--day > .trip__onhike::before {
  --wave-w: 8px;
  left: calc(var(--icon) / 2 - var(--wave-w) / 2);
  width: var(--wave-w);
  border-left: 0;
  background: var(--border-strong);
  /* ROUND AT BOTH ENDS (Ryan, 2026-12-06: "I still want rounded end caps"). The wave's
     period is fitted to the line (round), so the line holds whole periods and both its
     ends fall on a crest, where the stroke runs straight down and a flat end is square
     to it; a dot the stroke's width on each end rounds it. Each period's tile draws past
     its own edges, so tiles meet mid-stroke, at a crest too. The padding is the dots'
     room: the wave runs in the content box, the dots in the whole. A thinner stroke than
     the dots' 2px, since an unbroken line reads heavier than a dotted one of the same
     width (Ryan, 2026-12-06: "optically the squiggle line looks thicker vs dotted"). */
  --wave-r: 0.625px;
  --wave-crest: calc(50% + 1.5px);
  padding-block: var(--wave-r);
  mask:
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 12' preserveAspectRatio='none'%3E%3Cpath d='M2.5 -6C2.5 -3.8 5.5 -2.2 5.5 0S2.5 3.8 2.5 6S5.5 9.8 5.5 12S2.5 15.8 2.5 18' fill='none' stroke='%23000' stroke-width='1.25'/%3E%3C/svg%3E") left top / 100% 12px no-repeat round content-box,
    radial-gradient(circle at var(--wave-crest) var(--wave-r), #000 calc(var(--wave-r) - 0.25px), transparent calc(var(--wave-r) + 0.25px)) border-box,
    radial-gradient(circle at var(--wave-crest) calc(100% - var(--wave-r)), #000 calc(var(--wave-r) - 0.25px), transparent calc(var(--wave-r) + 0.25px)) border-box;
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
  grid-template-columns: 1fr auto auto auto;
  column-gap: var(--space-4);
  row-gap: var(--space-1);
}

/* A phone: the name takes its own line and the figures sit under it in their columns,
   and a place's coordinate drops under its name. */
@media (max-width: $bp-stack) {
  /* the editor's phone gap between a glyph and its name */
  .trip__pins--day {
    --name-x: calc(var(--rail-w) + var(--space-2));
  }
  .trip__name {
    grid-column: 1 / -1;
  }
  .trip__days,
  .trip__rest {
    grid-template-columns: auto auto auto 1fr;
  }
  .trip__fig--dist { grid-column: 1; }
  .trip__fig--up { grid-column: 2; }
  .trip__fig--down { grid-column: 3; }
  .trip__nowalk {
    grid-column: 1 / -1;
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
