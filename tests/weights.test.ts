import { describe, expect, it } from "vitest";
import { brandOf, itemDisplayName, nameAfterBrand, nameRepeatsBrand, rowDisplayKcal,
  carriesContent,
  carriesOwnLine,
  computeTotals,
  effectiveClassification,
  entryUnitFromInput,
  formatWeight,
  formatWeightAuto,
  fromMg,
  groupItemsByFolder,
  groupItemsByParent,
  groupLineMg,
  isBareGroup,
  listSummaryBits,
  nextSortOrder,
  rowCount,
  formatKcal,
  parseKcal,
  parseWeightInput,
  splitWornQty,
  toMg,
  totalsChips,
  ungroupedTopLevel,
} from "../shared/weights";
import type { Folder, Item } from "../shared/types";
import { folder as listFolder, item as listItem } from "./helpers/list";
import { totals } from "./helpers/totals";

const folder = (id: string, defaultClassification: Folder["defaultClassification"]): Folder =>
  listFolder({ id, name: id, defaultClassification });

// ungrouped, and named by its id, which is how the cases below read their results back
const item = (over: Partial<Item> & { id: string }): Item => listItem({ folderId: null, name: over.id, ...over });

describe("unit conversion", () => {
  it("round-trips grams", () => {
    expect(toMg(820, "g")).toBe(820_000);
    expect(fromMg(820_000, "g")).toBe(820);
  });

  it("converts oz/lb/kg to mg", () => {
    expect(toMg(1, "kg")).toBe(1_000_000);
    expect(toMg(1, "oz")).toBe(28_350); // 28349.523125 rounded
    expect(toMg(1, "lb")).toBe(453_592);
  });
});

describe("parseWeightInput", () => {
  it("reads a separator-led fraction as the shorthand it is (.9oz is 0.9 oz, not 9)", () => {
    expect(parseWeightInput(".9oz")).toBe(Math.round(0.9 * 28_349.523125));
    expect(parseWeightInput(".5")).toBe(500);
    expect(parseWeightInput(",9")).toBe(900);
    expect(parseWeightInput("0.9oz")).toBe(parseWeightInput(".9oz"));
  });
  it("parses '1.36kg'", () => {
    expect(parseWeightInput("1.36kg")).toBe(1_360_000);
  });
  it("parses '48oz'", () => {
    expect(parseWeightInput("48oz")).toBe(Math.round(48 * 28_349.523125));
  });
  it("parses compound '2 lb 3 oz'", () => {
    const expected = Math.round(2 * 453_592.37 + 3 * 28_349.523125);
    expect(parseWeightInput("2 lb 3 oz")).toBe(expected);
  });
  it("parses a bare number using the default unit", () => {
    expect(parseWeightInput("820", "g")).toBe(820_000);
    expect(parseWeightInput("1.5", "kg")).toBe(1_500_000);
  });
  it("strips thousands separators", () => {
    expect(parseWeightInput("1,360 g")).toBe(1_360_000);
  });
  it("reads a comma as a DECIMAL point (comma-decimal locales)", () => {
    // "1,5 kg" means 1.5 kg, not 15 kg — the bug that silently 10x'd weights
    expect(parseWeightInput("1,5 kg")).toBe(1_500_000);
    expect(parseWeightInput("1,36 kg")).toBe(1_360_000);
    expect(parseWeightInput("540,5 g")).toBe(540_500);
  });
  it("disambiguates mixed separators by rightmost = decimal", () => {
    expect(parseWeightInput("1,234.56 g")).toBe(Math.round(1234.56 * 1000)); // US grouping
    expect(parseWeightInput("1.234,56 g")).toBe(Math.round(1234.56 * 1000)); // EU grouping
  });
  it("returns null for junk", () => {
    expect(parseWeightInput("")).toBeNull();
    expect(parseWeightInput("stuff sack")).toBeNull();
  });
});

describe("entryUnitFromInput — which unit did the typist NAME?", () => {
  it("returns the named unit", () => {
    expect(entryUnitFromInput("3.8 oz")).toBe("oz");
    expect(entryUnitFromInput("1.36kg")).toBe("kg");
    expect(entryUnitFromInput("820 g")).toBe("g");
  });
  it("accepts the same vocabulary the parser does", () => {
    expect(entryUnitFromInput("2 pounds")).toBe("lb");
    expect(entryUnitFromInput("500 GRAMS")).toBe("g");
  });
  it("returns null for a bare number — no choice was made", () => {
    expect(entryUnitFromInput("820")).toBeNull();
    expect(entryUnitFromInput("1,5")).toBeNull();
  });
  it("returns null for a compound — no single unit to read back in", () => {
    // the sum is the point; picking either half would misreport the entry
    expect(entryUnitFromInput("2 lb 3 oz")).toBeNull();
  });
  it("collapses a repeated unit to that one unit", () => {
    expect(entryUnitFromInput("2 oz 3 oz")).toBe("oz");
  });
  it("returns null for junk and empty input", () => {
    expect(entryUnitFromInput("")).toBeNull();
    expect(entryUnitFromInput("stuff sack")).toBeNull();
  });
});

describe("effectiveClassification (item override ?? folder default)", () => {
  const folders = [folder("body", "worn"), folder("kitchen", "base")];
  it("inherits the folder default", () => {
    expect(
      effectiveClassification(item({ id: "a", folderId: "body" }), folders),
    ).toBe("worn");
  });
  it("uses the per-item override when set", () => {
    expect(
      effectiveClassification(
        item({ id: "b", folderId: "body", classification: "base" }),
        folders,
      ),
    ).toBe("base");
  });
  it("falls back to base when no folder", () => {
    expect(
      effectiveClassification(item({ id: "c", folderId: "ghost" }), folders),
    ).toBe("base");
  });
});

describe("computeTotals: base = total − worn − consumable", () => {
  const folders = [
    folder("pack", "base"),
    folder("body", "worn"),
    folder("food", "consumable"),
  ];
  const items: Item[] = [
    item({ id: "tent", folderId: "pack", unitWeightMg: 820_000, qty: 1 }),
    item({ id: "jacket", folderId: "body", unitWeightMg: 300_000, qty: 1 }),
    item({ id: "bars", folderId: "food", unitWeightMg: 60_000, qty: 5 }),
    // per-item override: this puffy lives in "body" but will be carried
    item({
      id: "puffy",
      folderId: "body",
      unitWeightMg: 250_000,
      qty: 1,
      classification: "base",
    }),
  ];

  it("computes rollups with inheritance + override", () => {
    const t = computeTotals({ folders, items });
    expect(t.totalMg).toBe(820_000 + 300_000 + 300_000 + 250_000); // 1,670,000
    expect(t.wornMg).toBe(300_000); // only the jacket
    expect(t.consumableMg).toBe(300_000); // 5 × 60g
    expect(t.baseMg).toBe(t.totalMg - t.wornMg - t.consumableMg); // 1,070,000
    expect(t.itemCount).toBe(4);
    expect(t.hasWeights).toBe(true);
  });

  it("rolls base + consumable into carried — everything but what's worn", () => {
    const t = computeTotals({ folders, items });
    expect(t.carriedMg).toBe(t.baseMg + t.consumableMg); // 1,370,000
    expect(t.carriedMg).toBe(t.totalMg - t.wornMg);
  });

  it("counts a partly-worn base line's worn units OUT of carried", () => {
    // 3 pairs of socks, wearing 1 — carried is the 2 in the pack, not all 3
    const t = computeTotals({
      folders,
      items: [item({ id: "socks", folderId: "pack", unitWeightMg: 100_000, qty: 3, wornQty: 1 })],
    });
    expect(t.carriedMg).toBe(200_000);
  });

  it("equals the total when nothing is worn", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "tent", folderId: "pack", unitWeightMg: 820_000 })],
    });
    expect(t.carriedMg).toBe(t.totalMg);
  });

  it("reports hasWeights=false when every item is weightless", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "x", folderId: "pack" })],
    });
    expect(t.hasWeights).toBe(false);
    expect(t.totalMg).toBe(0);
  });
});

describe("computeTotals: calories", () => {
  const folders = [folder("pack", "base"), folder("food", "consumable")];

  it("sums kcal per UNIT across the line, like weight", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "bars", folderId: "food", kcal: 250, qty: 4 })],
    });
    expect(t.kcalTotal).toBe(1000);
    expect(t.hasKcal).toBe(true);
  });

  it("counts a row whose CONSUMABLE class is inherited from its folder", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "dinner", folderId: "food", kcal: 800 })],
    });
    expect(t.kcalTotal).toBe(800);
  });

  it("ignores kcal left behind on a row that is no longer consumable", () => {
    // demote a food row to base: its stored kcal stays in the data (so flipping it
    // back restores it) but must not be counted while the row isn't consumable
    const t = computeTotals({
      folders,
      items: [item({ id: "bar", folderId: "food", classification: "base", kcal: 250 })],
    });
    expect(t.kcalTotal).toBe(0);
    expect(t.hasKcal).toBe(false);
  });

  it("ignores kcal on a worn row", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "jacket", folderId: "pack", classification: "worn", kcal: 99 })],
    });
    expect(t.kcalTotal).toBe(0);
  });

  it("reports hasKcal=false when nothing carries a value", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "food", folderId: "food", unitWeightMg: 500_000 })],
    });
    expect(t.hasKcal).toBe(false);
    expect(t.kcalTotal).toBe(0);
  });

  it("keeps calories independent of the weight partition", () => {
    const t = computeTotals({
      folders,
      items: [
        item({ id: "tent", folderId: "pack", unitWeightMg: 820_000 }),
        item({ id: "bars", folderId: "food", unitWeightMg: 100_000, kcal: 250, qty: 2 }),
      ],
    });
    // the three weight slices still partition the total, untouched by kcal
    expect(t.baseMg + t.wornMg + t.consumableMg).toBe(t.totalMg);
    expect(t.kcalTotal).toBe(500);
  });
});

describe("splitWornQty — the wornQty split applies only to base lines", () => {
  it("returns the clamped worn count on a base line", () => {
    expect(splitWornQty({ qty: 3, wornQty: 1 }, "base")).toBe(1);
    expect(splitWornQty({ qty: 3, wornQty: 5 }, "base")).toBe(3); // clamped to qty
    expect(splitWornQty({ qty: 3, wornQty: 3 }, "base")).toBe(3); // all worn
  });
  it("returns 0 when absent or on worn/consumable lines", () => {
    expect(splitWornQty({ qty: 3 }, "base")).toBe(0);
    expect(splitWornQty({ qty: 3, wornQty: 1 }, "worn")).toBe(0);
    expect(splitWornQty({ qty: 3, wornQty: 1 }, "consumable")).toBe(0);
  });
});

describe("computeTotals with a worn split (one row, some units worn)", () => {
  const folders = [folder("pack", "base"), folder("body", "worn"), folder("food", "consumable")];

  it("moves the worn portion of a base line into wornMg; the rest stays base", () => {
    // 3 pairs of socks, wearing 1: 1×100g worn, 2×100g base
    const t = computeTotals({
      folders,
      items: [item({ id: "socks", folderId: "pack", unitWeightMg: 100_000, qty: 3, wornQty: 1 })],
    });
    expect(t.totalMg).toBe(300_000);
    expect(t.wornMg).toBe(100_000);
    expect(t.baseMg).toBe(200_000);
    expect(t.consumableMg).toBe(0);
  });

  it("never double-counts on an effective-worn line (folder default)", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "socks", folderId: "body", unitWeightMg: 100_000, qty: 3, wornQty: 1 })],
    });
    expect(t.wornMg).toBe(300_000); // whole line worn; the split is dormant
    expect(t.baseMg).toBe(0);
  });

  it("ignores the split on a consumable line", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "bars", folderId: "food", unitWeightMg: 60_000, qty: 5, wornQty: 2 })],
    });
    expect(t.consumableMg).toBe(300_000);
    expect(t.wornMg).toBe(0);
  });

  it("clamps a stale wornQty > qty and empties base at wornQty === qty", () => {
    const t = computeTotals({
      folders,
      items: [item({ id: "socks", folderId: "pack", unitWeightMg: 100_000, qty: 2, wornQty: 9 })],
    });
    expect(t.wornMg).toBe(200_000); // clamped to qty
    expect(t.baseMg).toBe(0);
  });
});

describe("formatWeight", () => {
  it("is strict — shows the selected unit, no auto-promotion", () => {
    expect(formatWeight(1_360_000, "g")).toBe("1,360 g");
    expect(formatWeight(1_360_000, "kg")).toBe("1.36 kg");
  });
  it("keeps small grams in g", () => {
    expect(formatWeight(820_000, "g")).toBe("820 g");
  });
  it("shows a tiny real weight as '<step', not a wrong '0', in coarse units", () => {
    // a 2 g brush would round to 0 in lb/kg — show "less than the smallest step"
    expect(formatWeight(2_000, "lb")).toBe("<0.01 lb");
    expect(formatWeight(2_000, "kg")).toBe("<0.01 kg");
    expect(formatWeight(1_000, "oz")).toBe("<0.1 oz"); // 1 g ≈ 0.035 oz → rounds to 0
    expect(formatWeight(400, "g")).toBe("<1 g"); // 0.4 g → rounds to 0 g
    expect(formatWeight(2_000, "lb", { withUnit: false })).toBe("<0.01");
  });
  it("leaves a genuine zero as '0', and never marks a value that rounds up", () => {
    expect(formatWeight(0, "lb")).toBe("0 lb");
    expect(formatWeight(500_000, "lb")).toBe("1.1 lb"); // sanity: normal path unaffected
    expect(formatWeight(5_000, "lb")).toBe("0.01 lb"); // 5 g rounds up to the step, not below
  });
  it("raw: keeps a bare parseable number for editable fields", () => {
    expect(formatWeight(2_000, "lb", { raw: true })).toBe("0 lb");
    expect(formatWeight(2_000, "lb", { withUnit: false, raw: true })).toBe("0");
  });
  // The share view (/s) renders weights server-side, so the separators must not
  // depend on the ambient locale — the render lambda's and the visitor's differ, and
  // the mismatch shows up as a hydration patch after paint. Asserting against an
  // explicitly non-en formatter proves the pin holds regardless of where this runs.
  it("formats identically whatever the ambient locale is", () => {
    const de = (1.36).toLocaleString("de-DE", { maximumFractionDigits: 2 });
    expect(de).toBe("1,36"); // sanity: this machine's ICU really does have de-DE
    // grouping separator (thousands) and decimal separator both stay pinned
    expect(formatWeight(1_360_000, "g")).toBe("1,360 g");
    expect(formatWeight(1_360_000, "kg")).toBe("1.36 kg");
    expect(formatWeight(2_000, "kg")).toBe("<0.01 kg"); // the "<step" label too
  });
});

describe("formatWeightAuto (magnitude-promoted, for comparison surfaces)", () => {
  it("promotes g→kg at ≥1 kg, stays g below", () => {
    expect(formatWeightAuto(5_000_000)).toBe("5 kg"); // not "5,000 g" — the bug
    expect(formatWeightAuto(1_360_000)).toBe("1.36 kg");
    expect(formatWeightAuto(1_000_000)).toBe("1 kg"); // threshold is inclusive
    expect(formatWeightAuto(999_000)).toBe("999 g");
    expect(formatWeightAuto(820_000)).toBe("820 g");
  });
  it("promotes oz→lb by magnitude when system is imperial", () => {
    expect(formatWeightAuto(700_000, { system: "imperial" })).toMatch(/ lb$/);
    expect(formatWeightAuto(300_000, { system: "imperial" })).toMatch(/ oz$/);
  });
});

describe("nextSortOrder — new items append at the folder's bottom", () => {
  it("is 0 for an empty folder", () => {
    expect(nextSortOrder([], "f1")).toBe(0);
    expect(nextSortOrder([item({ id: "a", folderId: "other", sortOrder: 4 })], "f1")).toBe(0);
  });
  it("appends after a dense 0..n-1 folder", () => {
    const items = [
      item({ id: "a", folderId: "f1", sortOrder: 0 }),
      item({ id: "b", folderId: "f1", sortOrder: 1 }),
    ];
    expect(nextSortOrder(items, "f1")).toBe(2);
  });
  it("appends after the max when deletes/drag-outs left holes (count-based would land mid-folder)", () => {
    // folder had 0..4; two rows were dragged out or deleted → holes at 1,2
    const items = [
      item({ id: "a", folderId: "f1", sortOrder: 0 }),
      item({ id: "d", folderId: "f1", sortOrder: 3 }),
      item({ id: "e", folderId: "f1", sortOrder: 4 }),
    ];
    expect(nextSortOrder(items, "f1")).toBe(5); // NOT 3 (the count), which sorts above e
  });
  it("scopes to the requested folder, including ungrouped (null)", () => {
    const items = [
      item({ id: "a", folderId: "f1", sortOrder: 7 }),
      item({ id: "b", folderId: null, sortOrder: 2 }),
    ];
    expect(nextSortOrder(items, null)).toBe(3);
    expect(nextSortOrder(items, "f1")).toBe(8);
  });
});

describe("groupItemsByFolder", () => {
  it("orders each group by drag order (sortOrder), ungrouped excluded", () => {
    const items = [
      item({ id: "light", folderId: "f1", unitWeightMg: 10_000, sortOrder: 1 }),
      item({ id: "heavy", folderId: "f1", unitWeightMg: 90_000, sortOrder: 0 }),
      item({ id: "x", folderId: "f2", sortOrder: 5 }),
      item({ id: "y", folderId: "f2", sortOrder: 4 }),
      item({ id: "loose", folderId: null, sortOrder: 0 }),
    ];
    const map = groupItemsByFolder(items);
    expect(map.get("f1")!.map((i) => i.id)).toEqual(["heavy", "light"]);
    expect(map.get("f2")!.map((i) => i.id)).toEqual(["y", "x"]);
    expect(map.has(null as any)).toBe(false); // ungrouped never grouped
  });
});

describe("isBareGroup — the rows whose per-unit cells stand down", () => {
  it("is a group holding no weight, no calories and no count", () => {
    expect(isBareGroup(item({ id: "kit", unitWeightMg: 0 }), true)).toBe(true);
    expect(isBareGroup(item({ id: "kit", unitWeightMg: 0 }), false)).toBe(false); // a leaf is never bare
  });
  it("is false the moment the row carries a line of its own", () => {
    // either one is enough to keep the cells on screen
    expect(isBareGroup(item({ id: "a", unitWeightMg: 210_000 }), true)).toBe(false);
    expect(isBareGroup(item({ id: "b", unitWeightMg: 0, kcal: 700 }), true)).toBe(false);
  });
  // qty is NOT a term, and that is the point: it made the cell's own condition depend on
  // the value the cell's buttons write, so stepping a group down to 1 unmounted the
  // stepper mid-press with no control left to put the count back. A count on a
  // contentless group multiplies zero and moves no total, so nothing is hidden by it.
  it("ignores the count, so no control can flip it by being used", () => {
    expect(isBareGroup(item({ id: "c", unitWeightMg: 0, qty: 4 }), true)).toBe(true);
    expect(isBareGroup(item({ id: "d", unitWeightMg: 0, qty: 1 }), true)).toBe(true);
  });
  it("counts calories even where computeTotals would ignore them", () => {
    // kcal on a base row is dormant, not gone (Item.kcal) — it returns the moment the
    // row is consumable again, so "nothing to hide" has to mean nothing on the next click
    const dormant = item({ id: "d", unitWeightMg: 0, kcal: 700, classification: "base" });
    expect(carriesOwnLine(dormant)).toBe(true);
    expect(isBareGroup(dormant, true)).toBe(false);
  });
});

describe("carriesContent — what the two quiet removals count", () => {
  it("counts calories, which both deletions used to miss", () => {
    expect(carriesContent(item({ id: "a", unitWeightMg: 0, kcal: 250 }))).toBe(true);
  });
  it("counts every other mark a person can leave on a row", () => {
    expect(carriesContent(item({ id: "b", qty: 3 }))).toBe(true);
    expect(carriesContent(item({ id: "c", description: "in the lid" }))).toBe(true);
    expect(carriesContent(item({ id: "d", productUrl: "https://example.com" }))).toBe(true);
    expect(carriesContent(item({ id: "e", catalogItemId: 12 }))).toBe(true);
    expect(carriesContent(item({ id: "f", classification: "worn" }))).toBe(true);
    expect(carriesContent(item({ id: "g", qty: 2, wornQty: 1 }))).toBe(true);
    expect(carriesContent(item({ id: "h", packed: true }))).toBe(true);
  });
  // the NAME is deliberately outside it: the two callers disagree about names for good
  // reasons of their own — a blank row with a name is a row somebody started, while a
  // container is nothing BUT a name — so each tests that itself
  it("says nothing about the name", () => {
    expect(carriesContent(item({ id: "i", name: "Cook kit" }))).toBe(false);
    expect(carriesContent(item({ id: "j" }))).toBe(false);
  });
});

describe("nesting (a nested item is just an item with a parentId)", () => {
  it("groupLineMg = own + children", () => {
    const items = [
      item({ id: "tent", folderId: "f1", unitWeightMg: 0 }), // a pure container
      item({ id: "fly", folderId: "f1", parentId: "tent", unitWeightMg: 720_000, sortOrder: 1 }),
      item({ id: "inner", folderId: "f1", parentId: "tent", unitWeightMg: 840_000, sortOrder: 0 }),
      item({ id: "stakes", folderId: "f1", parentId: "tent", unitWeightMg: 12_000, qty: 8, sortOrder: 2 }),
      item({ id: "solo", folderId: "f1", unitWeightMg: 5_000 }),
    ];
    // 0 (own) + 840k + 720k + 8×12k = 1,656,000
    expect(groupLineMg(items[0]!, items)).toBe(1_656_000);
  });

  it("computeTotals counts every item once by its OWN class — parent + children, no double", () => {
    // a container tent (own 0) with three parts; totals sum each item's own line so the
    // group total = Σ children, counted exactly once.
    const items = [
      item({ id: "tent", folderId: "f1", unitWeightMg: 0 }),
      item({ id: "inner", folderId: "f1", parentId: "tent", unitWeightMg: 840_000 }),
      item({ id: "fly", folderId: "f1", parentId: "tent", unitWeightMg: 720_000 }),
    ];
    const t = computeTotals({ folders: [folder("f1", "base")], items });
    expect(t.totalMg).toBe(1_560_000);
    expect(t.baseMg).toBe(1_560_000);
  });

  it("a nested item carries its own class — a cook kit's consumable fuel lands in consumable", () => {
    const items = [
      item({ id: "cook", folderId: "f1", unitWeightMg: 0 }),
      item({ id: "pot", folderId: "f1", parentId: "cook", unitWeightMg: 300_000 }), // inherits base
      item({ id: "fuel", folderId: "f1", parentId: "cook", unitWeightMg: 15_000, qty: 8, classification: "consumable" }),
    ];
    const t = computeTotals({ folders: [folder("f1", "base")], items });
    expect(t.totalMg).toBe(420_000);
    expect(t.consumableMg).toBe(120_000); // 8 × 15 g fuel
    expect(t.baseMg).toBe(300_000); // the pot
  });

  it("a nested item inherits its (parent's) folder default class", () => {
    // children share the parent's folderId, so they inherit the folder default like any item
    const items = [
      item({ id: "gloves", folderId: "fw", unitWeightMg: 0 }),
      item({ id: "shell", folderId: "fw", parentId: "gloves", unitWeightMg: 60_000 }), // inherits worn
      item({ id: "liner", folderId: "fw", parentId: "gloves", unitWeightMg: 30_000, classification: "base" }),
    ];
    const t = computeTotals({ folders: [folder("fw", "worn")], items });
    expect(t.wornMg).toBe(60_000);
    expect(t.baseMg).toBe(30_000);
  });

  it("groupItemsByFolder returns TOP-LEVEL rows only (children render nested)", () => {
    const items = [
      item({ id: "tent", folderId: "f1", sortOrder: 0 }),
      item({ id: "fly", folderId: "f1", parentId: "tent", sortOrder: 0 }),
      item({ id: "pack", folderId: "f1", sortOrder: 1 }),
    ];
    expect(groupItemsByFolder(items).get("f1")!.map((i) => i.id)).toEqual(["tent", "pack"]);
  });

  it("groupItemsByParent: children under their parent id, in sortOrder", () => {
    const items = [
      item({ id: "tent", folderId: "f1", sortOrder: 0 }),
      item({ id: "fly", folderId: "f1", parentId: "tent", sortOrder: 1 }),
      item({ id: "inner", folderId: "f1", parentId: "tent", sortOrder: 0 }),
      item({ id: "cook", folderId: "f1", sortOrder: 1 }),
      item({ id: "pot", folderId: "f1", parentId: "cook", sortOrder: 0 }),
      item({ id: "solo", folderId: "f1", sortOrder: 2 }),
    ];
    const map = groupItemsByParent(items);
    expect(map.get("tent")!.map((i) => i.id)).toEqual(["inner", "fly"]);
    expect(map.get("cook")!.map((i) => i.id)).toEqual(["pot"]);
    expect(map.has("solo")).toBe(false); // leaves get no entry (rows fall back to a shared [])
  });
});

// A list stored without the key is read as it is; item() always writes a null there.
describe("a row with no parentId at all", () => {
  it("is top-level, as one whose parentId is null", () => {
    const { parentId: _, ...bare } = item({ id: "tent", folderId: "f1" });
    const loose = { ...bare, id: "loose", folderId: null };
    expect(groupItemsByFolder([bare, loose]).get("f1")).toEqual([bare]);
    expect(ungroupedTopLevel([bare, loose])).toEqual([loose]);
    expect(nextSortOrder([bare], "f1")).toBe(1);
  });
});

describe("ungroupedTopLevel — the 'Unfiled' section's rows", () => {
  it("keeps only folderless TOP-LEVEL rows (children render under their parent)", () => {
    const items = [
      item({ id: "loose", folderId: null, sortOrder: 0 }),
      item({ id: "kid", folderId: null, parentId: "loose", sortOrder: 0 }),
      item({ id: "homed", folderId: "f1", sortOrder: 0 }),
    ];
    expect(ungroupedTopLevel(items).map((i) => i.id)).toEqual(["loose"]);
  });
});

describe("totalsChips — the breakdown TotalsBar and the social card share", () => {
  it("shows the categories that carry weight, in fixed order", () => {
    const chips = totalsChips(
      totals({ baseMg: 6_000_000, wornMg: 1_400_000, consumableMg: 800_000 }),
    );
    expect(chips).toEqual([
      { label: "Base", mg: 6_000_000 },
      { label: "Worn", mg: 1_400_000 },
      { label: "Consumable", mg: 800_000 },
    ]);
  });

  it("drops zero categories (no 'Consumable 0 g' noise)", () => {
    const chips = totalsChips(totals({ baseMg: 6_000_000, wornMg: 1_400_000 }));
    expect(chips.map((c) => c.label)).toEqual(["Base", "Worn"]);
  });

  it("drops a lone Base chip — it would just restate the headline total", () => {
    expect(totalsChips(totals({ baseMg: 6_000_000 }))).toEqual([]);
  });

  it("keeps a lone Worn or Consumable chip — a fact the headline doesn't carry", () => {
    expect(totalsChips(totals({ wornMg: 500_000 }))).toEqual([
      { label: "Worn", mg: 500_000 },
    ]);
    expect(totalsChips(totals({ consumableMg: 500_000 }))).toEqual([
      { label: "Consumable", mg: 500_000 },
    ]);
  });
});

// A weight field takes free text, and people paste into it. The parser sums number/unit
// pairs, which is what makes "2 lb 3 oz" work — and what made a pasted spec line come
// out at exactly double. See weightGroups() for the two rules that separate a compound
// weight from a sentence that happens to contain digits.
describe("parseWeightInput — a stray number is not part of the weight", () => {
  it("does not add the second spelling of the same weight", () => {
    // the shape a product page gives you: one weight, written twice
    expect(parseWeightInput("32.5 oz (921 g)", "g")).toBe(toMg(32.5, "oz"));
    expect(parseWeightInput("921 g / 32.5 oz", "g")).toBe(toMg(921, "g"));
    expect(parseWeightInput("1.5 kg / 3.3 lb", "g")).toBe(toMg(1.5, "kg"));
  });

  it("ignores a number that names no unit when another number does", () => {
    expect(parseWeightInput("size 2 / 400 g", "g")).toBe(toMg(400, "g"));
    expect(parseWeightInput("400g (size 2)", "g")).toBe(toMg(400, "g"));
    expect(parseWeightInput("5 g/m2", "g")).toBe(toMg(5, "g"));
    expect(parseWeightInput("850g±10", "g")).toBe(toMg(850, "g"));
    expect(parseWeightInput("1 kg 500", "g")).toBe(toMg(1, "kg"));
  });

  it("takes the figure that names a unit out of a range", () => {
    expect(parseWeightInput("850 - 900 g", "g")).toBe(toMg(900, "g"));
  });

  it("still sums a genuine compound, which is whitespace-separated", () => {
    // summed in full precision and rounded ONCE, as the parser does — not the sum of
    // three separately-rounded conversions
    expect(parseWeightInput("1 lb 2 oz 3 g")).toBe(
      Math.round(453_592.37 + 2 * 28_349.523125 + 3 * 1_000),
    );
  });

  it("still reads a lone bare number in the list's own unit", () => {
    expect(parseWeightInput("Weight: 850 g", "g")).toBe(850_000);
    expect(parseWeightInput("12 oz nalgene", "g")).toBe(toMg(12, "oz"));
  });

  it("does not sum the same weight written twice with no space between", () => {
    // rule 2 can't see this one — there is nothing between the figures to end the run
    expect(parseWeightInput("921g32.5oz", "g")).toBe(921_000);
    expect(parseWeightInput("5g5g", "g")).toBe(5_000);
  });

  it("still sums a compound written closed up, where the units descend", () => {
    expect(parseWeightInput("2lb3oz")).toBe(Math.round(2 * 453_592.37 + 3 * 28_349.523125));
    expect(parseWeightInput("1kg500g")).toBe(1_500_000);
  });

  it("returns null, not NaN, when the fallback unit isn't one", () => {
    // every caller tests `mg === null`; NaN would sail through that and reach an op
    expect(parseWeightInput("820", "stone" as never)).toBeNull();
    expect(parseWeightInput("820 g", "stone" as never)).toBe(820_000);
  });

  it("reads back in the unit that counted", () => {
    // "oz" is the unit the typist chose and the one the weight came from, so the row
    // should read back in it — not fall through to the list's, as a compound does
    expect(entryUnitFromInput("32.5 oz (921 g)")).toBe("oz");
    expect(entryUnitFromInput("size 2 / 400 g")).toBe("g");
  });
});

describe("rowDisplayKcal", () => {
  const folders: Folder[] = [
    { id: "food", name: "Food", defaultClassification: "consumable", sortOrder: 0 },
    { id: "gear", name: "Gear", defaultClassification: "base", sortOrder: 1 },
  ];
  it("sums a group's consumable rows, kcal each × qty, own line included", () => {
    const g = item({ id: "g", folderId: "food", kcal: 100 });
    const kids = [
      item({ id: "a", folderId: "food", parentId: "g", kcal: 600, qty: 2 }),
      item({ id: "b", folderId: "food", parentId: "g", kcal: 250, qty: 3 }),
    ];
    expect(rowDisplayKcal(g, kids, folders)).toBe(100 + 1200 + 750);
  });
  it("counts by the effective class, as the totals do, so a base row's kcal never shows", () => {
    const g = item({ id: "g", folderId: "gear" });
    const kids = [
      item({ id: "a", folderId: "gear", parentId: "g", kcal: 600 }),
      item({ id: "b", folderId: "gear", parentId: "g", kcal: 300, classification: "consumable" }),
    ];
    expect(rowDisplayKcal(g, kids, folders)).toBe(300);
  });
  it("is a leaf's own line, and 0 when it carries none", () => {
    expect(rowDisplayKcal(item({ id: "x", folderId: "food", kcal: 400, qty: 2 }), [], folders)).toBe(800);
    expect(rowDisplayKcal(item({ id: "y", folderId: "food" }), [], folders)).toBe(0);
  });
});

describe("itemDisplayName says the brand once", () => {
  it("drops the brand when the name already opens with it", () => {
    expect(itemDisplayName("Apple", "Apple Watch Ultra 2")).toBe("Apple Watch Ultra 2");
    expect(itemDisplayName("Sea to Summit", "Sea to Summit Aeros Pillow", "Regular")).toBe("Sea to Summit Aeros Pillow Regular");
    expect(itemDisplayName("apple", "Apple Watch")).toBe("Apple Watch");
  });
  it("keeps the brand when the name only shares its letters, or is the brand alone", () => {
    expect(itemDisplayName("Apple", "Applecore Charger")).toBe("Apple Applecore Charger");
    expect(itemDisplayName("Apple", "iPhone 17 Pro")).toBe("Apple iPhone 17 Pro");
    expect(itemDisplayName("Apple", "Apple")).toBe("Apple");
    expect(itemDisplayName(null, "Apple Watch")).toBe("Apple Watch");
  });
  it("is the rule the suggestion menu asks too", () => {
    expect(nameRepeatsBrand("Apple", "Apple Watch")).toBe(true);
    expect(nameRepeatsBrand("Apple", "iPhone")).toBe(false);
    expect(nameRepeatsBrand("", "Apple Watch")).toBe(false);
  });
  it("draws the brand once, taking it from the name where the name opens with it", () => {
    const split = (brand: string | null, name: string) => [brandOf(brand, name), nameAfterBrand(brand, name)];
    expect(split("Goldwin", "MT Gany Light Tapered Pants")).toEqual(["Goldwin", "MT Gany Light Tapered Pants"]);
    expect(split("Goldwin", "Goldwin 0 3L Jacket")).toEqual(["Goldwin", "0 3L Jacket"]);
    // as the name spells it, since that is the text on screen
    expect(split("apple", "Apple Watch")).toEqual(["Apple", "Watch"]);
    expect(split("Sea to Summit", "Sea to Summit Aeros")).toEqual(["Sea to Summit", "Aeros"]);
    // a name that is only the brand stays a name, and no brand means none
    expect(split("Apple", "Apple")).toEqual([null, "Apple"]);
    expect(split("Apple", "Applecore")).toEqual(["Apple", "Applecore"]);
    expect(split(null, "Apple Watch")).toEqual([null, "Apple Watch"]);
  });
});

describe("listSummaryBits — the facts a list's unfurl states", () => {
  it("counts a one-row list as one item, not \"1 items\"", () => {
    expect(listSummaryBits(totals({ itemCount: 1 }))).toEqual(["1 item"]);
    expect(listSummaryBits(totals({ itemCount: 2 }))).toEqual(["2 items"]);
    expect(listSummaryBits(totals({ itemCount: 0 }))).toEqual(["0 items"]);
  });
  it("groups a big count and adds the base weight when the list has weights", () => {
    expect(listSummaryBits(totals({ itemCount: 1284, hasWeights: true, baseMg: 4_100_000 }))).toEqual([
      "1,284 items",
      "4.1 kg base weight",
    ]);
  });
});

// The calories fields' reader, the row's and My Gear's: the number as typed, with the
// grouping the app itself prints taken back out.
describe("parseKcal — calories as typed", () => {
  it("reads a number typed back the way the app prints it", () => {
    expect(parseKcal("500")).toBe(500);
    expect(parseKcal("2,700")).toBe(2700);
    expect(parseKcal("2.700 kcal")).toBe(2700);
    expect(parseKcal(" 1 350 ")).toBe(1350);
    expect(parseKcal(formatKcal(12_345))).toBe(12_345);
  });

  // The line beside the field prints the unit, so a figure typed with it is that figure
  // rather than not a number, which cleared the calories.
  it("reads a figure typed with its unit", () => {
    expect(parseKcal("250 kcal")).toBe(250);
    expect(parseKcal("2,700kcal")).toBe(2700);
    expect(parseKcal("180 Cal")).toBe(180);
    expect(parseKcal("1 350 calories")).toBe(1350);
  });

  it("answers null for nothing typed and for anything that isn't a number", () => {
    for (const raw of ["", "   ", ",", "lots", "12abc", "250 g", "kcal", "250 kcal 3"]) expect(parseKcal(raw)).toBeNull();
  });

  it("leaves the sign to whoever stores it, and rounds a fraction as storing does", () => {
    expect(parseKcal("-5")).toBe(-5);
    expect(parseKcal("12.5")).toBe(13);
    expect(parseKcal("1,5")).toBe(2);
  });
});

describe("rowCount: the rows a folder draws, for its skipped height", () => {
  it("counts each item and the children nested under it", () => {
    const top = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const children = new Map([
      ["a", [{}, {}]],
      ["c", [{}]],
      ["elsewhere", [{}, {}, {}]],
    ]);
    expect(rowCount(top, children)).toBe(6);
  });
  it("is the items alone without a children map, and nothing for none", () => {
    expect(rowCount([{ id: "a" }, { id: "b" }])).toBe(2);
    expect(rowCount([], new Map([["a", [{}]]]))).toBe(0);
  });
});
