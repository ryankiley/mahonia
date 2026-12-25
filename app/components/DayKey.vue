<script setup lang="ts">
import type { TripDay } from "~~/shared/types";
// The key to the day colours, under the route map: each day's swatch, its number and its
// distance. The editor's Trip tab and the share page's both draw it, so it is one
// component rather than two lists kept alike by hand.
//
// AND A PICKER: each day is a chip that puts the map and the profile on that day alone
// (Ryan, 2026-12-07: "making these clickable chips, like the people chips, and have the
// map only show that one day"), and narrows the days listed below to it, as the people
// chips narrow the gear below them. The people chips' shape for the same reason they have it:
// one value with a setting per day, so a radio group, one Tab stop, "All days" first as
// "Everyone" leads theirs, and a press on the picked chip goes back to all of them. Dumb on
// purpose: the page holding it keeps the pick and hands it to the map, the profile and its days.
//
// `format` is the view's own: a key quotes its day's distance exactly as that view's day
// row writes it ("8.63 mi" in the editor's field, "8.6 mi" on the share page), because one
// number written two ways reads as two numbers. A day nobody has given a distance says
// what its own field says, "—"; a day with no hike HAS a measurement, and it is
// nought (Ryan, 2026-12-06: "should this say 0?", and again of a day the route doesn't
// reach: "should we say 0 when it's 0?"). Which days those are is the view's own call
// (walksNowhere), so the key and the day row can't disagree.
const props = defineProps<{
  days: readonly (Pick<TripDay, "id"> | null)[];
  /** whether day i has no hike */
  walksNowhere: (i: number) => boolean;
  /** whether day i is left out: an empty one between two that hold something (shared/dayGaps) */
  hidden?: (i: number) => boolean;
  colors: readonly string[];
  distancesM: readonly number[];
  unit: string;
  format: (m: number) => string;
  /** the day picked, by index; null for all of them */
  selected: number | null;
}>();

const emit = defineEmits<{ pick: [day: number | null] }>();

const chips = computed(() => [
  // All days carries no figure, as Everyone carries none: the headline above is that figure
  { key: null as number | null, id: "all", label: "All days", color: undefined as string | undefined, dist: "" },
  ...props.days.flatMap((d, i) =>
    props.hidden?.(i) && props.selected !== i
      ? []
      : {
          key: i as number | null,
          id: d?.id ?? String(i),
          label: `Day ${i + 1}`,
          color: props.colors[i],
          dist: props.distancesM[i] ? props.format(props.distancesM[i]!) : props.walksNowhere(i) ? `0 ${props.unit}` : "—",
        },
  ),
]);

const pick = (key: number | null) => emit("pick", key === props.selected ? null : key);

// the people chips' roving arrows (useRovingRadio): selection follows focus and wraps
const { onKey } = useRovingRadio(
  () => chips.value.length,
  () => chips.value.findIndex((c) => c.key === props.selected),
  (at) => emit("pick", chips.value[at]!.key),
);
</script>
<template>
  <!-- the shared .filterchip atom (atoms/modebar.scss), the people chips' look -->
  <div class="filterchips daykey" role="radiogroup" aria-label="Filter by day" @keydown="onKey">
    <button
      v-for="c in chips"
      :key="c.id"
      ref="opts"
      type="button"
      class="modebar__opt filterchip"
      :class="{ 'is-active': selected === c.key }"
      role="radio"
      :aria-checked="selected === c.key"
      :tabindex="selected === c.key ? 0 : -1"
      @click="pick(c.key)"
    >
      <span v-if="c.color" class="swatch" :style="{ background: c.color }" aria-hidden="true" />
      <span>{{ c.label }}</span>
      <span v-if="c.dist" class="t-num filterchip__fig">{{ c.dist }}</span>
    </button>
  </div>
</template>
<style scoped>
/* the room the .legend it replaced kept above it, off the map */
.daykey {
  margin-top: var(--space-3);
}
</style>
