<script setup lang="ts">
import { IconPencil2 } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// The way in and out of changing a list: Edit while you're reading it, Done while you're
// not. It floats at the bottom of the page, in reach wherever you've scrolled to, because
// a phone's toolbar has no room for a fifth control (Ryan, 2026-12-23).
defineProps<{ editing: boolean }>();
defineEmits<{ press: [] }>();
</script>

<template>
  <button type="button" class="btn editpill" :class="editing ? 'btn--primary' : 'editpill--edit'" @click="$emit('press')">
    <SvgIcon v-if="!editing" :icon="IconPencil2" aria-hidden="true" />
    {{ editing ? "Done" : "Edit" }}
  </button>
</template>

<style scoped lang="scss">
/* On the list column's right edge, above the page and under everything that opens over it:
   the toolbar's menus, the My Gear sheet, a dialog, the full-screen map. */
.editpill {
  position: fixed;
  right: calc(var(--split-inset, 0px) + max(var(--space-4), env(safe-area-inset-right), (100% - var(--split-inset, 0px) - var(--container-page)) / 2 + var(--space-4)));
  bottom: max(var(--space-4), env(safe-area-inset-bottom));
  z-index: calc(var(--z-topbar) - 1); /* level with the Trip crossfade's cover, and after it */
  min-height: var(--touch-target);
  padding-inline: var(--space-4);
  /* it ends inside the gap to the screen's edge: a shadow that reaches the edge is cut
     there in Safari on iPhone */
  box-shadow: var(--shadow-edge);
}
.editpill--edit {
  background: var(--surface-1);
}
@media (hover: hover) and (pointer: fine) {
  .editpill--edit:hover {
    background: var(--surface-2);
  }
}
</style>
