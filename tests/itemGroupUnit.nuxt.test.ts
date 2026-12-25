// The unit picker on a GROUP row — the row whose weight column shows a total rather
// than something anybody typed.
//
// It was excluded from the picker on the reasoning that a sum of children typed in
// different units has no entry unit to honour. True, but it left the one figure you
// most often want re-expressed — a stuff sack's total — pinned to the list's unit
// with no way to move it. So `entryUnit` on a parent now means the unit its TOTAL
// reads in, and the row carries the same picker every other row has.
//
// Driven through the real <ItemRow> and the real reducer, because the whole change is
// in what the row RENDERS: which of two computeds fills the weight cell, which branch
// of the template draws the unit, and whether the pick survives as far as the item.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { mountRowOver, rowProvides } from "./helpers/itemRow";
import { useEditorMode } from "~/composables/useEditorMode";
import type { Item, ListSnapshot } from "~~/shared/types";
import { blankList, item } from "./helpers/list";
import { gearListStub, quietVaultAccess } from "./helpers/gearList";

registerEndpoint("/api/catalog/search", () => ({ results: [] }));
registerEndpoint("/api/catalog/use", { method: "POST", handler: () => ({ ok: true }) });

mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());

const snapshot = ref<ListSnapshot>(blankList());
mockNuxtImport("useGearList", () => () => gearListStub({ snapshot }));

enableAutoUnmount(afterEach);

// a stuff sack holding a power bank and a headlamp — 268 g between them
const GROUP = item({ id: "sack", name: "Electronics stuff sack" });
const KIDS = [
  item({ id: "bank", name: "Power bank", parentId: "sack", unitWeightMg: 160_000, entryUnit: "g", sortOrder: 0 }),
  item({ id: "lamp", name: "Headlamp", parentId: "sack", unitWeightMg: 108_000, sortOrder: 1 }),
];

/** Mount `row` with `children` hanging off it, exactly as GearEditor provides them. */
const mountRow = (row: Item, children: Item[] = []) =>
  mountRowOver(snapshot, [{ ...row }, ...children], rowProvides(new Map([[row.id, children]])));

const weightField = (w: ReturnType<typeof mountRow>) =>
  (w.find('input[aria-label="Weight"]').element as HTMLInputElement).value;
// scoped to the weight cell — .item__unit is also the qty field's "×"
const unitLabel = (w: ReturnType<typeof mountRow>) => w.find(".item__unitwrap .item__unit").text();

/** Open the row's unit picker and choose `unit` from it. */
async function pickUnit(w: ReturnType<typeof mountRow>, unit: string) {
  await w.find(".item__unitwrap .optmenu__btn").trigger("click");
  // OptionMenu's rows are the shared .menu__item atom — it carried a local
  // .optmenu__item alongside it until that duplicated the atom's own layout
  const row = w.findAll(".menu__item").find((b) => b.text() === unit);
  if (!row) throw new Error(`no "${unit}" in the unit menu`);
  await row.trigger("click");
}

describe("a group row's weight unit", () => {
  beforeEach(() => {
    snapshot.value = blankList();
  });

  it("starts in the list's unit and totals its children", () => {
    const w = mountRow(GROUP, KIDS);
    expect(weightField(w)).toBe("268"); // 160 g + 108 g
    expect(unitLabel(w)).toBe("g");
  });

  it("carries the same picker every other row has", () => {
    const w = mountRow(GROUP, KIDS);
    expect(w.find(".item__unitwrap .optmenu__btn").exists()).toBe(true);
  });

  it("re-expresses the total in the picked unit — and remembers it", async () => {
    const w = mountRow(GROUP, KIDS);
    await pickUnit(w, "oz");
    expect(snapshot.value.items[0]!.entryUnit).toBe("oz");
    expect(unitLabel(w)).toBe("oz");
    expect(weightField(w)).toBe("9.5"); // the same 268 g, in ounces
  });

  it("re-expresses nothing else: the children keep their own units", async () => {
    const w = mountRow(GROUP, KIDS);
    await pickUnit(w, "lb");
    expect(weightField(w)).toBe("0.59");
    // the group's pick is the group's — a child that reads in grams still does
    expect(snapshot.value.items[1]!.entryUnit).toBe("g");
  });

  it("leaves the group's own weight alone — the pick is display, not a conversion", async () => {
    const w = mountRow(GROUP, KIDS);
    await pickUnit(w, "oz");
    expect(snapshot.value.items[0]!.unitWeightMg).toBe(0);
    expect(snapshot.value.items[1]!.unitWeightMg).toBe(160_000);
  });

  // Water's weight is derived from its litres, but which unit that figure reads in is
  // still a choice — the picker is the same one, and picking leaves the volume alone.
  it("carries the picker on a water row too", async () => {
    const w = mountRow(item({ id: "w1", name: "Water", unitWeightMg: 1_000_000 }));
    expect(w.find(".item__unitwrap .optmenu__btn").exists()).toBe(true);
    await pickUnit(w, "oz");
    expect(snapshot.value.items[0]!.entryUnit).toBe("oz");
    expect(weightField(w)).toBe("35.3"); // 1 L, in ounces
    expect(snapshot.value.items[0]!.unitWeightMg).toBe(1_000_000);
  });

  it("carries it on the row as it's read, where a pick changes the unit and nothing else", async () => {
    useEditorMode().everText.value = true;
    const w = mountRow(item({ id: "tent", name: "Tent", unitWeightMg: 900_000 }));
    const text = w.find(".item--check");
    await text.find(".item__unitwrap .optmenu__btn").trigger("click");
    await text.findAll(".menu__item").find((b) => b.text() === "oz")!.trigger("click");
    expect(text.find(".item__cweight").text()).toBe("31.7oz");
    expect(snapshot.value.items[0]).toMatchObject({ entryUnit: "oz", unitWeightMg: 900_000 });
    expect((text.find(".check__box").element as HTMLInputElement).checked).toBe(false);
  });
});
