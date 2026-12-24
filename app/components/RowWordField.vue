<script setup lang="ts">
import { MAX_LABEL_LEN } from "~~/shared/ops";

// What a trip row called by its place is ("Check in"), typed in its small print and as wide as
// it is.
const PROMPT = "What it is";
defineProps<{
  value: string;
}>();
const emit = defineEmits<{ change: [words: string] }>();

function typed(e: Event) {
  const field = e.target as HTMLInputElement;
  field.value = field.value.trim();
  emit("change", field.value);
}
</script>

<template>
  <input class="wprow__time roword" :value="value" :size="Math.max(PROMPT.length, value.length)" :maxlength="MAX_LABEL_LEN" :placeholder="PROMPT" autocomplete="off" @change="typed" />
</template>

<style scoped>
/* drawn as every figure typed into a row is (WaypointRow .wprow__time), and no wider than its line */
.roword {
  max-width: 100%;
}
</style>
