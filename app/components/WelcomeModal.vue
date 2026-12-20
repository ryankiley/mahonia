<script setup lang="ts">
// The welcome: what Mahonia is and where to start, once, on a new visitor's blank
// list (the rules are in utils/tips.ts). A dialog, the shell every other one uses,
// because nothing is under way when it comes, so there is nothing for it to
// interrupt. The tips that follow are cards beside their controls (TipCard): they
// arrive while a list is being built, where a dialog would take the cursor out of
// the field being typed in.
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <BaseModal :open="open" label="Welcome to Mahonia" @close="emit('close')">
    <h2 class="t-label panel__title">Welcome to Mahonia</h2>
    <p class="t-muted dlg__lede">
      Make a pack list and see what it weighs. Add an item and type a piece of gear: the catalog
      fills in its weight. It saves as you go, no account needed.
    </p>
    <div class="dlg__actions">
      <!-- in a tab of its own: the welcome comes on a newcomer's blank list, and "How it
           works" took them off it to read, with no way back but the browser's (2026-12-20
           walkthrough) -->
      <NuxtLink to="/help" target="_blank" rel="noopener" class="btn btn--soft" @click="emit('close')">How it works</NuxtLink>
      <button type="button" class="btn btn--primary" @click="emit('close')">Got it</button>
    </div>
  </BaseModal>
</template>
