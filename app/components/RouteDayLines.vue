<script setup lang="ts">
import { dayColorSequence } from "~~/shared/categories";
import { daysName, type DayRow } from "~~/shared/routeDays";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { IconChevronDownMedium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
// THE TRIP'S DAYS AND THEIR LINES, in the map's edit bar (useRouteMapEdit): each day's miles, and
// Draw beside one with no line yet (Ryan, 2026-12-21: "Pick a day, then draw"). Days that share a
// line are one row, "Days 1–4". It took the place of a grid of segments by days, which had
// people working out what a segment was before they could draw one.
//
// Who walks a line is changed by pressing its row, which opens the days as numbered chips in
// their own colours, lit where they walk it: the map draws a day's stretch in that colour. Dumb
// on purpose: the edit holds the lines, and each press is a step of it to undo.
const props = defineProps<{
  rows: readonly DayRow[];
  /** each line's length, by the rows' `line` */
  lengthsM: readonly number[];
  /** how many days the trip shows */
  days: number;
  /** the day about to be drawn */
  picked: number | null;
  unit: DisplayDistanceUnit;
}>();
const emit = defineEmits<{
  draw: [day: number];
  assign: [line: number, days: number[]];
  /** the line pointed at, for the map to mark out; -1 for none */
  light: [line: number];
}>();
const colors = computed(() => dayColorSequence(props.days));
/** the line whose days are open to change */
const open = ref<number | null>(null);
function toggle(row: DayRow, day: number) {
  if (row.line == null) return;
  emit("assign", row.line, row.days.includes(day) ? row.days.filter((d) => d !== day) : [...row.days, day].sort((a, b) => a - b));
}
</script>
<template>
  <ol class="daylines" aria-label="Days and their routes">
    <li
      v-for="row in rows"
      :key="row.line == null ? `day${row.days[0]}` : `line${row.line}`"
      class="daylines__row"
      @pointerenter="emit('light', row.line ?? -1)"
      @pointerleave="emit('light', -1)"
      @focusin="emit('light', row.line ?? -1)"
      @focusout="emit('light', -1)"
    >
      <div v-if="row.line == null" class="daylines__line">
        <span class="daylines__name">{{ daysName(row.days) }}</span>
        <button type="button" class="btn daylines__draw" :aria-pressed="picked === row.days[0]" :aria-label="`Draw day ${row.days[0]! + 1}`" @click="emit('draw', row.days[0]!)">
          Draw
        </button>
      </div>
      <template v-else>
        <button type="button" class="daylines__line daylines__drawn" :aria-expanded="open === row.line" @click="open = open === row.line ? null : row.line">
          <span class="daylines__name">{{ row.days.length ? daysName(row.days) : "No day yet" }}</span>
          <span class="t-num">{{ formatDistance(lengthsM[row.line]!, unit) }}</span>
          <SvgIcon :icon="IconChevronDownMedium" size="sm" class="daylines__chevron" aria-hidden="true" />
        </button>
        <div v-if="open === row.line" class="daylines__discs" role="group" aria-label="Days on this route">
          <button
            v-for="(color, i) in colors"
            :key="i"
            type="button"
            class="daylines__day t-num"
            :class="{ 'is-on': row.days.includes(i) }"
            :style="{ '--day': color }"
            :aria-pressed="row.days.includes(i)"
            :aria-label="`Day ${i + 1}`"
            @click="toggle(row, i)"
          >
            {{ i + 1 }}
          </button>
        </div>
      </template>
    </li>
  </ol>
</template>
<style scoped lang="scss">
// how tall it stands, and how far out it runs, is the panel's (RouteMap)
.daylines {
  min-width: calc(240 * var(--px));
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  font-size: var(--text-chrome);
}
.daylines__line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: var(--control-h);
  padding: 0 var(--space-2);
}
.daylines__name {
  margin-right: auto;
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}
.daylines__drawn {
  border: 0;
  border-radius: var(--radius-2);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;

  @media (hover: hover) {
    &:hover {
      background: var(--map-control-selected);
    }
  }
}
.daylines__chevron {
  flex: none;

  [aria-expanded="true"] > & {
    rotate: 180deg;
  }
}
.daylines__draw {
  min-height: 0;
  // its word ends where the rows' chevrons do
  margin-right: calc(-1 * var(--space-2));
  padding: var(--space-1) var(--space-2);
  color: var(--map-route-edit);
  font-size: inherit;

  &[aria-pressed="true"] {
    background: var(--map-control-selected);
  }
}
.daylines__discs {
  display: flex;
  flex-wrap: wrap;
}
// the press is the control's height; the disc in it is what's seen, so neighbours don't touch
.daylines__day {
  position: relative;
  display: grid;
  place-items: center;
  width: var(--control-h);
  height: var(--control-h);
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: var(--text-chrome);
  isolation: isolate;

  &::before {
    content: "";
    position: absolute;
    inset: var(--space-1);
    z-index: -1;
    border: 1px solid var(--map-control-divider);
    border-radius: var(--radius-round);
  }
  &.is-on {
    color: var(--map-background);
    font-weight: var(--font-weight-semibold);
  }
  &.is-on::before {
    border-color: transparent;
    background: var(--day);
  }
}
</style>
