<script setup lang="ts">
// The (?) beside a control that takes something with a shape to it (the map file button, the
// import dialog's): one hover, tap or focus from the words, which as lines of grey type were
// read by everyone to serve the few who need them.
import { IconQuestionmarkCircle } from "~/icons/central";
import { SvgIcon, type IconSize } from "~/utils/icon";

defineProps<{
  text: string;
  /** what the (?) is asking, for a screen reader */
  label: string;
  placement?: "top" | "bottom";
  /** `sm` in a line of text; beside a button the small glyph is a speck */
  size?: IconSize;
}>();
</script>

<template>
  <Tooltip :text="text" :preferred-placement="placement ?? 'top'">
    <button type="button" class="helptip foreground-quiet" :aria-label="label">
      <SvgIcon :icon="IconQuestionmarkCircle" :size="size" aria-hidden="true" />
    </button>
  </Tooltip>
</template>

<style scoped>
/* the padding is the press area, taken back by the margin so the spacing around it is the
   glyph's */
.helptip {
  --icon-slot: 1; /* so its focus ring is round */
  display: inline-flex;
  padding: var(--space-2);
  margin: calc(-1 * var(--space-2));
  cursor: help;
}
/* a round ring for a round glyph */
.helptip:focus-visible {
  border-radius: var(--radius-pill);
}
</style>
