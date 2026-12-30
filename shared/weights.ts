// Weight math — the single source of truth for unit conversion and totals.
// All weights are stored as INTEGER MILLIGRAMS to avoid float drift across
// many items and oz<->g conversions. Display unit is presentation only.

import type {
  Classification,
  Folder,
  Item,
  ListData,
  Totals,
  Unit,
} from "./types";
import { counted, NUM_LOCALE } from "./tidyText";
import { parseNumberToken, TYPED_NUMBER, type NumberRule } from "./typedNumber";

/** Milligrams per one display unit. */
export const MG_PER_UNIT: Record<Unit, number> = {
  g: 1_000,
  kg: 1_000_000,
  oz: 28_349.523125,
  lb: 453_592.37,
};

/** A display value in `unit` -> integer milligrams. */
export function toMg(value: number, unit: Unit): number {
  return Math.round(value * MG_PER_UNIT[unit]);
}

/** Integer milligrams -> a (lossy) display value in `unit`. */
export function fromMg(mg: number, unit: Unit): number {
  return mg / MG_PER_UNIT[unit];
}

/** Every accepted unit word (incl. plurals / full names) → canonical Unit. The single
 *  source of truth for unit vocabulary, shared by free-text weight parsing and the
 *  CSV / LighterPack importer so both recognize the same words. */
export const UNIT_ALIASES: Record<string, Unit> = {
  g: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  kgs: "kg",
  kilogram: "kg",
  kilograms: "kg",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  lb: "lb",
  lbs: "lb",
  pound: "lb",
  pounds: "lb",
};

// A number cell from a file: the figure it opens with.
const LEADING_NUMBER = new RegExp(String.raw`^\s*([-+]?${TYPED_NUMBER})`);

/**
 * A number cell from a file, read by the rule a typed number is read by everywhere
 * (shared/typedNumber): "1,5" is one and a half, "1,360" is thirteen hundred and sixty.
 * The leading figure only, so a cell that trails a unit ("538 g") still gives its
 * number; NaN when the cell doesn't start with one.
 */
export function parseDecimal(raw: string, rule?: NumberRule): number {
  const figure = LEADING_NUMBER.exec(raw);
  return figure ? parseNumberToken(figure[1]!, rule) : Number.NaN;
}

// The input scanner both parsers below share: a typed number (space-grouped thousands
// included, so "12 000 g" is one figure), optionally followed by a unit word. One
// definition so parseWeightInput and entryUnitFromInput can never disagree about what
// counts as a token; a fresh regex per call because /g carries lastIndex state.
const weightScan = () => new RegExp(String.raw`(-?${TYPED_NUMBER})\s*([a-z]+)?`, "g");

/** One number the scanner found, and the unit it named (null = named none). */
interface WeightGroup {
  value: number;
  unit: Unit | null;
}

/**
 * The numbers in `text` that are actually PART OF THE MEASUREMENT.
 *
 * Summing every number the scanner finds is what makes "2 lb 3 oz" work, and it is
 * also what made a pasted spec line come out at double: "32.5 oz (921 g)" is one
 * weight written twice, and adding the two gave 1,842 g. Three rules separate a
 * compound weight from a sentence that happens to contain digits:
 *
 *  1. WITH MORE THAN ONE NUMBER PRESENT, A NUMBER THAT NAMES NO UNIT ISN'T ONE.
 *     "size 2 / 400 g" is a 400 g item in size 2, not 402 g; "5 g/m2" is 5 g, not 7.
 *     A lone bare number still takes `defaultUnit` — typing "820" on a gram list is
 *     the overwhelmingly common case and stays exactly as it was.
 *  2. ONLY GROUPS SEPARATED BY WHITESPACE ARE ADDED TOGETHER.
 *     "2 lb 3 oz" is one weight in two units; "32.5 oz (921 g)" and "1.5 kg / 3.3 lb"
 *     put a bracket or a slash between them, which is how a person writes the SAME
 *     weight twice rather than a sum. Anything but space between two figures ends
 *     the run, so the first one wins.
 *  3. CLOSED UP, THE UNITS MUST DESCEND.
 *     "2lb3oz" and "1kg500g" are the same compound written without spaces, so an
 *     EMPTY gap has to stay summable. But "921g32.5oz" is the doubling case in that
 *     same spelling, and rule 2 can't see the difference — both have nothing between
 *     them. A real compound always steps DOWN a unit (pounds then ounces, kilos then
 *     grams); the same weight written twice goes any direction and often repeats a
 *     unit. So a closed-up pair is added only when its units strictly descend.
 *
 * Returns the accepted groups in order — empty when nothing parsed. Shared by both
 * parsers below so "how much" and "which unit" can never disagree about which
 * numbers counted.
 */
function weightGroups(raw: unknown): WeightGroup[] {
  const text = raw == null ? "" : String(raw).trim().toLowerCase();
  const re = weightScan();
  const all: (WeightGroup & { start: number; end: number })[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const value = parseNumberToken(m[1]!);
    if (!isFinite(value)) continue;
    const word = m[2];
    // a word that isn't a unit disqualifies the number it trails — "5 pretzels" is
    // a count, not a weight (this is the old loop's `continue`, kept verbatim)
    // (by its own key: "5 constructor" trails a word every object answers to)
    const unit = word && Object.hasOwn(UNIT_ALIASES, word) ? UNIT_ALIASES[word]! : null;
    if (word && !unit) continue;
    all.push({
      value,
      unit,
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  if (all.length <= 1) return all; // one figure (or none): rule 1 has nothing to compare

  const named = all.filter((g) => g.unit);
  // every figure is bare ("850 - 900"): no unit names one as the weight, so take the
  // first and let defaultUnit apply, rather than adding numbers that never agreed
  if (!named.length) return [all[0]!];

  const run = [named[0]!];
  for (let i = 1; i < named.length; i++) {
    const prev = named[i - 1]!;
    const cur = named[i]!;
    const gap = text.slice(prev.end, cur.start);
    // whitespace only — and a skipped bare number between them is itself
    // non-whitespace, so "1 kg 500" ends the run at "1 kg" too
    if (!/^\s*$/.test(gap)) break;
    // nothing at all between them: summable only as a descending compound (rule 3)
    if (!gap && MG_PER_UNIT[prev.unit!] <= MG_PER_UNIT[cur.unit!]) break;
    run.push(cur);
  }
  return run;
}

/**
 * Parse messy human weight input into integer milligrams.
 * Handles "1.36kg", "48 oz", "2 lb 3 oz", "820g", "1,360 g", "12 000 g".
 * A bare number with no unit uses `defaultUnit`. Returns null if nothing parses.
 */
export function parseWeightInput(
  raw: string,
  defaultUnit: Unit = "g",
): number | null {
  let mg = 0;
  let matched = false;
  for (const g of weightGroups(raw)) {
    // `?? defaultUnit` is only as good as the unit handed in. The pre-refactor loop
    // skipped a group whose unit didn't resolve, so a caller passing something that
    // isn't a Unit got null — the sentinel every caller checks. Without this the
    // lookup is undefined and the sum becomes NaN, which `mg === null` lets straight
    // through (see useGearList.setItemWeight).
    const perUnit = MG_PER_UNIT[g.unit ?? defaultUnit];
    if (!perUnit) continue;
    matched = true;
    mg += g.value * perUnit;
  }
  return matched ? Math.round(mg) : null;
}

/**
 * Which unit did the typist actually NAME? Companion to parseWeightInput, which
 * answers "how much" and deliberately throws this away.
 *
 * Returns a unit only when the input names EXACTLY ONE. Three cases, three answers:
 *  • "3.8 oz"        → "oz"  — an explicit choice; the row should read back in it
 *  • "820"           → null  — no choice made, so the list's own unit applies
 *  • "2 lb 3 oz"     → null  — a compound has no single unit to read back in, and
 *                              its sum is the point; forcing one would misreport
 *                              the entry as much as picking the wrong one
 *
 * Null therefore means "no opinion", never "invalid" — callers fall back to the
 * list's displayUnit, which is what every row did before entryUnit existed.
 *
 * Reads the SAME accepted groups parseWeightInput sums (see weightGroups), so the
 * unit a row reads back in is always a unit that counted toward its weight — for
 * "32.5 oz (921 g)" that is "oz", the one the typist actually chose.
 */
export function entryUnitFromInput(raw: string): Unit | null {
  const seen = new Set<Unit>();
  for (const g of weightGroups(raw)) if (g.unit) seen.add(g.unit);
  return seen.size === 1 ? [...seen][0]! : null;
}

/** An item's effective classification = its own, else its folder's default. */
export function effectiveClassification(
  item: Pick<Item, "classification" | "folderId">,
  folders: Folder[],
): Classification {
  const folder = folders.find((f) => f.id === item.folderId);
  return effectiveClassificationInFolder(item, folder);
}

/** Effective classification when the caller already has the item's folder indexed. */
export function effectiveClassificationInFolder(
  item: Pick<Item, "classification">,
  folder: Pick<Folder, "defaultClassification"> | undefined,
): Classification {
  return item.classification ?? folder?.defaultClassification ?? "base";
}

/**
 * How a chosen classification is STORED on an item: `null` when it agrees with the
 * folder's default, the value itself otherwise.
 *
 * `null` means "whatever this folder says", which is why base is usually stored as
 * null — and that was harmless only while every folder defaulted to base. Now that a
 * folder can default to worn or consumable, writing null for an explicit "base" pins
 * the row to the folder instead of to the choice: a stove saved as base gear, added to
 * a Consumable day folder, would silently read as food and join the calorie total.
 *
 * Storing base explicitly ONLY where it differs from the default keeps the other half
 * true as well — a row that agrees with its folder keeps following it when the folder
 * changes, which is what makes flipping a folder reclassify the rows already in it.
 */
export function storedClassification(
  next: Classification,
  folderId: string | null,
  folders: Folder[],
): Classification | null {
  return effectiveClassification({ classification: null, folderId }, folders) === next ? null : next;
}

/** Line weight for an item (qty × unit weight), in milligrams. */
export function lineMg(item: Pick<Item, "qty" | "unitWeightMg">): number {
  return Math.max(0, item.qty) * Math.max(0, item.unitWeightMg);
}

/**
 * A row's GROUP line weight for DISPLAY: the item's own line plus its children's lines.
 * What a row's weight column shows (a group's total for a parent, its own line for a
 * leaf: the one rule the editor's ItemRow and the share views' ReadonlyItemRow both
 * render), and what a folder subtotal rolls up per top-level row. Totals never use
 * this (they sum each item's OWN line, so a parent + its kids aren't double-counted).
 * Hand it the row's own children and the sum is O(children); the whole list works too.
 */
export function groupLineMg(item: Item, items: readonly Item[]): number {
  let mg = lineMg(item);
  for (const child of items) if (child.parentId === item.id) mg += lineMg(child);
  return mg;
}

/** What a bag weighs by itself, with its count when there are several ("2 × 16 g"): the
 *  count is the bag's alone, never its contents'. */
export function ownWeightLabel(item: Pick<Item, "qty" | "unitWeightMg">, unit: Unit): string {
  return `${item.qty > 1 ? `${item.qty} × ` : ""}${formatWeight(item.unitWeightMg, unit)}`;
}

/**
 * A row's calories, under the one rule computeTotals counts by: consumable rows only
 * (by EFFECTIVE class, so a folder's default counts), kcal each × qty. Anything else
 * is 0, so a base row's stray kcal can never show a figure the total didn't count.
 */
export function lineKcal(item: Pick<Item, "kcal" | "qty" | "classification" | "folderId">, folders: Folder[]): number {
  if (effectiveClassification(item, folders) !== "consumable") return 0;
  return item.kcal != null && item.kcal > 0 ? item.kcal * Math.max(0, item.qty) : 0;
}

/**
 * What a row's kcal readout shows: a group's total (own + children) for a parent, its
 * own line for a leaf — rowDisplayMg's counterpart, rendered by the editor's ItemRow
 * (both faces) and the share views' ReadonlyItemRow, so a group's calories can't
 * drift between them any more than its weight can. `children` is this row's own
 * children (already filtered), so the sum is O(children).
 */
export function rowDisplayKcal(item: Item, children: readonly Item[], folders: Folder[]): number {
  let kcal = lineKcal(item, folders);
  for (const child of children) if (child.parentId === item.id) kcal += lineKcal(child, folders);
  return kcal;
}

/**
 * Does this row's OWN line carry anything — a weight, or calories?
 *
 * The two numbers `qty` multiplies. Both are counted whatever the row's class says: kcal
 * on a base row is dormant, not gone (see Item.kcal), and it comes back the moment the
 * row is consumable again, so "carries nothing" has to mean nothing now AND on the next
 * click.
 */
export const carriesOwnLine = (item: Pick<Item, "unitWeightMg" | "kcal">): boolean =>
  item.unitWeightMg > 0 || (item.kcal ?? 0) > 0;

/**
 * A row that has children and holds NOTHING of its own — the state in which the row's
 * per-unit controls have nothing left to act on and stand down.
 *
 * A parent's weight column shows the GROUP total (rowDisplayMg), so a "×N" beside it
 * multiplies a figure it is already inside — and on a row whose own line is zero it
 * multiplies zero, which is the whole of what a count can do here. So the cell goes.
 *
 * The NEGATIVE case is the point. A row that arrived some other way — an import, another
 * client, a list nested before the wrap existed — can hold a real weight or real
 * calories, and there the count is live arithmetic: the cell stays, because a control
 * removed is a number nobody can see or correct.
 *
 * `qty` IS NOT A TERM HERE, deliberately. It was, and it made the qty stepper a trap:
 * the cell's condition was driven by the value the cell's own buttons write, so pressing
 * "one fewer" on a group counted 2 unmounted the stepper mid-press and left no control
 * anywhere to put the 2 back. A predicate a control can flip by being used is a predicate
 * that will eat the thing it gates. A count on a contentless group multiplies zero and
 * moves no total, so nothing is hidden by leaving it out — and the stored number survives
 * to mean something again if the row ever stops being a group.
 *
 * NOTE what this does NOT say: it is not "the app never mints a container that carries a
 * line." containerFor wraps on WEIGHT alone, so nesting into a weightless row that holds
 * calories makes that row the container, calories and all. The kcal term above is what
 * catches it, and it is not dead code.
 */
export const isBareGroup = (
  item: Pick<Item, "unitWeightMg" | "kcal">,
  hasChildren: boolean,
): boolean => hasChildren && !carriesOwnLine(item);

/**
 * Does this row hold ANYTHING a person put there, apart from its name?
 *
 * The question both of the app's quiet deletions ask before they fire — discardEmpty
 * (the blank row that removes itself on blur) and unwrapEmptied (the container that
 * dissolves when its last child leaves). Neither offers an undo, on the reasoning that
 * nothing was there to lose; so the field list IS that reasoning, and it was written out
 * twice, in two files, with two different answers. `kcal` was missing from both, and a
 * row whose only entry was its calories got removed by each in turn.
 *
 * One list, one place, so the next optional field on Item has a single home. The name is
 * deliberately NOT in it: the two callers disagree about names for good reasons of their
 * own — a blank row with a name is a row, while a container is nothing BUT a name — so
 * each still tests that itself (the blank's side is isBlankRow, below).
 */
export const carriesContent = (item: Item): boolean =>
  carriesOwnLine(item) ||
  item.qty !== 1 ||
  !!item.description ||
  !!item.productUrl ||
  item.catalogItemId != null ||
  item.classification != null ||
  item.wornQty != null ||
  !!item.needsCooking ||
  !!item.packed;

/**
 * A row nobody has put anything in: the blank "Add an item" drops in, before a word is
 * typed. Its name, gear type, size and maker are the row's own words, and a row with any
 * of them is a row somebody started; past those, anything carriesContent counts; and a
 * row that holds others is never blank.
 *
 * The editor's discard-on-blur asks this before it takes a row away (isEmptyRow), and the
 * share-code reads ask it to leave such a row out (listRepo): the blank is saved with
 * the next batch like any row, so one abandoned with the cursor still in it (the page
 * left, the tab closed) never blurs, stays in the list, and a share link drew it as a
 * bare "—".
 */
export const isBlankRow = (item: Item, items: readonly Pick<Item, "parentId">[]): boolean =>
  item.name.trim() === "" &&
  !item.commonName &&
  !item.variant?.trim() &&
  !item.brand?.trim() &&
  !carriesContent(item) &&
  !items.some((c) => c.parentId === item.id);

/** Units of a line that count as worn via the wornQty split.
 *  0 when the split doesn't apply (no wornQty, or effective class ≠ base). */
export function splitWornQty(
  item: Pick<Item, "qty" | "wornQty">,
  cls: Classification,
): number {
  if (cls !== "base" || item.wornQty == null) return 0;
  return Math.max(0, Math.min(Math.round(item.wornQty), Math.max(0, item.qty)));
}

/** The portion of an item's own line that is worn rather than carried. */
function wornLineMg(
  item: Pick<Item, "qty" | "unitWeightMg" | "wornQty">,
  cls: Classification,
): number {
  if (cls === "worn") return lineMg(item);
  return cls === "base" ? splitWornQty(item, cls) * Math.max(0, item.unitWeightMg) : 0;
}

/** Items sharing a "container" — the same folder AND the same parent (null = top-level).
 *  This is the sibling set an item reorders within, and where a new sibling appends. */
export function siblingItems<T extends { folderId: string | null; parentId?: string | null }>(
  items: readonly T[],
  folderId: string | null,
  parentId: string | null = null,
): T[] {
  return items.filter((i) => i.folderId === folderId && (i.parentId ?? null) === parentId);
}

/** Top-level rows with no folder — the "Unfiled" section the editor and the read
 *  views both render (nested children render under their parent, so a change to the
 *  nesting rules has one predicate to touch). siblingItems with the folderless,
 *  parentless container named once, so there is one body. */
export const ungroupedTopLevel = <T extends { folderId: string | null; parentId?: string | null }>(
  items: readonly T[],
): T[] => siblingItems(items, null);

/**
 * sortOrder that appends a new item at the BOTTOM of its container (folder + parent):
 * max existing sibling sortOrder + 1, not the count. Deletes and drag-outs leave holes
 * (only a move's TARGET container gets reindexed), so a count-based value can land mid-list.
 */
export function nextSortOrder<T extends { folderId: string | null; parentId?: string | null; sortOrder: number }>(
  items: readonly T[],
  folderId: string | null,
  parentId: string | null = null,
): number {
  const sibs = siblingItems(items, folderId, parentId);
  return sibs.length ? Math.max(...sibs.map((i) => i.sortOrder)) + 1 : 0;
}

/**
 * Bucket `items` by `key`, in first-seen key order (a Map's), each bucket in input order.
 * An `undefined` key skips the item — a child that renders under its parent rather than
 * as a folder row, say. Four hand-rolled get-or-set loops (items by folder, by parent;
 * carried weight by person; the vault's rows by folder) were this.
 */
export function groupBy<T, K>(items: readonly T[], key: (item: T) => K | undefined): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k === undefined) continue;
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/**
 * Group TOP-LEVEL items by folder id (ungrouped + nested children excluded), each group
 * in drag order (sortOrder). One O(items) pass, built once per snapshot — so per-folder
 * consumers (one FolderSection per folder) don't each re-filter and re-sort the whole
 * item array on every edit. Children are rendered by their parent row (via
 * groupItemsByParent), not as folder rows.
 */
export function groupItemsByFolder(items: readonly Item[]): Map<string, Item[]> {
  // top-level only: a child renders under its parent, not as a folder row
  const byFolder = groupBy(items, (item) => (item.parentId != null ? undefined : item.folderId ?? undefined));
  for (const group of byFolder.values()) group.sort(bySortOrder);
  return byFolder;
}

/**
 * Group nested children by their parent id, each group in sortOrder. One
 * O(items) pass, built once per snapshot at the view root and
 * threaded to the rows — so each row doesn't re-scan the whole item array for its
 * children on every render (O(rows × items) across a list).
 */
export function groupItemsByParent<T extends { parentId?: string | null; sortOrder: number }>(
  items: readonly T[],
): Map<string, T[]> {
  const byParent = groupBy(items, (item) => item.parentId ?? undefined);
  for (const group of byParent.values()) group.sort(bySortOrder);
  return byParent;
}

/**
 * How many rows these items draw: each one and the children nested under it (one
 * level deep). A folder skipped off screen guesses its height from it (FolderSection).
 */
export function rowCount(items: readonly { id: string }[], childrenByParent?: ReadonlyMap<string, readonly unknown[]>): number {
  let n = items.length;
  if (childrenByParent) for (const it of items) n += childrenByParent.get(it.id)?.length ?? 0;
  return n;
}

/**
 * The same rows as last time, handed back as last time's array.
 *
 * Both groupings above build a new Map and a new array per group on every pass, and the
 * editor reruns them on every structural edit: an add, a delete, a drop, an undo. Each
 * folder takes its group as a prop and each parent row reads its own children, so a new
 * array everywhere re-rendered all of them for an edit that touched one. On a 220-row
 * list of 8 folders and 22 groups, adding one row re-rendered 8 folder headers, 8 row
 * lists and 22 parent rows (measured 2026-12-09) to change one folder's rows.
 *
 * So a group holding exactly the rows it held before, in the same order, is swapped for
 * the array it was before, and the folder or row reading it sees nothing new and is
 * skipped. Rows are compared by identity: the snapshot's rows are its reactive proxies,
 * one per row for the life of the list, so the same row is the same object, and a row
 * whose fields changed is still the same row (whoever renders it reads those fields
 * itself). When every group is unchanged and no key came or went, the previous Map
 * itself comes back, and nothing that reads the grouping recomputes at all: adding a
 * nested child leaves the folders' grouping exactly as it was.
 *
 * `next` is mutated (its unchanged groups replaced) and returned, unless `prev` is.
 */
export function keepUnchangedGroups<K, T>(
  next: Map<K, T[]>,
  prev: ReadonlyMap<K, T[]> | undefined,
): Map<K, T[]> {
  if (!prev) return next;
  let same = next.size === prev.size;
  for (const [key, group] of next) {
    const old = prev.get(key);
    if (old && sameRows(old, group)) next.set(key, old);
    else same = false;
  }
  return same ? (prev as Map<K, T[]>) : next;
}

/** `next` when it differs from `prev`, row for row; `prev` when it holds the same rows in
 *  the same order. The one-list case of keepUnchangedGroups, for the editor's unfiled
 *  rows, which are a plain list rather than a grouping. */
export function keepUnchangedRows<T>(next: T[], prev: T[] | undefined): T[] {
  return prev && sameRows(prev, next) ? prev : next;
}

const sameRows = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((row, i) => row === b[i]);

/** Sort comparator for anything with a sortOrder (items + folders). */
export const bySortOrder = (a: { sortOrder: number }, b: { sortOrder: number }): number =>
  a.sortOrder - b.sortOrder;

/** Does the name already open with the brand — "Apple Watch Ultra 2" under Apple,
 *  "Sea to Summit Aeros" under Sea to Summit? Then the brand is said once, by the name.
 *  Whole words only: "Applecore" under Apple is not a repeat. Case-insensitive, since a
 *  name is typed and a brand is picked. */
export const nameRepeatsBrand = (brand: string | null | undefined, name: string): boolean => {
  const b = (brand ?? "").trim().toLowerCase();
  if (!b) return false;
  const n = name.trim().toLowerCase();
  return n === b || n.startsWith(`${b} `);
};

/** The brand a row draws ahead of its name, in the brand's ink, and `nameAfterBrand` the
 *  rest. Where the name already opens with the brand ("Goldwin 0 3L Jacket" under
 *  Goldwin) the brand is the name's own opening words, as typed, and the name is what
 *  follows: left whole, that row wore the name's ink from end to end beside neighbours
 *  whose brand was grey. A name that is only the brand stays a name. */
export const brandOf = (brand: string | null | undefined, name: string): string | null => {
  const b = (brand ?? "").trim();
  if (!b) return null;
  if (!nameRepeatsBrand(b, name)) return b;
  const n = name.trim();
  return n.length > b.length ? n.slice(0, b.length) : null;
};
export const nameAfterBrand = (brand: string | null | undefined, name: string): string => {
  const b = (brand ?? "").trim();
  const n = name.trim();
  return b && nameRepeatsBrand(b, name) && n.length > b.length ? n.slice(b.length).trimStart() : name;
};

/** Flat display name "Brand Name Variant" (brand/variant optional) — shared by
 *  exports + the editable name field. Two-arg calls (e.g. catalog search text)
 *  keep the old "Brand Name" behavior since variant defaults to undefined.
 *  The brand is dropped when the name already opens with it: an Apple Watch read
 *  "Apple Apple Watch" (Ryan, 2026-09-06). */
export const itemDisplayName = (
  brand: string | null | undefined,
  name: string,
  variant?: string | null,
): string => [nameRepeatsBrand(brand, name) ? null : brand, name, variant].filter(Boolean).join(" ");

/** What a row's name line reads: the person's own name for a bag ("Electronics bag"),
 *  else the product. */
export const shownName = (item: Pick<Item, "groupName" | "brand" | "name">, variant?: string): string =>
  item.groupName || itemDisplayName(item.brand, item.name, variant);

/** The product a named bag is, for the line under its name; "" when the name line says it. */
export const productUnderName = (item: Pick<Item, "groupName" | "brand" | "name">): string =>
  item.groupName ? itemDisplayName(item.brand, item.name) : "";

/** Is this a thing gear goes INSIDE: a stuff sack, dry bag, pouch or case? Read off the gear
 *  type, or the name where there is none. A bag holds its rows itself and keeps its weight,
 *  where anything else with a weight is wrapped in a group (useGearListNesting). A sleeping
 *  bag and a bivy sack are not bags in this sense. */
export const isBag = (item: Pick<Item, "commonName" | "name">): boolean => {
  const kind = (item.commonName || item.name).trim();
  return /\b(bag|sack|pouch|case|cubes?)$/i.test(kind) && !/\b(sleeping bag|bivy sack)$/i.test(kind);
};

/**
 * Is `carriedMg` worth showing, or would it just restate a figure already on screen?
 *
 * With nothing worn, carried IS the total; with no consumables, it IS base. It earns
 * its place only when both are present — which is also the only time the arithmetic
 * was annoying enough to want it done for you.
 *
 * Lives here, not in the surfaces: it's a judgment about the data, and it had been
 * written out longhand in both TotalsBar and the Markdown exporter, where a third
 * consumer could have got it subtly different with nothing to catch it.
 */
export const carriedIsDistinct = (t: Totals): boolean => t.wornMg > 0 && t.consumableMg > 0;

/**
 * The classification breakdown, in fixed order, with the judgment calls applied:
 * only categories that carry weight show (no "Consumable 0 g" noise), and a lone
 * "Base" chip is dropped — it would equal the headline total and just restate it,
 * since base is the default class and "it's all base" is the null result. A lone
 * WORN or CONSUMABLE chip is kept: that one IS a fact the headline doesn't carry
 * (nothing here counts toward base weight).
 *
 * Lives here for the same reason as carriedIsDistinct above: it's a judgment
 * about the data, and it has two renderers (TotalsBar and the social-card image)
 * that must agree on it.
 */
export function totalsChips(t: Totals): { label: "Base" | "Worn" | "Consumable"; mg: number }[] {
  const present = [
    { label: "Base" as const, mg: t.baseMg },
    { label: "Worn" as const, mg: t.wornMg },
    { label: "Consumable" as const, mg: t.consumableMg },
  ].filter((c) => c.mg > 0);
  if (present.length === 1 && present[0]!.label === "Base") return [];
  return present;
}

/**
 * Compute the rollups. base = total − worn − consumable; carried = total − worn
 * (i.e. base + consumable — everything in the pack, nothing on your body).
 * The math keys off effective classification, never folder names, so lists
 * stay comparable no matter how each person folders.
 */
export function computeTotals(list: ListData): Totals {
  let totalMg = 0;
  let wornMg = 0;
  let consumableMg = 0;
  let hasWeights = false;
  let kcalTotal = 0;
  let hasKcal = false;

  // one lookup table instead of a folders.find() per item — keeps the rollup
  // O(items + folders) (it recomputes on every edit)
  // Every item — top-level OR nested — is counted ONCE by its own effective class and
  // own line weight. A nested child carries its own weight/class/folder (it shares its
  // parent's folder), and a parent container's own weight is usually 0, so summing every
  // item is exactly total = Σ(all lines) with no parent/child double-count.
  const folderById = new Map(list.folders.map((f) => [f.id, f]));
  for (const item of list.items) {
    const line = lineMg(item);
    if (item.unitWeightMg > 0) hasWeights = true;
    totalMg += line;
    const cls = effectiveClassificationInFolder(
      item,
      item.folderId ? folderById.get(item.folderId) : undefined,
    );
    if (cls === "consumable") {
      consumableMg += line;
      // gated on the EFFECTIVE class, the same condition that makes the field
      // reachable in the editor — so what's counted is exactly what's editable
      // (see Item.kcal). A kcal left behind on a row since demoted to base is
      // carried in the data but contributes nothing until it's consumable again.
      if (item.kcal != null && item.kcal > 0) {
        hasKcal = true;
        kcalTotal += item.kcal * Math.max(0, item.qty);
      }
    }
    // A base line can carry a worn split (e.g. 3 pairs of socks, 1 worn); every
    // consumer of carried weight uses this same subtraction.
    wornMg += wornLineMg(item, cls);
  }

  return {
    totalMg,
    wornMg,
    consumableMg,
    baseMg: totalMg - wornMg - consumableMg,
    // derived off worn rather than re-adding base + consumable, so it can't drift
    // from the two lines above by a rounding path of its own
    carriedMg: totalMg - wornMg,
    itemCount: list.items.length,
    hasWeights,
    kcalTotal,
    hasKcal,
  };
}

// Number formatting is PINNED to one locale, never the ambient default.
// `toLocaleString(undefined, …)` resolves to the render lambda's locale on the
// server and the visitor's in the browser, and the read-only share view (/s/{code})
// renders weights server-side — so a visitor whose browser says de-DE would hydrate
// "1.235" over an SSR'd "1,235" (and "1,5 kg" over "1.5 kg"), a mismatch Vue silently
// patches after paint. Pinning makes the two sides agree by construction. This is the
// same rule the date formatters already follow, which pin for exactly this reason. The pin
// itself is tidyText's NUM_LOCALE, the one counted() groups a count with, so a weight and
// the count beside it cannot be pinned apart.

// One formatter per precision, made on first use and kept. toLocaleString with options
// builds a fresh Intl.NumberFormat on every call, and a weight is formatted once or
// twice per row on every render of a list.
const grouped: Intl.NumberFormat[] = [];
const groupedTo = (decimals: number) =>
  (grouped[decimals] ??= new Intl.NumberFormat(NUM_LOCALE, { maximumFractionDigits: decimals }));

/** How fine each unit reads. */
const UNIT_DECIMALS: Record<Unit, number> = { g: 0, oz: 1, kg: 2, lb: 2 };

/**
 * Format milligrams for display in `unit`. STRICT: the selected unit is always
 * the unit shown — grams stay grams, kg stays kg (no auto g→kg / oz→lb promotion).
 *
 * A real (non-zero) weight that would round to zero in a coarse unit — a 2 g brush
 * shown in lb — must NOT read as "0"; that's just wrong. Instead we show it as
 * "less than the smallest step the unit resolves" ("<0.01 lb", "<0.1 oz", "<1 g"),
 * so a tiny item reads as present-but-small. Pass `raw: true` to opt out: editable
 * weight fields need a bare, parseable number (and a genuine 0 stays "0").
 */
export function formatWeight(
  mg: number,
  unit: Unit,
  opts: { withUnit?: boolean; raw?: boolean } = {},
): string {
  const { withUnit = true, raw = false } = opts;
  const value = fromMg(mg, unit);
  const decimals = UNIT_DECIMALS[unit];
  const step = 10 ** -decimals; // smallest value this unit shows: 1 g, 0.1 oz, 0.01 lb/kg
  if (!raw && mg > 0 && Math.round(value / step) === 0) {
    return withUnit ? `<${step} ${unit}` : `<${step}`;
  }
  const num = groupedTo(decimals).format(value);
  return withUnit ? `${num} ${unit}` : num;
}

/**
 * Format a calorie count. Lives here rather than in the component so it inherits
 * NUM_LOCALE — kcal renders on the read-only share views too, and an ambient locale
 * would give it the same SSR/hydration mismatch the note above describes.
 *
 * Whole numbers only: kcal is never meaningfully fractional, and the underlying
 * field is already clamped to an integer.
 */
export function formatKcal(kcal: number): string {
  return groupedTo(0).format(Math.round(kcal));
}

// What may follow the figure in a calories field: nothing, or the unit ("kcal", "Cal",
// "calories").
const KCAL_UNIT = /^\s*(?:k?cal(?:orie)?s?\.?)?\s*$/i;

/**
 * A calorie count as typed, or null for nothing typed and for anything that isn't a
 * number. The other way round from formatKcal: the line beside the field prints
 * "2,700 kcal", so a number typed back the way the app wrote it, unit and all, reads as
 * that number rather than as not a number, which cleared the calories. The leading
 * figure is read as a number cell's is (parseDecimal), by the rule every typed number
 * is (shared/typedNumber), and rounded to a whole one, as a stored count is, so "1,5"
 * is 2. Sign and the ceiling are whoever stores it (kcalOf).
 */
export function parseKcal(raw: string): number | null {
  const figure = LEADING_NUMBER.exec(raw);
  if (!figure || !KCAL_UNIT.test(raw.slice(figure[0].length))) return null;
  const n = parseNumberToken(figure[1]!, { whole: true });
  return Number.isFinite(n) ? n : null;
}

/**
 * Pick a display unit by magnitude, then format — for comparison and marketing
 * surfaces (SEO/OG meta, feed cards) where "5 kg" reads better than "5,000 g".
 * Metric promotes g→kg at ≥1 kg; imperial promotes oz→lb at ≥1 lb. This is the
 * magnitude auto-promotion that `formatWeight` deliberately dropped.
 */
export function formatWeightAuto(mg: number, opts: { system?: WeightSystem } = {}): string {
  return formatWeight(mg, autoUnit(mg, opts.system ?? "metric"));
}

type WeightSystem = "metric" | "imperial";

/** The measurement system a display unit belongs to — so a surface that only knows
 *  the list's displayUnit (the social card, the vault's first-visit default, the
 *  text exporter) classifies it one way. Absent means metric, matching
 *  formatWeightAuto's own default. */
export const unitSystem = (unit: Unit | undefined): WeightSystem =>
  unit === "oz" || unit === "lb" ? "imperial" : "metric";

/** The unit formatWeightAuto's magnitude promotion picks — exported so a surface
 *  that renders the number and its unit as separate elements (the social card's
 *  big figure) promotes on exactly the same threshold. No default system: every
 *  caller has already chosen one (the "metric unless told otherwise" decision
 *  lives in formatWeightAuto and unitSystem, not here). */
export function autoUnit(mg: number, system: WeightSystem): Unit {
  if (system === "imperial") return mg >= MG_PER_UNIT.lb ? "lb" : "oz";
  return mg >= MG_PER_UNIT.kg ? "kg" : "g";
}

/**
 * The facts a list's unfurl states in its description — "12 items · 4.1 kg base
 * weight" — in the OWNER's system, matching the card image the text sits beside (the
 * policy note on ogCardModel). The editor's description (app/utils/editorSeo) and the
 * share pages' (useReadonlyList) each assembled this; one wording, one place. Here
 * beside the formatters it is built from — editorSeo rides the /e route chunk, which
 * already holds weights and must not take on the card model.
 */
export function listSummaryBits(totals: Totals, displayUnit?: Unit): string[] {
  // counted(), not a hand-built `${n} items`: a one-row list's unfurl said "1 items"
  const bits = [counted(totals.itemCount, "item")];
  if (totals.hasWeights)
    bits.push(`${formatWeightAuto(totals.baseMg, { system: unitSystem(displayUnit) })} base weight`);
  return bits;
}
