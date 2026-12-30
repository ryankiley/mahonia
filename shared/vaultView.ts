// How you're LOOKING at your gear on /gear — the search, the order and the grouping,
// as three pure functions composed in that order.
//
// Its own module for the same reason shared/vaultSearch.ts is one: this is the part
// of the page that is decidable without a browser, and lifting it out is what lets
// the flatten rule and the ranker's page rules be pinned by a plain-node
// test rather than by mounting a page and clicking through a menu.

import { enoughToSearch, foldForSearch } from "./searchText";
import { foldApostrophes } from "./tidyText";
import { GEAR_FAMILIES, gearFamilyLabel, gearFamilyOf, gearGlyphFor, type GearFamily } from "./gearGlyph";
import type { VaultEntry } from "./vault";
import { rankVaultRows } from "./vaultSearch";
import type { Unit } from "./types";
import { formatKcal, groupBy, itemDisplayName, MG_PER_UNIT, unitSystem } from "./weights";

/**
 * Calories per gram: what a hiker compares a bar and a dinner by, because a food's
 * weight alone says nothing about how far it gets you. Null when either half is
 * missing. A food with no kcal or no weight has no density, and reading it as 0 would
 * sort it as the worst food you own rather than one nobody has weighed.
 *
 * Here rather than in weights.ts, beside the formatter below, because only My Gear's
 * Food tab reads them: weights.ts ships on the editor's first load, and these two put
 * it at its ceiling for code no editor visitor runs.
 */
export function kcalPerGram(kcal: number | null | undefined, weightMg: number): number | null {
  return kcal && kcal > 0 && weightMg > 0 ? kcal / (weightMg / MG_PER_UNIT.g) : null;
}

/**
 * Calorie density the way each system says it: kcal per ounce in ounces and pounds,
 * kcal per 100 g in grams and kilograms (the figure a nutrition panel prints). By
 * SYSTEM rather than a row's own unit, so a column of them compares by eye.
 */
export function formatKcalDensity(perGram: number, unit: Unit): string {
  return unitSystem(unit) === "imperial"
    ? `${formatKcal((perGram * MG_PER_UNIT.oz) / MG_PER_UNIT.g)} kcal/oz`
    : `${formatKcal(perGram * 100)} kcal/100 g`;
}

/** The page's layout-and-order control. "kinds" is the Gear tab's default and the only
 *  one that groups; the rest are one flat list — see groupVaultByKind for why. "dense"
 *  (most calories per gram) is the Food tab's default, and it and "kcal" are offered
 *  only there. */
export type VaultView = "kinds" | "dense" | "kcal" | "az" | "heaviest" | "lightest" | "recent" | "most";

/** The tabs My Gear reads in: your gear, your food, and the kits you've built. */
export type VaultTab = "gear" | "food" | "kits";
/** ...in the order /gear and the list's panel show them, and what each is called. */
export const VAULT_TABS = ["gear", "kits", "food"] as const satisfies readonly VaultTab[];
export const VAULT_TAB_LABEL: Record<VaultTab, string> = { gear: "Items", kits: "Kits", food: "Food" };

/** What filing a piece by tab or kind reads: whether it is a kit, and what its icon is
 *  drawn from. */
export type VaultKindFacts = Pick<VaultEntry, "kind" | "icon" | "commonName" | "name">;

/**
 * The tab a piece sits on: a kit on Kits, food on Food, everything else on Items.
 *
 * Food is the Food KIND, read off the icon the way every kind is (vaultFamilyOf), so a
 * new icon moves a piece between tabs exactly as it moves it between kinds, and nothing
 * is stored. NOT the consumable class: that is a fact about how a list uses a thing,
 * most pieces here carry none, and the consumables that aren't food behave like gear
 * (a fuel canister lasts several trips, a tube of sunscreen a season). Food is the
 * consumable judged by another number, calories, which is why it reads apart.
 */
export function vaultTabOf(e: VaultKindFacts): VaultTab {
  if (e.kind === "kit") return "kits";
  return vaultFamilyOf(e) === "food" ? "food" : "gear";
}

/** Biggest first, with the rows that have no figure at all last rather than read as
 *  zero: an unweighed bar isn't the least calorie-dense thing you own. */
const descMissingLast = (a: number | null, b: number | null): number =>
  a == null ? (b == null ? 0 : 1) : b == null ? -1 : b - a;

/**
 * Narrow by a query, using the SAME fuzzy ranker the autocomplete and the vault pane
 * use — over the rows already in memory, so there's no request per keystroke.
 *
 * This page was a literal substring filter, on the argument that a list you are
 * LOOKING at should narrow predictably. The pane retired that same argument for a
 * better reason: a vault is a hundred-odd rows, so you type rather than scan, and a
 * substring match answers a typo with an empty page while the autocomplete two
 * inches away finds the row.
 *
 * Two things the ranker's defaults get wrong for a page, both deliberate there:
 *  • it caps at VAULT_SEARCH_LIMIT (6), for a menu that must not push the catalog
 *    off-screen. This page IS the list, so it takes every match.
 *  • it returns nothing under two characters (enoughToSearch), since one is too
 *    noisy for trigrams. In a menu that reads "keep typing"; on a page it reads "you
 *    own nothing beginning with t". A single character is a prefix question, so it
 *    falls back to the substring pass, which answers one exactly.
 */
export function searchVaultRows(rows: VaultEntry[], rawQuery: string): VaultEntry[] {
  const q = (rawQuery ?? "").trim();
  if (!q) return rows;
  if (enoughToSearch(q)) return rankVaultRows(rows, q, Number.POSITIVE_INFINITY);
  // A query the fold eats whole ("’", "-") is still a question about what's on screen:
  // both sides fold their apostrophes and the match is raw, as it was before the fold.
  const fold = foldForSearch(q) ? foldForSearch : (s: string) => foldApostrophes(s.toLowerCase());
  const terms = fold(q).split(/\s+/);
  return rows.filter((r) => {
    const text = fold([r.brand, r.name, r.variant, r.commonName].join(" "));
    return terms.every((t) => text.includes(t));
  });
}

/**
 * Where ELSE a search finds something: each other tab with a match and how many, in the
 * tabs' order. A search answers inside the open tab, so once food had a tab of its own,
 * "clif" typed on Gear came back "nothing here" while your bars sat one tab over — and
 * Gear is where the list's panel opens, the place you search to pick. The count is the
 * one that tab shows for the same words, since it is the same search over its rows.
 */
export function matchesElsewhere(
  rows: VaultEntry[],
  rawQuery: string,
  here: VaultTab,
): { tab: VaultTab; count: number }[] {
  if (!(rawQuery ?? "").trim()) return [];
  const byTab = groupBy(rows, vaultTabOf);
  return VAULT_TABS.filter((t) => t !== here)
    .map((tab) => ({ tab, count: searchVaultRows(byTab.get(tab) ?? [], rawQuery).length }))
    .filter((m) => m.count > 0);
}

/** IN WHAT ORDER, across the whole vault. Every comparator tie-breaks on id, so
 *  equal runs are stable and the same vault always renders in the same order. */
export function sortVaultRows(rows: VaultEntry[], view: Exclude<VaultView, "kinds">): VaultEntry[] {
  const out = [...rows];
  switch (view) {
    case "az":
      return out.sort((a, b) => byName(a, b) || a.id - b.id);
    case "heaviest":
      return out.sort((a, b) => b.weightMg - a.weightMg || a.id - b.id);
    case "lightest":
      return out.sort((a, b) => a.weightMg - b.weightMg || a.id - b.id);
    // food's two: calories for the weight, and calories outright
    case "dense":
      return out.sort(
        (a, b) => descMissingLast(kcalPerGram(a.kcal, a.weightMg), kcalPerGram(b.kcal, b.weightMg)) || a.id - b.id,
      );
    case "kcal":
      return out.sort((a, b) => descMissingLast(a.kcal || null, b.kcal || null) || a.id - b.id);
    // Compared as STRINGS. toEntry emits `new Date(x).toISOString()`, so these are
    // fixed-width Z-suffixed ISO-8601 and lexical order IS chronological — which
    // saves allocating two Dates per comparison down a thousand-row list.
    case "recent":
      return out.sort((a, b) =>
        a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : a.id - b.id,
      );
    case "most":
      return out.sort((a, b) => b.timesSeen - a.timesSeen || a.id - b.id);
  }
  return out;
}

/** A–Z with a numeric, case-insensitive collator ("Bag 2" before "Bag 10", case
 *  ignored) — a bare localeCompare put "Bag 10" first. */
function byName(a: VaultEntry, b: VaultEntry): number {
  return itemDisplayName(a.brand, a.name, a.variant).localeCompare(
    itemDisplayName(b.brand, b.name, b.variant),
    undefined,
    { sensitivity: "base", numeric: true },
  );
}

/** One kind of gear on the page: the kits, a family, or the pieces with no family. */
export interface VaultKindSection<T extends VaultKindFacts = VaultEntry> {
  key: GearFamily | "kits" | "other";
  label: string;
  entries: T[];
}

/** A piece's family: its hand-picked icon's, else its gear type's (or name's), as the
 *  row's icon is drawn — so a piece sits under the family its icon says. */
export function vaultFamilyOf(e: Pick<VaultEntry, "icon" | "commonName" | "name">): GearFamily | null {
  return gearFamilyOf(e.icon ?? gearGlyphFor(e.commonName, e.name));
}

/**
 * My Gear by KIND: the kits first, then one section per family in the icon set's order,
 * then Other for pieces whose type matches no icon. Empty kinds are left out.
 *
 * This replaced folders (Ryan, 2026-11-08). A folder was the name of the list section a
 * piece was first saved from, so the page filed the same kind of thing under "Food" and
 * "Food & water", and a piece could sit in one folder only. A kind is read off the gear
 * type, the way the row's icon is, so nothing is filed by hand and nothing drifts; what
 * goes TOGETHER is a kit's job. A piece in a kit is still a row of its own kind — the
 * kit is a set of things you own, not where they live.
 *
 * ONLY this view groups. A search flattens, because answering a query inside eight
 * headings buries what matched, and so does a chosen ORDER: "Heaviest" inside eight
 * headings tells you the heaviest thing of each kind, not the heaviest thing you own.
 * Inside a section the rows keep the order they arrive in, most recently used first.
 */
export function groupVaultByKind<T extends VaultKindFacts>(rows: T[]): VaultKindSection<T>[] {
  const kits = rows.filter((r) => r.kind === "kit");
  const byFamily = groupBy(
    rows.filter((r) => r.kind !== "kit"),
    (r) => vaultFamilyOf(r) ?? ("other" as const),
  );
  return [
    ...(kits.length ? [{ key: "kits" as const, label: VAULT_TAB_LABEL.kits, entries: kits }] : []),
    ...GEAR_FAMILIES.filter((f) => byFamily.has(f.key)).map((f) => ({ key: f.key, label: f.label, entries: byFamily.get(f.key)! })),
    ...(byFamily.has("other") ? [{ key: "other" as const, label: gearFamilyLabel(null), entries: byFamily.get("other")! }] : []),
  ];
}

/** What a surface draws its rows under: the kinds, or, `flat` (a search, a chosen
 *  order), one list with no heading (label ""), so a caller draws its rows in one place
 *  either way. /gear and the list's gear pane both take it, so the rule is said once. */
export function vaultSections<T extends VaultKindFacts>(rows: T[], flat: boolean): { key: string; label: string; entries: T[] }[] {
  return flat ? [{ key: "all", label: "", entries: rows }] : groupVaultByKind(rows);
}
