<script setup lang="ts">
import { IconArrowUpRight } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { mapsHref, type PickedPlace } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";
import type { HikeEnd } from "~~/shared/types";

// WHERE A TRIP ROW IS, as the editor sets it, first on the line under the row's name, or a
// hike's end's name itself, which is the place it's at (Ryan, 2026-12-21)
// (Ryan, 2026-12-06: "common name of row, then a maps named location too"): the place
// search holding the row's one place, and the way out to Google Maps after it where it
// knows where it is (Ryan, 2026-12-06: "put the arrow for links on the trailing side").
// A place row's, the trailhead's and the trail end's are this one field; the share page
// reads the same place with TripPlaceAt.
defineProps<{
  /** the day's number, for the field's spoken name */
  day: number;
  /** where the search leans */
  near: LatLon | null;
  /** the place the row holds, if it holds one */
  place: HikeEnd | undefined;
  /** the field's spoken name: "Where the hike on day 2 ends" */
  label: string;
  /** what it asks while it's empty; a hike's end says which end it is */
  prompt?: string;
}>();
defineEmits<{ add: [place: PickedPlace] }>();
</script>

<template>
  <DayPlaceInput :day="day" :near="near" :value="place?.label ?? ''" :placeholder="prompt ?? 'Add location'" :label="label" @add="$emit('add', $event)" />
  <a
    v-if="place?.lat != null && place.lon != null"
    class="rowplace__link"
    :href="mapsHref({ label: place.label, lat: place.lat, lon: place.lon })"
    target="_blank"
    rel="noopener noreferrer"
    :aria-label="`Open ${place.label} in Google Maps`"
  ><SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
</template>

<style scoped>
/* the way out, in the place's quiet voice */
.rowplace__link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
  max-width: 100%;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .rowplace__link:hover {
    color: var(--foreground-primary);
  }
}
</style>
