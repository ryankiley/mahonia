<script setup lang="ts">
import { mapsHref, type PickedPlace } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";
import type { HikeEnd } from "~~/shared/types";

// WHERE A TRIP ROW IS, as the editor sets it: its name, or first on the line under one that
// isn't called by its place, a bus's. It's the place search holding the row's one place, and
// the way out to Google Maps after it where it knows where it is (Ryan, 2026-12-06: "put the arrow for links on the trailing side").
// A place row's, the trailhead's and the trail end's are this one field; the share page
// reads the same place with TripPlaceAt.
const { place } = defineProps<{
  /** the day's number, for the field's spoken name */
  day: number;
  /** where the search leans */
  near: LatLon | null;
  /** the place the row holds, if it holds one */
  place: HikeEnd | undefined;
  /** the field's spoken name: "Where the hike on day 2 ends" */
  label: string;
  /** what it asks while it's empty; a hike's end says which end it is */
  prompt: string;
  /** a name that's nobody's place: a ride's */
  wordsOnly?: boolean;
}>();
defineEmits<{ add: [place: PickedPlace] }>();

const out = computed(() => (place?.lat != null && place.lon != null ? mapsHref({ label: place.label, lat: place.lat, lon: place.lon }) : undefined));
</script>

<template>
  <DayPlaceInput :day="day" :near="near" :value="place?.label ?? ''" :placeholder="prompt" :label="label" :words-only="wordsOnly" :out="out" @add="$emit('add', $event)" />
</template>
