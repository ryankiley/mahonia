<script setup lang="ts">
import type { RouteFileState } from "~/composables/useRouteFile";
import type { LatLon } from "~~/shared/routeCodec";
import { IconCrossMedium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// A TRAIL LINK WITH NO ROUTE says what it gave, and the two ways to a route (Ryan, 2026-12-21):
// a first-time walkthrough pasted one and waited for a map to fill in. The first-visit tips'
// card (TipCard), over the page and moving nothing in it, pointing at a hike's own link.
const props = defineProps<{
  state: RouteFileState;
  /** where a file's line goes, where it isn't the whole route */
  into?: (line: LatLon[]) => Promise<void>;
}>();
defineEmits<{ draw: []; close: [] }>();
</script>

<template>
  <div class="linktip popover pointed" data-pointer="top">
    <p v-if="state.busy" class="linktip__text" role="status">{{ state.snapping ? "Snapping to trails…" : "Reading…" }}</p>
    <p v-else class="linktip__text">
      This link only gives us the name. <br />
      <label class="linktip__way"><input class="visually-hidden" type="file" :accept="ROUTE_FILE_ACCEPT" @change="state.choose($event, props.into)" />Add a map file</label>
      or
      <button type="button" class="linktip__way" @click="$emit('draw')">draw it on the map</button>.
    </p>
    <button v-if="!state.busy" type="button" class="btn btn--icon btn--ghost btn--flush-end linktip__close" aria-label="Close" @click="$emit('close')">
      <SvgIcon :icon="IconCrossMedium" />
    </button>
  </div>
</template>

<style scoped>
.linktip {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  box-sizing: border-box;
  width: max-content;
  max-width: min(100%, calc(320 * var(--px)));
  padding: var(--space-3) var(--space-4);
  font-size: var(--text-chrome);
  line-height: var(--leading-normal);
}
.linktip__text {
  flex: 1;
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
/* its glyph on the first line and the card's padding edge (.btn--flush-end), its box no taller
   than the words, and starting where they end: the room before its glyph is the gap */
.linktip__close {
  --box: var(--icon-btn);
  flex: none;
  margin-block: calc((1lh - var(--box)) / 2);
  margin-inline-start: calc(-1 * var(--space-2));
}
@media (pointer: coarse) {
  .linktip__close {
    --box: var(--touch-target);
  }
}
@media print {
  .linktip {
    display: none;
  }
}
/* the hidden input's ring, round the words that are its button */
.linktip__way:has(:focus-visible) {
  outline: var(--focus-ring) solid var(--accent);
  outline-offset: var(--focus-offset);
}
</style>
