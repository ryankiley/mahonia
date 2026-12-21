<script setup lang="ts">
import { dayColorSequence } from "~~/shared/categories";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
// THE ROUTE'S SEGMENTS, in the map's edit bar (useRouteMapEdit): each one's length and the days
// that walk it. A route of one line has no list, since its days are cut along it on the Trip
// tab; it comes with the second.
//
// The days are numbered chips in the days' own colours, lit where they walk the segment: the map
// draws a day's stretch in that colour, so the chip says what the map will. Pressed, a day is
// put on the segment or taken off it, several of them sharing it (shared/tripDay tripDayRanges).
// Dumb on purpose: the edit holds the segments, and each press is a step of it to undo.
const props = defineProps<{
  segments: readonly { lengthM: number; days: readonly number[] }[];
  /** how many days the trip shows */
  days: number;
  unit: DisplayDistanceUnit;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  assign: [segment: number, days: number[]];
  /** the segment pointed at, for the map to mark out; -1 for none */
  light: [segment: number];
}>();
const colors = computed(() => dayColorSequence(props.days));
function toggle(k: number, day: number) {
  const on = props.segments[k]!.days;
  emit("assign", k, on.includes(day) ? on.filter((d) => d !== day) : [...on, day].sort((a, b) => a - b));
}
</script>
<template>
  <ol class="segments" aria-label="Route segments">
    <li
      v-for="(s, k) in segments"
      :key="k"
      class="segments__row"
      @pointerenter="emit('light', k)"
      @pointerleave="emit('light', -1)"
      @focusin="emit('light', k)"
      @focusout="emit('light', -1)"
    >
      <span class="segments__name"><span>Segment {{ k + 1 }}</span> <span class="segments__dist t-num">{{ formatDistance(s.lengthM, unit) }}</span></span>
      <span v-if="days" class="segments__days" role="group" :aria-label="`Days that walk segment ${k + 1}`">
        <span class="segments__label" aria-hidden="true">Days</span>
        <span class="segments__discs">
          <button
            v-for="(color, i) in colors"
            :key="i"
            type="button"
            class="segments__day t-num"
            :class="{ 'is-on': s.days.includes(i) }"
            :style="{ '--day': color }"
            :aria-pressed="s.days.includes(i)"
            :aria-label="`Day ${i + 1}`"
            :disabled="disabled"
            @click="toggle(k, i)"
          >
            {{ i + 1 }}
          </button>
        </span>
      </span>
    </li>
  </ol>
</template>
<style scoped lang="scss">
// three rows and the top of a fourth, so a route of many says there are more
.segments {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: var(--space-5);
  max-height: calc(3.5 * var(--control-h));
  margin: 0;
  // the discs' right edge is Done's, under them, each being held in by as much in its press
  margin-right: calc(-1 * var(--space-1));
  padding: 0 0 0 var(--space-2);
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}
// two columns, the same in every row, so the discs stand under each other however long a name
// or a distance is; more days than fit wrap inside theirs
.segments__row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: center;
  min-height: var(--control-h);
  font-size: var(--text-chrome);
}
.segments__name {
  display: flex;
  gap: var(--space-2);
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}
.segments__dist {
  font-weight: var(--font-weight-regular);
}
.segments__days {
  display: flex;
  justify-self: end;
}
.segments__label {
  flex: none;
  margin-right: var(--space-1);
  line-height: var(--control-h);
}
.segments__discs {
  display: flex;
  flex-wrap: wrap;
}
// a phone's bar: the distance under the name, which leaves the discs a line of their own
@media (max-width: 480px) {
  .segments__name {
    flex-direction: column;
    gap: 0;
    line-height: var(--leading-tight);
  }
}
// the press is the control's height; the disc in it is what's seen, so neighbours don't touch
.segments__day {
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
