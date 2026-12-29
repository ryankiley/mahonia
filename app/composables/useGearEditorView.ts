import type { Item, Unit } from "~~/shared/types";
import { distanceHeadline } from "~~/shared/trailDistance";
import { formatWeight, computeTotals, groupItemsByFolder, groupItemsByParent, keepUnchangedGroups, keepUnchangedRows, ungroupedTopLevel, bySortOrder } from "~~/shared/weights";
import { chipWeightLabels, clearChecksTitle, filterItemsForPerson, hasUnassignedTopLevel, packCaption, personName, personSlot, selectionGone, sortedPeople, UNASSIGNED } from "~~/shared/people";
import { countedForPacking } from "~~/shared/packing";

/** Two sets of chip labels that say the same thing, person for person. */
function sameLabels(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * The editor-wide derived view of a list.
 *
 * Folder/row grouping, person filtering, the headline, and packing progress are
 * data-model concerns shared by the editor chrome. The component keeps the layout,
 * provides the resulting row tables, and owns every dialog and visual transition.
 */
export function useGearEditorView({
  flash,
  askConfirm,
}: {
  flash: (message: string) => void;
  askConfirm: (options: { title: string; message: string; confirmLabel: string }) => Promise<boolean>;
}) {
  const controller = useGearList();
  const snapshot = controller.snapshot;
  const totals = controller.totals;
  const { mode, face, rowFace, shown, everPlan, switching: modeSwitching } = useEditorMode();
  // the rows' face, not the mode: a folder's heading keeps its packing form through Trip
  // and changes when its rows do (useEditorMode), and no folder re-renders for a switch
  // to or from Trip
  const packed = computed(() => rowFace.value === "pack");

  // The three row tables a structural edit rebuilds. Each keeps last time's array for any
  // group whose rows didn't change (keepUnchangedGroups, shared/weights), so an add, a
  // delete or a drop re-renders the folder or the group it touched and leaves the rest:
  // a folder takes its rows as a prop and a parent row reads its own children, and a new
  // array for every one of them re-rendered every folder and every group for each edit.
  // The unfiled rows go through the same check because the editor's own template reads
  // them, so a fresh array after an edit elsewhere was one more reason to re-render it all.
  const ungrouped = computed((prev?: Item[]) =>
    keepUnchangedRows(snapshot.value ? ungroupedTopLevel(snapshot.value.items) : [], prev),
  );
  const sortedFolders = computed(() =>
    snapshot.value ? [...snapshot.value.folders].sort(bySortOrder) : [],
  );
  const itemsByFolder = computed((prev?: Map<string, Item[]>) =>
    keepUnchangedGroups(groupItemsByFolder(snapshot.value?.items ?? []), prev),
  );
  const childrenByParent = computed((prev?: Map<string, Item[]>) =>
    keepUnchangedGroups(groupItemsByParent(snapshot.value?.items ?? []), prev),
  );

  const personFilter = usePersonFilter();
  const people = computed(() => sortedPeople(snapshot.value?.people));
  const personSlotById = computed(() => new Map(people.value.map((p, i) => [p.id, i])));
  const peopleOpen = ref(false);
  const hasUnassigned = computed(() => hasUnassignedTopLevel(snapshot.value?.items ?? []));
  watch([people, hasUnassigned, () => snapshot.value?.shareCode], ([, , code], [, , oldCode]) => {
    const selected = personFilter.selected.value;
    if (!selected) return;
    const emptied =
      code === oldCode && selected === UNASSIGNED && people.value.length > 0 && !hasUnassigned.value;
    if (!selectionGone(people.value, hasUnassigned.value, selected)) return;
    personFilter.clear();
    if (emptied) flash("Everything’s assigned");
  });
  const personFilterAttr = computed(() => {
    const selected = personFilter.selected.value;
    if (!selected) return null;
    if (selected === UNASSIGNED) return "u";
    const slot = personSlot(snapshot.value?.people, selected);
    return slot == null ? null : String(slot);
  });
  const filteredItems = computed(() =>
    filterItemsForPerson(snapshot.value?.items ?? [], personFilter.selected.value),
  );
  const view = computed(() => {
    const list = snapshot.value;
    if (!list || !personFilter.selected.value) return { list, totals: totals.value };
    const items = filteredItems.value;
    return { list: { ...list, items }, totals: computeTotals({ folders: list.folders, items }) };
  });
  // The headline's caption (packCaption), on the weight only: planning's figure is the
  // trip's length, which is nobody's in particular.
  const filterCaption = computed(() =>
    mode.value === "plan" ? undefined : packCaption(snapshot.value?.people, personFilter.selected.value),
  );
  // The same labels come back as the same object. They're worked out again on every
  // edit, and a fresh object is a changed prop to every PeopleBar that shows them, one of
  // which sits in the Trip panel's slot: read there, it re-rendered the whole panel on
  // each edit while it sat hidden behind Gear, on any list naming people. Most edits
  // move nobody's weight, so most now change nothing for it.
  const chipWeights = computed<Record<string, string> | undefined>((prev) => {
    const list = snapshot.value;
    if (!list || !totals.value?.hasWeights || !people.value.length) return undefined;
    const next = chipWeightLabels(list, list.displayUnit);
    return prev && sameLabels(prev, next) ? prev : next;
  });
  const emptyFilterName = computed(() => {
    const selected = personFilter.selected.value;
    if (!selected || selected === UNASSIGNED || filteredItems.value.length) return null;
    return personName(snapshot.value?.people, selected) ?? null;
  });
  const tripLengthM = useTripLength(() => snapshot.value);
  const headline = computed(() => {
    if (mode.value === "plan") {
      const trip = distanceHeadline(tripLengthM.value, snapshot.value?.trailDistanceUnit);
      return {
        value: trip.value,
        unit: trip.unit as string,
        options: DISTANCE_UNIT_OPTIONS,
        label: "Distance unit",
        triggerLabel: `${trip.value} ${trip.unit}, change unit`,
        pick: (unit: string) => controller.setMeta({ trailDistanceUnit: unit }),
      };
    }
    const unit = snapshot.value?.displayUnit ?? "g";
    const value = formatWeight(view.value.totals?.totalMg ?? 0, unit, { withUnit: false });
    return {
      value,
      unit: unit as string,
      options: WEIGHT_UNIT_OPTIONS,
      label: "Weight unit",
      triggerLabel: `${value} ${unit}, change unit`,
      pick: (next: string) => controller.setUnit(next as Unit),
    };
  });
  const packProgress = computed(() => {
    const items = countedForPacking(filteredItems.value, snapshot.value?.items ?? []);
    return { done: items.filter((item) => item.packed).length, total: items.length };
  });
  const anyPacked = computed(() => filteredItems.value.some((item) => item.packed));
  async function clearChecks() {
    if (!snapshot.value) return;
    if (!(await askConfirm({
      title: clearChecksTitle(snapshot.value.people, personFilter.selected.value),
      // the checks are the list's, not this device's, and nothing puts them back
      message: "The checks go for everyone with the edit link. Your gear stays.",
      confirmLabel: "Clear checks",
    }))) return;
    if (!snapshot.value) return;
    // one edit over every packed row (updateItems): the same op per row, in list order
    controller.updateItems(
      filteredItems.value.filter((item) => item.packed).map((item) => ({ id: item.id, patch: { packed: false } })),
    );
  }

  return {
    anyPacked,
    childrenByParent,
    chipWeights,
    clearChecks,
    emptyFilterName,
    everPlan,
    face,
    filteredItems,
    filterCaption,
    hasUnassigned,
    headline,
    itemsByFolder,
    mode,
    modeSwitching,
    packed,
    packProgress,
    people,
    peopleOpen,
    personFilter,
    personFilterAttr,
    personSlotById,
    rowFace,
    shown,
    sortedFolders,
    tripLengthM,
    ungrouped,
    view,
  };
}
