<script setup lang="ts">
import type { Directive } from "vue";
import { fitTextarea } from "~/composables/dom";

// A heading's name where it can be typed: a list's folder, a trip's day, a kit in My Gear.
// A textarea, as the list's own title is (ListHead), because an input holds one line and
// cut a long name off. The name is still a single line of text: Enter commits, and a pasted
// line break becomes a space. The rest (value, label, limits, @change) falls through.
const vFit: Directive<HTMLTextAreaElement> = { mounted: (el) => fitTextarea(el), updated: (el) => fitTextarea(el) };
function onInput(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  if (/[\r\n]/.test(el.value)) el.value = el.value.replace(/\s*[\r\n]+\s*/g, " ");
  fitTextarea(el);
}
/** the owner may put its own reading of the name back in the field as it commits */
function onChange(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  void nextTick(() => fitTextarea(el));
}
</script>

<template>
  <textarea
    v-fit
    class="field folder__name"
    rows="1"
    @input="onInput"
    @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
    @change="onChange"
  />
</template>
