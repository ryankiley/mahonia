<script setup lang="ts">
import type { PersonSelection } from "~~/shared/people";
import type { ListSnapshot } from "~~/shared/types";

// Your own list's gear, to read: the share page's rows over the live list, in the list's
// own unit, folding as the editor's folders and groups do. The editor shows it until Edit
// is pressed and loads it on its own (Lazy), so a new list never fetches it.
const props = defineProps<{ snapshot: ListSnapshot; person: PersonSelection }>();
const emit = defineEmits<{ edit: []; mounted: [HTMLElement] }>();

// a row nobody has named yet is a blank to fill in, and there's nothing on it to read,
// unless it holds rows of its own
const named = computed(() => {
  const { items } = props.snapshot;
  const parents = new Set(items.map((i) => i.parentId));
  return { ...props.snapshot, items: items.filter((i) => i.name.trim() || i.unitWeightMg > 0 || parents.has(i.id)) };
});
const { visibleItems, contextOnlyIds, ungrouped, shownFolders } = useReadRows(named, toRef(props, "person"));
const list = computed(() => ({ ...props.snapshot, items: visibleItems.value }));
const folds = {
  folder: usePersistedCollapse("gear.fold.").useFor,
  nest: usePersistedCollapse("gear.nest.").useFor,
};
const root = useTemplateRef<HTMLElement>("root");
onMounted(() => {
  const folders = root.value?.querySelector<HTMLElement>(".view__folders");
  if (folders) emit("mounted", folders);
});
</script>

<template>
  <div ref="root">
    <ReadonlyGear
      v-if="visibleItems.length"
      :list="list"
      :shown-folders="shownFolders"
      :ungrouped="ungrouped"
      :context-only-ids="contextOnlyIds"
      :folds="folds"
    />
    <!-- (a person with nothing gets the editor's own line for it, FilterEmpty) -->
    <ReadingEmpty v-else-if="!person" action="Add gear" @act="emit('edit')">No gear on this list yet.</ReadingEmpty>
  </div>
</template>
