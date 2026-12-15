// A nested group in the share view opens EXPANDED, the way its folder does: a reader
// sees the stakes under the tent without having to find the chevron first (Ryan,
// 2026-12-15). The chevron still folds it, and the count beside it says how many rows
// went away — only while they're away.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { ref } from "vue";
import ReadonlyItemRow, { READ_ROWS } from "~/components/ReadonlyItemRow.vue";
import type { Item } from "~~/shared/types";
import { blankList, item } from "./helpers/list";

enableAutoUnmount(afterEach);

function mountRow(row: Item, children: Item[]) {
  const rows = {
    list: ref(blankList({ items: [row, ...children] })),
    childrenByParent: ref(new Map([[row.id, children]])),
    contextOnlyIds: ref(undefined),
    variantShownIds: ref(new Set<string>()),
  };
  return mount(ReadonlyItemRow, {
    props: { item: row },
    global: { provide: { [READ_ROWS as symbol]: rows } },
  });
}

const TENT = item({ id: "tent", name: "Tent", unitWeightMg: 900_000 });
const STAKES = item({ id: "stakes", name: "Stakes", parentId: "tent", qty: 6, unitWeightMg: 10_000 });
const BAG = item({ id: "bag", name: "Stuff sack", parentId: "tent", unitWeightMg: 20_000 });

describe("a nested group in the share view", () => {
  it("opens expanded, with no count beside the chevron", () => {
    const w = mountRow(TENT, [STAKES, BAG]);
    // the group's own nest (the first one; a child group would carry another)
    expect(w.find(".nestcollapse").attributes("data-collapsed")).toBeUndefined();
    expect(w.find(".item__nestcollapse").attributes("aria-expanded")).toBe("true");
    expect(w.find(".item__rocount").exists()).toBe(false);
  });

  it("folds on the chevron, and counts the rows it folded away", async () => {
    const w = mountRow(TENT, [STAKES, BAG]);
    await w.find(".item__nestcollapse").trigger("click");
    expect(w.find(".nestcollapse").attributes("data-collapsed")).toBe("true");
    expect(w.find(".item__nestcollapse").attributes("aria-expanded")).toBe("false");
    expect(w.find(".item__rocount").text()).toBe("2");

    await w.find(".item__nestcollapse").trigger("click");
    expect(w.find(".nestcollapse").attributes("data-collapsed")).toBeUndefined();
    expect(w.find(".item__rocount").exists()).toBe(false);
  });
});
