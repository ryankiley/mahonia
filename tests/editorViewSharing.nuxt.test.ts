// What the editor's view works out keeps its objects across an edit that leaves them saying
// the same thing: its grouped rows, and the person chips' weights.
//
// useGearEditorView groups the list three ways: the rows of each folder, the children
// of each group, and the rows in no folder. Each is regrouped on every edit, and a
// freshly made array is a changed prop to whatever renders it, so adding one row
// re-rendered every folder on the list (8 of 8 on a 220-row list, and 22 group rows
// with them). Now an untouched folder or group keeps its array, and an edit that moves
// nothing keeps the whole grouping. What's pinned: which arrays are kept and which are
// new across add, rename, reorder, nest and delete, and that what comes back always
// holds exactly what a fresh grouping does, so keeping an array can never keep a stale
// one. Through the real composable over a reactive list, as refactorStress.nuxt does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, effectScope, nextTick, ref } from "vue";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { useGearEditorView } from "~/composables/useGearEditorView";
import { applyOps, type Op } from "~~/shared/ops";
import { chipWeightLabels } from "~~/shared/people";
import { computeTotals, groupItemsByFolder, groupItemsByParent, ungroupedTopLevel } from "~~/shared/weights";
import type { Item, ListSnapshot } from "~~/shared/types";
import { blankList, item } from "./helpers/list";

const snapshot = ref<ListSnapshot>(blankList());
mockNuxtImport("useGearList", () => () => ({
  snapshot,
  totals: computed(() => computeTotals(snapshot.value)),
}));

let scope = effectScope();
beforeEach(() => {
  scope = effectScope();
  useEditorMode().mode.value = "edit";
});
afterEach(() => scope.stop());

const folders = ["shelter", "kitchen", "water"].map((id, i) => ({ id, name: id, sortOrder: i, defaultClassification: "base" as const }));
function list(): ListSnapshot {
  const rows: Item[] = [
    item({ id: "tent", folderId: "shelter", name: "Tent", sortOrder: 0 }),
    item({ id: "stakes", folderId: "shelter", name: "Stakes", sortOrder: 1 }),
    item({ id: "cook", folderId: "kitchen", name: "Cook kit", sortOrder: 0 }),
    item({ id: "pot", folderId: "kitchen", parentId: "cook", name: "Pot", sortOrder: 0 }),
    item({ id: "stove", folderId: "kitchen", parentId: "cook", name: "Stove", sortOrder: 1 }),
    item({ id: "filter", folderId: "water", name: "Filter", sortOrder: 0 }),
    item({ id: "loose", folderId: null, name: "Phone", sortOrder: 0 }),
  ];
  return blankList({ folders, items: rows });
}

function open(over: Partial<ListSnapshot> = {}) {
  snapshot.value = { ...list(), ...over };
  return scope.run(() => useGearEditorView({ flash: vi.fn(), askConfirm: async () => true }))!;
}
type View = ReturnType<typeof open>;
const edit = async (...ops: Op[]) => {
  applyOps(snapshot.value, ops);
  await nextTick();
};
/** what each grouping is, compared with a fresh grouping of the list as it now stands */
function expectFresh(v: View) {
  expect(v.itemsByFolder.value).toEqual(groupItemsByFolder(snapshot.value.items));
  expect(v.childrenByParent.value).toEqual(groupItemsByParent(snapshot.value.items));
  expect(v.ungrouped.value).toEqual(ungroupedTopLevel(snapshot.value.items));
}

describe("the editor's grouped rows across an edit", () => {
  it("keeps the folders whole when a row joins a group, and the other groups' arrays", async () => {
    const v = open();
    const [byFolder, byParent, loose] = [v.itemsByFolder.value, v.childrenByParent.value, v.ungrouped.value];
    const cook = byParent.get("cook");

    // a new row anywhere regroups the whole list; this one changes only the cook kit
    await edit({ t: "addItem", item: item({ id: "lighter", folderId: "kitchen", parentId: "cook", name: "Lighter", sortOrder: 2 }) });

    expect(v.itemsByFolder.value).toBe(byFolder);
    expect(v.ungrouped.value).toBe(loose);
    expect(v.childrenByParent.value).not.toBe(byParent);
    expect(v.childrenByParent.value.get("cook")).not.toBe(cook);
    expectFresh(v);
  });

  it("makes a new array for the folder a row joins, and keeps the others'", async () => {
    const v = open();
    const before = v.itemsByFolder.value;
    const [shelter, kitchen, water] = ["shelter", "kitchen", "water"].map((f) => before.get(f));

    await edit({ t: "addItem", item: item({ id: "bag", folderId: "kitchen", name: "Food bag", sortOrder: 1 }) });

    expect(v.itemsByFolder.value).not.toBe(before);
    expect(v.itemsByFolder.value.get("kitchen")).not.toBe(kitchen);
    expect(v.itemsByFolder.value.get("shelter")).toBe(shelter);
    expect(v.itemsByFolder.value.get("water")).toBe(water);
    expectFresh(v);
  });

  it("makes a new array for a reorder, and for a group a row is nested into", async () => {
    const v = open();
    const kitchen = v.itemsByFolder.value.get("kitchen");
    const cook = v.childrenByParent.value.get("cook");

    await edit({ t: "moveItem", id: "stakes", folderId: "shelter", sortOrder: -1 });
    expect(v.itemsByFolder.value.get("shelter")!.map((i) => i.id)).toEqual(["stakes", "tent"]);
    expect(v.itemsByFolder.value.get("kitchen")).toBe(kitchen);
    expect(v.childrenByParent.value.get("cook")).toBe(cook);

    await edit({ t: "moveItem", id: "filter", folderId: "kitchen", parentId: "cook", sortOrder: 2 });
    expect(v.childrenByParent.value.get("cook")).not.toBe(cook);
    expect(v.childrenByParent.value.get("cook")!.map((i) => i.id)).toEqual(["pot", "stove", "filter"]);
    expect(v.itemsByFolder.value.has("water")).toBe(false);
    expectFresh(v);
  });

  it("drops a group whose last row goes, and the loose rows follow their own changes", async () => {
    const v = open();
    const shelter = v.itemsByFolder.value.get("shelter");

    await edit({ t: "removeItem", id: "pot" }, { t: "removeItem", id: "stove" });
    expect(v.childrenByParent.value.has("cook")).toBe(false);
    expect(v.itemsByFolder.value.get("shelter")).toBe(shelter);

    const loose = v.ungrouped.value;
    await edit({ t: "moveItem", id: "loose", folderId: "water", sortOrder: 1 });
    expect(v.ungrouped.value).not.toBe(loose);
    expect(v.ungrouped.value).toEqual([]);
    expectFresh(v);
  });
});

// The person chips' weight labels are worked out again on every edit, and a fresh object is
// a changed prop to every PeopleBar showing them, one of which sits in the Trip panel's
// slot: read there, it re-rendered the hidden panel on each edit of a list naming people.
describe("the person chips' weight labels", () => {
  const carried = () =>
    open({
      people: [
        { id: "sam", name: "Sam", sortOrder: 0 },
        { id: "alex", name: "Alex", sortOrder: 1 },
      ],
      items: [
        item({ id: "tent", folderId: "shelter", name: "Tent", unitWeightMg: 900_000, personId: "sam" }),
        item({ id: "stove", folderId: "kitchen", name: "Stove", unitWeightMg: 80_000, personId: "alex" }),
      ],
    });

  it("stay the same object across an edit that moves nobody's weight", async () => {
    const v = carried();
    const before = v.chipWeights.value;
    expect(before).toBeDefined();

    await edit({ t: "updateItem", id: "tent", patch: { name: "Shelter" } });
    expect(v.chipWeights.value).toBe(before);
    expect(v.chipWeights.value).toEqual(chipWeightLabels(snapshot.value, snapshot.value.displayUnit));
  });

  it("are new when someone's weight changes, and say what a fresh working-out does", async () => {
    const v = carried();
    const before = v.chipWeights.value;

    await edit({ t: "updateItem", id: "stove", patch: { unitWeightMg: 120_000 } });
    expect(v.chipWeights.value).not.toBe(before);
    expect(v.chipWeights.value).toEqual(chipWeightLabels(snapshot.value, snapshot.value.displayUnit));
  });
});
