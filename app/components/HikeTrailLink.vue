<script setup lang="ts">
import type { TrailLink } from "~~/shared/trailLink";

// A hike's own trail page on the share page, on the line with its distance and climb
// (ReadonlyTrip): the site's mark and its name, or the owner's name for the page
// (shared/trailLink parseHikeLink). The editor's is HikeTrail. nofollow ugc, as every link
// a visitor typed.
defineProps<{ link: TrailLink }>();
</script>

<template>
  <a class="link hiketrail" :href="link.href" :title="link.href" target="_blank" rel="nofollow ugc noopener noreferrer" data-trail-link>
    <SiteName :href="link.href" :name="link.name" />
  </a>
</template>

<style scoped>
.hiketrail {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
}
</style>
