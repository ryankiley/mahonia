<script setup lang="ts">
import { IconArrowUpRight, IconDrop, IconFootsteps, IconRacingFlag, IconSun } from "~/icons/central";
import { StairsGlyph } from "~/icons/mahonia";
import { carryFromLabel, factLinesFor } from "~/utils/dayFactLines";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { formatDaylight } from "~~/shared/daylight";
import { dayFactsForRanges } from "~~/shared/dayFacts";
import { dryCarries, longestCarryForDay } from "~~/shared/dryCarry";
import { dayClimbs, parseProfile } from "~~/shared/profile";
import { dayDate } from "~~/shared/tripDay";
import { lastOwnedDayIndex, shownHeightM } from "~~/shared/tripPlan";
import {
  formatDistance,
  formatDistancePadded,
  heightWithUnit,
  resolveDistanceUnit,
  routeLengthM,
} from "~~/shared/trailDistance";
import type { ListSnapshot } from "~~/shared/types";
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
const profile = computed(() => parseProfile(props.list.trailProfile));

const { dayColors, dayDistancesM, dayEnds, grouped, ranges, routeFinishM, traceM, waypoints } = useTrailPlanRoute({
  snapshot,
  stored: days,
  days,
});
const { coordOf, dayForecasts, dayDaylight } = useRouteReadings({
  geometry: () => props.list.routeGeometry,
  ranges: () => ranges.value,
  startDate: () => props.list.startDate,
});

const routeM = computed(() => routeLengthM(props.list.trailDistanceM, dayDistancesM.value));
const climbs = computed(() =>
  dayClimbs(profile.value, dayDistancesM.value, props.list.trailDistanceM, props.list.trailAscentM),
);
const climbFor = (i: number) =>
  shownHeightM(days.value[i]?.ascentM, days.value[i]?.distanceM, climbs.value[i]?.ascentM);
const descentFor = (i: number) =>
  shownHeightM(days.value[i]?.descentM, days.value[i]?.distanceM, climbs.value[i]?.descentM);

// The day the walk finishes, by the editor's rule: with a profile, the last day that owns
// ground once the days cover the route (none while part of it is unassigned); without
// one, the last day.
const finishIndex = computed(() => {
  if (!profile.value.length) return days.value.length - 1;
  const covered = dayDistancesM.value.reduce((s, m) => s + m, 0);
  return (props.list.trailDistanceM ?? 0) > covered + 1 ? -1 : lastOwnedDayIndex(dayDistancesM.value);
});
const nightOf = (i: number) =>
  i === finishIndex.value ? { label: "Finish", icon: IconRacingFlag } : nightKindMeta(days.value[i]?.night);
const nightKinds = computed(() => days.value.map((d) => d.night));

const facts = computed(() =>
  dayFactsForRanges(profile.value, props.list.trailDistanceM, ranges.value, props.list.trailAscentM),
);
const dayFactLines = computed(() =>
  facts.value.map((f, i) =>
    f && dayDistancesM.value[i]
      ? factLinesFor(f, { finish: i === finishIndex.value, night: days.value[i]?.night, unit: distanceUnit.value })
      : [],
  ),
);
// the longest stretch between water this day walks any part of (shared/dryCarry), from
// the pins already on the route; the editor adds the hours, which are its pace model's
const carries = computed(() =>
  dryCarries(
    waypoints.value.filter((w) => w.kind === "water"),
    routeM.value,
  ),
);
const dayCarries = computed(() => ranges.value.map((r) => longestCarryForDay(carries.value, r)));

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
      :waypoints="waypoints"
      :trace-m="traceM"
      :finish-m="routeFinishM"
      :night-kinds="nightKinds"
      :distance-unit="distanceUnit"
    />
    <!-- the day colours, keyed, as the editor keys them under its map -->
    <ul v-if="list.routeGeometry && days.length" class="legend trip__key">
      <li v-for="(d, i) in days" :key="d.id" class="legend__item">
        <span class="swatch" :style="{ background: dayColors[i] }" />
        <span>Day {{ i + 1 }}</span>
        <span class="t-muted trip__keydist">
          <template v-if="dayDistancesM[i]">{{ formatDistance(dayDistancesM[i]!, distanceUnit) }}</template>
          <template v-else-if="d.rest">0 {{ distanceUnit }}</template>
          <template v-else>—</template>
        </span>
      </li>
    </ul>

    <!-- ONE GRID for every day: the name, then the distance, climb and descent in columns
         shared down the whole list (subgrids), so each figure's glyph stands over the
         same glyph on every other day. A row a day's own flexbox laid out started each
         figure wherever the last one ended, and the footsteps stepped left and right. -->
    <ol v-if="days.length" class="trip__days">
      <li v-for="(d, i) in days" :key="d.id" class="trip__day">
        <!-- the editor's heading, as it reads there: the owner's title, then the number
             and date on a quiet line under it. A day with no title is named by its
             number, so the line under it is the date alone. -->
        <span class="trip__name">
          <template v-if="d.title">
            <span><span class="visually-hidden">Day {{ i + 1 }}: </span>{{ d.title }}</span>
            <span class="trip__date">Day {{ i + 1 }}<template v-if="dayDate(i, list.startDate)"> · {{ dayDate(i, list.startDate) }}</template></span>
          </template>
          <template v-else>
            <span>Day {{ i + 1 }}</span>
            <span v-if="dayDate(i, list.startDate)" class="trip__date">{{ dayDate(i, list.startDate) }}</span>
          </template>
        </span>
        <!-- a day off reads as one, in the words its owner ticked, in place of figures it
             doesn't have -->
        <span v-if="d.rest" class="trip__fig trip__nowalk">
          <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
          <span>No walking</span>
        </span>
        <template v-else>
          <span class="trip__fig trip__fig--dist">
            <template v-if="d.distanceM">
              <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
              <span><span class="visually-hidden">Distance </span>{{ formatDistance(d.distanceM, distanceUnit) }}</span>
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
             route. The kind is spoken, since the glyph isn't. -->
        <span v-if="d.label || dayEnds[i]" class="trip__row trip__night">
          <span class="trip__what">
            <SvgIcon :icon="nightOf(i).icon" size="sm" aria-hidden="true" />
            <span v-if="d.label"><span class="visually-hidden">{{ nightOf(i).label }}: </span>{{ d.label }}</span>
            <span v-else class="trip__unnamed">{{ nightOf(i).label }}</span>
          </span>
          <span v-if="dayEnds[i]" class="trip__at">
            <span>{{ coordOf(dayEnds[i]!.alongM) }}</span>
            <span class="trip__atdist">{{ distanceAt(dayEnds[i]!.alongM) }}</span>
          </span>
        </span>
        <p v-if="d.note" class="trip__note">{{ d.note }}</p>

        <!-- what the ground is like, a fact a line, as the editor's day says it -->
        <div v-if="dayFactLines[i]?.length || dayCarries[i] || dayDaylight[i] != null || dayForecasts[i]" class="trip__facts">
          <p v-for="line in dayFactLines[i]" :key="line.key" class="trip__fact">
            <SvgIcon :icon="line.icon" size="sm" :class="{ trip__down: line.down }" aria-hidden="true" />
            <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="trip__ffig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
          </p>
          <p v-if="dayCarries[i]" class="trip__fact">
            <SvgIcon :icon="IconDrop" size="sm" aria-hidden="true" />
            <span>
              Longest carry
              <span class="trip__ffig">{{ formatDistance(dayCarries[i]!.toM - dayCarries[i]!.fromM, distanceUnit) }}</span>,
              from {{ carryFromLabel(dayCarries[i]!, distanceUnit) }}
            </span>
          </p>
          <p v-if="dayDaylight[i] != null" class="trip__fact">
            <SvgIcon :icon="IconSun" size="sm" aria-hidden="true" />
            <span><span class="trip__ffig">{{ formatDaylight(dayDaylight[i]!) }}</span> of daylight</span>
          </p>
          <a
            v-if="dayForecasts[i]"
            class="link trip__forecast"
            :href="dayForecasts[i]!.href"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="`Forecast where day ${i + 1} ends, on ${dayForecasts[i]!.site}`"
          >Forecast<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
        </div>

        <!-- the pins on this day's stretch, in the order you pass them, then the places on
             the day that aren't on the route (TripDay.entries), by name alone -->
        <ol v-if="grouped.byDay[i]?.length || d.entries?.length" class="trip__pins">
          <li v-for="w in grouped.byDay[i]" :key="w.id" class="trip__row">
            <span class="trip__what">
              <SvgIcon
                :icon="waypointKindMeta(w.kind).icon"
                size="sm"
                :style="{ color: waypointKindMeta(w.kind).color }"
                aria-hidden="true"
              />
              <span v-if="w.label"><span class="visually-hidden">{{ waypointKindMeta(w.kind).label }}: </span>{{ w.label }}</span>
              <span v-else class="trip__unnamed">{{ waypointKindMeta(w.kind).label }}</span>
            </span>
            <span class="trip__at">
              <span>{{ coordOf(w.alongM) }}</span>
              <span class="trip__atdist">{{ distanceAt(w.alongM) }}</span>
            </span>
          </li>
          <li v-for="e in d.entries" :key="e.id" class="trip__row">
            <span class="trip__what"><span class="trip__noglyph" aria-hidden="true" /><span>{{ e.label }}</span></span>
          </li>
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
            <span v-if="w.label">{{ w.label }}</span>
            <span v-else class="trip__unnamed">{{ waypointKindMeta(w.kind).label }}</span>
          </span>
          <span class="trip__at">
            <span>{{ coordOf(w.alongM) }}</span>
            <span class="trip__atdist">{{ distanceAt(w.alongM) }}</span>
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
.trip__keydist {
  margin-inline-start: var(--space-2);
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
/* a place off the route has no kind to show, so its name keeps the pins' indent instead */
.trip__noglyph {
  flex: none;
  width: var(--icon-sm);
}
.trip__unnamed {
  color: var(--foreground-tertiary);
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
