// Shared reader for the cited research JSON in seed/_research/*.json — used by both
// catalogBuild.ts (builds the CSV) and audit-catalog.ts (accuracy gate). What a row
// must be to ship is checked once, in researchChecks.ts, which both run.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AttributeKey, RowAttributes } from "../shared/catalogAxes";
import { normalizeGearType } from "./gearTypes";

/** One row of cited research exactly as authored. Superset shape — each script
 *  validates only the fields it needs. `category_hint` is `string | null` (the
 *  wider of the two former local copies). */
export interface ResearchRow {
  // The maker, or a collab as its own brand ("Zpacks x Vaucluse"). The UI renders
  // brand + name joined, so `name` never starts with the brand ("Watch SE 3", not
  // "Apple Watch SE 3"; an eponymous product takes a descriptor: "Camping Pillow Strap").
  // The name is the maker's, as the maker writes it (ALL-CAPS model names stay: Petzl
  // "ACTIK CORE", Samaya "RADICAL1"), with these house rules on top (2026-11-25):
  //   • No Men's / Women's in the name: it is the fit, and goes in the variant.
  //   • No unit marks: "TechSilk 8in Shorts", not 8"; a size the maker sells several of
  //     is a variant ("Flat Tarp" [7ft x 9ft]). No °: a rating reads "15F".
  //   • A sleeping bag the maker names for its rating keeps it ("Bishop Pass 15F",
  //     "Egret UL 20"), and the variant doesn't say it again (the rating goes in
  //     `attributes`); a bag named without one states it in the variant ("UltraLite"
  //     [20F, 6ft]). One product under a maker's and a retailer's name is one name, the
  //     maker's ("Tensor Trail Ultralight Insulated").
  brand?: string | null;
  name?: string;
  // Size / config, in the catalog's house style. Every rule below is ENFORCED: the
  // built CSV by scripts/catalogChecks.ts and the cited rows by scripts/researchChecks.ts,
  // both under `npm test` (which CI runs on every PR) and `npm run catalog:audit`. A rule
  // that only warned drifted within weeks, so a convention is an error or it is not a
  // convention; the only warnings are judgment lists for a human (weight plausibility,
  // food rows still at net weight or without kcal, tents still at trail weight, packs
  // still at a minimum weight, rows missing an axis their gear type is sold by, rows
  // marked quote_unchecked). normalizeVariant tidies what it can.
  //   • S/M/L-family sizes are WORDS — "Medium", "X-Large", "Men's Medium" — on anything
  //     worn or carried (2026-09-12; they were letters from 2026-09-05, and the build
  //     rewrites a letter to the word, so "M" in a row still builds "Medium"). A range
  //     keeps the maker's letters ("Women's XS/S"). No "Size " prefix, no comma after the
  //     gender. The attributes column keeps the letter for the size axis.
  //   • Sleep + shelter keep the maker's LENGTH words ("Regular", "Long", "Large").
  //   • Footwear states the region: "Men's US 9", "Women's US 8", "UK 8", "US 9" (unisex).
  //   • An axis is stated ONCE, in the maker's own scale (2026-09-12). Goldwin sells by
  //     number, so "JP 3", not "Medium, JP 3"; Feathered Friends by Regular / Long, so no
  //     "6ft" beside the word; a shoe's second region ("Men's US 9, EU 42") goes. The
  //     maker's chart equivalent belongs in the quote, if anywhere. A second claim on an
  //     axis fails the build whatever its spelling (attr-conflict), and the reseed moves
  //     a row whose variant was tidied to its new text in place, id kept (seedRenames.ts).
  //   • Worn-in-pairs apparel carries no unit label; only trekking poles say "per pair".
  //   • A variant exists only to tell a row apart from a sibling, or to state a size the
  //     maker sells several of. "One size", "Unisex", "Standard" on a one-row product, and
  //     "per bar" on the only "Energy Bar" row all say nothing — leave the variant empty.
  //     A unit label ("per tablet") appears only beside a multi-pack sibling ("sleeve of
  //     10"), or on trekking poles ("per pair").
  //   • A food row weighs what you CARRY — contents plus pouch — whenever the maker prints a
  //     total/package weight or someone has weighed one (weight_source "measured"). A row
  //     that could only be sourced at net contents says "net" in its variant, and the audit
  //     lists it as a to-do. Bars and chews stay at label weight (a wrapper is a gram or two).
  //     Fuel canisters keep "net fuel": the weight is the gas alone, not the can.
  //   • A tent row weighs what is in the BOX — the maker's "packed" / "packaged" / "total" /
  //     "typical" weight, stakes and bags included — never the "trail" or "minimum" figure
  //     (fly, inner, poles), which sits 100–300 g lighter on the same page. A row that could
  //     only be sourced at trail weight says "trail weight" in its variant and is a to-do.
  //   • A pack (backpack, daypack, fastpack) weighs the pack AS IT SHIPS, every part in the
  //     box (hip belt, frame or stays, back pad, removable lid), never the maker's "minimum"
  //     / "stripped" / "base" figure. A part sold separately stays out. Where the belt is
  //     optional, or sold both ways, the variant says "no hipbelt" / "with hipbelt"; a row that
  //     could only be sourced at a stripped figure says "minimum" in its variant and is a to-do.
  //   • Servings: a multi-serving pouch says "2 servings"; single-serving is the unmarked default
  //     ("1 serving" is filler). A maker's format name stays ("Pro-Pak").
  //   • Several of a thing read "3-pack" or "sleeve of 10". A number and its unit are one
  //     token ("6ft", "400ml", "20F"), plainly written ("1L" not "1.0L", "6ft" not
  //     "6ft 0in", "20x72" not "20 x 72", "5/8in" not "⅝in").
  //   • Axes in one order: gender, rating, fill power, length or size, then the rest
  //     ("Women's, 15F, Regular"; "20F, 850FP, Long, insulated footbox"). Nothing in the
  //     variant repeats the name ("Elementum Pack Ultra" [50L], not [Ultra, 50L]).
  //   • Plain-English qualifiers are lower case ("3oz pouch", "for bivy", "filter only");
  //     a maker's option name keeps its capitals ("Full Zip", "Pro-Pak").
  //   • A config never hides in `name`: " - Regular", "(low)", "(2024)", "(SP129)" all go
  //     here. A size-named family is one name plus variants ("Food Bag" [L], not
  //     "Large Food Bag"), and a product-family name is singular ("Stuff Sack" [M]).
  //   • A model year is the variant's last axis, and only on a revision (2026-12-05): two
  //     years of one product under one name, "Men's Medium, 2025" beside "Men's Medium,
  //     2026". A revision is a changed spec (weight, materials, construction); a new
  //     season's listing, colour or store slug of the same spec is not one. To add one:
  //     stamp the older row's variant with its year, re-cite it to an archived snapshot of
  //     its page (the maker's page now describes the new model), and add the newer row with
  //     its own. The seed moves the old id onto the stamped row (scripts/seedRenames.ts), so
  //     every list keeps the model it picked. A silent revision (a cottage maker's running
  //     change) is dated by the earliest dated evidence of the new spec, quoted with its
  //     date in year_quote. A RENAMED product (Copper Spur HV UL → Copper Spur UL) is a new
  //     row beside the old, never the old row rewritten. What a model year is, and where a
  //     row carries one outside a revision, is on `year` in shared/catalogAxes.ts.
  //   • The axes a variant STATES are read out of it at build time: "20F, 950FP, Regular"
  //     becomes temp_f 20, fill_power 950 and length "Regular" in the CSV's `attributes`
  //     column (scripts/catalogAttributes.ts, keyed on the gear type where a token is
  //     ambiguous). A variant that claims one axis twice ("Regular, Long") fails the build.
  //     Write in `attributes` only what the variant does NOT state.
  variant?: string | null;
  // Typed axes the variant doesn't state (an R-value, the rating of a quilt sold one way):
  // fit, size, torso, length, width, temp_f, fill_power, insulation_gsm, r_value, persons,
  // volume_l, capacity_mah, lumens, fuel_g, fuel, year, each in ONE canonical form (validateAttributes: an unknown
  // key, a "20°F", a fill power as a string all fail the build). The build merges these
  // over what it reads from the variant; a value that contradicts the variant fails the
  // CSV check. Vocabulary in shared/catalogAxes.ts, forms in catalogAttributes.ts.
  attributes?: RowAttributes | null;
  // Where a hand-written attribute came from, when it is NOT readable from the row's own
  // `quote` (a maker's spec page for an R-value the cited stockist listing omits). Held to
  // the kcal bar: a real URL plus a verbatim quote, together; either alone fails the build.
  // A value the row's own quote already states needs neither.
  attributes_source_url?: string | null;
  attributes_quote?: string | null;
  // Axes the row's gear type is sold by that the maker does NOT publish a single value for:
  // a garment whose weight names no size, a sack listed by flat dimensions only, a pack sold
  // as a 25–40 L range. Recorded after the page was read, so the audit's to-do list stops
  // naming the row and the next pass doesn't re-read the page. An axis here and in
  // `attributes` at once is an error.
  attributes_unpublished?: AttributeKey[] | null;
  // Where the row's `year` (shared/catalogAxes.ts says what a model year is) was read, when
  // neither the row's own `quote` (the year beside a word that makes it the model's:
  // "2026 model", "MY26", "new for 2026", "version", "edition") nor a year in its source
  // URL's own slug states it. The quote names the year: a launch post's words, or a dated
  // source's date beside what it shows ("archived 2023-04-12: Weight 595 g", "Review,
  // March 2024: the redesigned Mariposa"), or the maker's season code ("Verified · FW26").
  // Its own pair, not attributes_source_url: 412 rows already cite another axis there.
  year_source_url?: string | null;
  year_quote?: string | null;
  // What changed, on the newer of two years of one variant that weigh the same: "new
  // shell fabric", "zip moved to the side". A revision is a changed spec; two years at
  // one weight with nothing named are one product listed twice, and fail the build.
  revision?: string | null;
  // One gear type, one category: every "Sunscreen" row is consumable. A thing filed
  // differently is a different gear type ("Gas lantern" in cook beside "Lantern" in
  // electronics).
  category_hint?: string | null;
  // the item's gear type ("tent", "trekking poles") — REQUIRED: a row without one fails
  // the build.
  common_name?: string | null;
  weight_value?: number;
  weight_unit?: string;
  weight_secondary?: string | null;
  weight_source?: string;
  source_url?: string | null;
  quote?: string;
  // Why the weight is NOT held to its quote, for the few rows whose quote the one reader
  // (shared/catalogQuality quoteWeights) can't back as it stands: "table lists the unit
  // before the figures", "quoted per gaiter, stored as the pair", "community estimate, no
  // maker figure". The quote stays verbatim; the audit lists the row as a warning, and a
  // marker on a row whose quote does back its weight is an error.
  quote_unchecked?: string | null;
  // Per-unit food energy — food rows only. Carries its OWN citation (the weight's
  // source_url/quote often cite a spec page with no nutrition panel): kcal without
  // kcal_source_url + kcal_quote fails the build, same bar the weight is held to.
  kcal?: number | null;
  kcal_source_url?: string | null;
  kcal_quote?: string | null;
}

/** The research file `npm run catalog:graduate` writes: rows an admin verified in the app
 *  (verify_catalog_item) that no other research file has. A research row corrected in the
 *  app goes back into its own file. */
export const GRADUATED_FILE_NAME = "verified-in-app.json";

// The one layout every research file is written in (2026-11-25; until then a file was
// pretty, compact one-row-a-line, or something between, and a script editing rows had to
// learn each). `npm run catalog:format` writes it; tests/catalog-research.test.ts holds
// every file to it; catalog:graduate writes through it.
//   • A row a key a line, nested values inline: "attributes": {"temp_f": 20}.
//   • Keys in ResearchRow's own order; a key the reader doesn't know goes last.
//   • An optional field with nothing to say is left out, never null or "".
const RESEARCH_KEY_ORDER = [
  "brand", "name", "variant", "attributes", "attributes_source_url", "attributes_quote",
  "attributes_unpublished", "year_source_url", "year_quote", "revision", "category_hint", "common_name", "weight_value", "weight_unit",
  "weight_secondary", "weight_source", "source_url", "quote", "quote_unchecked", "kcal", "kcal_source_url", "kcal_quote",
];
const OPTIONAL_KEYS = new Set([
  "variant", "attributes", "attributes_source_url", "attributes_quote", "attributes_unpublished",
  "year_source_url", "year_quote", "revision", "common_name", "weight_secondary", "quote_unchecked", "kcal", "kcal_source_url", "kcal_quote",
]);

/** JSON on one line with a space after every colon and comma, nested values too. */
function inlineJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(inlineJson).join(", ")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inlineJson(x)}`).join(", ")}}`;
  return JSON.stringify(v);
}

/** A research file's text in the house layout. Only its note, `_comment`, and `rows`
 *  are written: a file carrying anything else fails the layout test rather than losing
 *  it quietly. */
export function formatResearchFile(data: { _comment?: unknown; rows: readonly unknown[] }): string {
  const rows = data.rows.map((raw) => {
    const row = raw as Record<string, unknown>;
    const keys = [...RESEARCH_KEY_ORDER.filter((k) => k in row), ...Object.keys(row).filter((k) => !RESEARCH_KEY_ORDER.includes(k))]
      .filter((k) => !(OPTIONAL_KEYS.has(k) && (row[k] == null || row[k] === "")));
    return `    {\n${keys.map((k) => `      ${JSON.stringify(k)}: ${inlineJson(row[k])}`).join(",\n")}\n    }`;
  });
  const comment = data._comment != null ? `  "_comment": ${JSON.stringify(data._comment)},\n` : "";
  return `{\n${comment}  "rows": [${rows.length ? `\n${rows.join(",\n")}\n  ` : ""}]\n}\n`;
}

/** A parsed research file, or a parse error for it. Rows are `[]` when `parseError`
 *  is set; the research checks report it as an error, which holds the build and fails
 *  the audit, so the reader never swallows or logs the failure itself. */
export interface ResearchFile {
  file: string;
  rows: ResearchRow[];
  parseError?: string;
}

const RESEARCH_TEXT_FIELDS = [
  "brand",
  "name",
  "variant",
  "attributes_source_url",
  "attributes_quote",
  "year_source_url",
  "year_quote",
  "revision",
  "category_hint",
  "common_name",
  "weight_unit",
  "weight_secondary",
  "weight_source",
  "source_url",
  "quote",
  "quote_unchecked",
  "kcal_source_url",
  "kcal_quote",
] as const;

/** The reader owns basic JSON shape, so downstream per-row checks can report bad
 * values instead of crashing on an untyped scalar's `.trim()` / `.toLowerCase()`.
 * It deliberately leaves semantic checks (required fields, units, attribute forms)
 * to researchChecks, where their specific diagnostics belong. */
function researchRowProblem(raw: unknown, position: number): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return `row ${position} must be an object`;
  const row = raw as Record<string, unknown>;
  for (const field of RESEARCH_TEXT_FIELDS) {
    const value = row[field];
    if (value != null && typeof value !== "string") return `row ${position} has a non-text ${field}`;
  }
  for (const field of ["weight_value", "kcal"] as const) {
    const value = row[field];
    if (value != null && typeof value !== "number") return `row ${position} has a non-numeric ${field}`;
  }
  if (row.attributes != null && (typeof row.attributes !== "object" || Array.isArray(row.attributes))) {
    return `row ${position} has non-object attributes`;
  }
  if (row.attributes_unpublished != null) {
    if (!Array.isArray(row.attributes_unpublished) || row.attributes_unpublished.some((key) => typeof key !== "string")) {
      return `row ${position} has a non-text attributes_unpublished entry`;
    }
  }
  return null;
}

/** A research row's canonical gear type: its own `common_name`, normalized to the
 *  vocabulary. Blank when the row has none, which the build refuses. */
export const researchGearType = (row: ResearchRow): string => normalizeGearType(row.common_name);

/** The research files under `researchDir`: every `*.json`, sorted by filename. */
export const researchFileNames = (researchDir: string): string[] =>
  readdirSync(researchDir)
    .filter((f) => f.endsWith(".json"))
    .sort();

/** Read + JSON-parse every research file under `researchDir`. Never throws: a file that
 *  won't parse comes back with `parseError` set and `rows: []`. */
export function readResearchFiles(researchDir: string): ResearchFile[] {
  return researchFileNames(researchDir).map((file) => {
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(join(researchDir, file), "utf8"));
      } catch (e) {
        // named as such, because the shape problems below are reported the same way
        // and a well-formed file with one mistyped field must not read as a syntax error
        throw new Error(`invalid JSON: ${(e as Error).message}`);
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error('expected an object with a "rows" array');
      }
      if (!("rows" in parsed)) throw new Error('expected an object with a "rows" array');
      const rows = (parsed as { rows?: unknown }).rows;
      if (!Array.isArray(rows)) throw new Error('expected "rows" to be an array');
      // every bad row, not the first: the whole file is held back until they are all
      // fixed, so one run should name them all
      const problems = rows.map((row, index) => researchRowProblem(row, index + 1)).filter(Boolean);
      if (problems.length) throw new Error(problems.join("; "));
      return { file, rows: rows as ResearchRow[] };
    } catch (e) {
      return { file, rows: [], parseError: (e as Error).message };
    }
  });
}
