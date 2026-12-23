<script setup lang="ts">
import type { Component } from "vue";
import { IconGlobe2 } from "~/icons/central";
import { SvgIcon, type IconNode } from "~/utils/icon";

// A hike's trail link as it reads on the hike's line of figures, the editor's (HikeTrail)
// and the share page's (HikeTrailLink): the site's mark, or the globe that stands in for
// one, then its name, spaced and aligned as a figure is behind its glyph (atoms/tripday.scss
// .tripday__gl). The mark is the list's own link's (.sitemark, atoms/controls.scss). A name too long for the line is clipped.
const props = defineProps<{ name: string; href?: string; icon?: IconNode | Component }>();
const mark = useSiteIcon(() => props.href);
</script>

<template>
  <span class="sitename">
    <img v-if="mark" class="sitemark" :src="mark" alt="" width="20" height="20" />
    <SvgIcon v-else :icon="(icon ?? IconGlobe2) as IconNode" class="sitemark" aria-hidden="true" />
    <span class="t-clip">{{ name }}</span>
  </span>
</template>

<style scoped>
.sitename {
  display: inline-flex;
  align-items: center;
  gap: var(--icon-gap);
  min-width: 0;
  max-width: 100%;
  vertical-align: top;
}
</style>
