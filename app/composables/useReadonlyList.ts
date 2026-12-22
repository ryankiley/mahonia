import type { Ref } from "vue";
import {
  chipWeightLabels,
  hasUnassignedTopLevel,
  selectionGone,
  selectItemsForPerson,
  sortedPeople,
  type PersonSelection,
} from "~~/shared/people";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";
import type { ListSnapshot, Totals, Unit } from "~~/shared/types";
import { bySortOrder, computeTotals, listSummaryBits, ungroupedTopLevel } from "~~/shared/weights";

// The read-only page's (/s/[code]) reactive view-model: a viewer-chosen display unit,
// a viewer-chosen person filter, the rolled-up totals, the reskinned list the readonly
// components render, and the non-empty folders/ungrouped split.
export function useReadonlyList(snapshot: Ref<ListSnapshot | null>) {
  // Shared read-only views always START in grams — they deliberately DON'T inherit
  // the owner's saved displayUnit, so a shared link reads the same for everyone
  // regardless of the unit the owner happens to edit in. The viewer can still
  // toggle the unit locally (below); that choice is never persisted.
  const unit = ref<Unit>("g");
  // The distance unit does start in the owner's (null until the reader picks one): the
  // trip tab's distances always read in it, and grams have no counterpart there to
  // start from. A pick is the reader's, like the weight's, and never persisted.
  const distanceUnit = ref<DisplayDistanceUnit | null>(null);
  // Who the viewer is narrowed to (a friend opening the link taps themselves) — viewer
  // state like `unit`, so never persisted, and reset when the page moves on to a
  // different list under the same component instance.
  const personFilter = ref<PersonSelection>(null);
  watch(() => snapshot.value?.shareCode, () => (personFilter.value = null));
  const people = computed(() => sortedPeople(snapshot.value?.people));
  const showUnassigned = computed(() => hasUnassignedTopLevel(snapshot.value?.items ?? []));
  // Widened to everyone when the list changes under the pick (the page asks again when
  // the reader comes back) and the person is gone, or nothing is left unassigned: a pick
  // of nobody would leave a blank list with no chip lit to undo it.
  watch([people, showUnassigned], () => {
    if (selectionGone(people.value, showUnassigned.value, personFilter.value)) personFilter.value = null;
  });
  // two readings of the filter, per shared/people.ts: the rows the page RENDERS
  // (matches plus a parent kept as context around a matching child) and the rows
  // a person's totals COUNT (strict — a context parent's own line is someone
  // else's weight)
  const personItems = computed(() => selectItemsForPerson(snapshot.value?.items ?? [], personFilter.value));
  const visibleItems = computed(() => personItems.value.visible);
  const filteredItems = computed(() => personItems.value.counted);
  // A parent held on screen only to contain a matching child renders without its own
  // weight. This belongs beside the selection result, not in the template component,
  // which receives an already-filtered list.
  const contextOnlyIds = computed(() => {
    if (!personFilter.value) return new Set<string>();
    const counted = new Set(filteredItems.value.map((item) => item.id));
    return new Set(visibleItems.value.filter((item) => !counted.has(item.id)).map((item) => item.id));
  });
  // the whole list's totals, filter or no filter — what SEO/unfurls must describe
  // (a share preview is about the list, not about whichever chip a viewer tapped)
  const fullTotals = computed(() => (snapshot.value ? computeTotals(snapshot.value) : null));
  // each chip's carry, in the viewer's unit — absent until the list has weights
  const chipWeights = computed<Record<string, string> | undefined>(() => {
    const s = snapshot.value;
    if (!s || !fullTotals.value?.hasWeights) return undefined;
    return chipWeightLabels(s, unit.value);
  });
  const totals = computed<Totals | null>(() => {
    if (!snapshot.value) return null;
    if (!personFilter.value) return fullTotals.value;
    return computeTotals({
      folders: snapshot.value.folders,
      items: filteredItems.value,
    });
  });
  // re-skin the snapshot with the viewer's units + filter; readonly components read
  // list.displayUnit, list.trailDistanceUnit and list.items, so this is the one place
  // the choices apply
  const roList = computed(() =>
    snapshot.value
      ? {
          ...snapshot.value,
          displayUnit: unit.value,
          trailDistanceUnit: distanceUnit.value ?? snapshot.value.trailDistanceUnit,
          items: visibleItems.value,
        }
      : null,
  );
  // top-level ungrouped rows only — nested children render under their parent
  // (the same predicate the editor uses, so the two views can't drift)
  const ungrouped = computed(() => ungroupedTopLevel(visibleItems.value));
  // a shared list shouldn't show empty folders (one Set pass, not an
  // items.some() scan per folder); sorted by sortOrder because array order is
  // insertion order — folder drag-reorder only rewrites sortOrder. Built from the
  // VISIBLE items, so a folder holding nothing of the filtered person's stands
  // down whole, as it does in the editor.
  const shownFolders = computed(() => {
    if (!roList.value) return [];
    const withItems = new Set(visibleItems.value.map((i) => i.folderId));
    return roList.value.folders.filter((f) => withItems.has(f.id)).sort(bySortOrder);
  });
  // Everything ReadonlyListView takes, as ONE object the page `v-bind`s, so /s doesn't
  // spell out nine props that can drift from the view's own. The three emits stay on the
  // page: they write to `unit`, `distanceUnit` and `personFilter` here.
  const viewProps = computed(() => ({
    list: roList.value,
    allItems: snapshot.value?.items ?? [],
    totals: totals.value,
    shownFolders: shownFolders.value,
    ungrouped: ungrouped.value,
    people: people.value,
    personFilter: personFilter.value,
    showUnassigned: showUnassigned.value,
    chipWeights: chipWeights.value,
    contextOnlyIds: contextOnlyIds.value,
  }));
  return { unit, distanceUnit, fullTotals, personFilter, viewProps };
}

// The share view's SEO summary and social card: the item/weight facts in the owner's
// units, and the card image addressed by the same capability as the page. The page
// keeps its own useHead (noindex).
export function useReadonlyListSeo(snapshot: Ref<ListSnapshot | null>, totals: Ref<Totals | null>) {
  const desc = computed(() => {
    if (!snapshot.value || !totals.value) return "A shared packing list on Mahonia.";
    // owner's system, matching the card image beside this text — the UNFURL reads as
    // the owner presents it; only the page starts in grams (the rule at the top of
    // this file). The facts are listSummaryBits', shared with the editor's description.
    const bits = listSummaryBits(totals.value, snapshot.value.displayUnit);
    return `${snapshot.value.title}, a shared packing list (${bits.join(" · ")}). Make a list on Mahonia.`;
  });
  // the card IMAGE — rendered per list by /og/s, addressed by the same capability as
  // the page itself; tag assembly lives in useListOgCard
  useListOgCard(() => snapshot.value, () => totals.value);
  useSeoMeta({
    description: () => desc.value,
    ogTitle: () => (snapshot.value ? snapshot.value.title : "Mahonia"),
    ogDescription: () => desc.value,
    ogType: "article",
  });
}
