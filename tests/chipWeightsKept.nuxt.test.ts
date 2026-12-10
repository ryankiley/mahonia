// The person chips' weight labels come back as the same object when an edit leaves them
// saying the same thing. They're worked out again on every edit, and a fresh object is a
// changed prop to every PeopleBar showing them, one of which sits in the Trip panel's
// slot: read there, it re-rendered the hidden panel on each edit of a list naming people.
// What's pinned: a rename keeps the object, a weight that moves someone's total makes a
// new one, and what comes back always says what a fresh working-out does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, effectScope, nextTick, ref } from "vue";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { useGearEditorView } from "~/composables/useGearEditorView";
import { applyOps, type Op } from "~~/shared/ops";
import { chipWeightLabels } from "~~/shared/people";
import { computeTotals } from "~~/shared/weights";
import type { ListSnapshot } from "~~/shared/types";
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

const folders = [{ id: "pack", name: "Pack", sortOrder: 0, defaultClassification: "base" as const }];
function open() {
  snapshot.value = blankList({
    folders,
    people: [
      { id: "sam", name: "Sam", sortOrder: 0 },
      { id: "alex", name: "Alex", sortOrder: 1 },
    ],
    items: [
      item({ id: "tent", folderId: "pack", name: "Tent", unitWeightMg: 900_000, personId: "sam", sortOrder: 0 }),
      item({ id: "stove", folderId: "pack", name: "Stove", unitWeightMg: 80_000, personId: "alex", sortOrder: 1 }),
    ],
  });
  return scope.run(() => useGearEditorView({ flash: vi.fn(), askConfirm: async () => true }))!;
}
const edit = async (...ops: Op[]) => {
  applyOps(snapshot.value, ops);
  await nextTick();
};

describe("the person chips' weight labels", () => {
  it("stay the same object across an edit that moves nobody's weight", async () => {
    const v = open();
    const before = v.chipWeights.value;
    expect(before).toBeDefined();

    await edit({ t: "updateItem", id: "tent", patch: { name: "Shelter" } });
    expect(v.chipWeights.value).toBe(before);
    expect(v.chipWeights.value).toEqual(chipWeightLabels(snapshot.value, snapshot.value.displayUnit));
  });

  it("are new when someone's weight changes, and say what a fresh working-out does", async () => {
    const v = open();
    const before = v.chipWeights.value;

    await edit({ t: "updateItem", id: "stove", patch: { unitWeightMg: 120_000 } });
    expect(v.chipWeights.value).not.toBe(before);
    expect(v.chipWeights.value).toEqual(chipWeightLabels(snapshot.value, snapshot.value.displayUnit));
  });
});
