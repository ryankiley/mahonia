// Markdown export — pure string building, ~0 KB, no deps. Pastes cleanly into
// Apple Notes. Shared by the client (copy/download) and by the server, which serves
// the same text at /s/{code}.md (server/middleware/shareMarkdown.ts) — a test pins
// the two byte-for-byte, so a change here is a change to what a share link reads as.

import type { Item, ListSnapshot } from "../types";
import { carrierName, effectivePersonId } from "../people";
import { carriedIsDistinct, computeTotals, effectiveClassification, formatKcal, formatWeight, isBareGroup, itemDisplayName, lineMg, groupLineMg, splitWornQty } from "../weights";
import { exportSections, gearTypeBeside } from "./rows";
import { isWaterName, waterVolumeLabel } from "../water";
import { dropHidden } from "../tidyText";
import { parseIsoDate } from "../calendar";
import { formatDistance, resolveDistanceUnit } from "../trailDistance";
import { tripLengthM } from "../tripLength";
import { CANONICAL_ORIGIN } from "../site";

// The name, then what the read view's sub-line says under it: the gear type after an em
// dash when it adds something (gearTypeBeside: no "Toothpaste — Toothpaste"), then the
// owner's note in italics, after a dot as on screen ("Monday — *Meals*", "Water —
// Hydration · *Drinking water*"). The note was dropped, and it is sometimes all that
// tells two rows apart: a five-day list's "Monday" for meals and "Monday" for snacks.
// markdownImport.ts reads these parts back in this order.
//
// Each part is escaped on its own (escapeMd, below) and the result is the cell as written:
// escaping the whole would double the backslash of a note's escaped "*", which is the
// one character a note can hold that would end its italics early.
//
// Then the carrier in trailing italics, when there is one — a peopleless list (every
// list before the feature) produces byte-identical output to what it always did.
const nameCell = (it: Item, carrier?: string) => {
  const product = itemDisplayName(it.brand, it.name, it.variant);
  // a named bag says which bag it is: "Electronics bag (Sea to Summit Ultra-Sil Stuff Sack)"
  const name = it.groupName ? `${it.groupName} (${product})` : product;
  const note = it.description;
  const common = gearTypeBeside(name, it.commonName);
  const said = note?.trim() ? `*${escapeMd(note.trim()).replace(/\*/g, "\\*")}*` : "";
  const sub = [common && escapeMd(common), said].filter(Boolean).join(" · ");
  return (sub ? `${escapeMd(name)} — ${sub}` : escapeMd(name)) + (carrier ? ` *(${escapeMd(carrier)})*` : "");
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The trip's dates, the year always said: a pasted list outlives the year it was
 *  written in, and this text is the same whoever reads it, whenever (the share page's
 *  relative "Tomorrow" is a reader's-clock nicety this can't have). */
function tripDates(start?: string, end?: string): string {
  // parseIsoDate gives the calendar day as a LOCAL date, so its parts are the stored
  // ones in any timezone (shared/calendar.ts says why new Date(iso) isn't)
  const a = parseIsoDate(start);
  const b = parseIsoDate(end);
  const day = (d: Date, year: boolean) => `${MONTHS[d.getMonth()]} ${d.getDate()}${year ? `, ${d.getFullYear()}` : ""}`;
  if (!a || !b) return a || b ? day((a ?? b)!, true) : "";
  if (a.getFullYear() !== b.getFullYear()) return `${day(a, true)} – ${day(b, true)}`;
  if (a.getMonth() !== b.getMonth()) return `${day(a, false)} – ${day(b, true)}`;
  return a.getDate() === b.getDate() ? day(a, true) : `${MONTHS[a.getMonth()]} ${a.getDate()}–${b.getDate()}, ${a.getFullYear()}`;
}

// Every piece of the list's own text this file writes goes through here: the title, the
// trail, a folder's name, and each part of the Item cell. The text is typed by whoever
// holds the edit link, and the result is pasted into other sites' Markdown renderers and
// served at /s/{code}.md, so it is written to be read as the text it is. Each of these
// is escaped the way GFM reads it (a backslash).
//
// A pipe BREAKS the table rather than styling its text: "Socks | 3 pr" would end the
// cell at the bar and put its own weight a column to the right. A backslash is the
// escape itself, so it is doubled first, or a name already holding "\|" would come out
// as an escaped backslash and a live pipe. "<" before a letter (or !, / or ?) opens an
// inline HTML tag, the one Markdown construct that DELETES text: "Tarp <spare>" renders
// as "Tarp" on GitHub and shows an empty unknown element everywhere else, where "<20F"
// is no tag and stays. And the "(" of "](" is what makes a bracket a link or an image:
// "[map](javascript:…)" would be a link to click and "![x](https://…)" a request sent
// from every reader's browser, where "Tent [2P]" is no link and stays. A line break
// has no place in any of these (stored text is one line); one that got here anyway is
// a space, or what followed it would start a line of its own.
//
// Other Markdown in a name (*stars*, an underscore, a bare bracket) reads as Markdown,
// which a reader can see.
const escapeMd = (text: string) =>
  text
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, " ")
    .replace(/[\\|]|<(?=[A-Za-z!/?])/g, "\\$&")
    // matched with its bracket and not by a lookbehind, which old Safari can't parse
    .replace(/\]\(/g, "]\\(");

// What turns a LINE into something other than a paragraph, when the text opens it: a
// heading, a quote, a bullet, a rule, a fence (which would swallow everything under it
// as code), and a link reference definition, "[2P]: https://…", which would make a
// link of every "[2P]" in the tables below.
const BLOCK_START = /^(?:#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|([-*_])[ \t]*(?:\1[ \t]*){2,}$|`{3}|~{3}|\[(?=.*\]:))/;
const ORDERED_START = /^(\d{1,9})([.)])(?=\s|$)/;

/** escapeMd, for text that starts a line of its own (the trail, which is not behind a
 *  heading's "#" or a row's pipe). */
const escapeMdLine = (text: string) =>
  escapeMd(text).trimStart().replace(BLOCK_START, "\\$&").replace(ORDERED_START, "$1\\$2");

/** The count cell is shared by top-level and nested rows, including a base-row worn split.
 *  Water's is its volume: it has no count (waterVolumeLabel). */
function quantityLabel(item: Item, folders: ListSnapshot["folders"]): string {
  if (isWaterName(item.name)) return waterVolumeLabel(item);
  const wornQty = splitWornQty(item, effectiveClassification(item, folders));
  return `${item.qty}${wornQty > 0 ? ` (${wornQty} worn)` : ""}`;
}

/** The two lines that open every folder's table. Exported for the MCP tool, which
 *  reads the text back line by line to cut it to size (server/utils/mcp fitMarkdown). */
export const MD_HEADER = "| Item | Qty | Weight |";
export const MD_RULE = "| --- | ---: | ---: |";

export function listToMarkdown(list: ListSnapshot): string {
  const u = list.displayUnit;
  const totals = computeTotals(list);
  const out: string[] = [];

  out.push(`# ${escapeMd(list.title || "Mahonia list")}`);
  out.push("");
  // What the share page says above the list and a pasted table didn't: the trail, the
  // dates, how far. The distance in the unit the list reads it in, as the share page
  // shows it (ReadonlyListView's distanceUnit): the owner's pick, else miles.
  const lengthM = tripLengthM(list);
  const facts = [
    // the one piece of the list's text that opens a line, when there is one
    escapeMdLine(list.trailLabel?.trim() ?? ""),
    tripDates(list.startDate, list.endDate),
    lengthM ? formatDistance(lengthM, resolveDistanceUnit(list.trailDistanceUnit)) : "",
  ].filter(Boolean);
  if (facts.length) out.push(facts.join(" · "), "");
  // and where the rest lives: the plain-text copy always carried its link, this didn't.
  // Built from the share code, the READ-ONLY address (an edit token is never in a
  // snapshot), so the copy and /s/{code}.md say the same thing.
  if (list.shareCode) out.push(`${CANONICAL_ORIGIN}/s/${list.shareCode}`, "");

  // exportSections carries the app's visible order (folders by sortOrder, then an
  // "Unfiled" tail) so the table rows always sum to the totals block below —
  // ungrouped items are in computeTotals, so they must be in the tables too.
  for (const section of exportSections(list)) {
    if (!section.rows.length) continue;
    out.push(`## ${escapeMd(section.name)}`);
    out.push("");
    out.push(MD_HEADER);
    out.push(MD_RULE);
    for (const { item: it, children: kids } of section.rows) {
      // a group's weight is its total (own + children); a plain row shows its own
      // line — kids is already this row's children, so no whole-list rescan
      const rowMg = groupLineMg(it, kids);
      // in the unit the row reads in on screen (ReadonlyItemRow's rowUnit): a risotto
      // typed as 7.5 oz on a pounds list is 7.5 oz here, not 0.47 lb. A group's
      // entryUnit is the unit its owner picked for the total, the same double duty.
      const w = rowMg > 0 ? formatWeight(rowMg, it.entryUnit ?? u) : "—";
      // the product name, with the common name trailing it after an em dash when set
      // ("Altra Lone Peak 9+ — Trail runners") so a pasted list still says what each item is
      const name = nameCell(it, carrierName(list, it));
      // a bare group's Qty cell is empty, matching the three on-screen faces: the weight
      // beside it is the GROUP total, so a count there multiplies a figure it is already
      // inside — and on a row whose own line is zero, it multiplies zero
      const qty = isBareGroup(it, kids.length > 0) ? "" : quantityLabel(it, list.folders);
      out.push(`| ${name} | ${qty} | ${w} |`);
      // nested items as indented sub-rows (the row weight above is their total)
      for (const child of kids) {
        const cw = child.unitWeightMg > 0 ? formatWeight(lineMg(child), child.entryUnit ?? u) : "—";
        // a child names its carrier only when it DIFFERS from the parent's — every
        // sub-row repeating the name above it would be noise, not information.
        // Compared by ID: names are unique per list now, but a list written before
        // that rule can still hold two, and comparing the strings would silently
        // un-name a child carried by the OTHER one.
        const cn = nameCell(child, effectivePersonId(child, it) === effectivePersonId(it) ? undefined : carrierName(list, child, it));
        out.push(`| ↳ ${cn} | ${quantityLabel(child, list.folders)} | ${cw} |`);
      }
    }
    out.push("");
  }

  if (totals.hasWeights) {
    out.push("---");
    out.push("");
    out.push(`- **Base weight:** ${formatWeight(totals.baseMg, u)}`);
    out.push(`- **Worn:** ${formatWeight(totals.wornMg, u)}`);
    out.push(`- **Consumable:** ${formatWeight(totals.consumableMg, u)}`);
    // the base + consumable roll-up, on the same rule the summary bar uses
    if (carriedIsDistinct(totals)) {
      out.push(`- **Carried:** ${formatWeight(totals.carriedMg, u)}`);
    }
    out.push(`- **Total:** ${formatWeight(totals.totalMg, u)}`);
  }
  // the calories the totals bar shows, under the same name; the food rows' own figures
  // stay on the share page, where they sit beside their weights
  if (totals.hasKcal && totals.kcalTotal > 0) {
    if (!totals.hasWeights) out.push("---", "");
    out.push(`- **Calories:** ${formatKcal(totals.kcalTotal)} kcal`);
  }

  // the read a model gets when it fetches a share link, so nothing in it may be hidden
  // from the person who shared it: tidyText's rule for stored text, kept at the door too
  return dropHidden(out.join("\n"));
}
