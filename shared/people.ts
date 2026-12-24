// Who carries what — the display and filter rules for a list's people, written
// ONCE. The editor rows, the read-only rows, the exporters and the per-person
// totals all answer "whose is this item?" and "which items are Sam's?", and a
// rule copied into each of those is the shape that lets the share view keep
// drawing an assignment after the editor stops (the itemMarks lesson). Pure and
// framework-free, like the rest of shared/.

import { categoryColor } from "./categories";
import type { Item, ListData, ListSnapshot, Person, Unit } from "./types";
import { bySortOrder, computeTotals, formatWeight, groupBy } from "./weights";

/**
 * The filter's third state, beside "a person id" and null-for-everyone: rows
 * nobody has claimed yet. A sentinel rather than a Person because it isn't one —
 * it can't be renamed, colored or removed, and it must never collide with a real
 * id (real ids are uid()-minted; this word is reserved by convention).
 */
export const UNASSIGNED = "unassigned";

/** What the view is narrowed to: null = everyone, UNASSIGNED, or a person's id. */
export type PersonSelection = string | null;

/**
 * The key a person's NAME is compared on. Trimmed and case-folded, because "Sam"
 * and "sam " are one person to everyone who reads the list — and, more sharply,
 * one column value to the CSV exporter, whose Person column carries the name and
 * nothing else. Two people sharing a name make that column ambiguous and the
 * round-trip lossy, so the name is an identity here, not a label.
 */
const personNameKey = (name: string): string => name.trim().toLowerCase();

/**
 * Is `name` already spoken for? `exceptId` excuses the person being renamed, so
 * re-saving your own name isn't a collision with yourself.
 */
export function personNameTaken(
  people: Person[] | undefined,
  name: string,
  exceptId?: string,
): boolean {
  const key = personNameKey(name);
  return !!people?.some((p) => p.id !== exceptId && personNameKey(p.name) === key);
}

/**
 * Make a whole crew's names unique, in place, by numbering the repeats — for the
 * BULK paths (a raw create, a JSON backup, a hand-edited file) where the reducer's
 * one-at-a-time refusal never ran. Suffixes rather than drops: these people carry
 * gear, and removing one would unassign their rows. Lists written before the rule
 * existed come through here too, which is the point.
 */
/** How long a person's name may be. Declared here, not beside the reducer's other caps
 *  (shared/ops re-exports it), because the numbering below has to fit inside it and ops
 *  imports this module. */
export const MAX_PERSON_NAME_LEN = 60;

export function uniquifyPersonNames(people: Person[]): Person[] {
  const seen = new Set<string>();
  for (const p of people) {
    if (!seen.has(personNameKey(p.name))) {
      seen.add(personNameKey(p.name));
      continue;
    }
    // " 2", " 3", … until free. Bounded by MAX_PEOPLE, so this can't spin. The number
    // goes INSIDE the cap: appended past it, the next read clamped the name back to
    // its first 60 characters and the pair was the same name again.
    for (let n = 2; ; n++) {
      const suffix = ` ${n}`;
      const candidate = `${p.name.slice(0, MAX_PERSON_NAME_LEN - suffix.length).trimEnd()}${suffix}`;
      if (seen.has(personNameKey(candidate))) continue;
      p.name = candidate;
      seen.add(personNameKey(candidate));
      break;
    }
  }
  return people;
}

/** People in display order. sortOrder is the order, array order is insertion. */
export function sortedPeople(people?: Person[]): Person[] {
  return [...(people ?? [])].sort(bySortOrder);
}

/**
 * A person's SLOT: their index in display order, or null when the id names
 * nobody. The slot, not the id, is what the rows and the editor body carry as
 * data-attributes — CSS can't compare one attribute against another, but a
 * closed set of MAX_PEOPLE slots can be enumerated statically in the stylesheet
 * (see the person filter in atoms/item.scss).
 */
export function personSlot(people: Person[] | undefined, id: string | undefined): number | null {
  if (!id) return null;
  const slot = sortedPeople(people).findIndex((p) => p.id === id);
  return slot === -1 ? null : slot;
}

/**
 * Whose item this EFFECTIVELY is: its own assignee, else its parent's. The one
 * place the inherit rule lives — whoever takes the tent takes its poles, unless
 * a pole row says otherwise. Nesting is one level deep, so one parent hop is the
 * whole resolution.
 */
export function effectivePersonId(
  item: Pick<Item, "personId">,
  parent?: Pick<Item, "personId"> | null,
): string | undefined {
  return item.personId ?? parent?.personId ?? undefined;
}

export function personName(people: readonly Person[] | undefined, id: string | undefined): string | undefined {
  if (!id) return undefined;
  return people?.find((p) => p.id === id)?.name;
}

/**
 * What the page's big number is OF once it's narrowed to someone, as Headline's caption:
 * nothing for everyone, "Unassigned gear", or a person's pack. A person's comes in two
 * parts so Headline can clip the name and keep "’s pack" whole: a 60-character name
 * clipped as one run lost the words that say whose figure it is. One reading for the
 * editor and the share page, so the two figures say the same thing (Ryan, 2026-12-07:
 * "the big number matches between editor and read only views").
 */
export function packCaption(
  people: readonly Person[] | undefined,
  selected: PersonSelection,
): string | { name: string; suffix: string } | undefined {
  if (!selected) return undefined;
  if (selected === UNASSIGNED) return "Unassigned gear";
  const name = personName(people, selected);
  if (name && isMe(name)) return "My pack";
  return name ? { name, suffix: "’s pack" } : undefined;
}

/**
 * Whether a person is named "Me", as somebody may call themselves on their own list: their
 * pack is "My pack" and nothing of theirs is "mine", where any other name takes "’s"
 * (2026-12-20 walkthrough: "Me’s pack", "Nothing is Me’s yet"). The editor and the share
 * page both read it.
 */
export const isMe = (name: string) => personNameKey(name) === "me";

/** What "Clear checks" asks. Under a filter it clears only that person's, and says so. */
export function clearChecksTitle(people: readonly Person[] | undefined, selected: PersonSelection): string {
  if (selected === UNASSIGNED) return "Clear checks on unassigned gear?";
  const name = personName(people, selected ?? undefined);
  return name ? (isMe(name) ? "Clear your checks?" : `Clear ${name}’s checks?`) : "Clear all checks?";
}

/**
 * The carrier's NAME as a reader sees it: the effective assignee (the row's own,
 * else its parent's) looked up in the list's people. Undefined when nobody carries
 * it or the id names nobody. The exporters print this; written once so the CSV
 * column and the Markdown italics can't resolve the same row two ways.
 */
export function carrierName(
  list: Pick<ListData, "people">,
  item: Pick<Item, "personId">,
  parent?: Pick<Item, "personId"> | null,
): string | undefined {
  return personName(list.people, effectivePersonId(item, parent));
}

/** A person's CSS color — the folder recipe, so chips and dots read in both themes. */
export function personColor(person?: Person): string {
  return categoryColor(person?.colorKey ?? "other");
}

/**
 * Is this row the selection's? THE per-row half of every "whose items are these?"
 * question in the app, so the surfaces that ask it can't answer three different ways —
 * this file's own header names that drift as the thing it exists to prevent, and the
 * rule had been written out twice by the time the packing tick needed it a third time.
 *
 * The parent is passed in rather than looked up, because the callers differ in how
 * they have it: the selection helpers hold a whole list and build a map, while a
 * group's checkbox (shared/packing) already IS the parent and hands over itself.
 * Everyone matches everything — the everyone view is the list itself.
 */
export function matchesSelection(
  item: Pick<Item, "personId">,
  parent: Pick<Item, "personId"> | null | undefined,
  selection: PersonSelection,
): boolean {
  if (!selection) return true;
  return effectivePersonId(item, parent) === (selection === UNASSIGNED ? undefined : selection);
}

/** The strict rows a selection owns and the rows needed to render them in place. */
export interface PersonItemSelection {
  /** Rows included in a person's totals. */
  counted: Item[];
  /** Counted rows plus any parent needed as a visual container. */
  visible: Item[];
}

/**
 * Resolve both views of a person selection in one pass. A filtered total needs the
 * strict set while a nested renderer also needs a matching child's parent; calculating
 * them together keeps those complementary rules on one parent index.
 */
export function selectItemsForPerson(items: Item[], selection: PersonSelection): PersonItemSelection {
  if (!selection) return { counted: items, visible: items };
  const byId = new Map(items.map((item) => [item.id, item]));
  const counted: Item[] = [];
  const visibleIds = new Set<string>();
  for (const item of items) {
    if (!matchesSelection(item, item.parentId ? byId.get(item.parentId) : null, selection)) continue;
    counted.push(item);
    visibleIds.add(item.id);
    if (item.parentId) visibleIds.add(item.parentId);
  }
  return { counted, visible: items.filter((item) => visibleIds.has(item.id)) };
}

/**
 * The items a selection COUNTS: strict effective matching, so a per-person
 * total is exactly the weight on that person's back. UNASSIGNED keeps the rows
 * nobody has claimed. null returns the input untouched — the everyone view is
 * the list itself, at zero cost.
 *
 * Strict means a parent kept on screen only as context around a matching child
 * is NOT here — that's a rendering concern (the editor solves it in CSS with
 * :has(); the read-only views with selectItemsForPerson's `visible`), and counting
 * the parent's own line would put someone else's weight in this person's total.
 */
export function filterItemsForPerson(items: Item[], selection: PersonSelection): Item[] {
  return selectItemsForPerson(items, selection).counted;
}

/**
 * Is there anything nobody has claimed? Drives the "Unassigned" chip, which
 * appears only while the answer is yes — a fully divided list doesn't offer a
 * filter for an empty bucket. Top-level rows only: a child with no assignee of
 * its own follows its parent, so it is unassigned exactly when its parent is.
 */
export function hasUnassignedTopLevel(items: Item[]): boolean {
  return items.some((it) => it.parentId == null && !it.personId);
}

/**
 * Each chip's carry, in milligrams: one entry per person id, plus UNASSIGNED for
 * the unclaimed bucket — the strict per-person sets through the ordinary
 * computeTotals, so a chip and the headline it filters to can never disagree.
 * Zero carries are omitted (a "0 g" suffix on a chip is noise, not a fact).
 * Written once for the editor's chips and the share views' — the two surfaces
 * format it in their own display unit.
 */
export function carriedTotalsMg(
  list: Pick<ListData, "folders" | "items" | "people">,
): Record<string, number> {
  // ONE bucketing pass, not a filter per key: the chips recompute this on every
  // keystroke (the snapshot mutates in place), and thirteen filterItemsForPerson
  // calls each rebuilt the parent map over the whole list.
  const byId = new Map(list.items.map((i) => [i.id, i]));
  const buckets = groupBy(
    list.items,
    (it) => effectivePersonId(it, it.parentId ? byId.get(it.parentId) : null) ?? UNASSIGNED,
  );
  const out: Record<string, number> = {};
  for (const key of [...(list.people ?? []).map((p) => p.id), UNASSIGNED]) {
    const items = buckets.get(key);
    if (!items) continue;
    const mg = computeTotals({ folders: list.folders, items }).totalMg;
    if (mg > 0) out[key] = mg;
  }
  return out;
}

/**
 * Does a chip selection still resolve? The editor's watcher asks after the people
 * list or the unassigned bucket changes — a person removed, or the last unclaimed
 * row claimed — and widens to everyone when the answer is no, so nobody is stranded
 * on a blank list under a chips row with nothing lit.
 */
export function selectionGone(
  people: Person[],
  hasUnassigned: boolean,
  selection: PersonSelection,
): boolean {
  if (!selection) return false;
  return selection === UNASSIGNED
    ? !people.length || !hasUnassigned
    : !people.some((p) => p.id === selection);
}

/** Each chip's carry formatted in `unit` — the "divisible by participants" figure. */
export function chipWeightLabels(snapshot: ListSnapshot, unit: Unit): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, mg] of Object.entries(carriedTotalsMg(snapshot))) out[key] = formatWeight(mg, unit);
  return out;
}
