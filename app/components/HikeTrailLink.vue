<script setup lang="ts">
import { IconGlobe2 } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import type { TrailLink } from "~~/shared/trailLink";

// A hike's own trail page, on its row in the editor (HikeTrailField) and on the share page
// (ReadonlyTrip): the site's mark and its name, or the owner's name for the page
// (shared/trailLink parseHikeLink). nofollow ugc, as every link a visitor typed.
const props = defineProps<{ link: TrailLink }>();
const icon = useSiteIcon(() => props.link.href);
</script>

<template>
  <a class="link hiketrail" :href="link.href" :title="link.href" target="_blank" rel="nofollow ugc noopener noreferrer" data-trail-link>
    <img v-if="icon" class="hiketrail__icon" :src="icon" alt="" width="14" height="14" />
    <SvgIcon v-else :icon="IconGlobe2" size="sm" class="hiketrail__icon hiketrail__icon--fallback" aria-hidden="true" />
    <span class="t-clip">{{ link.name }}</span>
  </a>
</template>

<style scoped>
.hiketrail {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  max-width: 100%;
}
.hiketrail__icon {
  flex: none;
  width: var(--icon-sm);
  height: var(--icon-sm);
}
.hiketrail__icon--fallback {
  color: var(--foreground-tertiary);
}
</style>
