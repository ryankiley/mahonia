<script setup lang="ts">
import { SvgIcon, type IconNode } from "~/utils/icon";

// A row of a menu that does something: its glyph and its word (.menu__item, atoms/controls.scss).
defineProps<{ icon: IconNode }>();
</script>

<template>
  <button type="button" role="menuitem" class="menu__item">
    <SvgIcon :icon="icon" aria-hidden="true" />
    <slot />
  </button>
</template>
