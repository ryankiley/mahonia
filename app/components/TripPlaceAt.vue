<script setup lang="ts">
import { IconArrowUpRight } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { mapsHref } from "~~/shared/places";
import type { HikeEnd } from "~~/shared/types";

// Where a shared trip's row is, after its common name (ReadonlyTrip; Ryan, 2026-12-06:
// "common name of row, then a maps named location too"): the map's name for the place, a
// way out to Google Maps where it knows where it is, its arrow after it (Ryan, 2026-12-06:
// "put the arrow for links on the trailing side"). One typed by name alone is just its name.
// `name`: it's what the row is called, a hike's end's, so it reads as a name does.
// `href`: a way out of its own, a pin's (shared/places pinHref).
defineProps<{ place: HikeEnd; name?: boolean; href?: string }>();
</script>

<template>
  <a
    v-if="place.lat != null && place.lon != null"
    class="link tripat"
    :class="{ 'tripat--name': name }"
    :href="href ?? mapsHref({ label: place.label, lat: place.lat, lon: place.lon })"
    target="_blank"
    rel="noopener noreferrer"
    :aria-label="`${place.label}, in Google Maps`"
  >{{ place.label }}<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
  <span v-else class="tripat" :class="{ 'tripat--name': name }">{{ place.label }}</span>
</template>

<style scoped>
/* upright and quiet, the voice a shared gear row's gear type has */
.tripat {
  color: var(--foreground-secondary);
}
.tripat--name {
  color: inherit;
}
a.tripat {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
}
</style>
