<script setup lang="ts">
import type { Directive } from "vue";
import { MAX_NOTE_LEN } from "~~/shared/ops";
import { fitTextarea } from "~/composables/dom";
import { noteParts } from "~/utils/noteLinks";

// A trip note's field in the editor: a textarea sized to its text, one line until it
// wraps, where Enter commits rather than opening a line. The phone numbers and web
// addresses in it are underlined (.prose-link) where they stand, as on the share page
// (NoteText). A textarea can't hold a link, so a note with one is painted by a copy of
// itself lying exactly over the field, whose own text goes clear: a press on a link opens it, and one
// anywhere else falls through and places the caret. While the note is being edited the
// links let presses through too, so the caret can go inside an address.
defineOptions({ inheritAttrs: false });
const props = defineProps<{
  value?: string;
  label: string;
  /** the caption's class, worn by the field and its copy alike so their lines break alike */
  voice: string;
}>();
const emit = defineEmits<{ change: [e: Event] }>();

/** the text as it is being typed, which the copy has to follow before it commits */
const live = ref(props.value ?? "");
watch(() => props.value, (v) => (live.value = v ?? ""));
const parts = computed(() => noteParts(live.value));
const linked = computed(() => parts.value.some((p) => p.tel || p.href));

function commit(e: Event) {
  live.value = live.value.trim(); // as it is stored
  emit("change", e);
}

// The note grows to fit its text: natively through field-sizing, by hand where that is
// missing, and fitTextarea is the gate (a no-op where it isn't needed). On mount AND on
// update, because a note can arrive from outside (the list loading, a collaborator's
// edit) and a folded day only mounts its note when it opens.
const vFit: Directive<HTMLTextAreaElement> = { mounted: (el) => fitTextarea(el), updated: (el) => fitTextarea(el) };
</script>

<template>
  <div class="notefield" :class="{ 'notefield--linked': linked }">
    <textarea
      v-fit
      :class="voice"
      rows="1"
      :maxlength="MAX_NOTE_LEN"
      :value="live"
      placeholder="Add a note"
      :aria-label="label"
      spellcheck="true"
      @input="live = ($event.target as HTMLTextAreaElement).value"
      @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
      @change="commit"
    />
    <!-- the plain runs are the field's own words again, so only the links are read out -->
    <div v-if="linked" class="notefield__copy" :class="voice"><template v-for="(p, k) in parts" :key="k"><a v-if="p.tel" class="prose-link notelink" :href="p.tel" :aria-label="`Call ${p.text}`">{{ p.text }}</a><a v-else-if="p.href" class="prose-link notelink" :href="p.href" target="_blank" rel="noopener noreferrer">{{ p.text }}</a><span v-else aria-hidden="true">{{ p.text }}</span></template></div>
  </div>
</template>

<style scoped>
.notefield {
  position: relative;
  min-width: 0;
}
.notefield > textarea {
  display: block;
}
/* the field's text goes clear under its copy, and its caret stays */
.notefield--linked > textarea {
  -webkit-text-fill-color: transparent;
  caret-color: var(--foreground-tertiary);
}
/* the copy breaks its lines as the field does (a textarea's own wrapping, and the reset's
   `stable`), or its links would stand off the words under them */
.notefield__copy {
  position: absolute;
  inset: 0;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  text-wrap: stable;
  pointer-events: none;
}
.notelink {
  pointer-events: auto;
}
.notefield > textarea:focus + .notefield__copy > .notelink {
  pointer-events: none;
}
</style>
