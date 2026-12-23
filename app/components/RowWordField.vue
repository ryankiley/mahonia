<script setup lang="ts">
// A few words typed on a trip row in its small print, and as wide as they are: what a place is
// ("Dinner"), a flight's number.
const props = defineProps<{
  value: string | undefined;
  /** what it asks while it's empty */
  prompt: string;
  /** the words as they're kept, which the field then reads */
  tidy?: (words: string) => string;
}>();
const emit = defineEmits<{ change: [words: string] }>();

function typed(e: Event) {
  const field = e.target as HTMLInputElement;
  const words = field.value.trim();
  field.value = props.tidy?.(words) ?? words;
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
