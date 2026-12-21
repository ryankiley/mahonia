<script setup lang="ts">
import { IconArrowUpRight, IconPhone } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { noteParts } from "~/utils/noteLinks";

// A note's text with its phone numbers and web addresses tappable (app/utils/noteLinks):
// each is a link in the read views' link voice, the rest plain text, so the note reads as
// typed. A link here wears its glyph after it (the maps arrow on a place, TripPlaceAt): a
// number the phone the editor draws after a note (NoteLinks), an address that same arrow
// out, so the two views say it the same way. An address opens in a new tab, as a place's
// map does.
const props = defineProps<{ text: string }>();
const parts = computed(() => noteParts(props.text));
</script>

<template>
  <template v-for="(p, k) in parts" :key="k"><a v-if="p.tel" class="link notetel" :href="p.tel" :aria-label="`Call ${p.text}`">{{ p.text }}<SvgIcon :icon="IconPhone" size="sm" aria-hidden="true" /></a><a v-else-if="p.href" class="link noteweb" :href="p.href" target="_blank" rel="noopener noreferrer">{{ p.text }}<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a><template v-else>{{ p.text }}</template></template>
</template>

<style scoped>
/* the number and its phone kept together, the phone standing on the number's line */
.notetel {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
  white-space: nowrap;
}
/* an address may be longer than its line, with no space to break at: it breaks anywhere,
   inline so it flows with the note, its arrow after its last character */
.noteweb {
  overflow-wrap: anywhere;
}
.noteweb > :deep(svg) {
  /* an svg is a block by the reset; here it rides the text's line */
  display: inline-block;
  margin-left: var(--space-half);
  vertical-align: -0.125em;
}
</style>
