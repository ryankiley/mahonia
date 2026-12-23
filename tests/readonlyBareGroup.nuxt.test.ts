// THE SHARE VIEW'S half of the bare-group rule — the amount label and the class mark on
// a row with children that holds nothing of its own.
//
// It had no test at all: nothing in the suite mounted <ReadonlyItemRow>, so both of its
// changes could be reverted with 1,529 tests green. That matters more here than in the
// editor, because this is the view that can't heal anything it renders — whatever the
// row stores is what a reader sees — and the rule these two faces share is written on the
// promise that they "can't drift". A promise no test holds is a comment.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { ref } from "vue";
import ReadonlyItemRow, { READ_ROWS } from "~/components/ReadonlyItemRow.vue";
import type { Item, ListSnapshot } from "~~/shared/types";
import { blankList, item } from "./helpers/list";

enableAutoUnmount(afterEach);

const CHILD = item({ id: "pot", name: "Pot", parentId: "kit", unitWeightMg: 100_000 });

let list: ListSnapshot;

function mountRow(row: Item, children: Item[] = [], likeEditor = false) {
  list = blankList({ items: [row, ...children] });
  // what the view provides its rows (READ_ROWS): the list and its one-pass tables
  const rows = {
    list: ref(list),
    childrenByParent: ref(new Map([[row.id, children]])),
    contextOnlyIds: ref(undefined),
    variantShownIds: ref(new Set<string>()),
    likeEditor,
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
  beforeEach(() => {
    list = blankList();
  });

  it("prints no count beside the group total", () => {
    const w = mountRow(item({ id: "kit", name: "Cook kit", qty: 4 }), [CHILD]);
    expect(amount(w)).toBe("");
    // the weight column is still the group's total, which is the figure a count there
    // would have been multiplying
    expect(own(w).find(".item__roweight").text()).toContain("100");
  });

  it("keeps the count on a group carrying a line of its own", () => {
    const w = mountRow(item({ id: "kit", name: "Cook kit", qty: 4, unitWeightMg: 210_000 }), [CHILD]);
    expect(amount(w)).toBe("×4");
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

// Edit turns the row into the editor's in place, so on your own list it says the same figures
describe("a row on your own list", () => {
  it("says how many and what one weighs, where a share link gives the line", () => {
    const row = item({ id: "stakes", name: "Stakes", qty: 8, unitWeightMg: 10_000 });
    expect(own(mountRow(row, [], true)).find(".item__roqtynum").text()).toBe("8");
    expect(own(mountRow(row, [], true)).find(".item__roweight").text()).toContain("10");
    expect(own(mountRow(row, [], true)).find(".item__roweight").text()).not.toContain("80");
    expect(amount(mountRow(row))).toBe("×8");
    expect(own(mountRow(row)).find(".item__roweight").text()).toContain("80");
  });
});
