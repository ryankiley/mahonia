<script setup lang="ts">
import { noteParts } from "~/utils/noteLinks";

// A note's text with its phone numbers and web addresses tappable (app/utils/noteLinks):
// each is underlined (.prose-link) where it stands, the rest plain text, so the note reads as
// typed. The editor's field draws them the same way (NoteField). An address opens in a
// new tab, as a place's map does.
const props = defineProps<{ text: string }>();
const parts = computed(() => noteParts(props.text));
</script>

<template>
  <template v-for="(p, k) in parts" :key="k"><a v-if="p.tel" class="prose-link notelink notelink--tel" :href="p.tel" :aria-label="`Call ${p.text}`">{{ p.text }}</a><a v-else-if="p.href" class="prose-link notelink" :href="p.href" target="_blank" rel="noopener noreferrer">{{ p.text }}</a><template v-else>{{ p.text }}</template></template>
</template>

<style scoped>
/* an address may be longer than its line, with no space to break at: it breaks anywhere */
.notelink {
  overflow-wrap: anywhere;
}
/* a number stays in one piece */
.notelink--tel {
  white-space: nowrap;
}
</style>
