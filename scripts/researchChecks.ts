// Research-level checks — the ones that need the CITED source (weight_value +
// unit, the verbatim quote, kcal_quote), which the built CSV no longer carries.
// Extracted from audit-catalog.ts so the same checks run in THREE places:
//   • `npm run catalog:build` (buildCatalog), which writes nothing while any error stands
//   • `npm run catalog:audit` (and the prod reseed workflow, which aborts on errors)
//   • tests/catalog-research.test.ts, so `npm test` — and therefore CI on every
//     PR — fails on them too. A convention that only a hand-run script enforces
//     is a convention that drifts; this is what makes them hold.
//
// ERRORS gate the build. WARNINGS (weight-range plausibility, quote_unchecked, tents at trail weight, packs at a minimum weight) are for a human.
// Pure and fs-free: the caller reads the files (scripts/research.ts) and passes them in.

import { isAttributeKey, validateAttributes } from "./catalogAttributes";
import type { Finding } from "./catalogChecks";
import { gearLabel } from "./catalogChecks";
import { identityKey, isCitationUrl, isWeightSource, specToMg } from "./catalogCsv";
import { researchGearType, type ResearchFile, type ResearchRow } from "./research";
import { variantYear, withoutYear } from "../shared/modelYear";
import { ATTRIBUTE_KEYS } from "../shared/catalogAxes";
import { CATALOG_CATEGORIES, nearestQuoteFigure, normalizeVariant, quoteBacksWeight, RANGE_G, tidyQuote, weightsInQuote } from "../shared/catalogQuality";
import type { Unit } from "../shared/types";

const WORD_NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };

/** How many servings a food row is. Read, in order: "2 servings" in the variant;
 *  "Servings per container: 2.5" or "contains 2, 25g servings" in the kcal quote; a
 *  container count divided by the serving size ("bottle of 60" ÷ "Serving Size 2
 *  tablets" = 30). Defaults to 1. */
export function servingsOf(variant: string | null | undefined, kcalQuote: string | null | undefined): number {
  const v = variant ?? "";
  const q = kcalQuote ?? "";
  const fromVariant = v.match(/\b(\d+(?:\.\d+)?)\s+servings?\b/i);
  if (fromVariant) return Number(fromVariant[1]);
  const perContainer = q.match(/servings?\s+per\s+(?:container|pouch|package|bottle|bag)\s*[:\-–]?\s*(\d+(?:\.\d+)?)/i);
  if (perContainer) return Number(perContainer[1]);
  const contains = q.match(/contains\s+(\d+)\b[^.]{0,20}?servings?/i);
  if (contains) return Number(contains[1]);
  const inline = q.match(/\b(\d+(?:\.\d+)?|one|two|three|four)\s+servings?\b/i);
  if (inline) return WORD_NUMBER[inline[1]!.toLowerCase()] ?? Number(inline[1]);
  const count = v.match(/\b(?:of|bottle of|bag of|package of|sleeve of)\s*(\d+)\b/i) ?? v.match(/\b(\d+)[- ]?(?:ct|count|pack)\b/i);
  const perServing = q.match(/serving size[:\s]*(\d+)\s+(?:tablets?|pieces?|chews?|bars?|pastries|wafers?|cookies?|packets?)/i);
  if (count && perServing && Number(count[1]) % Number(perServing[1]) === 0) return Number(count[1]) / Number(perServing[1]);
  return 1;
}

/** Does the kcal figure follow from its own quote? True when kcal equals a number in
 *  the quote, or a number in the quote times the row's serving count (a panel gives
 *  per-serving calories; the row stores the whole pouch). */
export function kcalMatchesQuote(kcal: number, kcalQuote: string, servings: number): boolean {
  const nums = [...kcalQuote.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)].map((m) => Number(m[1]!.replace(/,/g, "")));
  return nums.some((n) => n === kcal || n * servings === kcal);
}

// Pouch meals are the food rows where "net vs as-carried" moves the number by
// 20–30 g. Bars and chews are exempt (a wrapper is a gram or two).
const POUCH_MEAL = /^meal$/i;
const AS_CARRIED_EVIDENCE = /total weight|package weight|packaged weight|pouch included|as carried|weighed/i;

// Tents are the shelter rows where a maker prints two figures 100–300 g apart: the
// "trail" or "minimum" weight (fly, inner, poles) and the "packed" / "packaged" / "total"
// / "typical" weight (everything in the box: stakes, guylines, bags). The catalog stores
// the PACKAGED figure, the food rule's "what you carry" applied to shelter (decided
// 2026-09-12). A row that could only be sourced at trail weight says "trail weight" in
// its variant, and the audit lists it as a to-do.
const TRAIL_WEIGHT = /\b(?:min(?:imum)?\.?\s*(?:\(?trail\)?\s*)?weight|trail\s*weight|fly\s*\+\s*inner|fly and inner|without stakes|no stakes)\b/i;
const PACKED_WEIGHT = /\b(?:pack(?:ed|aged)?\s*weight|package\s*weight|total\s*weight|typical\s*weight|full\s*weight|with stakes|including (?:all )?stakes|all[- ]in)\b/i;
const TRAIL_TOKEN = "trail weight";
// A retailer that labels the figure after it: "19oz | 539g (trail)", "688g (minimum)".
const TRAIL_SUFFIX = /(\d+(?:\.\d+)?)\s*(g|kg|oz)\s*\((?:trail|min(?:imum)?)\)/i;

// A figure and its unit as a quote's weight labels are read: "1,340 g", "19oz", "3 lbs".
const FIGURE = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(g|kg|oz|lbs?)`;
const FIGURE_AFTER = new RegExp(String.raw`${FIGURE}\b`, "i");
const FIGURE_BEFORE = new RegExp(String.raw`${FIGURE}\)?\s*\(?\s*$`, "i");
/** A matched figure in grams; any unit but g, kg and oz is pounds. */
const inGrams = (figure: string, unit: string) => {
  const n = parseFloat(figure.replace(/,/g, ""));
  const u = unit.toLowerCase();
  return u === "g" ? n : u === "kg" ? n * 1000 : u === "oz" ? n * 28.3495 : n * 453.592;
};

/** The first gram-equivalent figure after `re` in `q`, or null. */
function figureAfter(q: string, re: RegExp): number | null {
  const i = q.search(re);
  if (i < 0) return null;
  const m = q.slice(i).match(FIGURE_AFTER);
  if (!m) return null;
  let g = inGrams(m[1]!, m[2]!);
  // "3 lb 5 oz": add a trailing ounce remainder
  if (m[2]!.toLowerCase().startsWith("lb")) {
    const rest = q.slice(i + m.index! + m[0].length).match(/^[.,]?\s*,?\s*(\d+(?:\.\d+)?)\s*oz\b/i);
    if (rest) g += parseFloat(rest[1]!) * 28.3495;
  }
  return g;
}
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(8, 0.03 * b);

// Belted packs are the other gear where a maker prints a figure lighter than what ships:
// a "minimum" / "stripped" / "base" weight, or the pack without its belt. The catalog
// stores the pack AS IT SHIPS, every part in the box (hip belt, frame or stays, back pad,
// removable lid), the tent rule applied to packs (decided 2026-11-25). A part the maker
// sells separately stays out. A pack whose belt is optional, or sold both ways, says
// "no hipbelt" / "with hipbelt"; a row that could only be sourced at a stripped figure
// says "minimum" in its variant, and the audit lists it as a to-do.
const BELTED_PACK = /^(?:back|day|fast)pack$/i;
const PACK_MINIMUM = /\b(?:min(?:imum)?\.?(?:\s+usable)?\s*weight|stripped\s*weight|base\s*weight|no\s*(?:hip\s*)?belt|without\s*(?:the\s*)?(?:hip\s*)?belt)\b|\(minimum\)/i;
const PACK_FULL = /\b(?:fully\s*equipped|total\s*weight|total\s+with|packed\s*weight|max(?:imum)?\s*weight|with\s*(?:the\s*)?(?:hip\s*)?belt)\b/i;
const PACK_MIN_TOKEN = "minimum";
const PACK_NO_BELT_TOKEN = "no hipbelt";

/** The figure a label in `q` names: the one right after it ("Minimum Weight: 1340 g"),
 *  else the one right before it ("780g (Minimum Weight)", "1390g without hip belt"),
 *  else the first one after it. A maker writes both orders, often on one page. */
function figureBy(q: string, re: RegExp): number | null {
  const m = re.exec(q);
  if (!m) return null;
  if (/^\s*[:=]?\s*\(?\d/.test(q.slice(m.index + m[0].length))) return figureAfter(q, re);
  const before = q.slice(Math.max(0, m.index - 24), m.index).match(FIGURE_BEFORE);
  return before ? inGrams(before[1]!, before[2]!) : figureAfter(q, re);
}

export function runResearchChecks(files: readonly ResearchFile[]): Finding[] {
  const out: Finding[] = [];
  // a finding is about a file, and within it a row (its identity in the key); the file is
  // kept apart from the message, and the audit prints it in front (findingText)
  const push = (level: Finding["level"], code: string, file: string, about: string, message: string) =>
    out.push({ level, code, message, key: `${code}|${file}|${about}`, file });
  const identity = new Map<string, { g: number; where: string }>();

  for (const { file, rows, parseError } of files) {
    if (parseError) {
      push("error", "json", file, "", parseError);
      continue;
    }
    for (const r of rows) {
      const where = gearLabel(r);
      const key = identityKey(r.brand ?? "", r.name ?? "", r.variant ?? "");
      const err = (code: string, message: string) => push("error", code, file, key, message);
      const warn = (code: string, message: string) => push("warning", code, file, key, message);

      // a row names its product, and files it under a category the catalog has (the sort
      // order, the plausibility band and the food rules all read it)
      if (!(r.name ?? "").trim()) err("name", `${where}: the row has no name`);
      if (!CATALOG_CATEGORIES.includes(r.category_hint ?? "")) err("category", `${where}: category_hint="${r.category_hint ?? ""}" is not one of ${CATALOG_CATEGORIES.join(", ")}`);
      if (!researchGearType(r)) err("common-name", `${where}: no common_name — every catalog row needs a gear type`);

      // hygiene: provenance enum + a real citation URL
      if (!isWeightSource(r.weight_source ?? "")) err("source", `${where}: weight_source="${r.weight_source}"`);
      const url = (r.source_url ?? "").trim();
      if (!isCitationUrl(url)) err("url", `${where}: bad source_url "${url}"`);

      // hygiene: a quote is the page's words as a reader sees them — one line, single
      // spaces, no markup or entities left over from reading the HTML (tidyQuote)
      for (const field of ["quote", "kcal_quote", "attributes_quote", "year_quote"] as const) {
        const q = r[field];
        if (typeof q !== "string") continue;
        if (/<\/?[a-z][^>]*>|&(?:[a-z]+|#\d+);/i.test(q)) err("quote-hygiene", `${where}: ${field} carries HTML — quote the text a reader sees`);
        else if (q !== tidyQuote(q)) err("quote-hygiene", `${where}: ${field} has odd or doubled spaces or line breaks — one line, single spaces`);
      }

      // ATTRIBUTES — typed axes, each in one canonical form. A wrong key, a "20°F", a
      // fill power as a string: all errors here; the CSV check then holds what IS
      // stated to the variant text (a "20F" variant must carry temp_f 20).
      for (const p of validateAttributes(r.attributes)) err("attr", `${where}: ${p}`);
      // a researched attribute cited to another page carries a URL and a quote together
      const aUrl = (r.attributes_source_url ?? "").trim();
      const aQuote = (r.attributes_quote ?? "").trim();
      if (aUrl || aQuote) {
        if (!isCitationUrl(aUrl) || !aQuote) err("attr-cite", `${where}: attributes_source_url and attributes_quote go together (a real URL plus a verbatim quote)`);
        if (!r.attributes || !Object.keys(r.attributes).length) err("attr-cite", `${where}: an attributes citation with no attributes`);
      }
      // an axis recorded as unpublished is a real key, and not one the row also states
      if (r.attributes_unpublished != null) {
        if (!Array.isArray(r.attributes_unpublished) || !r.attributes_unpublished.length) err("attr-unpublished", `${where}: attributes_unpublished must be a non-empty list of axes`);
        else {
          for (const k of r.attributes_unpublished) {
            if (!isAttributeKey(k)) err("attr-unpublished", `${where}: "${k}" is not an axis (one of ${ATTRIBUTE_KEYS.join(", ")})`);
            else if (r.attributes && (r.attributes as Record<string, unknown>)[k] != null) err("attr-unpublished", `${where}: ${k} is both stated in attributes and listed as unpublished`);
          }
        }
      }

      // the cited weight must convert, its unit read as the build reads it (trimmed): a
      // row the build takes isn't refused here for a space the build never saw
      let mg: number;
      try {
        mg = specToMg(Number(r.weight_value), r.weight_unit?.trim() as Unit, r.weight_secondary);
      } catch (e) {
        err("convert", `${where}: ${(e as Error).message}`);
        continue;
      }
      const g = mg / 1000;

      // plausibility (a human's list — heavy boots and per-pair poles are legit)
      const range = RANGE_G[r.category_hint ?? "other"] ?? RANGE_G.other!;
      if (g < range[0] || g > range[1]) {
        warn("range", `${where}: ${g.toFixed(0)} g outside ${r.category_hint} range ${range[0]}–${range[1]} g | ${r.weight_value}${r.weight_unit}`);
      }

      // QUOTE CROSS-CHECK: some figure in the quote within tolerance of the computed
      // value, so a legit secondary figure (packed weight, another size) doesn't
      // false-positive while a real transcription error (no nearby figure) still trips.
      // Every file is held to the rule verify_catalog_item holds a quote to
      // (quoteBacksWeight). A row whose quote that reader can't hold it to carries
      // quote_unchecked with the reason, and stays on the to-do list; once the quote does
      // back the weight, the marker has outlived it.
      const quote = r.quote ?? "";
      const nearest = nearestQuoteFigure(quote, g);
      const backed = quoteBacksWeight(quote, g);
      if (r.quote_unchecked != null) {
        const reason = r.quote_unchecked.trim();
        if (!reason) err("quote-unchecked", `${where}: quote_unchecked needs its reason ("table lists the unit before the figures")`);
        else if (backed) err("quote-unchecked", `${where}: the quote backs ${g.toFixed(0)} g — drop quote_unchecked`);
        else warn("quote-unchecked", `${where}: weight not held to its quote (${reason}) | "${quote.slice(0, 90)}"`);
      } else if (nearest != null && !backed) {
        const figures = weightsInQuote(quote);
        err("quote", `${where}: computed ${g.toFixed(0)} g, nearest quote figure ${nearest.toFixed(0)} g (Δ${Math.abs(g - nearest).toFixed(0)} g) | grams in quote: ${figures.map((n) => n.toFixed(0)).join(", ")} | "${quote.slice(0, 90)}"`);
      }

      // The same identity cited twice, keyed as the row lands in the CSV (trimmed text,
      // the variant normalized, so "M" beside "Medium" is one row): a conflicting weight is
      // a real error, and an agreeing copy is dead research that can't both ship.
      const builtKey = identityKey((r.brand ?? "").trim(), (r.name ?? "").trim(), normalizeVariant(r.variant ?? ""));
      const prev = identity.get(builtKey);
      if (prev) {
        if (Math.abs(prev.g - g) > Math.max(8, 0.02 * g)) err("dup", `${where}: ${g.toFixed(0)} g conflicts with ${prev.g.toFixed(0)} g from ${prev.where}`);
        else err("dup-row", `${where}: same identity already cited in ${prev.where} — delete one`);
      } else {
        identity.set(builtKey, { g, where: `${file}: ${where}` });
      }

      // KCAL — held to the weight's bar: food only, a whole number for one retail unit (the
      // largest here, multi-serving pouches, sit under 1,500), cited from its own page (a
      // spec page rarely shows a nutrition panel), and readable out of that quote (per
      // pouch, or per serving × servings).
      if (r.kcal != null) {
        const kq = (r.kcal_quote ?? "").trim();
        if (!Number.isInteger(r.kcal) || r.kcal <= 0 || r.kcal > 10_000) err("kcal-range", `${where}: kcal must be a whole number from 1 to 10000, got ${r.kcal}`);
        else {
          if (r.category_hint !== "consumable") err("kcal-not-food", `${where}: kcal on a ${r.category_hint ?? "uncategorized"} row — calories go on consumables only`);
          if (!isCitationUrl((r.kcal_source_url ?? "").trim()) || !kq) err("kcal-cite", `${where}: kcal needs its own kcal_source_url and kcal_quote`);
          if (kq && !kcalMatchesQuote(r.kcal, kq, servingsOf(r.variant, kq))) {
            err("kcal-quote", `${where}: kcal ${r.kcal} is not in its quote (nor a per-serving figure × ${servingsOf(r.variant, kq)} servings) | "${kq.slice(0, 90)}"`);
          }
        }
      }

      // FOOD WEIGHT BASIS — a pouch meal stores what you carry (pouch included) or
      // says "net". Either the quote shows a packaged/weighed figure, or the variant
      // carries "net"; a row that does neither is ambiguous about 20–30 g.
      const gearType = researchGearType(r);
      const isPouchMeal = (r.category_hint ?? "").toLowerCase() === "consumable" && POUCH_MEAL.test(gearType);
      if (isPouchMeal) {
        const saysNet = (r.variant ?? "").split(/,\s*/).includes("net");
        const evidence = AS_CARRIED_EVIDENCE.test(r.quote ?? "");
        if (!saysNet && !evidence) {
          err("food-weight-basis", `${where}: a pouch meal must either cite a packaged/weighed figure ("total weight", "pouch included", "weighed") or say "net" in its variant`);
        }
        if (saysNet && evidence) {
          err("food-weight-basis", `${where}: the quote shows an as-carried figure — store it and drop "net"`);
        }
      }

      // TENT WEIGHT BASIS — a tent row stores the packaged weight (everything in the box).
      // Read from the quote: the figure after a "trail"/"minimum" label and the figure
      // after a "packed"/"total"/"typical" label. Storing the trail figure when the packed
      // one is on the page is an error; a row that could only be sourced at trail weight
      // says "trail weight" in its variant and is listed as a to-do.
      if (/^tent$/i.test(gearType)) {
        const q = r.quote ?? "";
        const saysTrail = (r.variant ?? "").split(/,\s*/).includes(TRAIL_TOKEN);
        const trail = figureAfter(q, TRAIL_WEIGHT);
        const packed = figureAfter(q, PACKED_WEIGHT);
        // the stored figure is the trail one when it matches the figure after a trail label,
        // or when the quote calls its only figure a minimum weight and gives no packed one
        const suffix = TRAIL_SUFFIX.exec(q);
        const labelledAfter = suffix ? inGrams(suffix[1]!, suffix[2]!) : null;
        const storedIsTrail = (trail != null
          ? near(g, trail) && !(packed != null && near(g, packed))
          : packed == null && TRAIL_WEIGHT.test(q))
          || (labelledAfter != null && near(g, labelledAfter) && !(packed != null && near(g, packed)));
        if (saysTrail) {
          if (packed != null) err("tent-weight-basis", `${where}: the quote shows a packaged figure (${packed.toFixed(0)} g) — store it and drop "trail weight"`);
          else warn("tent-trail-weight", `${where}: stored at trail weight — find the packaged weight (maker "packed" / "total" / "typical" weight) and drop "trail weight"`);
        } else if (storedIsTrail) {
          err("tent-weight-basis", packed != null
            ? `${where}: ${g.toFixed(0)} g is the trail/minimum weight; the packaged weight on the same page is ${packed.toFixed(0)} g — store that`
            : `${where}: ${g.toFixed(0)} g is the trail/minimum weight — find the packaged weight, or say "trail weight" in the variant`);
        }
      }

      // PACK WEIGHT BASIS — a belted pack stores the pack as it ships. Read from the quote
      // as the tent rule is: the figure a "minimum"/"stripped"/"base"/"no belt" label names
      // and the one a "total"/"fully equipped"/"with hip belt" label names. Storing the
      // minimum when the full figure is on the page is an error; so is storing it unlabelled.
      if (BELTED_PACK.test(gearType)) {
        const q = r.quote ?? "";
        const tokens = (r.variant ?? "").split(/,\s*/);
        const saysMin = tokens.includes(PACK_MIN_TOKEN);
        const min = figureBy(q, PACK_MINIMUM);
        const full = figureBy(q, PACK_FULL);
        const storedIsMin = min != null ? near(g, min) && !(full != null && near(g, full)) : full == null && PACK_MINIMUM.test(q);
        if (saysMin) {
          if (full != null) err("pack-weight-basis", `${where}: the quote shows the full pack (${full.toFixed(0)} g) — store it and drop "minimum"`);
          else warn("pack-minimum-weight", `${where}: stored at a minimum weight — find the weight as it ships (hip belt, frame and lid included) and drop "minimum"`);
        } else if (storedIsMin && !tokens.includes(PACK_NO_BELT_TOKEN)) {
          err("pack-weight-basis", full != null
            ? `${where}: ${g.toFixed(0)} g is the pack's minimum; the full weight on the same page is ${full.toFixed(0)} g — store that`
            : `${where}: ${g.toFixed(0)} g is the pack's minimum — find the weight as it ships, or say "minimum" (or "no hipbelt", when the belt is optional) in the variant`);
        }
      }
    }
  }
  out.push(...runYearChecks(files));
  return out;
}

// --- MODEL YEARS (2026-12-05) ------------------------------------------------------
// What a model year is lives on `year` in shared/catalogAxes.ts. A row states one in
// `attributes.year`, or in its variant where the catalog holds two years of the product.

/** A year's word in a quote: the year beside something that makes it the model's, within
 *  a few words either side ("2026 model", "new for 2026", "the 2024 Kindle", "MY26"), or a
 *  season code. */
function quoteNamesYear(q: string, year: number): boolean {
  const yy = String(year).slice(2);
  if (new RegExp(String.raw`\bMY ?'?(?:${year}|${yy})\b`, "i").test(q)) return true;
  if (seasonNamesYear(q, year)) return true;
  const CUE = String.raw`(?:model|version|edition|release[ds]?|new|launch(?:ed)?|update[ds]?|redesign(?:ed)?|for)`;
  return new RegExp(String.raw`\b${CUE}\b[^.;]{0,40}?\b${year}\b|\b${year}\b[^.;]{0,40}?\b${CUE}\b`, "i").test(q);
}

/** A maker's season code, the way a collection is labelled: "FW26", "SS25", "AW 25", "FW2026"
 *  (2026-12-10: Samaya prints "Verified · FW26" under each figure). Uppercase and standing
 *  alone, so a SKU that ends in one ("RAD2P0UTWFW26") is a product code, not a label. */
function seasonNamesYear(q: string, year: number): boolean {
  const yy = String(year).slice(2);
  return new RegExp(String.raw`\b(?:SS|FW|AW|FA|SP|SU|HO) ?'?(?:${year}|${yy})\b`).test(q);
}

/** A year the URL's own slug states: the last path segment, inside a web.archive.org
 *  capture the captured page's, never an image, never a segment that is only digits (a
 *  blog's /2024/10/16/, an id). "…/alpine-guide-primaloft-hoody-mens-2024" states 2024. */
export function slugYear(url: string | null | undefined, year: number): boolean {
  let u = (url ?? "").trim();
  const archived = /^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\/(.+)$/i.exec(u);
  if (archived) u = archived[1]!;
  let path: string;
  try {
    path = new URL(u).pathname;
  } catch {
    return false;
  }
  const last = path.split("/").filter(Boolean).pop() ?? "";
  if (/\.(?:jpe?g|png|webp|gif|svg|avif)$/i.test(last) || /^\d+$/.test(last)) return false;
  return new RegExp(String.raw`(?:^|[-_])${year}(?=[-_.]|$)`).test(last);
}

export function runYearChecks(files: readonly ResearchFile[]): Finding[] {
  const out: Finding[] = [];
  type Row = { r: ResearchRow; file: string; where: string; year: number | null; vYear: number | null; mg: number | null };
  const groups = new Map<string, Row[]>();
  for (const { file, rows, parseError } of files) {
    if (parseError) continue;
    for (const r of rows) {
      const where = gearLabel(r);
      const err = (code: string, message: string) => out.push({ level: "error", code, message, key: `${code}|${file}|${identityKey(r.brand ?? "", r.name ?? "", r.variant ?? "")}`, file });
      const vYear = variantYear(r.variant);
      const aYear = typeof r.attributes?.year === "number" ? r.attributes.year : null;
      const year = aYear ?? vYear;
      const yUrl = (r.year_source_url ?? "").trim();
      const yQuote = (r.year_quote ?? "").trim();

      if (r.category_hint === "consumable") {
        if (year != null || yUrl || yQuote || r.revision) err("year-on-food", `${where}: food and fuel carry no model year`);
        continue;
      }
      if (yUrl || yQuote) {
        if (!isCitationUrl(yUrl) || !yQuote) err("year-cite", `${where}: year_source_url and year_quote go together (a real URL plus a verbatim quote)`);
        else if (year == null) err("year-cite", `${where}: a year citation with no year`);
        else if (!yQuote.includes(String(year)) && !seasonNamesYear(yQuote, year)) err("year-cite", `${where}: year_quote doesn't name ${year}`);
      }
      if (year != null && !yQuote && !quoteNamesYear(r.quote ?? "", year) && !slugYear(r.source_url, year)) {
        err("year-uncited", `${where}: model year ${year} isn't stated by the quote, the source URL's own slug, or a year_source_url + year_quote`);
      }
      if (r.revision != null && !String(r.revision).trim()) err("year-revision", `${where}: an empty revision — name what changed, or leave the key out`);

      let mg: number | null = null;
      try {
        mg = specToMg(Number(r.weight_value), r.weight_unit?.trim() as Unit, r.weight_secondary);
      } catch {
        /* the weight check reports it */
      }
      const key = identityKey((r.brand ?? "").trim(), (r.name ?? "").trim(), withoutYear(normalizeVariant(r.variant ?? "")));
      groups.getOrInsertComputed(key, () => []).push({ r, file, where, year, vYear, mg });
    }
  }

  for (const rows of groups.values()) {
    const dated = rows.filter((x) => x.vYear != null);
    const errAt = (x: Row, code: string, message: string) =>
      out.push({ level: "error", code, message, key: `${code}|${x.file}|${identityKey(x.r.brand ?? "", x.r.name ?? "", x.r.variant ?? "")}`, file: x.file });
    // one year in the variant means every row of that variant states one
    if (dated.length) for (const x of rows) if (x.vYear == null) errAt(x, "year-sibling", `${x.where}: another row of this variant states its model year (${dated.map((d) => d.vYear).join(", ")}) — state this one's too`);
    // two years at one weight are one product listed twice, unless the newer names a change
    const byYear = [...dated].sort((a, b) => a.vYear! - b.vYear!);
    for (let i = 1; i < byYear.length; i++) {
      const prev = byYear[i - 1]!;
      const cur = byYear[i]!;
      if (prev.mg != null && prev.mg === cur.mg && !(cur.r.revision ?? "").trim()) {
        errAt(cur, "year-same-weight", `${cur.where}: weighs what the ${prev.vYear} does — a revision is a changed spec: name it in \`revision\`, or keep one row`);
      }
    }
    // a revision note belongs on the newer of two years
    for (const x of rows) {
      if (!(x.r.revision ?? "").trim()) continue;
      if (x.vYear == null || !dated.some((d) => d.vYear! < x.vYear!)) errAt(x, "year-revision", `${x.where}: \`revision\` names what changed from an older year, and no older year of this variant is in the catalog`);
    }
  }
  return out;
}
