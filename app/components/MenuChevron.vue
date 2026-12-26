<script setup lang="ts">
import { IconChevronDownMedium } from "~/icons/central";
import { SvgIcon, type IconSize } from "~/utils/icon";

// The mark that says a thing opens, turned over while it's open. Its look and its turn are
// .chev (atoms/controls.scss); a tree's twisty is NestChevron, a different motion.
const { size = "sm" } = defineProps<{ open: boolean; size?: IconSize }>();
</script>

<template>
  <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" :size="size" aria-hidden="true" />
</template>
