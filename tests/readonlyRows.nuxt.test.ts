// The share page's rows: a folder's heading, and a row with others under it.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ReadonlyFolderSection from "~/components/ReadonlyFolderSection.vue";
import { blankList, folder, item } from "./helpers/list";
import { ref } from "vue";
import ReadonlyItemRow, { READ_ROWS } from "~/components/ReadonlyItemRow.vue";
import type { Item } from "~~/shared/types";

enableAutoUnmount(afterEach);

// The share page's folder names are the page's outline: an h2 each, under the list's
// h1 and beside "The trip". They were bare spans, so a screen reader's heading list
// for a shared list held its title and nothing else.
describe("the share page's folder", () => {
  it("names itself in an h2 that keeps the name's class", () => {
    const w = mount(ReadonlyFolderSection, { props: { folder: folder({ name: "Shelter" }), items: [] } });
    const heading = w.get("h2");
    expect(heading.text()).toBe("Shelter");
    expect(heading.classes()).toContain("folder__name");
  });
});

// A row with children on the share view: what it says of itself, and how it folds.
//
// THE SHARE VIEW'S half of the bare-group rule — the amount label and the class mark on
// a row with children that holds nothing of its own.
//
// It had no test at all: nothing in the suite mounted <ReadonlyItemRow>, so both of its
// changes could be reverted with 1,529 tests green. That matters more here than in the
// editor, because this is the view that can't heal anything it renders — whatever the
// row stores is what a reader sees — and the rule these two faces share is written on the
// promise that they "can't drift". A promise no test holds is a comment.
const CHILD = item({ id: "pot", name: "Pot", parentId: "kit", unitWeightMg: 100_000 });

function mountRow(row: Item, children: Item[] = [], contextOnly?: Set<string>) {
  // what the view provides its rows (READ_ROWS): the list and its one-pass tables
  const rows = {
    list: ref(blankList({ items: [row, ...children] })),
    childrenByParent: ref(new Map([[row.id, children]])),
    contextOnlyIds: ref(contextOnly),
    variantShownIds: ref(new Set<string>()),
  };
  return mount(ReadonlyItemRow, {
    props: { item: row },
    global: { provide: { [READ_ROWS as symbol]: rows } },
  });
}

// scoped to this row: a parent renders its children as more of the same component, so an
// unscoped find answers for the first CHILD — which carries every mark under test
const own = (w: ReturnType<typeof mountRow>) => w.find(".item-row");
const amount = (w: ReturnType<typeof mountRow>) => own(w).find(".item__roqty").text();
const hasMark = (w: ReturnType<typeof mountRow>) => own(w).find(".item__romark").exists();

describe("a bare group in the share view", () => {
  it("prints no count beside the group total", () => {
    const w = mountRow(item({ id: "kit", name: "Cook kit", qty: 4 }), [CHILD]);
    expect(amount(w)).toBe("");
    // the weight column is still the group's total, which is the figure a count there
    // would have been multiplying
    expect(own(w).find(".item__roweight").text()).toContain("100");
  });

  it("puts the count of a group with its own weight on that weight, not beside the total", () => {
    const w = mountRow(item({ id: "kit", name: "Cook kit", qty: 4, unitWeightMg: 210_000 }), [CHILD]);
    expect(amount(w)).toBe("");
    expect(own(w).text()).toContain("4 × 210 g");
  });

  it("says no figures on a group that is only there around somebody's row", () => {
    const kit = item({ id: "food", name: "Food bag" });
    const bar = item({ id: "bar", name: "Bar", parentId: "food", classification: "consumable", kcal: 250, unitWeightMg: 60_000 });
    expect(own(mountRow(kit, [bar])).text()).toContain("250 kcal");
    const around = own(mountRow(kit, [bar], new Set(["food"]))).text();
    expect(around).not.toContain("kcal");
    expect(around).not.toContain("60");
  });

  // A class describes one row's own line, and a bare group's is zero — and its children
  // take the FOLDER's default, never their parent's. So the glyph would be a claim about
  // a total it doesn't govern.
  // A worn SPLIT is the one thing that draws a mark on a row carrying no class of its
  // own — and on a bare group it would be describing 1 of 3 units of a zero-weight row,
  // a claim about a total made entirely of children the split doesn't touch.
  it("draws no class mark on a bare group, split included", () => {
    const plain = mountRow(item({ id: "kit", name: "Cook kit", classification: null }), [CHILD]);
    expect(hasMark(plain)).toBe(false);
    plain.unmount();

    const split = mountRow(item({ id: "kit", name: "Cook kit", qty: 3, wornQty: 1 }), [CHILD]);
    expect(hasMark(split)).toBe(false);
    expect(amount(split)).toBe(""); // ...and no "×3 · 1 worn" beside the group total
  });

  // ...except where the owner set the class EXPLICITLY. Their editor still shows a
  // control for it and every export still writes it, so a reader who can't see it is the
  // only one out of the loop.
  it("keeps the mark on a group whose class was set explicitly", () => {
    const w = mountRow(item({ id: "kit", name: "Cook kit", classification: "consumable" }), [CHILD]);
    expect(hasMark(w)).toBe(true);
  });

  it("leaves a leaf alone", () => {
    const w = mountRow(item({ id: "pot", name: "Pot", qty: 3, unitWeightMg: 100_000 }));
    expect(amount(w)).toBe("×3");
  });
});

// A nested group opens EXPANDED, the way its folder does: a reader sees the stakes under
// the tent without having to find the chevron first (Ryan, 2026-12-15). The chevron still
// folds it, and the count beside it says how many rows went away — only while they're away.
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
