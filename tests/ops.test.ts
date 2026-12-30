import { describe, expect, it } from "vitest";
import { applyOps, clampUnitWeightMg, isOpObject, normalizeCalendarDate, normalizeItem, tidyStoredList, type Op } from "../shared/ops";
import type { Item, ListState } from "../shared/types";
import { blankState, folder, item as listItem } from "./helpers/list";

/** Two folders, Pack (base) and Body (worn), nothing in them. */
const base = (): ListState =>
  blankState({ title: "T", folders: [folder({ name: "Pack" }), folder({ id: "f2", name: "Body", defaultClassification: "worn", sortOrder: 1 })] });

/** A row for the reducer: a weightless "Tent" in Pack, id i1. Loosely typed on purpose:
 *  the hostile-input cases hand the reducer what a wire could carry, and normalizeItem
 *  is what has to refuse it. */
const item = (over: Record<string, unknown> = {}): Item => ({ ...listItem({ id: "i1", name: "Tent" }), ...over }) as Item;
const add = (over: Record<string, unknown> = {}): Op => ({ t: "addItem", item: item(over) });
/** A list holding one such row. */
const withItem = (over: Record<string, unknown> = {}): ListState => {
  const s = base();
  applyOps(s, [add(over)]);
  return s;
};

describe("op reducer", () => {
  it("uses one bounded rounding rule for every item weight", () => {
    expect(clampUnitWeightMg(-0.5)).toBe(0);
    expect(clampUnitWeightMg(12.5)).toBe(13);
    expect(clampUnitWeightMg(Number.MAX_VALUE)).toBe(100_000_000);
  });

  it("adds items, idempotent on duplicate id", () => {
    const s = base();
    const tent = add({ unitWeightMg: 538000 });
    applyOps(s, [tent, tent]);
    expect(s.items.length).toBe(1);
    expect(s.items[0].name).toBe("Tent");
  });

  // A piece picked from My Gear in a row's name field arrives as an updateItem carrying
  // vaultRowFields, the same fields the pane's add hands addItem. The add kept the
  // price; the patch cleaner had no branch for it, so the pick dropped it.
  it("an update carries a price and its currency, as an add does", () => {
    const s = withItem();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { priceCents: 66_900.4, currency: "USD" } }]);
    expect(s.items[0]).toMatchObject({ priceCents: 66_900, currency: "USD" });
    const added = base();
    applyOps(added, [add({ priceCents: 66_900.4, currency: "USD" })]);
    expect([s.items[0]!.priceCents, s.items[0]!.currency]).toEqual([added.items[0]!.priceCents, added.items[0]!.currency]);
  });

  it("reads a currency only beside an amount, and clamps both", () => {
    const s = withItem({ priceCents: 1_000, currency: "EUR" });
    // a currency on its own would re-denominate the stored figure
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { currency: "JPY" } }]);
    expect(s.items[0]).toMatchObject({ priceCents: 1_000, currency: "EUR" });
    // an amount with none takes none, rather than keeping the last one's
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { priceCents: 2_000 } }]);
    expect(s.items[0]!.priceCents).toBe(2_000);
    expect(s.items[0]!.currency).toBeUndefined();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { priceCents: -5, currency: "POUNDS STERLING" } }]);
    expect(s.items[0]).toMatchObject({ priceCents: 0, currency: "POUNDS S" });
    // not a number: ignored, like every other malformed field
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { priceCents: "12" as unknown as number } }]);
    expect(s.items[0]!.priceCents).toBe(0);
  });

  it("updates an item with a clamped patch", () => {
    const s = base();
    applyOps(s, [
      add({ name: "X" }),
      { t: "updateItem", id: "i1", patch: { qty: -5, unitWeightMg: 12345.7, name: "Y" } },
    ]);
    expect(s.items[0].qty).toBe(0); // clamped to >= 0
    expect(s.items[0].unitWeightMg).toBe(12346); // rounded
    expect(s.items[0].name).toBe("Y");
  });

  it("catalogItemId: null unlinks (free rename → custom item); number re-links; absent leaves it", () => {
    const s = base();
    applyOps(s, [
      add({ name: "Multi Towel Lite", brand: "REI Co-op", variant: "Small", unitWeightMg: 21262, catalogItemId: 769, catalogWeightMgAtLink: 21262 }),
    ]);
    // an unrelated edit leaves the link untouched
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 2 } }]);
    expect(s.items[0].catalogItemId).toBe(769);
    // free rename to a different product: the old link must NOT survive
    applyOps(s, [
      { t: "updateItem", id: "i1", patch: { name: "Matador Ultralight Travel Towel", brand: "", variant: "", catalogItemId: null, nameOverridden: true } },
    ]);
    expect(s.items[0].catalogItemId).toBeUndefined();
    expect(s.items[0].catalogWeightMgAtLink).toBeUndefined();
    expect(s.items[0].name).toBe("Matador Ultralight Travel Towel");
    // a null unlink also wins over a stray link-weight in the same patch
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { catalogItemId: null, catalogWeightMgAtLink: 19000 } }]);
    expect(s.items[0].catalogWeightMgAtLink).toBeUndefined();
    // picking from autocomplete re-links
    applyOps(s, [
      { t: "updateItem", id: "i1", patch: { catalogItemId: 840, catalogWeightMgAtLink: 19000, unitWeightMg: 19000, nameOverridden: false } },
    ]);
    expect(s.items[0].catalogItemId).toBe(840);
    expect(s.items[0].catalogWeightMgAtLink).toBe(19000);
  });

  it("re-linking to a different product drops a link weight the patch doesn't replace", () => {
    const s = base();
    applyOps(s, [
      add({ name: "Lanshan 1 Pro Tent", brand: "3FULGEAR", unitWeightMg: 688000, catalogItemId: 1, catalogWeightMgAtLink: 688000 }),
    ]);
    // A pick from the holder's own vault: it carries the link (provenance) and THEIR
    // weight, but no link baseline — their weight isn't the catalog's. The tent's
    // 688 g must not stay behind as the new product's supposed catalog weight, or the
    // row nudges you to "fix" the quilt's catalog entry to a tent's weight.
    applyOps(s, [
      { t: "updateItem", id: "i1", patch: { name: "Duplex", brand: "Zpacks", catalogItemId: 200, unitWeightMg: 545000, weightOverridden: true, nameOverridden: true } },
    ]);
    expect(s.items[0].catalogItemId).toBe(200);
    expect(s.items[0].unitWeightMg).toBe(545000);
    expect(s.items[0].catalogWeightMgAtLink).toBeUndefined();
    // Re-picking the SAME product doesn't disturb the baseline — nothing was re-linked,
    // so the nudge still has the right product to measure against.
    applyOps(s, [
      { t: "updateItem", id: "i1", patch: { catalogItemId: 200, catalogWeightMgAtLink: 520000 } },
      { t: "updateItem", id: "i1", patch: { catalogItemId: 200, unitWeightMg: 530000 } },
    ]);
    expect(s.items[0].catalogWeightMgAtLink).toBe(520000);
    // and an edit that never mentions the link leaves it alone
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 2 } }]);
    expect(s.items[0].catalogWeightMgAtLink).toBe(520000);
  });

  it("commonName + commonNameOverridden carry through; '' clears the name, flag stays", () => {
    const s = base();
    applyOps(s, [
      add({ name: "Altra Lone Peak 9+", unitWeightMg: 238000 }),
    ]);
    // the user renames the common name → kept + flagged; an unrelated edit leaves both alone
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { commonName: "shoes", commonNameOverridden: true } }]);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 2 } }]);
    expect(s.items[0].commonName).toBe("shoes");
    expect(s.items[0].commonNameOverridden).toBe(true);
    // clearing (itself an override) empties the name but keeps the flag → won't re-resolve
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { commonName: "", commonNameOverridden: true } }]);
    expect(s.items[0].commonName).toBeUndefined();
    expect(s.items[0].commonNameOverridden).toBe(true);
  });

  it("normalizeItem carries commonName + commonNameOverridden (false → absent)", () => {
    const a = normalizeItem({ name: "Altra Lone Peak 9+", commonName: "trail runners", commonNameOverridden: true } as never);
    expect(a.commonName).toBe("trail runners");
    expect(a.commonNameOverridden).toBe(true);
    const b = normalizeItem({ name: "x", commonNameOverridden: false } as never);
    expect(b.commonNameOverridden).toBeUndefined();
  });

  it("removes a folder and its items", () => {
    const s = base();
    applyOps(s, [
      add({ folderId: "f2", name: "Jacket", unitWeightMg: 300000 }),
      { t: "removeFolder", id: "f2" },
    ]);
    expect(s.folders.some((f) => f.id === "f2")).toBe(false);
    expect(s.items.length).toBe(0);
  });

  it("setMeta updates title + unit, ignores bad unit", () => {
    const s = base();
    applyOps(s, [{ t: "setMeta", patch: { title: "JMT", displayUnit: "oz" } }]);
    expect(s.title).toBe("JMT");
    expect(s.displayUnit).toBe("oz");
    applyOps(s, [{ t: "setMeta", patch: { displayUnit: "stone" as any } }]);
    expect(s.displayUnit).toBe("oz"); // unchanged
  });

  it("independent adds from two editors both land (merge)", () => {
    // simulate server applying editor A then editor B's op onto the same base
    const server = base();
    applyOps(server, [add({ id: "a", name: "A", unitWeightMg: 1000 })]);
    applyOps(server, [add({ id: "b", name: "B", unitWeightMg: 2000, sortOrder: 1 })]);
    expect(server.items.map((i) => i.id).sort()).toEqual(["a", "b"]);
  });

  it("ignores malformed ops without throwing", () => {
    const s = base();
    expect(() => applyOps(s, [{} as Op, { t: "updateItem", id: "nope", patch: {} } as Op])).not.toThrow();
  });
});

describe("wornQty (the worn split on a base line)", () => {
  // three pairs of socks, 100 g each
  const socks = (over: Record<string, unknown> = {}): Op => add({ name: "Socks", unitWeightMg: 100000, qty: 3, ...over });

  it("stores a valid split; 0 / negative / NaN clear it", () => {
    const s = base();
    applyOps(s, [socks(), { t: "updateItem", id: "i1", patch: { wornQty: 2 } }]);
    expect(s.items[0].wornQty).toBe(2);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { wornQty: 0 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { wornQty: 2 } }, { t: "updateItem", id: "i1", patch: { wornQty: -1 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { wornQty: NaN } }]);
    expect(s.items[0].wornQty).toBeUndefined();
  });

  it("re-clamps when qty drops, and reverts to base at qty < 2 (nothing to split)", () => {
    const s = base();
    applyOps(s, [socks({ qty: 5 }), { t: "updateItem", id: "i1", patch: { wornQty: 3 } }]);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 4 } }]);
    expect(s.items[0].wornQty).toBe(3); // still a partial split at qty ≥ 2
    // qty 1 → the split is meaningless, so drop it and let base stand (not "1 worn · 0 base")
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 1 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    // qty 0 likewise leaves no split
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 3 } }, { t: "updateItem", id: "i1", patch: { wornQty: 2 } }]);
    expect(s.items[0].wornQty).toBe(2);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 0 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
  });
  it("normalizeItem: a qty-1 item can't carry a split (reverts to base)", () => {
    const s = base();
    applyOps(s, [socks({ qty: 1, wornQty: 1 })]);
    expect(s.items[0].wornQty).toBeUndefined();
  });
  it("collapses an all-worn split to the plain Worn class (no '0 base' remainder)", () => {
    const s = base();
    applyOps(s, [socks({ qty: 3 }), { t: "updateItem", id: "i1", patch: { wornQty: 2 } }]); // 2 worn · 1 base
    expect(s.items[0].wornQty).toBe(2);
    // drop to qty 2 → every copy is now worn: becomes the Worn class, split cleared
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 2 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    expect(s.items[0].classification).toBe("worn");
  });

  it("an explicit worn/consumable classification clears the split, even in the same patch", () => {
    const s = base();
    applyOps(s, [socks(), { t: "updateItem", id: "i1", patch: { wornQty: 1 } }]);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { classification: "worn" } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { classification: "consumable", wornQty: 2 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
  });

  it("a wornQty-only patch on an already worn/consumable item is dropped (no stale split, no class flip)", () => {
    const s = base();
    applyOps(s, [socks({ classification: "worn" }), { t: "updateItem", id: "i1", patch: { wornQty: 2 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    expect(s.items[0].classification).toBe("worn");
    // a later revert to base must not resurrect a split the user never set
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { classification: null } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    // wornQty ≥ qty on a consumable must NOT hit the all-worn collapse and flip the class
    s.items = [];
    applyOps(s, [socks({ classification: "consumable" }), { t: "updateItem", id: "i1", patch: { wornQty: 3 } }]);
    expect(s.items[0].wornQty).toBeUndefined();
    expect(s.items[0].classification).toBe("consumable");
  });

  it("normalizes on addItem: over-count → Worn, partial kept, drops junk & worn/consumable carriers", () => {
    const s = base();
    applyOps(s, [socks({ wornQty: 5 })]); // qty 3 default; every copy worn (over-count)
    expect(s.items[0].wornQty).toBeUndefined(); // → plain Worn class, not "3 worn · 0 base"
    expect(s.items[0].classification).toBe("worn");
    s.items = [];
    applyOps(s, [socks({ wornQty: 1 })]); // a genuine partial split survives
    expect(s.items[0].wornQty).toBe(1);
    expect(s.items[0].classification).toBeNull();
    s.items = [];
    applyOps(s, [socks({ wornQty: "2" })]);
    expect(s.items[0].wornQty).toBeUndefined(); // non-number dropped
    s.items = [];
    applyOps(s, [socks({ wornQty: 1, classification: "worn" })]);
    expect(s.items[0].wornQty).toBeUndefined();
    s.items = [];
    applyOps(s, [socks()]); // legacy shape: no wornQty
    expect(s.items[0].wornQty).toBeUndefined();
  });

  it("caps oversized item/folder id + folderId (single-row DoS guard)", () => {
    const s = base();
    const big = "z".repeat(500);
    applyOps(s, [
      { t: "addFolder", folder: { id: big, name: "F", defaultClassification: "base", sortOrder: 0 } as any },
      add({ id: big, folderId: big, name: "I" }),
    ]);
    const lastFolder = s.folders[s.folders.length - 1]!;
    const lastItem = s.items[s.items.length - 1]!;
    expect(lastFolder.id.length).toBe(128);
    expect(lastItem.id.length).toBe(128);
    expect(lastItem.folderId!.length).toBe(128); // still resolves to the (capped) folder, not nulled
    // a normal-length id is untouched
    s.items = [];
    applyOps(s, [add({ id: "i-ok", name: "J" })]);
    expect(s.items[0]!.id).toBe("i-ok");
  });

  it("rejects an unsafe folder colorKey (CSS-injection guard)", () => {
    const s = base();
    applyOps(s, [
      { t: "addFolder", folder: { id: "fc", name: "C", colorKey: "x,url(//evil.tld)", defaultClassification: "base", sortOrder: 0 } as any },
    ]);
    const fc = () => s.folders.find((x) => x.id === "fc")!;
    expect(fc().colorKey).toBe("other"); // unsafe key dropped to the neutral default
    applyOps(s, [{ t: "updateFolder", id: "fc", patch: { colorKey: "h240" } }]);
    expect(fc().colorKey).toBe("h240"); // valid key accepted
    applyOps(s, [{ t: "updateFolder", id: "fc", patch: { colorKey: "evil;}" } }]);
    expect(fc().colorKey).toBe("h240"); // unsafe patch ignored, prior value kept
  });

  it("drops a folder's legacy sortBy on add and on patch — folders are drag order only", () => {
    const s = base();
    applyOps(s, [
      { t: "addFolder", folder: { id: "fa", name: "A", defaultClassification: "base", sortBy: "name", sortOrder: 2 } as any },
    ]);
    expect("sortBy" in s.folders.find((f) => f.id === "fa")!).toBe(false);
    applyOps(s, [{ t: "updateFolder", id: "f1", patch: { sortBy: "heaviest" } as any }]);
    expect("sortBy" in s.folders.find((f) => f.id === "f1")!).toBe(false);
  });
});

describe("nesting (parentId)", () => {
  const parent = (id: string, over: Record<string, unknown> = {}): Op => add({ id, name: id, ...over });
  const childOf = (id: string, parentId: string, over: Record<string, unknown> = {}): Op =>
    add({ id, parentId, name: id, unitWeightMg: 100, ...over });

  it("addItem with a valid parent nests it (and inherits the parent's folder)", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent", { folderId: "f2" })]);
    const fly = s.items.find((i) => i.id === "fly")!;
    expect(fly.parentId).toBe("tent");
    expect(fly.folderId).toBe("f1"); // follows the parent's folder, not the op's f2
  });

  it("addItem with a dangling / self parent coerces to top-level", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("ghost", "nope"), add({ id: "self", parentId: "self", name: "x" })]);
    expect(s.items.find((i) => i.id === "ghost")!.parentId).toBeNull();
    expect(s.items.find((i) => i.id === "self")!.parentId).toBeNull();
  });

  it("moveItem reparents; nesting is one level (can't nest under a child, or nest a parent)", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent"), parent("pack", { sortOrder: 1 })]);
    // nest pack under tent
    applyOps(s, [{ t: "moveItem", id: "pack", folderId: "f1", parentId: "tent", sortOrder: 1 }]);
    expect(s.items.find((i) => i.id === "pack")!.parentId).toBe("tent");
    // can't nest under a CHILD (fly) — stays top-level (parentId cleared)
    applyOps(s, [parent("bag", { sortOrder: 2 }), { t: "moveItem", id: "bag", folderId: "f1", parentId: "fly", sortOrder: 0 }]);
    expect(s.items.find((i) => i.id === "bag")!.parentId).toBeNull();
    // tent HAS children, so it can't itself be nested under pack — stays top-level
    applyOps(s, [{ t: "moveItem", id: "tent", folderId: "f1", parentId: "pack", sortOrder: 0 }]);
    expect(s.items.find((i) => i.id === "tent")!.parentId).toBeNull();
  });

  it("moving a parent to another folder takes its nested children along", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent"), childOf("inner", "tent")]);
    applyOps(s, [{ t: "moveItem", id: "tent", folderId: "f2", sortOrder: 0 }]);
    expect(s.items.find((i) => i.id === "tent")!.folderId).toBe("f2");
    expect(s.items.find((i) => i.id === "fly")!.folderId).toBe("f2");
    expect(s.items.find((i) => i.id === "inner")!.folderId).toBe("f2");
    expect(s.items.find((i) => i.id === "fly")!.parentId).toBe("tent"); // still nested
    // dragging the parent out to Unfiled carries the children too
    applyOps(s, [{ t: "moveItem", id: "tent", folderId: null, sortOrder: 0 }]);
    expect(s.items.find((i) => i.id === "fly")!.folderId).toBeNull();
    expect(s.items.find((i) => i.id === "inner")!.folderId).toBeNull();
  });

  it("updateItem ignores a folderId patch — moveItem is the sole folder-changing op", () => {
    const s = base();
    applyOps(s, [
      parent("tent"),
      childOf("fly", "tent"),
      { t: "updateItem", id: "tent", patch: { folderId: "nonexistent" } as any },
      { t: "updateItem", id: "fly", patch: { folderId: null } as any },
    ]);
    expect(s.items.find((i) => i.id === "tent")!.folderId).toBe("f1");
    expect(s.items.find((i) => i.id === "fly")!.folderId).toBe("f1");
  });

  it("moveItem with no parentId is a plain reorder — nesting is left unchanged", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent")]);
    applyOps(s, [{ t: "moveItem", id: "fly", folderId: "f1", sortOrder: 5 }]);
    const fly = s.items.find((i) => i.id === "fly")!;
    expect(fly.parentId).toBe("tent"); // still nested
    expect(fly.sortOrder).toBe(5);
  });

  it("removeItem cascades to the item's nested children", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent"), childOf("inner", "tent"), parent("pack", { sortOrder: 1 })]);
    applyOps(s, [{ t: "removeItem", id: "tent" }]);
    expect(s.items.map((i) => i.id)).toEqual(["pack"]); // tent + both children gone
  });

  it("removeFolder takes nested children with it (they carry the parent's folderId)", () => {
    const s = base();
    applyOps(s, [parent("tent"), childOf("fly", "tent")]);
    applyOps(s, [{ t: "removeFolder", id: "f1" }]);
    expect(s.items).toEqual([]);
  });

  it("normalizeItem clamps parentId to a string or null", () => {
    expect(normalizeItem({ id: "a", parentId: "p" } as unknown as Item).parentId).toBe("p");
    expect(normalizeItem({ id: "a" } as unknown as Item).parentId).toBeNull();
    expect(normalizeItem({ id: "a", parentId: 42 } as unknown as Item).parentId).toBeNull();
  });

  it("normalizeItem collapses empty-string folderId/parentId to null", () => {
    // "" is a truthy-looking non-id: it would dodge the dangling-ref heals (both
    // gated on `folderId && …`) AND the strict `=== null` ungrouped predicate,
    // leaving an item rendered in no folder yet counted in totals. Must be null.
    const item = normalizeItem({ id: "a", folderId: "", parentId: "" } as unknown as Item);
    expect(item.folderId).toBeNull();
    expect(item.parentId).toBeNull();
  });
});

describe("kcal", () => {
  // a food row
  const bars = (over: Partial<Item> = {}) => withItem({ name: "Bars", unitWeightMg: 1000, classification: "consumable", ...over });

  it("stores a whole, positive value", () => {
    const s = bars();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { kcal: 250.6 } }]);
    expect(s.items[0]!.kcal).toBe(251);
  });

  it("treats 0 and negatives as ABSENT, not as a stored zero", () => {
    // absent reads as "not filled in"; a stored 0 would read as the claim "this
    // food has no calories"
    const s = bars({ kcal: 250 } as Partial<Item>);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { kcal: 0 } }]);
    expect(s.items[0]!.kcal).toBeUndefined();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { kcal: -5 } }]);
    expect(s.items[0]!.kcal).toBeUndefined();
  });

  it("clears on an explicit null", () => {
    const s = bars({ kcal: 250 } as Partial<Item>);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { kcal: null } }]);
    expect(s.items[0]!.kcal).toBeUndefined();
  });

  it("ignores a non-numeric value rather than corrupting the field", () => {
    const s = bars({ kcal: 250 } as Partial<Item>);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { kcal: "lots" } as never }]);
    expect(s.items[0]!.kcal).toBe(250);
  });

  it("survives normalizeItem (addItem + the JSON import path)", () => {
    expect(normalizeItem({ id: "a", kcal: 250 } as unknown as Item).kcal).toBe(250);
    expect(normalizeItem({ id: "a", kcal: 0 } as unknown as Item).kcal).toBeUndefined();
    expect(normalizeItem({ id: "a" } as unknown as Item).kcal).toBeUndefined();
  });
});

describe("entryUnit", () => {
  const stakes = (over: Partial<Item> = {}) => withItem({ name: "Stakes", unitWeightMg: 1000, ...over });

  it("accepts a real unit", () => {
    const s = stakes();
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { entryUnit: "oz" } }]);
    expect(s.items[0]!.entryUnit).toBe("oz");
  });

  it("rejects anything that isn't a unit — it renders as a label", () => {
    const s = stakes({ entryUnit: "oz" } as Partial<Item>);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { entryUnit: "<script>" } as never }]);
    expect(s.items[0]!.entryUnit).toBe("oz");
  });

  it("clears on an explicit null, dropping the row back to the list's unit", () => {
    const s = stakes({ entryUnit: "oz" } as Partial<Item>);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { entryUnit: null } }]);
    expect(s.items[0]!.entryUnit).toBeUndefined();
  });

  it("survives normalizeItem", () => {
    expect(normalizeItem({ id: "a", entryUnit: "lb" } as unknown as Item).entryUnit).toBe("lb");
    expect(normalizeItem({ id: "a", entryUnit: "stone" } as unknown as Item).entryUnit).toBeUndefined();
  });
});

describe("trip dates", () => {
  const set = (patch: Record<string, string>) => {
    const s = base();
    applyOps(s, [{ t: "setMeta", patch } as Op]);
    return s;
  };

  it("stores a calendar date", () => {
    expect(set({ startDate: "2026-08-04" }).startDate).toBe("2026-08-04");
  });

  it("clears on an empty string", () => {
    const s = base();
    applyOps(s, [{ t: "setMeta", patch: { startDate: "2026-08-04" } } as Op]);
    applyOps(s, [{ t: "setMeta", patch: { startDate: "" } } as Op]);
    expect(s.startDate).toBeUndefined();
  });

  it("rejects a date that doesn't exist", () => {
    // the shape regex alone would accept this; Date would then roll it into March
    // and the trip would silently move
    expect(set({ startDate: "2026-02-31" }).startDate).toBeUndefined();
    expect(set({ startDate: "2026-13-01" }).startDate).toBeUndefined();
  });

  it("rejects anything that isn't YYYY-MM-DD", () => {
    expect(set({ startDate: "4 Aug 2026" }).startDate).toBeUndefined();
    expect(set({ startDate: "2026-8-4" }).startDate).toBeUndefined();
    expect(set({ startDate: "2026-08-04T10:00:00Z" }).startDate).toBeUndefined();
    // a half-typed value must not persist and read as real downstream
    expect(set({ startDate: "2026-0" }).startDate).toBeUndefined();
  });

  it("keeps a leap day in a leap year and drops it otherwise", () => {
    expect(set({ startDate: "2028-02-29" }).startDate).toBe("2028-02-29");
    expect(set({ startDate: "2026-02-29" }).startDate).toBeUndefined();
  });

  // The rule is exported because a date reaches storage three ways — a setMeta op, a
  // draft's first save through createList, and a JSON backup restore. They were
  // separate copies; a drift between them would mean a date that saves on one path
  // and vanishes on another, which is the worst version of this bug to debug.
  describe("normalizeCalendarDate (the one rule all three paths use)", () => {
    it("returns the date when it is real", () => {
      expect(normalizeCalendarDate("2026-08-04")).toBe("2026-08-04");
      expect(normalizeCalendarDate("2028-02-29")).toBe("2028-02-29");
    });

    it("returns undefined for everything else", () => {
      expect(normalizeCalendarDate("2026-02-31")).toBeUndefined();
      expect(normalizeCalendarDate("2026-8-4")).toBeUndefined();
      expect(normalizeCalendarDate("")).toBeUndefined();
      expect(normalizeCalendarDate(undefined)).toBeUndefined();
      expect(normalizeCalendarDate(null)).toBeUndefined();
      expect(normalizeCalendarDate(20260804)).toBeUndefined();
      expect(normalizeCalendarDate({ startDate: "2026-08-04" })).toBeUndefined();
    });

    it("agrees with the reducer, which is the whole point of sharing it", () => {
      for (const v of ["2026-08-04", "2026-02-31", "2026-8-4", "2028-02-29", "nope"]) {
        expect(set({ startDate: v }).startDate).toBe(normalizeCalendarDate(v));
      }
    });
  });
});

// The tidy pass itself is covered in tidyText.test.ts. What matters here is that
// EVERY human-typed field routes through it — the reducer is the single choke point,
// and a field that skips it stores a different string from the one beside it.
describe("text tidying reaches every human field", () => {
  const CURLY = String.fromCharCode(0x2019);

  it("tidies a list title through setMeta", () => {
    const s = base();
    applyOps(s, [{ t: "setMeta", patch: { title: "  Ryan's   Timberline " } } as Op]);
    expect(s.title).toBe(`Ryan${CURLY}s Timberline`);
  });

  it("gives the LIST description the apostrophes but keeps its paragraphs", () => {
    const s = base();
    applyOps(s, [
      { t: "setMeta", patch: { description: "First para.\n\nSecond para, Ryan's notes." } } as Op,
    ]);
    // curled like the title above it…
    expect(s.description).toBe(`First para.\n\nSecond para, Ryan${CURLY}s notes.`);
    // …but the break survives, so a JSON backup still round-trips its structure
    expect(s.description!.split("\n").length).toBe(3);
  });

  it("an ITEM description IS a one-line input, so it does tidy", () => {
    const s = base();
    applyOps(s, [
      { t: "addItem", item: item({ description: "  Ryan's  spare \n line " }) } as Op,
    ]);
    expect(s.items[0]!.description).toBe(`Ryan${CURLY}s spare line`);
  });

  it("tidies every text field on an added item", () => {
    const s = base();
    applyOps(s, [
      {
        t: "addItem",
        item: item({
          name: "  Ryan's  tent ",
          brand: "Arc'teryx",
          variant: "Men's Regular",
          commonName: " tent ",
          description: "Ryan's  spare",
        }),
      } as Op,
    ]);
    const it0 = s.items[0]!;
    expect(it0.name).toBe(`Ryan${CURLY}s tent`);
    expect(it0.brand).toBe(`Arc${CURLY}teryx`);
    expect(it0.variant).toBe(`Men${CURLY}s Regular`);
    expect(it0.commonName).toBe("tent");
    expect(it0.description).toBe(`Ryan${CURLY}s spare`);
  });

  it("tidies the same fields on updateItem", () => {
    const s = base();
    applyOps(s, [
      { t: "addItem", item: item() } as Op,
      {
        t: "updateItem",
        id: "i1",
        patch: { name: " Ryan's  tent ", brand: "Arc'teryx", commonName: "  tent  ", description: " a  b " },
      } as Op,
    ]);
    const it0 = s.items[0]!;
    expect(it0.name).toBe(`Ryan${CURLY}s tent`);
    expect(it0.brand).toBe(`Arc${CURLY}teryx`);
    expect(it0.commonName).toBe("tent");
    expect(it0.description).toBe("a b");
  });

  it("tidies folder names on add and update", () => {
    const s = base();
    applyOps(s, [
      { t: "addFolder", folder: { id: "f9", name: "  Ryan's   kit ", defaultClassification: "base", sortOrder: 9 } } as Op,
      { t: "updateFolder", id: "f1", patch: { name: "Men's  layers" } } as Op,
    ]);
    expect(s.folders.find((f) => f.id === "f9")!.name).toBe(`Ryan${CURLY}s kit`);
    expect(s.folders.find((f) => f.id === "f1")!.name).toBe(`Men${CURLY}s layers`);
  });

  it("does NOT touch a URL — an apostrophe in a path is part of the address", () => {
    const s = base();
    applyOps(s, [
      { t: "addItem", item: item({ productUrl: "https://example.com/men's-jacket" }) } as Op,
    ]);
    expect(s.items[0]!.productUrl).toBe("https://example.com/men's-jacket");
  });

  it("does NOT touch a foot or inch mark anywhere it runs", () => {
    const s = base();
    applyOps(s, [
      { t: "setMeta", patch: { title: `8' x 10" tarp trip` } } as Op,
      { t: "addItem", item: item({ name: `Guyline 6'`, description: `2" stakes` }) } as Op,
    ]);
    expect(s.title).toBe(`8' x 10" tarp trip`);
    expect(s.items[0]!.name).toBe(`Guyline 6'`);
    expect(s.items[0]!.description).toBe(`2" stakes`);
  });

  it("treats a whitespace-only value as blank", () => {
    const s = base();
    applyOps(s, [
      { t: "addItem", item: item({ brand: "   ", commonName: "  " }) } as Op,
      { t: "addFolder", folder: { id: "f9", name: "   ", defaultClassification: "base", sortOrder: 9 } } as Op,
    ]);
    expect(s.items[0]!.brand).toBeUndefined();
    expect(s.items[0]!.commonName).toBeUndefined();
    expect(s.folders.find((f) => f.id === "f9")!.name).toBe("Folder");
  });

  it("clamps before tidying, so a cut that lands mid-space leaves no trailing space", () => {
    const s = base();
    // 199 chars, then a space, then more — the 200-char cut falls on the space
    const long = `${"a".repeat(199)} tail`;
    applyOps(s, [{ t: "setMeta", patch: { title: long } } as Op]);
    expect(s.title).toBe("a".repeat(199));
    expect(s.title.length).toBeLessThanOrEqual(200);
  });
});

// The backfill. Text written before the tidy existed has to come out right on READ,
// or a list made last year renders half-and-half the moment one field is retyped.
describe("tidyStoredList — bringing already-stored text up to date", () => {
  const CURLY = String.fromCharCode(0x2019);
  const stale = () => ({
    title: "  Ryan's   Timberline ",
    trailLabel: "  Ryan's  loop ",
    displayUnit: "g" as const,
    version: 3,
    folders: [
      { id: "f1", name: "Men's  layers", defaultClassification: "base" as const, sortOrder: 0 },
      { id: "f2", name: "   ", defaultClassification: "base" as const, sortOrder: 1 },
    ],
    items: [
      {
        id: "i1", folderId: "f1", name: "  Ryan's  tent ", brand: "Arc'teryx",
        variant: "Men's  Regular", commonName: " tent ", description: "Ryan's  spare",
        productUrl: "https://example.com/men's-jacket",
        unitWeightMg: 1, qty: 1, classification: null, sortOrder: 0,
      } as unknown as Item,
      {
        id: "i2", folderId: null, name: "Guyline 6'", description: `2" stakes`,
        unitWeightMg: 1, qty: 1, classification: null, sortOrder: 1,
      } as unknown as Item,
    ],
  });

  it("tidies every text field a stale list can hold", () => {
    const s = tidyStoredList(stale());
    expect(s.title).toBe(`Ryan${CURLY}s Timberline`);
    expect(s.trailLabel).toBe(`Ryan${CURLY}s loop`);
    expect(s.folders[0]!.name).toBe(`Men${CURLY}s layers`);
    expect(s.folders[1]!.name).toBe("Folder"); // blank falls back, as on write
    expect(s.items[0]!.name).toBe(`Ryan${CURLY}s tent`);
    expect(s.items[0]!.brand).toBe(`Arc${CURLY}teryx`);
    expect(s.items[0]!.variant).toBe(`Men${CURLY}s Regular`);
    expect(s.items[0]!.commonName).toBe("tent");
    expect(s.items[0]!.description).toBe(`Ryan${CURLY}s spare`);
  });

  it("leaves URLs and measurements alone, exactly as the write path does", () => {
    const s = tidyStoredList(stale());
    expect(s.items[0]!.productUrl).toBe("https://example.com/men's-jacket");
    expect(s.items[1]!.name).toBe("Guyline 6'");
    expect(s.items[1]!.description).toBe(`2" stakes`);
  });

  it("is idempotent, so running it on every read can't drift", () => {
    const once = tidyStoredList(stale());
    const twice = tidyStoredList(structuredClone(once));
    expect(twice).toEqual(once);
  });

  it("agrees field-for-field with what the write path would have stored", () => {
    // the two must not diverge: a value read back must equal the value a retype
    // produces, or the backfill would fight the editor forever
    const backfilled = tidyStoredList(stale());
    const written = base();
    applyOps(written, [
      { t: "setMeta", patch: { title: "  Ryan's   Timberline " } } as Op,
      { t: "updateFolder", id: "f1", patch: { name: "Men's  layers" } } as Op,
    ]);
    expect(backfilled.title).toBe(written.title);
    expect(backfilled.folders[0]!.name).toBe(written.folders.find((f) => f.id === "f1")!.name);
  });

  it("produces no phantom history entry — both sides of the diff move together", () => {
    // rowToState tidies BEFORE ops apply, so the pre-op state the summary compares
    // against is already tidied and a punctuation-only backfill reads as no change
    const before = tidyStoredList(stale());
    const after = tidyStoredList(stale());
    applyOps(after as unknown as ListState, [
      { t: "updateItem", id: "i1", patch: { qty: 2 } } as Op,
    ]);
    expect(after.items[0]!.name).toBe(before.items[0]!.name); // the rename that never was
    expect(after.title).toBe(before.title);
  });
});

describe("normalizeItem — a quantity of zero is a quantity", () => {
  const item = (qty: unknown): Item =>
    ({ id: "i", name: "Spare batteries", unitWeightMg: 23_000, qty }) as unknown as Item;

  it("keeps a stored 0 instead of defaulting it to 1", () => {
    // cleanItemPatch accepts 0 (Math.max(0, …)), so a zero is a state the write path
    // stores; `Number(raw.qty) || 1` could not express it, and a JSON backup came
    // back one unit heavier than the file it was restored from
    expect(normalizeItem(item(0)).qty).toBe(0);
  });

  it("still defaults when the field is absent or unusable", () => {
    expect(normalizeItem(item(undefined)).qty).toBe(1);
    expect(normalizeItem(item(null)).qty).toBe(1);
    expect(normalizeItem(item("")).qty).toBe(1);
    expect(normalizeItem(item(Number.NaN)).qty).toBe(1);
    expect(normalizeItem(item("3")).qty).toBe(3);
  });
});

describe("water is a volume, never a count", () => {
  const water = (over: Record<string, unknown> = {}) => ({ name: "Water", unitWeightMg: 1_000_000, classification: "consumable", ...over });

  it("folds a count into the volume as a row arrives, weighing what it did", () => {
    const [it] = withItem(water({ qty: 3 })).items;
    expect(it).toMatchObject({ qty: 1, unitWeightMg: 3_000_000 });
    expect(normalizeItem(item(water({ qty: 2, unitWeightMg: 750_000 })))).toMatchObject({ qty: 1, unitWeightMg: 1_500_000 });
  });

  it("folds a count set on water, and a row renamed to water", () => {
    const s = withItem(water());
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { qty: 3 } }]);
    expect(s.items[0]).toMatchObject({ qty: 1, unitWeightMg: 3_000_000 });

    const bottles = withItem({ name: "Bottle", qty: 2, unitWeightMg: 500_000 });
    applyOps(bottles, [{ t: "updateItem", id: "i1", patch: { name: "Water" } }]);
    expect(bottles.items[0]).toMatchObject({ qty: 1, unitWeightMg: 1_000_000 });
  });

  it("leaves every other row's count, and water's zero, alone", () => {
    expect(withItem({ name: "Water filter", qty: 2, unitWeightMg: 85_000 }).items[0]).toMatchObject({ qty: 2, unitWeightMg: 85_000 });
    expect(withItem(water({ qty: 0 })).items[0]).toMatchObject({ qty: 0, unitWeightMg: 1_000_000 });
  });

  it("clamps a fold past one item's cap rather than storing it", () => {
    const [it] = withItem(water({ qty: 9999, unitWeightMg: 900_000_000 })).items;
    expect(it!.qty).toBe(1);
    expect(it!.unitWeightMg).toBe(clampUnitWeightMg(Number.MAX_SAFE_INTEGER));
  });
});

describe("setMeta trailUrl", () => {
  const set = (s: ListState, trailUrl: string) => applyOps(s, [{ t: "setMeta", patch: { trailUrl } } as Op]);

  it("stores a bare web address as https", () => {
    const s = base();
    set(s, "alltrails.com/trail/us/california/rae-lakes-loop");
    expect(s.trailUrl).toBe("https://alltrails.com/trail/us/california/rae-lakes-loop");
  });

  it("keeps the link it has when handed something that isn't one, and clears on empty", () => {
    const s = base();
    set(s, "https://example.com/route");
    set(s, "javascript:alert(1)");
    set(s, "rae lakes");
    expect(s.trailUrl).toBe("https://example.com/route");
    set(s, "  ");
    expect("trailUrl" in s).toBe(false);
  });
});

describe("productUrl — scheme-checked like every other stored link", () => {
  const withUrl = (productUrl: string) =>
    normalizeItem({ id: "i", name: "Tent", unitWeightMg: 1, qty: 1, productUrl } as unknown as Item);

  it("keeps an http(s) link", () => {
    expect(withUrl("https://example.com/tent").productUrl).toBe("https://example.com/tent");
  });

  it("drops a scheme that isn't a web address", () => {
    expect(withUrl("javascript:alert(1)").productUrl).toBeUndefined();
    expect(withUrl("data:text/html,<script>").productUrl).toBeUndefined();
    expect(withUrl("file:///etc/passwd").productUrl).toBeUndefined();
    expect(withUrl("not a url").productUrl).toBeUndefined();
  });

  it("clears the field through an op, and refuses a hostile one", () => {
    const s = base();
    applyOps(s, [add({ unitWeightMg: 1, productUrl: "https://ok.test/x" })]);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { productUrl: "javascript:alert(1)" } }] as unknown as Op[]);
    expect(s.items[0]!.productUrl).toBeUndefined();
  });
});

describe("what a wire can carry that no editor sends", () => {
  it("changes nothing for a patch that is no object, where it used to throw", () => {
    const s = withItem();
    applyOps(s, [{ t: "addDay", day: { id: "d1", sortOrder: 0 } }, { t: "addWaypoint", waypoint: { id: "w1", kind: "water", alongM: 10 } }, { t: "addRoute", route: { id: "r1" } }] as unknown as Op[]);
    const before = structuredClone(s);
    for (const t of ["updateItem", "updateFolder", "updateDay", "updateWaypoint", "updatePerson", "updateRoute"]) {
      for (const patch of ["a string", 5, true, null]) {
        const id = { updateItem: "i1", updateFolder: s.folders[0]!.id, updateDay: "d1", updateWaypoint: "w1", updatePerson: "p1", updateRoute: "r1" }[t];
        expect(() => applyOps(s, [{ t, id, patch }] as unknown as Op[])).not.toThrow();
      }
    }
    expect(s).toEqual(before);
  });

  // JSON reads 1e999 as Infinity and writes it back as null
  it("keeps a row's place a finite number", () => {
    const s = withItem({ sortOrder: Infinity });
    expect(s.items[0]!.sortOrder).toBe(0);
    applyOps(s, [{ t: "moveItem", id: "i1", folderId: null, sortOrder: Infinity }]);
    expect(s.items[0]!.sortOrder).toBe(0);
    applyOps(s, [{ t: "moveItem", id: "i1", folderId: null, sortOrder: 4 }]);
    expect(s.items[0]!.sortOrder).toBe(4);
  });

  it("holds a row's price to the ceiling a piece of My Gear has", () => {
    const s = withItem({ priceCents: 1e300, currency: "USD" });
    expect(s.items[0]!.priceCents).toBe(100_000_000);
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { priceCents: 5e12, currency: "USD" } }]);
    expect(s.items[0]!.priceCents).toBe(100_000_000);
  });
});

describe("isOpObject", () => {
  it("passes an op and rejects everything the reducer already ignores", () => {
    expect(isOpObject({ t: "addItem" })).toBe(true);
    for (const bad of [null, undefined, 0, "", "addItem", []]) expect(isOpObject(bad)).toBe(false);
  });

  it("applyOps still ignores a malformed entry without touching the valid ones", () => {
    const s = base();
    const ops = [null, add({ unitWeightMg: 1 }), 7] as unknown as Op[];
    expect(() => applyOps(s, ops)).not.toThrow();
    expect(s.items.map((i) => i.name)).toEqual(["Tent"]);
  });
});

// A row reaches storage whole (an add, a create, an import, a restore) or by patch (an
// update). The two used to be two lists of rules, and five fields had drifted between
// them. Each case here is one of those, held to the single rule both paths now read.
describe("one rule for a whole row and for a patch", () => {
  /** As a save stores it: JSON drops a key holding undefined. */
  const stored = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  const patched = (s: ListState, patch: Record<string, unknown>) => {
    applyOps(s, [{ t: "updateItem", id: "i1", patch }] as Op[]);
    return stored(s.items[0]!);
  };

  it("a folder renamed to nothing keeps the name it had", () => {
    const s = base();
    applyOps(s, [{ t: "updateFolder", id: "f1", patch: { name: "  ⠀ ", colorKey: "sleep" } }]);
    // the name stands, as a person's does; the colour in the same patch still lands
    expect(s.folders[0]).toMatchObject({ name: "Pack", colorKey: "sleep" });
    // a folder that ARRIVES nameless still takes the placeholder
    applyOps(s, [{ t: "addFolder", folder: folder({ id: "f9", name: " " }) }]);
    expect(s.folders.find((f) => f.id === "f9")!.name).toBe("Folder");
  });

  it("a note cleared by patch is absent, as a blank one on a whole row is", () => {
    const row = patched(withItem({ description: "spare stakes" }), { description: "  " });
    expect(row).not.toHaveProperty("description");
    expect(row).toEqual(stored(normalizeItem(item({ description: "  " }))));
  });

  it("stores the two 'renamed' flags only when set", () => {
    const s = withItem({ nameOverridden: true, commonNameOverridden: true });
    const row = patched(s, { nameOverridden: false, commonNameOverridden: false });
    expect(row).not.toHaveProperty("nameOverridden");
    expect(row).not.toHaveProperty("commonNameOverridden");
    expect(patched(s, { nameOverridden: true })).toMatchObject({ nameOverridden: true });
  });

  it("keeps a currency only beside an amount, on a whole row as by patch", () => {
    expect(stored(normalizeItem(item({ currency: "EUR" })))).not.toHaveProperty("currency");
    // free is a price, so its currency stays
    expect(normalizeItem(item({ priceCents: 0, currency: "EUR" }))).toMatchObject({ priceCents: 0, currency: "EUR" });
    expect(patched(withItem(), { currency: "EUR" })).not.toHaveProperty("currency");
  });

  it("keeps the catalog's weight at link time only beside a link", () => {
    expect(stored(normalizeItem(item({ catalogWeightMgAtLink: 688_000 })))).not.toHaveProperty("catalogWeightMgAtLink");
    // an id the database can't hold is no link, so its weight goes with it
    expect(stored(normalizeItem(item({ catalogItemId: 0, catalogWeightMgAtLink: 688_000 })))).not.toHaveProperty("catalogWeightMgAtLink");
    expect(patched(withItem(), { catalogWeightMgAtLink: 688_000 })).not.toHaveProperty("catalogWeightMgAtLink");
    // beside a link it lands, whichever path brings it
    expect(normalizeItem(item({ catalogItemId: 7, catalogWeightMgAtLink: 688_000 })).catalogWeightMgAtLink).toBe(688_000);
    expect(patched(withItem({ catalogItemId: 7 }), { catalogWeightMgAtLink: 688_000 }).catalogWeightMgAtLink).toBe(688_000);
  });

  // The general form of the cases above: the same value, in a field's own JSON type,
  // stores the same row whether it arrives on a whole row or in a patch.
  it("stores the same row for the same value by either path", () => {
    const values: Record<string, unknown[]> = {
      name: [" a  b ", "it's", ""],
      brand: ["", "  ", " Zpacks "],
      variant: ["", "Men's  L"],
      commonName: ["", " tent "],
      description: ["", "  ", " spare  stakes "],
      commonNameOverridden: [true, false],
      nameOverridden: [true, false],
      unitWeightMg: [12.5, -1, 1e13],
      weightOverridden: [true, false],
      entryUnit: ["oz"],
      qty: [0, 2.6, 1e9],
      classification: ["worn", "consumable", null],
      kcal: [0, -1, 12.4, 1e9],
      productUrl: ["", "javascript:alert(1)", " https://example.com/x "],
      priceCents: [0, 66_900.4, -5],
      packed: [true, false],
      needsCooking: [true, false],
      sortOrder: [3.5, -2],
    };
    for (const [field, tries] of Object.entries(values)) {
      for (const value of tries) {
        const whole = stored(normalizeItem(item({ [field]: value })));
        expect(patched(withItem(), { [field]: value }), `${field}: ${JSON.stringify(value)}`).toEqual(whole);
      }
    }
  });

  // The rule the backfill was written to: a value read back equals the value a write
  // stored, so a save's answer never differs from the list on screen.
  it("reads back exactly what the ops stored", () => {
    const s = withItem({ description: "note", nameOverridden: true, catalogItemId: 7, catalogWeightMgAtLink: 500 });
    applyOps(s, [
      { t: "updateFolder", id: "f1", patch: { name: "" } },
      { t: "updateItem", id: "i1", patch: { description: "", nameOverridden: false, catalogItemId: null } },
    ]);
    expect(stored(tidyStoredList(structuredClone(s)))).toEqual(stored(s));
  });

  // Rows written before the rules agreed. Nothing rewrites them in place: a read tidies
  // the text, and the rest goes the next time the row is written.
  describe("a row stored under the old rules", () => {
    const legacy = (): ListState => {
      const s = base();
      s.items.push(item({ description: "", nameOverridden: false, commonNameOverridden: false, currency: "EUR", catalogWeightMgAtLink: 688_000 }));
      return s;
    };

    it("reads with its blank note gone and nothing else touched", () => {
      const row = stored(tidyStoredList(legacy()).items[0]!);
      expect(row).not.toHaveProperty("description");
      expect(row).toMatchObject({ nameOverridden: false, commonNameOverridden: false, currency: "EUR", catalogWeightMgAtLink: 688_000 });
    });

    it("sheds the stray currency and link weight on the next edit to the row", () => {
      const row = patched(legacy(), { qty: 2 });
      expect(row).not.toHaveProperty("currency");
      expect(row).not.toHaveProperty("catalogWeightMgAtLink");
    });

    it("comes out of a whole-row rewrite in today's form", () => {
      const row = stored(normalizeItem(legacy().items[0]!));
      for (const key of ["description", "nameOverridden", "commonNameOverridden", "currency", "catalogWeightMgAtLink"]) expect(row).not.toHaveProperty(key);
    });
  });
});
