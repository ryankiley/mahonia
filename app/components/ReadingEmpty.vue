<script setup lang="ts">
// What a reading view says when its half of the list has nothing in it, with the way to
// start on it: a quiet line and its button, as the person filter's empty line is.
defineProps<{ action: string }>();
defineEmits<{ act: [] }>();
</script>

<template>
  <p class="t-muted readingempty">
    <slot />
    <button type="button" class="btn btn--soft" @click="$emit('act')">{{ action }}</button>
  </p>
</template>

<style scoped>
.readingempty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
</style>
