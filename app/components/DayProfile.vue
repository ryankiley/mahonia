<script setup lang="ts">
import type { DayProfileStretch } from "~/composables/useTrailPlanRoute";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";

// A TRIP DAY'S OWN ELEVATION PROFILE, under its hike in the editor and on the share page
// (Ryan, 2026-12-06: "put the trail profile view of the day in the hike field"): the
// route's chart cut to the day's stretch, in the day's colour, read from the trailhead, and
// where its cursor is on the route handed up, for the map to mark the same ground. One
// component, so the two views draw it alike: they had the same eight bindings and the same
// height each.
defineProps<{ stretch: DayProfileStretch; color?: string; distanceUnit: DisplayDistanceUnit }>();
defineEmits<{ trace: [alongM: number | null] }>();
</script>

<template>
  <TrailProfile
    class="dayprofile"
    :profile="stretch.profile"
    :day-distances-m="stretch.lengthsM"
    :distance-unit="distanceUnit"
    :total-distance-m="stretch.lengthsM[0]!"
    :from-m="stretch.fromM"
    :jumps-m="stretch.jumpsM"
    :color="color"
    :facts="false"
    @trace="$emit('trace', $event)"
  />
</template>

<style scoped>
/* a day's few hours of ground in less height than the route's whole */
.dayprofile {
  --tprofile-h: calc(64 * var(--px));
}
</style>
