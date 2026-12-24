<script setup lang="ts">
// A few words typed on a trip row in its small print, and as wide as they are: what a place is
// ("Check in").
defineProps<{
  value: string | undefined;
  /** what it asks while it's empty */
  prompt: string;
}>();
const emit = defineEmits<{ change: [words: string] }>();

function typed(e: Event) {
  const field = e.target as HTMLInputElement;
  field.value = field.value.trim();
  emit("change", field.value);
}
</script>

<template>
  <input class="wprow__time roword" :value="value" :size="Math.max(prompt.length, value?.length ?? 0)" :placeholder="prompt" autocomplete="off" @change="typed" />
</template>

<style scoped>
/* drawn as every figure typed into a row is (WaypointRow .wprow__time), and no wider than its line */
.roword {
  max-width: 100%;
}
</style>
