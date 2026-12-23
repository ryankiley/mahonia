<script setup lang="ts">
import { IconCheckmark1Medium, IconPencil2 } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// The way in and out of changing a list: Edit while you're reading it, Done while you're
// not. It floats at the bottom of the page, in reach wherever you've scrolled to, because
// a phone's toolbar has no room for a fifth control (Ryan, 2026-12-23). A glyph alone, as
// Apple's are (Ryan, the same day), which also covers less of the row behind it.
const props = defineProps<{ editing: boolean }>();
defineEmits<{ press: [] }>();
const says = computed(() => (props.editing ? "Done" : "Edit"));
</script>

<template>
  <Tooltip class="editpill" :text="says">
    <button type="button" class="btn editpill__btn" :class="editing ? 'btn--primary' : 'editpill__btn--edit'" :aria-label="says" @click="$emit('press')">
      <SvgIcon :icon="editing ? IconCheckmark1Medium : IconPencil2" :size="editing ? 'xl' : 'md'" aria-hidden="true" />
    </button>
  </Tooltip>
</template>

<style scoped lang="scss">
/* In the window's corner, not the list column's (Ryan, 2026-12-23), and beside My Gear while
   that's open at the right. Above the page and under everything that opens over it:
   the toolbar's menus, the My Gear sheet, a dialog, the full-screen map. */
.editpill {
  position: fixed;
  right: calc(var(--split-inset, 0px) + max(var(--space-4), env(safe-area-inset-right)));
  bottom: max(var(--space-4), env(safe-area-inset-bottom));
  z-index: calc(var(--z-topbar) - 1); /* level with the Trip crossfade's cover, and after it */
}
.editpill__btn {
  width: var(--touch-target);
  height: var(--touch-target);
  padding: 0;
  justify-content: center;
  border-radius: 50%;
  /* it ends inside the gap to the screen's edge: a shadow that reaches the edge is cut
     there in Safari on iPhone */
  box-shadow: var(--shadow-edge);
}
.editpill__btn--edit {
  background: var(--surface-1);
}
@media (hover: hover) and (pointer: fine) {
  .editpill__btn--edit:hover {
    background: var(--surface-2);
  }
}
</style>
