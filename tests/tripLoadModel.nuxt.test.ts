// The Trip tab stays mounted behind Gear and Packing once it has been opened, and the
// walker's load reads every row of the list. A gear edit that leaves the walker's pack as
// it was (a name, a note, a tick in Packing) has to leave the load and each day's pack the
// same objects, or the hidden plan works out every day's hours and burn and draws itself
// again for it.
import { computed, ref } from "vue";
import { describe, expect, it } from "vitest";
import { useTripLoadModel } from "~/composables/useTripLoadModel";
import { applyOps } from "~~/shared/ops";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { folder, item, snapshotFor } from "./helpers/list";

const kg = (n: number) => n * 1_000_000;

function open() {
  const live = ref<ListSnapshot>(
    snapshotFor({
      folders: [folder(), folder({ id: "food", name: "Food", defaultClassification: "consumable", sortOrder: 1 })],
      items: [
        item({ id: "tent", name: "Tent", unitWeightMg: kg(2) }),
        item({ id: "oats", folderId: "food", name: "Oats", unitWeightMg: kg(1) }),
      ],
      days: [
        { id: "d1", sortOrder: 0, distanceM: 10_000 },
        { id: "d2", sortOrder: 1, distanceM: 12_000 },
      ],
    }),
  );
  const days = computed<(TripDay | null)[]>(() => [...(live.value.days ?? [])]);
  const model = useTripLoadModel({ snapshot: live, selection: ref(null), days });
  return { live, model };
}

describe("useTripLoadModel across gear edits", () => {
  it("keeps the load and each day's pack when an edit leaves the walker's pack as it was", () => {
    const { live, model } = open();
    const load = model.load.value;
    const packMg = model.packMg.value;
    applyOps(live.value, [
      { t: "updateItem", id: "tent", patch: { name: "Tent, two door", description: "seam sealed" } },
      { t: "updateItem", id: "oats", patch: { packed: true } },
    ]);
    expect(live.value.items.find((i) => i.id === "tent")!.name).toBe("Tent, two door");
    expect(model.load.value).toBe(load);
    expect(model.packMg.value).toBe(packMg);
  });

  it("gives a new load and new packs when the walker carries more", () => {
    const { live, model } = open();
    const packMg = model.packMg.value;
    applyOps(live.value, [{ t: "updateItem", id: "tent", patch: { unitWeightMg: kg(3) } }]);
    expect(model.load.value.carriedMg).toBe(kg(4));
    expect(model.packMg.value).not.toBe(packMg);
    expect(model.packMg.value[0]).toBeGreaterThan(packMg[0]!);
  });
});
