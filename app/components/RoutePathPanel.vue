<script setup lang="ts">
import { dayColorSequence } from "~~/shared/categories";
import { daysName, type PieceDays } from "~~/shared/routeDays";
import { counted } from "~~/shared/tidyText";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { IconChevronDownMedium, IconMinusMedium, IconPlusMedium, IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// ONE PATH OF THE ROUTE, SELECTED, in the map's edit bar (useRouteMapEdit): how many days it's
// split into, equal ones until a dot between two is dragged (Ryan, 2026-12-22: "break it into equal
// pieces and say how many I want"), which days they are, and its delete. Each day is a numbered
// chip in its own colour, lit where it walks this path, with its miles under it: the map draws the
// day's stretch in that colour.
const props = defineProps<{
  path: {
    line: number;
    lengthM: number;
    days: PieceDays;
    /** whether the days say which paths they walk; until then the one path is every day's */
    said: boolean;
    /** how many days it's split into, and the most it could be */
    pieces: number;
    most: number;
    /** what each of its days walks of it */
    walks: readonly { day: number; m: number }[];
  };
  /** how many days the trip has */
  days: number;
  unit: DisplayDistanceUnit;
}>();
const emit = defineEmits<{ split: [n: number]; assign: [days: number[]]; remove: []; back: [] }>();
const colors = computed(() => dayColorSequence(props.days));
const miles = (day: number) => {
  const walk = props.path.walks.find((w) => w.day === day);
  return walk && formatDistance(walk.m, props.unit);
};
const name = computed(() => (props.days > 1 && props.path.days.length ? daysName(props.path.days) : "Route"));
function toggle(day: number) {
  const { days } = props.path;
  emit("assign", days.includes(day) ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b));
}
</script>

<template>
  <div class="pathpanel" role="group" :aria-label="`${name}, selected`">
    <div class="pathpanel__row">
      <button type="button" class="pathpanel__icon" aria-label="Back" title="Back" @click="emit('back')">
        <SvgIcon :icon="IconChevronDownMedium" size="sm" class="pathpanel__back" aria-hidden="true" />
      </button>
      <span class="pathpanel__name">{{ name }}</span>
      <span class="t-num">{{ formatDistance(path.lengthM, unit) }}</span>
      <button type="button" class="pathpanel__icon" aria-label="Delete this path" title="Delete this path" @click="emit('remove')">
        <SvgIcon :icon="IconTrashCan" size="sm" aria-hidden="true" />
      </button>
    </div>
    <div class="pathpanel__row pathpanel__split" role="group" aria-label="Split into days">
      <span class="pathpanel__label">Split into</span>
      <button type="button" class="pathpanel__icon" aria-label="One day fewer" :disabled="path.pieces <= 1" @click="emit('split', path.pieces - 1)">
        <SvgIcon :icon="IconMinusMedium" size="sm" aria-hidden="true" />
      </button>
      <span class="pathpanel__count t-num" aria-live="polite">{{ counted(path.pieces, "day") }}</span>
      <button type="button" class="pathpanel__icon" aria-label="One day more" :disabled="path.pieces >= path.most" @click="emit('split', path.pieces + 1)">
        <SvgIcon :icon="IconPlusMedium" size="sm" aria-hidden="true" />
      </button>
    </div>
    <div v-if="days > 1 && (path.said || path.days.length)" class="pathpanel__days" role="group" aria-label="Days on this path">
      <button
        v-for="(color, i) in colors"
        :key="i"
        type="button"
        class="pathpanel__day t-num"
        :class="{ 'is-on': path.days.includes(i) }"
        :style="{ '--day': color }"
        :aria-pressed="path.days.includes(i)"
        :aria-label="`Day ${i + 1}${miles(i) ? `, ${miles(i)}` : ''}`"
        @click="toggle(i)"
      >
        <span class="pathpanel__disc">{{ i + 1 }}</span>
        <span v-if="path.walks.length" class="pathpanel__miles">{{ miles(i) }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.pathpanel {
  width: calc(320 * var(--px));
  max-width: 100%;
  font-size: var(--text-chrome);

  @media (max-width: 480px) {
    width: auto;
  }
}
.pathpanel__row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--control-h);
}
.pathpanel__name {
  margin-right: auto;
  font-weight: var(--font-weight-semibold);
}
.pathpanel__label {
  margin-right: auto;
  padding-left: var(--space-2);
}
.pathpanel__count {
  // the buttons either side hold still as the number changes
  min-width: 4em;
  font-weight: var(--font-weight-semibold);
  text-align: center;
}
.pathpanel__icon {
  display: grid;
  flex: none;
  place-items: center;
  width: var(--control-h);
  height: var(--control-h);
  padding: 0;
  border: 0;
  border-radius: var(--radius-round);
  background: transparent;
  color: inherit;

  &:disabled {
    opacity: 0.35;
  }
  @media (hover: hover) {
    &:hover:not(:disabled) {
      background: var(--map-control-selected);
    }
  }
}
.pathpanel__split .pathpanel__icon {
  background: var(--map-control-selected);
}
.pathpanel__back {
  rotate: 90deg;
}
.pathpanel__days {
  display: flex;
  flex-wrap: wrap;
  max-height: 30dvh;
  margin-top: var(--space-2);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.pathpanel__day {
  display: grid;
  justify-items: center;
  gap: var(--space-1);
  min-width: calc(52 * var(--px));
  padding: var(--space-1);
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
}
.pathpanel__disc {
  display: grid;
  place-items: center;
  width: calc(28 * var(--px));
  height: calc(28 * var(--px));
  border: 1px solid var(--map-control-divider);
  border-radius: var(--radius-round);

  .is-on > & {
    border-color: transparent;
    background: var(--day);
    color: var(--map-background);
    font-weight: var(--font-weight-semibold);
  }
}
.pathpanel__miles {
  min-height: 1lh;
  color: var(--foreground-secondary);
  font-size: var(--text-micro);
  white-space: nowrap;
}
</style>
