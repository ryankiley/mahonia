// The catalog audit's own rules, run on the one row verify_catalog_item is about to write.
//
// The research rows meet the house style because `npm test` fails a PR that breaks it
// (scripts/catalogChecks.ts over the built CSV, scripts/researchChecks.ts over the cited
// rows). A row written from a chat skips that gate, so the same two checkers run here on
// the row as it would graduate (scripts/graduate.ts) and refuse what the build would: a
// colour in the variant, a name that repeats its brand, a shoe size with two regions or
// none, size letters, filler variants, a manufacturer weight cited to a review site, a
// tent stored at trail weight. Nothing is restated, so the build and the tool can't drift.

import { extractAttributes } from "../../scripts/catalogAttributes";
import { runCatalogChecks, type Finding } from "../../scripts/catalogChecks";
import type { CatalogCsvRow } from "../../scripts/catalogCsv";
import { asResearchRow, cellYear } from "../../scripts/graduate";
import { GRADUATED_FILE_NAME } from "../../scripts/research";
import { runResearchChecks } from "../../scripts/researchChecks";

/** A catalog row in the fields the checks read: the ones a row graduates with
 *  (asResearchRow), so a row read from catalog_items is one as it stands. */
export type RuleRow = Parameters<typeof asResearchRow>[0];

/** The row as the build would write it into the CSV: its axes read out of the variant. */
function asCsvRow(r: RuleRow): CatalogCsvRow {
  // the variant's axes, and the model year the row carries beside them: a year the variant
  // states that contradicts it is the build's attr-mismatch
  const year = cellYear(r.attributes);
  const attributes = { ...extractAttributes(r.variant, r.commonName, r.categoryHint), ...(year != null ? { year } : {}) };
  return {
    brand: r.brand,
    name: r.name,
    commonName: r.commonName,
    variant: r.variant,
    attributes: Object.keys(attributes).length ? attributes : null,
    attributesUnpublished: [],
    categoryHint: r.categoryHint,
    weightMg: r.weightMg,
    kcal: null,
    weightSource: r.weightSource,
    sourceUrl: r.sourceUrl,
    quote: r.sourceQuote,
    searchTerms: null,
  };
}

const errorsOf = (findings: Finding[]) => findings.filter((f) => f.level === "error");
/** The keys of what the checks refuse in `rows`: what each finding is about, not its words,
 *  which can carry counts that move when a row is added ("32 of 33 rows" → "33 of 34"). */
const errorKeys = (rows: RuleRow[]) => new Set(errorsOf(runCatalogChecks(rows.map(asCsvRow))).map((f) => f.key));

/**
 * What the build would refuse in this row, each in the audit's own words; [] when it
 * would build. `siblings` are the rows it is compared with: the product's other live rows
 * and every verified row the build sees (catalogVerify's comparedRows), because some rules
 * read one product (a filler variant on a one-row product) and some the whole catalog (one
 * spelling per brand and variant token, one category per gear type). A finding the catalog
 * already had is not the new row's; only one the row brings counts, told apart by what each
 * finding is about (Finding.key), since a message can name counts the new row moves. Run
 * before and after, not once: the spelling rules name no row to pick out.
 */
export function houseRuleProblems(row: RuleRow, siblings: RuleRow[], was?: RuleRow): string[] {
  const before = errorKeys(siblings);
  // `was` is the row as it stands, when the write changes one. A finding it already shared
  // with other rows (a variant token spelled two ways across the catalog) is the catalog's,
  // not this write's: correcting the row's weight isn't refused for it. A finding of the row
  // alone (its name repeating its brand) is still its own to put right.
  const shared = was ? errorKeys([...siblings, was]) : new Set<string>();
  const alone = errorKeys([row]);
  const found = errorsOf(runCatalogChecks([...siblings, row].map(asCsvRow)))
    .filter((f) => !before.has(f.key) && !(shared.has(f.key) && !alone.has(f.key)))
    .map((f) => f.message);
  // the row as catalog:graduate would write it; one with no citation never graduates, so
  // only the CSV rules hold it. A research finding names its file apart from its message.
  const research = asResearchRow(row);
  if (research) found.push(...errorsOf(runResearchChecks([{ file: GRADUATED_FILE_NAME, rows: [research] }])).map((f) => f.message));
  return [...new Set(found)];
}
