import type { Ref } from "vue";
import { selectItemsForPerson, type PersonSelection } from "~~/shared/people";
import type { ListSnapshot } from "~~/shared/types";
import { bySortOrder, ungroupedTopLevel } from "~~/shared/weights";

/**
 * Which rows a list shows to be read, whoever is picked: the share page's (useReadonlyList)
 * and your own list's in the editor (ReadingGear), so the two can't come to differ.
 */
export function useReadRows(snapshot: Readonly<Ref<ListSnapshot | null>>, person: Readonly<Ref<PersonSelection>>) {
  // two readings of the filter, per shared/people.ts: the rows the page RENDERS
  // (matches plus a parent kept as context around a matching child) and the rows
  // a person's totals COUNT (strict: a context parent's own line is someone
  // else's weight)
  const personItems = computed(() => selectItemsForPerson(snapshot.value?.items ?? [], person.value));
  const visibleItems = computed(() => personItems.value.visible);
  const filteredItems = computed(() => personItems.value.counted);
  // A parent held on screen only to contain a matching child renders without its own weight.
  const contextOnlyIds = computed(() => {
    if (!person.value) return new Set<string>();
    const counted = new Set(filteredItems.value.map((item) => item.id));
    return new Set(visibleItems.value.filter((item) => !counted.has(item.id)).map((item) => item.id));
  });
  // top-level ungrouped rows only: nested children render under their parent
  // (the same predicate the editor uses, so the two views can't drift)
  const ungrouped = computed(() => ungroupedTopLevel(visibleItems.value));
  // no empty folders (one Set pass, not an items.some() scan per folder); sorted by
  // sortOrder because array order is insertion order, and a folder drag only rewrites
  // sortOrder. Built from the VISIBLE items, so a folder holding nothing of the filtered
  // person's stands down whole, as it does in the editor.
  const shownFolders = computed(() => {
    const withItems = new Set(visibleItems.value.map((i) => i.folderId));
    return (snapshot.value?.folders ?? []).filter((f) => withItems.has(f.id)).sort(bySortOrder);
  });
  return { visibleItems, filteredItems, contextOnlyIds, ungrouped, shownFolders };
}
