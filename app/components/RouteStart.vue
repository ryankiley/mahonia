<script setup lang="ts">
import type { LatLon } from "~~/shared/routeCodec";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";

// A HIKE'S LINK WITH NO ROUTE: the tip under it (RouteLinkTip), and what's said about the file
// it takes. Each hike's own file, so the state is held here, and it stays mounted once the
// route is in, for the notices.
defineProps<{
  /** there's no route yet */
  offer: boolean;
  unit: DisplayDistanceUnit;
  into: (line: LatLon[]) => Promise<void>;
}>();
defineEmits<{ draw: [] }>();
const state = useRouteFile();
</script>

<template>
  <div v-if="offer || state.busy || state.said" class="routestart">
    <RouteLinkTip v-if="offer || state.busy" class="routestart__tip" :state="state" pointer="top" :into="into" @draw="$emit('draw')" />
    <RouteFileField v-if="state.said" :state="state" notices :has-route="false" :unit="unit" />
  </div>
</template>

<style scoped>
/* clear of the link by its point's height and a step more, the point under the link's mark */
.routestart__tip {
  --pointer-at: calc(var(--pointer-inset) + var(--space-1));
  margin-block: calc(var(--pointer-rise) + var(--space-1)) var(--space-2);
}
</style>
