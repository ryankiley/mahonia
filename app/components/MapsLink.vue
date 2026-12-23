<script setup lang="ts">
import { IconArrowUpRight } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// The way out to Google Maps after a trip row's place in the editor, an arrow on the
// trailing side (Ryan, 2026-12-06: "put the arrow for links on the trailing side"): a
// place's, a hike's end's (RowPlaceField) and a pin's (WaypointRow).
defineProps<{
  href: string;
  /** what it opens, for its spoken name */
  name: string;
}>();
</script>

<template>
  <a class="mapslink" :href="href" target="_blank" rel="noopener noreferrer" :aria-label="`Open ${name} in Google Maps`"
    ><SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true"
  /></a>
</template>

<style scoped>
/* the way out, in the place's quiet voice. The arrow is 8px wide, so its link takes the gap
   before it (the name's row has --space-half of its own) and as much again after it, and
   --space-2 above and below, all given back to the layout. */
.mapslink {
  --reach: var(--space-2);
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: var(--reach) var(--reach) var(--reach) calc(var(--icon-gap) - var(--space-half));
  margin: calc(-1 * var(--reach)) calc(-1 * var(--reach)) calc(-1 * var(--reach)) 0;
  color: var(--foreground-secondary);
}
@media (pointer: coarse) {
  .mapslink {
    padding-right: var(--space-6);
    margin-right: calc(-1 * var(--space-6));
  }
}
@media (hover: hover) and (pointer: fine) {
  .mapslink:hover {
    color: var(--foreground-primary);
  }
}
</style>
