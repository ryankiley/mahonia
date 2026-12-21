<script setup lang="ts">
import { IconPencil2, IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { MAX_TRAIL_LABEL_LEN, MAX_TRAIL_URL_LEN, normalizeTrailUrl, parseHikeLink } from "~~/shared/trailLink";
import type { DayEntry } from "~~/shared/types";

// A HIKE'S TRAIL LINK, as the editor sets it, on a line of its own under the hike's row: a
// trip of several hikes has a page for each (Ryan, 2026-12-21: "my japan trip with multiple
// hikes, one gear pack"). With none it's a field, there while the row is being edited, as
// its note is. With one it's the link and a pencil, which turns it into its two fields, the
// address and a name of the owner's for it, the site's until then. Leaving the fields or Enter commits, Escape
// puts them back, and an emptied address takes the link off.
type HikeLink = Pick<DayEntry, "trailUrl" | "trailLabel">;
const props = defineProps<{
  /** the day's number, for the fields' spoken names */
  day: number;
  hike: HikeLink;
  /** the hike's row is being edited, so a missing link is offered */
  active: boolean;
}>();
const emit = defineEmits<{ change: [link: HikeLink] }>();

const link = computed(() => parseHikeLink(props.hike.trailUrl, props.hike.trailLabel));
const editing = ref(false);
const url = ref("");
const name = ref("");
const error = ref("");
const errorId = useId();
const root = useTemplateRef<HTMLElement>("root");
// a refused address keeps its field after the row is left, so the line saying why is seen
const fields = computed(() => editing.value || (!link.value && (props.active || !!url.value)));

async function edit() {
  url.value = props.hike.trailUrl ?? "";
  name.value = props.hike.trailLabel ?? "";
  editing.value = true;
  await nextTick();
  root.value?.querySelector("input")?.focus();
}
function close() {
  editing.value = false;
  url.value = name.value = error.value = "";
}
function commit() {
  const typed = url.value.trim();
  // only an address emptied while editing removes one: a field on its way out commits too
  if (!typed) {
    if (editing.value) emit("change", {});
    return close();
  }
  const trailUrl = normalizeTrailUrl(typed);
  if (!trailUrl) return void (error.value = "That isn’t a link.");
  const trailLabel = name.value.trim() || undefined;
  if (trailUrl !== props.hike.trailUrl || trailLabel !== props.hike.trailLabel) emit("change", { trailUrl, trailLabel });
  close();
}
function onFocusOut(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) commit();
}
function remove() {
  emit("change", {});
  close();
}
</script>

<template>
  <div v-if="fields || link" ref="root" class="hikefield">
    <div v-if="fields" class="hikefield__fields" @focusout="onFocusOut" @keydown.enter.prevent="commit" @keydown.esc.stop="close">
      <input
        v-model="url"
        class="hikefield__input"
        type="url"
        inputmode="url"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="Add trail link"
        :maxlength="MAX_TRAIL_URL_LEN"
        :aria-label="`Trail link for the hike on day ${day}`"
        :aria-invalid="error ? true : undefined"
        :aria-describedby="error ? errorId : undefined"
        @input="error = ''"
      />
      <template v-if="editing">
        <input
          v-model="name"
          class="hikefield__input"
          :placeholder="parseHikeLink(normalizeTrailUrl(url))?.name ?? 'Name'"
          :maxlength="MAX_TRAIL_LABEL_LEN"
          :aria-label="`Name for the trail link on day ${day}`"
        />
        <!-- mousedown held back, so the press doesn't leave the fields and commit first -->
        <button type="button" class="btn btn--icon btn--ghost hikefield__btn" :aria-label="`Remove the trail link on day ${day}`" @mousedown.prevent @click="remove">
          <SvgIcon :icon="IconTrashCan" />
        </button>
      </template>
      <p v-if="error" :id="errorId" class="hikefield__error" role="alert">{{ error }}</p>
    </div>
    <template v-else-if="link">
      <HikeTrailLink :link="link" />
      <button type="button" class="btn btn--icon btn--ghost foreground-quiet hikefield__btn hikefield__edit" :aria-label="`Edit the trail link on day ${day}`" @click="edit">
        <SvgIcon :icon="IconPencil2" size="sm" />
      </button>
    </template>
  </div>
</template>

<style scoped>
.hikefield {
  display: flex;
  align-items: center;
  gap: var(--space-half);
  min-width: 0;
  /* the row's second line: the first has spent the tuck under the name (.wprow__sub) */
  margin-top: 0;
}
.hikefield__fields {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-3);
  flex: 1;
  min-width: 0;
}
/* drawn as the caption's text, as a row's time is (plan__time) */
.hikefield__input {
  flex: 1 1 12rem;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--text-input);
  color: var(--foreground-secondary);
}
.hikefield__input::placeholder {
  color: var(--foreground-tertiary);
}
.hikefield__input:focus {
  outline: none;
}
.hikefield__error {
  flex-basis: 100%;
  margin: 0;
  color: var(--danger);
}
/* a button's box on a line of text: its reach, not the line's height */
.hikefield__btn {
  flex: none;
  margin-block: var(--icon-pull);
}
/* the pencil rests unseen under a pointer that hovers, as the row's bin does; touch keeps it */
@media (hover: hover) and (pointer: fine) {
  .hikefield__edit {
    opacity: 0;
    transition: opacity var(--spring-fade-dur) var(--spring-fade);
  }
  .wprow:hover .hikefield__edit,
  .hikefield__edit:focus-visible {
    opacity: 1;
  }
}
</style>
