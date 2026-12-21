<script setup lang="ts">
import type { TrailLink } from "~~/shared/trailLink";

// A hike's own trail page on the share page, on the line with its distance and climb
// (ReadonlyTrip): the site's mark and its name, or the owner's name for the page
// (shared/trailLink parseHikeLink). The editor's is HikeTrail. nofollow ugc, as every link
// a visitor typed.
defineProps<{ link: TrailLink }>();
</script>

<template>
  <span class="hiketrail">
    <a class="link hiketrail__link" :href="link.href" :title="link.href" target="_blank" rel="nofollow ugc noopener noreferrer">
      <SiteName :href="link.href" :name="link.name" />
    </a>
  </span>
</template>

<style scoped lang="scss">
.hiketrail,
.hiketrail__link {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
}
/* on a phone, a line of its own over the figures, however long its name (Ryan, 2026-12-21:
   "as its own line on mobile?"), so distance, time and climb read together under it */
@media (max-width: $bp-stack) {
  .hiketrail {
    flex: 0 0 100%;
  }
}
</style>
