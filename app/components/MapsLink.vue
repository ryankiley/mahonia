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
/* the way out, in the place's quiet voice */
.mapslink {
  display: inline-flex;
  align-items: center;
  flex: none;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .mapslink:hover {
    color: var(--foreground-primary);
  }
}
</style>
