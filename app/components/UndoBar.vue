<script setup lang="ts">
import type { UndoOffer } from "~/composables/useUndo";

// "Removed <thing> · Undo", for the list editor and My Gear alike: one component, so the
// two say it the same way in the same place (the .toast and .undobar atoms,
// controls.scss). The timer is the caller's (useUndo); the bar only says when it is
// held — pointed at, or holding focus. Two flags, so letting go of one while the other
// still holds doesn't restart the clock. They go with the bar: it unmounts when the undo
// does, so a stale "hovered" can never pin the next one open.
//
// POINTER events, and only a mouse's hover counts: a tap on a phone sends mouseenter and
// no mouseleave until something else is tapped, which left the bar up for good.
//
// No icon on the button: the word is the control, and the bar is one line of text.
//
// ONE LINE. A long name gives way to an ellipsis; the verb and the button never do. Every
// bar is the same size, so a stack is a stack and Undo stays under the thumb.
defineProps<{
  undo: Pick<UndoOffer, "verb" | "label" | "tail">;
  /** how many bars are in front of this one; only the front one can be pressed */
  depth?: number;
}>();
const emit = defineEmits<{ take: []; hold: [held: boolean] }>();

const hovered = ref(false);
const focused = ref(false);
watch(
  () => hovered.value || focused.value,
  (held) => emit("hold", held),
);
</script>

<template>
  <div
    class="toast undobar"
    :style="{ '--depth': depth }"
    :inert="!!depth"
    @pointerenter="hovered = $event.pointerType === 'mouse'"
    @pointerleave="hovered = false"
    @focusin="focused = true"
    @focusout="focused = false"
  >
    <span class="undobar__said">
      <span class="undobar__name">{{ undo.verb ?? "Removed" }} {{ undo.label }}</span>
      <span v-if="undo.tail" class="undobar__tail">{{ undo.tail }}</span>
    </span>
    <button type="button" class="btn btn--soft undobar__btn" @click="emit('take')">Undo</button>
  </div>
</template>
