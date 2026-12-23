<script setup lang="ts">
import type { Item, ListSnapshot } from "~~/shared/types";
import { variantShownIds } from "~~/shared/variantShown";
import { groupItemsByFolder, groupItemsByParent } from "~~/shared/weights";
import { READ_ROWS, type Folds } from "./ReadonlyItemRow.vue";

// The gear, to read: the folders and the unfiled rows, for the share page (/s) and for
// your own list in the editor until you press Edit (ReadingGear). It must not import the
// editor's graph; what only the editor has, it hands in.
const props = defineProps<{
  /** the list as it's shown: the unit picked, and only the picked person's rows */
  list: ListSnapshot;
  shownFolders: ListSnapshot["folders"];
  ungrouped: Item[];
  /** Visible parent rows that exist only to contain a selected child. */
  contextOnlyIds?: ReadonlySet<string>;
  /** the editor's own fold memory (READ_ROWS); none on a share link */
  folds?: Folds;
  /** laid out as the editor lays the list out, to turn into it in place (ReadingGear): each
   *  row's own figures (READ_ROWS), a variant wherever there is one, and the unfiled rows
   *  on their card */
  likeEditor?: boolean;
}>();

// one grouping pass for all folders (ReadonlyFolderSection takes its items pre-grouped),
// each folder in the owner's drag order so a shared list reads exactly as theirs
const itemsByFolder = computed(() => groupItemsByFolder(props.list.items));
// one children pass for all rows — a row doesn't re-scan the item array for its children
const childrenByParent = computed(() => groupItemsByParent(props.list.items));
// the rows whose variant shows beside the name: the same product held in two
// variants (shared/variantShown), one pass per snapshot like the two above. Over
// EVERY item, not the person filter's: the list holds both variants whoever is
// carrying which, and a filtered view that dropped the size would read as a
// different row than the unfiltered one.
const variantShown = computed(() =>
  props.likeEditor ? new Set(props.list.items.filter((i) => i.variant).map((i) => i.id)) : variantShownIds(props.list.items),
);
// ...and those tables, with the list itself, as the rows reach them (READ_ROWS)
provide(READ_ROWS, {
  list: toRef(props, "list"),
  childrenByParent,
  contextOnlyIds: toRef(props, "contextOnlyIds"),
  variantShownIds: variantShown,
  folds: props.folds,
  likeEditor: props.likeEditor,
});
const NO_ITEMS: Item[] = [];
</script>

<template>
  <div class="view__folders">
    <ReadonlyFolderSection v-for="f in shownFolders" :key="f.id" :folder="f" :items="itemsByFolder.get(f.id) ?? NO_ITEMS" />
    <section v-if="ungrouped.length" data-spot="unfiled" :class="{ panel: likeEditor }">
      <h2 class="t-label view__ungrouped">Unfiled</h2>
      <ReadonlyItemRow v-for="it in ungrouped" :key="it.id" :item="it" />
    </section>
  </div>
</template>

<style scoped>
/* read views are denser than the editor (no add-item row or controls per folder),
   so the inter-folder gap is a step tighter here (space-6, vs the editor's space-7)
   — the list scans as one block instead of drifting apart. */
.view__folders {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}
.view__ungrouped {
  margin-bottom: var(--space-1);
  /* a heading like the folders' (ReadonlyFolderSection), in the paragraph's leading */
  line-height: inherit;
}
</style>
