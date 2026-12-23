<script setup lang="ts">
// THE HEADING of everything folder-shaped: a list's folder, a trip's day, My Gear's kinds and
// kits, in the editor and on the share pages alike. The name, the chevron hugging it, and what
// sits opposite (the actions slot). A name wraps, and the other two stay on its first line. The
// look is atoms/folder.scss. A name that can be typed is a FolderNameField in the default slot.
withDefaults(
  defineProps<{
    /** the name as a heading, where the slot holds no field */
    name?: string;
    tag?: "h2" | "h3";
    /** absent, there is nothing to fold and no chevron */
    collapsed?: boolean;
    /** what the chevron folds, for its accessible name; the name without it */
    foldLabel?: string;
    /** what the chevron's title calls it (NestChevron) */
    noun?: string;
  }>(),
  { name: "", tag: "h2", collapsed: undefined, foldLabel: undefined, noun: undefined },
);
const emit = defineEmits<{ toggle: [] }>();
</script>

<template>
  <header class="folder__head">
    <div class="folder__title">
      <slot><component :is="tag" class="folder__name">{{ name }}</component></slot>
      <NestChevron v-if="collapsed !== undefined" folder :noun="noun" :collapsed="collapsed" :label="foldLabel || name || 'folder'" @toggle="emit('toggle')" />
    </div>
    <div v-if="$slots.actions" class="folder__actions iconrow"><slot name="actions" /></div>
  </header>
</template>
