<script setup lang="ts">
import type { RouteFileState } from "~/composables/useRouteFile";
import type { LatLon } from "~~/shared/routeCodec";

// A TRAIL LINK WITH NO ROUTE says what it gave, and the two ways to a route (Ryan, 2026-12-21):
// a first-time walkthrough pasted one and waited for a map to fill in. The first-visit tips'
// card (TipCard), always out and in the page rather than over it: pointing at the pen on the
// trip's map, and at a hike's own link.
const props = defineProps<{
  state: RouteFileState;
  /** the edge its point is on */
  pointer: "top" | "left";
  /** where a file's line goes, where it isn't the whole route */
  into?: (line: LatLon[]) => Promise<void>;
}>();
defineEmits<{ draw: [] }>();
</script>

<template>
  <div class="linktip popover pointed" :data-pointer="pointer">
    <p v-if="state.busy" class="linktip__text" role="status">{{ state.snapping ? "Snapping to trails…" : "Reading…" }}</p>
    <p v-else class="linktip__text">
      This link only gives us the name. <br />
      <label class="linktip__way"><input class="visually-hidden" type="file" :accept="ROUTE_FILE_ACCEPT" @change="state.choose($event, props.into)" />Add a GPX file</label>
      or
      <button type="button" class="linktip__way" @click="$emit('draw')">draw it on the map</button>.
    </p>
  </div>
</template>

<style scoped>
.linktip {
  box-sizing: border-box;
  width: fit-content;
  max-width: calc(320 * var(--px));
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-chrome);
  line-height: var(--leading-normal);
}
.linktip__text {
  margin: 0;
  color: var(--foreground-secondary);
  text-wrap: pretty;
}
.linktip__way {
  position: relative;
  white-space: nowrap;
  color: var(--foreground-primary);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* the hidden input's ring, round the words that are its button */
.linktip__way:has(:focus-visible) {
  outline: var(--focus-ring) solid var(--accent);
  outline-offset: var(--focus-offset);
}
</style>
