<script setup lang="ts">
import { IconArrowUpRight, IconPhone } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { noteParts } from "~/utils/noteLinks";

// The editor's way to call a number or open a web address in a trip note
// (app/utils/noteLinks; the share page links them in the text itself, NoteText). A note
// here is a field, where a tap places the caret, so each number or address it holds gets
// a glyph after the note, in the quiet voice of the maps arrow beside a place
// (RowPlaceField): a phone for a number, named for the number it calls, and that arrow for
// an address, named for the site it opens. The note keeps room for them beside it and
// they stand on its last line, so a note that wraps never leaves them on a line of their
// own. Where the note sits under a row with a delete button, its parent sets
// --notelink-w to that button's width, so the glyph stands in the delete's column
// (TrailPlanPanel).
const props = defineProps<{ text?: string }>();
const links = computed(() => (props.text ? noteParts(props.text).filter((p) => p.tel || p.href) : []));
</script>

<template>
  <span v-if="links.length" class="notelinks">
    <template v-for="(l, k) in links" :key="k">
      <a
        v-if="l.tel"
        class="notelink"
        :href="l.tel"
        :aria-label="`Call ${l.text}`"
        :title="`Call ${l.text}`"
      ><SvgIcon :icon="IconPhone" size="sm" aria-hidden="true" /></a>
      <a
        v-else
        class="notelink"
        :href="l.href"
        target="_blank"
        rel="noopener noreferrer"
        :aria-label="`Open ${l.host}`"
        :title="l.text"
      ><SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
    </template>
  </span>
</template>

<style scoped>
/* on the note's last line, one line of it tall, so a glyph stands in that line's middle */
.notelinks {
  display: inline-flex;
  flex: none;
  align-self: flex-end;
  gap: var(--space-1);
}
.notelink {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--notelink-w, auto);
  height: 1lh;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .notelink:hover {
    color: var(--foreground-primary);
  }
}
/* on a phone, the target drawn apart from the glyph, as Undo's is (atoms/controls.scss
   .undobar__btn): a touch target tall, costing no layout; the column is its width */
@media (pointer: coarse) {
  .notelink {
    position: relative;
  }
  .notelink::before {
    content: "";
    position: absolute;
    inset: calc((1lh - var(--touch-target)) / 2) 0;
  }
}
</style>
