<script setup lang="ts">
import { dayColorSequence } from "~~/shared/categories";
import type { PieceDays } from "~~/shared/routeDays";
import { daysName } from "~~/shared/routeDaysEdit";
import { counted } from "~~/shared/tidyText";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { IconChevronDownMedium, IconMinusMedium, IconPlusMedium, IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// ONE PATH OF THE ROUTE, SELECTED, in the map's edit bar (useRouteMapEdit): how many days it's
// split into, equal ones until a dot between two is dragged (Ryan, 2026-12-22: "break it into equal
// pieces and say how many I want"), and its delete. Split, it lists its days, each in the colour
// the map draws its stretch in, with its miles. They're only read: as buttons that put a day on
// the path or took it off, they were a second way to do what the count does (Ryan, 2026-12-22:
// "these controls feel redundant").
const props = defineProps<{
  path: {
    lengthM: number;
    days: PieceDays;
    /** how many days it's split into, none on one with no day yet, and the most it could be */
    pieces: number;
    most: number;
    /** what each of its days walks of it */
    walks: readonly { day: number; m: number }[];
  };
  /** how many days the trip has */
  days: number;
  unit: DisplayDistanceUnit;
}>();
const emit = defineEmits<{ split: [n: number]; remove: []; back: [] }>();
const colors = computed(() => dayColorSequence(props.days));
const name = computed(() => (props.days > 1 && props.path.days.length ? daysName(props.path.days) : "Route"));
</script>

<template>
  <div class="pathpanel" role="group" :aria-label="`${name}, selected`">
    <div class="pathpanel__row">
      <button type="button" class="btn btn--icon btn--ghost" aria-label="Back" title="Back" @click="emit('back')">
        <SvgIcon :icon="IconChevronDownMedium" class="pathpanel__back" aria-hidden="true" />
      </button>
      <span class="pathpanel__name">{{ name }}</span>
      <span class="t-num">{{ formatDistance(path.lengthM, unit) }}</span>
      <button type="button" class="btn btn--icon btn--ghost" aria-label="Delete this path" title="Delete this path" @click="emit('remove')">
        <SvgIcon :icon="IconTrashCan" aria-hidden="true" />
      </button>
    </div>
    <div class="pathpanel__row pathpanel__split" role="group" aria-label="Split into days">
      <span class="pathpanel__label">Split into</span>
      <button type="button" class="btn btn--icon btn--ghost" aria-label="One day fewer" :disabled="path.pieces <= 1" @click="emit('split', path.pieces - 1)">
        <SvgIcon :icon="IconMinusMedium" aria-hidden="true" />
      </button>
      <span class="pathpanel__count t-num" aria-live="polite">{{ path.pieces ? counted(path.pieces, "day") : "No days" }}</span>
      <button type="button" class="btn btn--icon btn--ghost" aria-label="One day more" :disabled="path.pieces >= path.most" @click="emit('split', path.pieces + 1)">
        <SvgIcon :icon="IconPlusMedium" aria-hidden="true" />
      </button>
    </div>
    <ul v-if="path.walks.length > 1" class="pathpanel__days">
      <li v-for="w in path.walks" :key="w.day" class="pathpanel__day t-num" :style="{ '--day': colors[w.day] }">
        <span class="pathpanel__disc"><span class="visually-hidden">Day </span>{{ w.day + 1 }}<span class="visually-hidden">, </span></span>
        <span class="pathpanel__miles">{{ formatDistance(w.m, unit) }}</span>
      </li>
    </ul>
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
.pathpanel__back {
  rotate: 90deg;
}
.pathpanel__days {
  display: flex;
  flex-wrap: wrap;
  max-height: 30dvh;
  margin: var(--space-2) 0 0;
  padding: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}
.pathpanel__day {
  display: grid;
  justify-items: center;
  gap: var(--space-1);
  min-width: calc(52 * var(--px));
  padding: var(--space-1);
}
.pathpanel__disc {
  display: grid;
  place-items: center;
  width: calc(28 * var(--px));
  height: calc(28 * var(--px));
  border-radius: var(--radius-round);
  background: var(--day);
  color: var(--map-background);
  font-weight: var(--font-weight-semibold);
}
.pathpanel__miles {
  color: var(--foreground-secondary);
  font-size: var(--text-chrome);
  white-space: nowrap;
}
</style>
