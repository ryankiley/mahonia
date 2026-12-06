<script setup lang="ts">
import { IconPhone } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { phoneParts } from "~/utils/phoneLinks";

// A note's text with its phone numbers tappable (app/utils/phoneLinks): each number is a
// tel: link in the read views' link voice, the rest plain text, so the note reads as
// typed. A link here wears its glyph after it (the maps arrow on a place, TripPlaceAt), and
// a call's is the phone the editor draws after a note (NoteCalls), so the two views say it
// the same way.
const props = defineProps<{ text: string }>();
const parts = computed(() => phoneParts(props.text));
</script>

<template>
  <template v-for="(p, k) in parts" :key="k"><a v-if="p.tel" class="link phonetext" :href="p.tel" :aria-label="`Call ${p.text}`">{{ p.text }}<SvgIcon :icon="IconPhone" size="sm" aria-hidden="true" /></a><template v-else>{{ p.text }}</template></template>
</template>

<style scoped>
/* the number and its phone kept together, the phone standing on the number's line */
.phonetext {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
  white-space: nowrap;
}
</style>
