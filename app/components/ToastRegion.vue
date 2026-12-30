<script setup lang="ts">
import type { Toast } from "~/composables/useToast";

// Where a page's toasts land: the message (useToast), and in the slot the undo bars for the
// pages that have them (.toasts, atoms/controls.scss). Two places, so a message said while
// an undo is up shows above it instead of being lost behind it.
//
// The region is ALWAYS here and only what's in it comes and goes: a live region that
// arrives already holding its text is one a screen reader may not announce.
//
// Each toast is keyed, so a new one arrives as its own object, the same words said twice
// included. Whoever fills the slot keys its bars the same way.
defineProps<{ toast?: Toast | null }>();
</script>

<template>
  <div role="status" class="toasts">
    <Transition name="toast">
      <div v-if="toast" :key="toast.id" class="toast">{{ toast.text }}</div>
    </Transition>
    <TransitionGroup name="toast">
      <slot />
    </TransitionGroup>
  </div>
</template>
