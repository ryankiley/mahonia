<script setup lang="ts">
import type { Component } from "vue";
import { IconGlobe2 } from "~/icons/central";
import { SvgIcon, type IconNode } from "~/utils/icon";

// A hike's trail link as it reads on the hike's line of figures, the editor's (HikeTrail)
// and the share page's (HikeTrailLink): the site's mark, or the globe that stands in for
// one, then its name, spaced and aligned as a figure is behind its glyph (atoms/tripday.scss
// .tripday__hikepart). The mark draws a step smaller than a glyph's slot, as the list's own
// link has it (ListHead .head__icon says why). A name too long for the line is clipped.
const props = defineProps<{ name: string; href?: string; icon?: IconNode | Component }>();
const mark = useSiteIcon(() => props.href);
</script>

<template>
  <span class="sitename">
    <img v-if="mark" class="sitename__mark" :src="mark" alt="" width="20" height="20" />
    <SvgIcon v-else :icon="(icon ?? IconGlobe2) as IconNode" class="sitename__glyph" aria-hidden="true" />
    <span class="t-clip">{{ name }}</span>
  </span>
</template>

<style scoped>
.sitename {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  max-width: 100%;
  vertical-align: top;
}
.sitename__glyph {
  flex: none;
  color: var(--foreground-tertiary);
}
.sitename__mark {
  flex: none;
  box-sizing: border-box;
  width: var(--icon);
  height: var(--icon);
  padding: calc(var(--icon) * 0.1);
  border-radius: var(--radius-icon);
}
</style>
