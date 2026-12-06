<script setup lang="ts">
import { IconPhone } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { phoneParts } from "~/utils/phoneLinks";

// The editor's way to call a number in a trip note (app/utils/phoneLinks; the share page
// links the number itself, PhoneText). A note here is a field, where a tap places the
// caret, so the numbers it holds get a phone each after the note, in the quiet voice of
// the maps arrow beside a place (RowPlaceField), named for the number it calls. The note
// keeps room for them beside it and they stand on its last line, so a note that wraps
// never leaves them on a line of their own. Where the note sits under a row with a delete
// button, its parent sets --notecall-w to that button's width, so the phone stands in the
// delete's column (TrailPlanPanel).
const props = defineProps<{ text?: string }>();
const calls = computed(() => (props.text ? phoneParts(props.text).filter((p) => p.tel) : []));
</script>

<template>
  <span v-if="calls.length" class="notecalls">
    <a
      v-for="(c, k) in calls"
      :key="k"
      class="notecall"
      :href="c.tel"
      :aria-label="`Call ${c.text}`"
      :title="`Call ${c.text}`"
    ><SvgIcon :icon="IconPhone" size="sm" aria-hidden="true" /></a>
  </span>
</template>

<style scoped>
/* on the note's last line, one line of it tall, so a phone stands in that line's middle */
.notecalls {
  display: inline-flex;
  flex: none;
  align-self: flex-end;
  gap: var(--space-1);
}
.notecall {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--notecall-w, auto);
  height: 1lh;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .notecall:hover {
    color: var(--foreground-primary);
  }
}
/* on a phone, the target drawn apart from the glyph, as Undo's is (atoms/controls.scss
   .undobar__btn): a touch target tall, costing no layout; the column is its width */
@media (pointer: coarse) {
  .notecall {
    position: relative;
  }
  .notecall::before {
    content: "";
    position: absolute;
    inset: calc((1lh - var(--touch-target)) / 2) 0;
  }
}
</style>
