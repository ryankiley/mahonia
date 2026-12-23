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
/* the way out, in the place's quiet voice. The arrow is 8px wide, too small to press (Ryan,
   2026-12-23: "they're really small"), so its link reaches well past it: over the gap before it
   (the name's row has --space-half of its own), into the row's empty end after it, and up into
   the row's own padding, all given back to the layout. Less far down, where the next line is
   something else to press. A sub-line, which has things beside it, sets its own reach. */
.mapslink {
  --up: var(--maps-up, var(--space-4));
  --down: var(--maps-down, var(--space-2));
  --after: var(--maps-after, var(--space-6));
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: var(--up) var(--after) var(--down) calc(var(--icon-gap) - var(--space-half));
  margin: calc(-1 * var(--up)) calc(-1 * var(--after)) calc(-1 * var(--down)) 0;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .mapslink:hover {
    color: var(--foreground-primary);
  }
}
</style>
