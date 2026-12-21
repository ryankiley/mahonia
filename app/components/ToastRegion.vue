<script setup lang="ts">
// The status region a page's toast lands in, the pill (.toast, atoms/controls.scss) or the
// undo bar. The region is ALWAYS here and only what's in it comes and goes: a live region
// that arrives already holding its text is one a screen reader may not announce. Empty, it
// is a block of no height.
defineProps<{
  /** what the pill says; none, no pill */
  toast?: string | null;
}>();
</script>

<template>
  <div role="status">
    <Transition name="toast">
      <!-- the undo bar goes here, and while it's up it stands in for the pill -->
      <slot>
        <div v-if="toast" class="toast">{{ toast }}</div>
      </slot>
    </Transition>
  </div>
</template>
