<script setup lang="ts">
import type { TripDay } from "~~/shared/types";

// The key to the day colours, under the route map: each day's swatch, its number and its
// distance. The editor's Trip tab and the share page's both draw it, so it is one
// component rather than two lists kept alike by hand.
//
// `format` is the view's own: a key quotes its day's distance exactly as that view's day
// row writes it ("8.63 mi" in the editor's field, "8.6 mi" on the share page), because one
// number written two ways reads as two numbers. A day nobody has given a distance says
// what its own field says, "—"; a day that reads No walking HAS a measurement, and it is
// nought (Ryan, 2026-12-06: "should this say 0?", and again of a day the route doesn't
// reach: "should we say 0 when it's 0?"). Which days those are is the view's own call
// (walksNowhere), so the key and the day row can't disagree.
defineProps<{
  days: readonly (Pick<TripDay, "id"> | null)[];
  /** whether day i reads No walking */
  walksNowhere: (i: number) => boolean;
  colors: readonly string[];
  distancesM: readonly number[];
  unit: string;
  format: (m: number) => string;
}>();
</script>

<template>
  <!-- the .legend atom (controls.scss): the row, the hanging indent and the dot's gap are
       CategoryBar's, shared; only the distance is this key's -->
  <ul class="legend">
    <li v-for="(d, i) in days" :key="d?.id ?? i" class="legend__item">
      <span class="swatch" :style="{ background: colors[i] }" />
      <span>Day {{ i + 1 }}</span>
      <span class="t-muted daykey__dist">
        <template v-if="distancesM[i]">{{ format(distancesM[i]!) }}</template>
        <template v-else-if="walksNowhere(i)">0 {{ unit }}</template>
        <template v-else>—</template>
      </span>
    </li>
  </ul>
</template>

<style scoped>
.daykey__dist {
  margin-inline-start: var(--space-2);
}
</style>
