// Community intake (Phase 3). Typed (non-catalog) list items are STAGED here on
// the list-save path (best-effort), then a nightly cron promotes any item seen on
// >= K distinct lists into a real community/unverified catalog_items row using the
// median observed weight — with a branded-item gate so generics ("tent", "snacks")
// never get in. The cited spine is never touched (community rows rank below it).

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { catalogCandidates, catalogItems } from "../db/schema";
import {
  categoryForGearType,
  classificationToCategory,
  emergingBrandTokens,
  GARMENT_ZONE,
  GENERIC_GEAR_TERMS,
  isAcceptableTypedItem,
  isBrandedTypedItem,
  median,
  normalizeVariant,
  normKey,
  RANGE_G,
  splitKnownBrand,
} from "../../shared/catalogQuality";
import { buildSearchTerms } from "../../scripts/searchTerms";
import { itemDisplayName } from "../../shared/weights";
import { trigramScore, type CatalogSearchResult } from "../../shared/catalogSearch";
import { bumpUsage, catalogGearTypeCategories, searchCatalog } from "./catalog";
import type { Db } from "./db";

// app/pages/legal.vue tells visitors "three or more different lists": change both together.
const K_DISTINCT_LISTS = 3;
const DEDUP_THRESHOLD = 0.6; // 2x the autocomplete recall floor — bias to a new (recoverable) row
const MIN_WEIGHTS = 2; // need at least this many corroborating weights to set a community weight
/** The most new community rows one night adds, the widest seen first; the rest stay open
 *  for the next. A list costs nothing to make, so three of them are no proof of three
 *  people, and this is what keeps a script's worth of made-up products to a handful a
 *  day that somebody can read (get_catalog_edits has no line for a new row: the search
 *  does). A catalog this size gains a few real ones a week. */
export const MAX_NEW_A_NIGHT = 20;

export const CANDIDATES_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS catalog_candidates (
    id serial PRIMARY KEY,
    norm_key text NOT NULL,
    raw_brand text,
    raw_name text NOT NULL,
    raw_variant text,
    raw_common_name text,
    list_id integer NOT NULL,
    weight_mg bigint,
    classification text,
    promoted_into_id integer,
    rejected_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_candidate_identity ON catalog_candidates (norm_key, list_id)`,
  `CREATE INDEX IF NOT EXISTS idx_candidate_open ON catalog_candidates (norm_key) WHERE promoted_into_id IS NULL AND rejected_at IS NULL`,
];

/** An observation still waiting on a verdict: neither promoted nor rejected. The
 *  predicate idx_candidate_open is built on, said once for every query that means it. */
const isOpen = () => and(isNull(catalogCandidates.promotedIntoId), isNull(catalogCandidates.rejectedAt));
/** The open observations of one norm_key: the rows a verdict on that key settles. */
const openFor = (key: string) => and(eq(catalogCandidates.normKey, key), isOpen());

export interface CandidateObservation {
  brand?: string | null;
  name: string;
  // the typed size or version. Part of the identity: a Long and a Regular of the same
  // quilt are two products with two weights, and one blended community row for both
  // would be wrong for either (the catalog's own identity index is brand+name+variant)
  variant?: string | null;
  // the typed gear type ("Tent"): the promoted row's common_name, so a later pick
  // fills the field, and its search term, so "tent" finds it; and the plausibility
  // band, which the class alone cannot pick (see categoryForGearType)
  commonName?: string | null;
  weightMg?: number | null;
  classification?: string | null;
}

/** Stage typed items from one list. Best-effort + capped; callers wrap in try/catch. */
export async function stageCandidates(
  db: Db,
  listId: number,
  obs: CandidateObservation[],
): Promise<void> {
  const rows = obs
    .filter((o) => o.name && isAcceptableTypedItem({ brand: o.brand, name: o.name }))
    .slice(0, 50)
    .map((o) => ({
      normKey: normKey(itemDisplayName(o.brand, o.name, o.variant)),
      rawBrand: o.brand?.trim() || null,
      rawName: o.name.trim(),
      rawVariant: o.variant?.trim() || null,
      rawCommonName: o.commonName?.trim() || null,
      listId,
      weightMg: typeof o.weightMg === "number" && o.weightMg > 0 ? Math.round(o.weightMg) : null,
      classification: o.classification ?? null,
    }))
    .filter((r) => r.normKey);
  if (!rows.length) return;
  // Dedupe by the upsert key (last observation wins): two staged rows sharing a
  // normKey inside ONE multi-row INSERT would raise Postgres's "ON CONFLICT DO
  // UPDATE command cannot affect row a second time". listId is constant here, so
  // normKey alone is the key.
  const deduped = [...new Map(rows.map((r) => [r.normKey, r])).values()];
  // One multi-row upsert = one round trip (neon-http sends one query per fetch,
  // so the previous per-row loop cost up to 50 sequential round trips on the
  // list-save path). `excluded.*` pulls each conflicting row's own values.
  await db
    .insert(catalogCandidates)
    .values(deduped)
    .onConflictDoUpdate({
      target: [catalogCandidates.normKey, catalogCandidates.listId],
      set: {
        rawBrand: sql`excluded.raw_brand`,
        rawName: sql`excluded.raw_name`,
        rawVariant: sql`excluded.raw_variant`,
        rawCommonName: sql`excluded.raw_common_name`,
        weightMg: sql`excluded.weight_mg`,
        classification: sql`excluded.classification`,
        updatedAt: new Date(),
      },
    });
}

const mode = <T>(arr: T[]): T | undefined => {
  const m = new Map<T, number>();
  let best: T | undefined, bc = 0;
  for (const x of arr) {
    const c = (m.get(x) ?? 0) + 1;
    m.set(x, c);
    if (c > bc) { bc = c; best = x; }
  }
  return best;
};

/**
 * The live catalog rows a product may already be, the likeliest first: the duplicate test
 * the nightly promotion and verify_catalog_item share. A product WITH a size or version
 * only matches a row of that size: the names alone score two sizes of one product as
 * duplicates of each other. One without a size may match any size of the product. And a
 * name that says MORE than the row is a different product, not a duplicate:
 * trigramScore is coverage of the query's trigrams by the target, so "Zpacks Duplex
 * Zip" scored its parent "Duplex" at about 0.75. A word the row lacks refuses the
 * match; a generic noun ("tent") is not such a word. But garments worn on different
 * parts of the body are different products, generic nouns or not: "UL Mittens" is not
 * "UL Shirt", nor "EX Light Down Pants" "EX Light Down Jacket" (GARMENT_ZONE). A row is
 * passed over when both names place a garment and no part of the body is in both; when
 * either places none, or they share one, the words alone decide as before.
 */
export async function catalogMatches(db: Db, brand: string | null, name: string, variant: string | null): Promise<CatalogSearchResult[]> {
  const full = itemDisplayName(brand, name, variant);
  // by the product alone, every size of it: the search reads no variant, and a size in the
  // query only weakens the match it is after
  const matches = await searchCatalog(db, itemDisplayName(brand, name), 50);
  const sizeKey = normKey(variant);
  const tokensOf = (t: string) => normKey(t).split(" ").filter(Boolean);
  const zonesOf = (tokens: string[]) => new Set(tokens.flatMap((t) => GARMENT_ZONE.get(t) ?? []));
  const fullTokens = tokensOf(full);
  const said = fullTokens.filter((t) => !GENERIC_GEAR_TERMS.has(t));
  const worn = zonesOf(fullTokens);
  const scored: { m: CatalogSearchResult; s: number }[] = [];
  for (const m of matches) {
    if (sizeKey && normKey(m.variant) !== sizeKey) continue;
    const target = itemDisplayName(m.brand, m.name, m.variant);
    const targetTokens = tokensOf(target);
    const has = new Set(targetTokens);
    if (said.some((t) => !has.has(t))) continue;
    const targetWorn = zonesOf(targetTokens);
    if (worn.size && targetWorn.size && ![...worn].some((z) => targetWorn.has(z))) continue;
    const s = trigramScore(full, target);
    if (s >= DEDUP_THRESHOLD) scored.push({ m, s });
  }
  return scored.sort((a, b) => b.s - a.s).map(({ m }) => m);
}

interface CorroborateResult {
  scanned: number; promoted: number; merged: number; rejected: number; skipped: number; purged: number;
}

/** The nightly job: promote corroborated typed items into community catalog rows. */
export async function corroborateCatalog(db: Db, maxNew = MAX_NEW_A_NIGHT): Promise<CorroborateResult> {
  const res: CorroborateResult = { scanned: 0, promoted: 0, merged: 0, rejected: 0, skipped: 0, purged: 0 };

  // norm_keys corroborated by >= K distinct lists
  const promotable = await db
    .select({ normKey: catalogCandidates.normKey })
    .from(catalogCandidates)
    .where(isOpen())
    .groupBy(catalogCandidates.normKey)
    .having(sql`count(distinct ${catalogCandidates.listId}) >= ${K_DISTINCT_LISTS}`);
  const keys = promotable.map((p) => p.normKey);
  res.scanned = keys.length;
  // Retention is independent of whether anything is promotable today. In
  // particular, one-off observations never reach K, which used to make their
  // raw typed text live forever because this early return skipped the purge.
  const purgeExpired = async () => {
    const purged = await db.delete(catalogCandidates)
      .where(sql`${catalogCandidates.createdAt} < now() - interval '90 days'`)
      .returning();
    return purged.length;
  };
  if (!keys.length) {
    res.purged = await purgeExpired();
    return res;
  }

  // all open observations for those keys, grouped in JS
  const rows = await db
    .select()
    .from(catalogCandidates)
    .where(and(inArray(catalogCandidates.normKey, keys), isOpen()));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) groups.getOrInsertComputed(r.normKey, () => []).push(r);

  // known catalog brands: the branded-item gate reads the folded set, and the split
  // below wants the catalog's own spelling for each ("Sea to Summit", not "sea to summit")
  const brandRows = await db.selectDistinct({ brand: catalogItems.brand }).from(catalogItems).where(eq(catalogItems.status, "active"));
  const brandSpellings = new Map<string, string>();
  for (const b of brandRows) {
    const key = normKey(b.brand);
    if (key && !brandSpellings.has(key)) brandSpellings.set(key, b.brand!.trim());
  }
  const knownBrands = new Set<string>(brandSpellings.keys());
  // where the verified catalog files each gear type it carries, for the band below
  const filedAs = await catalogGearTypeCategories(db);

  // A new maker must head at least two independently corroborated candidate names.
  // Let Postgres narrow the 90-day intake table to those names first; the small result
  // is all the pure helper needs to decide which leading tokens are trustworthy.
  const emergingRows = await db
    .select({
      normKey: catalogCandidates.normKey,
      rawName: sql<string>`min(${catalogCandidates.rawName})`,
    })
    .from(catalogCandidates)
    .where(isOpen())
    .groupBy(catalogCandidates.normKey)
    .having(sql`count(distinct ${catalogCandidates.listId}) >= 2`);
  const emergingBrands = emergingBrandTokens(
    // Candidate identity includes variant, but brand evidence is per PRODUCT: two
    // sizes of "Frobozz Megapack" corroborate one name, not two makers' products.
    emergingRows.map((row) => ({ normKey: normKey(row.rawName), name: row.rawName })),
  );

  const reject = async (key: string) => {
    await db.update(catalogCandidates).set({ rejectedAt: new Date() }).where(openFor(key));
  };
  const markPromoted = async (key: string, id: number) => {
    await db.update(catalogCandidates).set({ promotedIntoId: id }).where(openFor(key));
  };

  const listsOf = (grp: typeof rows) => new Set(grp.map((r) => r.listId)).size;
  for (const [key, grp] of [...groups].sort(([, a], [, b]) => listsOf(b) - listsOf(a))) {
    const typedName = mode(grp.map((r) => r.rawName))!;
    const typedBrand = mode(grp.filter((r) => r.rawBrand).map((r) => r.rawBrand!)) ?? null;
    // A typed row carries its brand inside the name ("Zpacks Duplex": no brand field
    // on a typed row), so a known brand at the front is split out here, spelled as the
    // catalog spells it, and the community row lands shaped like the cited ones. A
    // row that came with a brand of its own keeps it.
    const split = typedBrand
      ? { brand: typedBrand, name: typedName }
      : splitKnownBrand(typedName, brandSpellings, emergingBrands);
    const rawBrand = split.brand;
    const rawName = split.name;
    // the typed size or version, in the catalog's one style ("Long, 18F"), or none
    const variant = normalizeVariant(mode(grp.filter((r) => r.rawVariant).map((r) => r.rawVariant!)) ?? null) || null;

    // gates: clean + branded (the gate reads the name as typed, brand and all)
    if (!isAcceptableTypedItem({ brand: typedBrand, name: typedName }) || !isBrandedTypedItem({ brand: typedBrand, name: typedName, knownBrands, emergingBrands })) {
      await reject(key); res.rejected++; continue;
    }
    // corroborated, plausible weight
    const weights = grp.map((r) => r.weightMg).filter((w): w is number => typeof w === "number" && w > 0);
    if (weights.length < MIN_WEIGHTS) { res.skipped++; continue; } // leave open for more data
    const med = median(weights);
    // the plausibility band: the typed gear type where it names one ("Tent": up to
    // 3.5 kg), as the verified catalog files it or else by its words, else the class
    // ("other" tops out at 1.6 kg, which rejected a typed 1.7 kg tent for good)
    const commonName = mode(grp.filter((r) => r.rawCommonName).map((r) => r.rawCommonName!)) ?? null;
    const category = categoryForGearType(commonName, filedAs) ?? classificationToCategory(mode(grp.map((r) => r.classification).filter(Boolean) as string[]) ?? null);
    const [lo, hi] = RANGE_G[category] ?? RANGE_G.other ?? ([0, Number.MAX_SAFE_INTEGER] as [number, number]);
    if (med / 1000 < lo || med / 1000 > hi) { await reject(key); res.rejected++; continue; }

    // dedup against the live catalog (fuzzy) → bump usage instead of duplicating
    // (catalogMatches says what counts as the same product; the likeliest is first)
    const [match] = await catalogMatches(db, rawBrand, rawName, variant);
    if (match) {
      await bumpUsage(db, [match.id]);
      await markPromoted(key, match.id);
      res.merged++;
      continue;
    }

    // else create a new community (unverified) row, while tonight has room for one
    if (res.promoted >= maxNew) { res.skipped++; continue; }
    const lists = listsOf(grp);
    try {
      const ins = await db.insert(catalogItems).values({
        brand: rawBrand, name: rawName, variant, categoryHint: category,
        // the typed gear type, as the row's gear type for the next pick, and the search
        // terms the build would give the row, since the search matches brand + name +
        // search_terms and "tent" would otherwise never find a community "Duplex Zip"
        commonName, searchTerms: buildSearchTerms(rawName, category, commonName),
        weightMg: med, weightSource: "community", verified: false, status: "active", usageCount: lists,
      }).returning();
      await markPromoted(key, ins[0]!.id);
      res.promoted++;
    } catch {
      res.skipped++; // identity collision or transient — leave open
    }
  }

  // retention: drop raw typed text after 90 days (it can contain PII)
  res.purged = await purgeExpired();
  return res;
}
