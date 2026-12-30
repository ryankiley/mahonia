<script setup lang="ts">
import { daysName, type DayRow } from "~~/shared/routeDaysEdit";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { IconChevronDownMedium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// THE TRIP'S DAYS AND THEIR LINES, in the map's edit bar (useRouteMapEdit): each day's miles, and
// Draw beside one with no line yet (Ryan, 2026-12-21: "Pick a day, then draw"). Days that share a
// line are one row, "Days 1–4", and so are the lines of one day, with their miles added up. It took
// the place of a grid of segments by days, which had people working out what a segment was before
// they could draw one.
//
// Pressing a row selects its line, and the bar is that line's (RoutePathPanel). A row of several
// opens on each, so half of a line erased in the middle can be split or deleted. Dumb on purpose:
// the edit holds the lines, and each press is a step of it to undo.
const props = defineProps<{
  rows: readonly DayRow[];
  /** each line's length, by the rows' `lines` */
  lengthsM: readonly number[];
  /** the day about to be drawn */
  picked: number | null;
  unit: DisplayDistanceUnit;
}>();
const emit = defineEmits<{
  draw: [day: number];
  select: [line: number];
  /** the lines pointed at, for the map to mark out */
  light: [lines: readonly number[]];
}>();

/** the row of several lines open on each, by its first */
const open = ref<number | null>(null);
const miles = (lines: readonly number[]) => formatDistance(lines.reduce((m, k) => m + props.lengthsM[k]!, 0), props.unit);
function press({ lines }: DayRow) {
  if (lines.length === 1) emit("select", lines[0]!);
  else open.value = open.value === lines[0] ? null : lines[0]!;
}
</script>

<template>
  <ol class="daylines" aria-label="Days and their routes">
    <li
      v-for="row in rows"
      :key="row.lines.length ? `line${row.lines[0]}` : `day${row.days[0]}`"
      class="daylines__row"
      @pointerenter="emit('light', row.lines)"
      @pointerleave="emit('light', [])"
      @focusin="emit('light', row.lines)"
      @focusout="emit('light', [])"
    >
      <button
        v-if="!row.lines.length"
        type="button"
        class="daylines__line daylines__press"
        :aria-pressed="picked === row.days[0]"
        :aria-label="`Draw day ${row.days[0]! + 1}`"
        @click="emit('draw', row.days[0]!)"
      >
        <span class="daylines__name">{{ daysName(row.days) }}</span>
        <span class="daylines__draw">Draw</span>
      </button>
      <template v-else>
        <button type="button" class="daylines__line daylines__press" :aria-expanded="row.lines.length > 1 ? open === row.lines[0] : undefined" @click="press(row)">
          <span class="daylines__name">{{ row.days.length ? daysName(row.days) : "No day yet" }}</span>
          <span class="t-num">{{ miles(row.lines) }}</span>
          <SvgIcon :icon="IconChevronDownMedium" size="sm" class="daylines__chevron" :class="{ 'is-in': row.lines.length === 1 }" aria-hidden="true" />
        </button>
        <template v-if="row.lines.length > 1 && open === row.lines[0]">
          <button
            v-for="(line, n) in row.lines"
            :key="line"
            type="button"
            class="daylines__line daylines__press daylines__part"
            @pointerenter="emit('light', [line])"
            @pointerleave="emit('light', row.lines)"
            @focusin.stop="emit('light', [line])"
            @click="emit('select', line)"
          >
            <span class="daylines__name">Part {{ n + 1 }}</span>
            <span class="t-num">{{ miles([line]) }}</span>
            <SvgIcon :icon="IconChevronDownMedium" size="sm" class="daylines__chevron is-in" aria-hidden="true" />
          </button>
        </template>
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
// every row is one button, whatever it does, so they light the same way (Ryan, 2026-12-22)
.daylines__press {
  border: 0;
  border-radius: var(--radius-2);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;

  &[aria-pressed="true"] {
    background: var(--map-control-selected);
  }
  @media (hover: hover) {
    &:hover {
      background: var(--map-control-selected);
    }
  }
}
.daylines__chevron {
  --icon-slot: 1; // a square to turn in
  flex: none;
  color: var(--foreground-quaternary);

  [aria-expanded="true"] > & {
    rotate: 180deg;
  }
  // a row of one line goes in to it
  &.is-in {
    rotate: -90deg;
  }
}
.daylines__draw {
  color: var(--map-route-edit);
  font-weight: var(--font-weight-semibold);
}
.daylines__part {
  color: var(--foreground-secondary);

  > .daylines__name {
    padding-left: var(--space-3);
    font-weight: inherit;
  }
}
</style>
