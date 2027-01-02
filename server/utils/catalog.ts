// Catalog (Phase 2) — schema bootstrap + fuzzy autocomplete search.
//
// The catalog table DDL is single-sourced here (CATALOG_DDL) and spread into
// db.ts's one schema list, which useDb() ensures.
//
// FUZZY SEARCH — one ranker (shared/catalogSearch.ts), fed two ways:
//   • Neon (prod): the ranker's own gate, trigram coverage, asked in SQL (recallCatalog),
//     so only the rows that could rank cross the wire.
//   • PGlite (local dev): the whole active catalog, gated and ranked in JS. The gate's
//     SQL needs unaccent, a contrib extension PGlite only has when its constructor is
//     handed it, and that constructor is the shared lists DB path.
// Engine is detected via DATABASE_URL, the same signal db.ts uses.

import { MAX_URL_LEN, safeUrl } from "../../shared/trailLink";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { catalogEdits, catalogItems } from "../db/schema";
import { itemDisplayName } from "../../shared/weights";
import { enoughToSearch, foldForSearch } from "../../shared/searchText";
import { UNIT_WEIGHT_MAX_MG, isCatalogId } from "../../shared/ops";
import { toIso } from "./time";
import type { Db } from "./db";
import {
  SEARCH_LIMIT,
  SIM_THRESHOLD,
  rankCandidates,
  searchQuery,
  type CatalogSearchResult,
  type LocalCatalogRow,
  toCatalogResult,
} from "../../shared/catalogSearch";
import { WEIGHT_SOURCES, type RecentChange } from "../../shared/types";
import { catalogCategories } from "../../shared/catalogQuality";
import { compareVersions } from "../../shared/catalogProducts";
import { parseAttributeCell } from "../../shared/catalogSpecs";
import { variantYear } from "../../shared/modelYear";

/** One label column of the VERIFIED active rows, distinct and sorted, blanks dropped:
 *  the read behind both vocabularies below. Labels only, never a product row. */
async function verifiedLabels(
  db: Db,
  col: typeof catalogItems.commonName | typeof catalogItems.brand,
): Promise<string[]> {
  const rows = await db.selectDistinct({ label: col })
    .from(catalogItems)
    .where(and(eq(catalogItems.status, "active"), eq(catalogItems.verified, true)))
    .orderBy(col);
  return rows.flatMap(({ label }) => label?.trim() ? [label] : []);
}

/**
 * The gear-type vocabulary the editor's datalist suggests (#382), without downloading a
 * product row: the distinct gear types of the VERIFIED active rows — the seeded ones,
 * whose labels scripts/gearTypes.ts sentence-cases and de-drifts at build. A community
 * row promoted from typed items keeps its gear type as people typed it (candidates.ts),
 * so reading those here would offer "tent", "Tents" and "shelter" back as suggestions:
 * the drift the suggestions exist to stop.
 */
export const catalogGearTypes = (db: Db): Promise<string[]> => verifiedLabels(db, catalogItems.commonName);

/** Every maker the verified catalog names, distinct and sorted: the vocabulary My Gear's
 *  edit dialog offers under its Brand field, the way catalogGearTypes feeds Gear type.
 *  Labels only, the same verified-and-active rows. */
export const catalogBrands = (db: Db): Promise<string[]> => verifiedLabels(db, catalogItems.brand);

/** Where the verified catalog files each gear type it carries (catalogCategories), for
 *  categoryForGearType: the same verified-and-active rows, their two label columns only. */
export async function catalogGearTypeCategories(db: Db): Promise<Map<string, string>> {
  const rows = await db
    .select({ commonName: catalogItems.commonName, categoryHint: catalogItems.categoryHint })
    .from(catalogItems)
    .where(and(eq(catalogItems.status, "active"), eq(catalogItems.verified, true)));
  return catalogCategories(rows);
}

const isNeon = () => Boolean(process.env.DATABASE_URL);

// Safe on BOTH PGlite and Neon. The unaccent extension is created separately (Neon only).
export const CATALOG_DDL: string[] = [
  // search_terms — derived noun + locale/synonym aliases (scripts/searchTerms.ts),
  // folded into the fuzzy match.
  //
  // common_name — the row's gear type ("tent", "trekking poles"), authored per research
  // row, which a pick pre-fills onto a list item.
  //
  // kcal — cited per-unit food energy (food rows only; null elsewhere).
  //
  // verified_by + source_quote — an in-app verification (verify_catalog_item): the
  // admin account behind it, and the maker's words for the weight. Null on every
  // seeded and community row; see schema.ts for what verified_by means to the seed.
  //
  // attributes — the row's typed axes as the CSV writes them, what My Gear shows as a
  // piece's specs (schema.ts).
  //
  // seed_weight_mg + seed_source_url — what the research last said of the row, written
  // only by the seed (schema.ts).
  //
  // year_source_url + year_quote — an in-app row's model-year citation (schema.ts).
  `CREATE TABLE IF NOT EXISTS catalog_items (
    id serial PRIMARY KEY,
    brand text,
    name text NOT NULL,
    variant text,
    category_hint text,
    weight_mg bigint NOT NULL,
    weight_source text NOT NULL CHECK (weight_source IN (${WEIGHT_SOURCES.map((s) => `'${s}'`).join(",")})),
    source_url text,
    product_url text,
    verified boolean NOT NULL DEFAULT false,
    usage_count integer NOT NULL DEFAULT 0,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','merged','removed')),
    merged_into_id integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    search_terms text,
    common_name text,
    kcal integer,
    verified_by integer,
    source_quote text,
    attributes text,
    seed_weight_mg bigint,
    seed_source_url text,
    year_source_url text,
    year_quote text
  )`,
  // identity for idempotent upsert — coalesce so NULL brand/variant compare equal
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_identity ON catalog_items ((coalesce(brand,'')), name, (coalesce(variant,'')))`,
  // The ranking index no query has ordered by since ranking left SQL for rankCandidates.
  // Delete this statement once it has deployed.
  `DROP INDEX IF EXISTS idx_catalog_rank`,
  // catalog_edits — the wiki history (Phase 3); see schema.ts for the rationale.
  // undo — an in-app verification's prior row fields, for revert_catalog_edit (schema.ts)
  `CREATE TABLE IF NOT EXISTS catalog_edits (
    id serial PRIMARY KEY,
    catalog_item_id integer NOT NULL,
    old_weight_mg bigint NOT NULL,
    new_weight_mg bigint NOT NULL,
    source_url text,
    reason text,
    status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','proposed','reverted','rejected','superseded')),
    created_at timestamptz NOT NULL DEFAULT now(),
    undo jsonb
  )`,
  `CREATE INDEX IF NOT EXISTS idx_catalog_edits_item ON catalog_edits (catalog_item_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_catalog_edits_recent ON catalog_edits (created_at DESC)`,
];

// Neon ships unaccent; PGlite has it only when asked (see the file header), so it is
// Neon-only. It folds diacritics (ä→a) at query time so an accented brand ("Fjällräven")
// matches its plain spelling, as the fold in shared/searchText.ts does. It is used in an
// expression, not an index, so its STABLE volatility is fine.
export const CATALOG_NEON_DDL: string[] = [`CREATE EXTENSION IF NOT EXISTS unaccent`];

/** The marks catalog names carry that the search fold reads as a space
 *  (tests/catalogRecall.test.ts holds the seed to this list). A mark missing here costs
 *  the word beside it two trigrams of recall, no more. */
export const FOLDED_MARKS = [..."-'._+()&/%•#:!,\"*"];

/**
 * STAGE 1 of searchCatalog on Neon, recall only: every active row whose words cover
 * enough of the query's trigrams, which is rankCandidates' own gate (`coverage`) asked
 * in SQL. The words are laid out as `coverage` lays them, two spaces before each and one
 * after, so a trigram is in the row exactly when it is a substring.
 *
 * Not pg_trgm's word_similarity(), which this was: it scores every extent of every row,
 * about 85 of the 90 ms a search of 4,358 rows took, and no index can serve it. The
 * substring tests take a third of that, and being the ranker's own rule they never drop a
 * row it would have kept, where word_similarity did for about one query in fifty.
 *
 * EVERY gated row comes back, with no ORDER BY or LIMIT: common words ("pro", "tent") tie
 * hundreds of rows, so a cut here would be arbitrary among the ties and could drop a
 * verified or well-used row the ranker would have put first.
 *
 * MATERIALIZED, or Postgres folds the row's text again for every trigram.
 */
export async function recallCatalog(db: Db, q: string): Promise<LocalCatalogRow[]> {
  const { grams } = searchQuery(q);
  if (!grams.length) return [];
  let text = sql`lower(unaccent(' ' || coalesce(brand,'') || ' ' || name || ' ' || coalesce(search_terms,'') || ' '))`;
  for (const mark of FOLDED_MARKS) text = sql`replace(${text}, ${sql.raw(`'${mark.replace("'", "''")}'`)}, ' ')`;
  const hits = sql.join(grams.map((g) => sql`(strpos(words, ${g}) > 0)::int`), sql` + `);
  // the nudge keeps a product like 0.3 × 10 from landing a hair over the whole number
  const enough = Math.ceil(grams.length * SIM_THRESHOLD - 1e-9);
  const res = await db.execute(sql`
    with folded as materialized (
      select id, brand, name, variant, weight_mg, weight_source, verified, usage_count, search_terms, common_name, category_hint, kcal,
        replace(${text}, ' ', '  ') as words
      from catalog_items
      where status = 'active'
    )
    select id, brand, name, variant, weight_mg, weight_source, verified, usage_count, search_terms, common_name, category_hint, kcal
    from folded
    where ${hits} >= ${sql.raw(String(enough))}
  `);
  return normalizeRows(res);
}

/**
 * Fuzzy autocomplete. Two stages that share ONE ranking (shared/catalogSearch.ts):
 * SQL/scan does coarse recall, then rankCandidates() does the fine ordering
 * (relevance-tier cascade: tier → verified → usage_count → similarity → id, then the kind-of-gear diversity cap) and
 * caps to `limit`. SQL recall on Neon; whole-table JS on PGlite (see file
 * header). Keeping the order in rankCandidates() — not in SQL — is what makes the
 * "prod and offline must never diverge" invariant real instead of hand-mirrored.
 */
export async function searchCatalog(
  db: Db,
  rawQuery: unknown,
  limit = SEARCH_LIMIT, // same default as the offline ranker — counts can't drift
  // How the ranked rows are cut: by row (the default: what the connector and the
  // candidate dedup read) or by product, each with every version (rankProducts, what
  // the editor's menu asks for). Recall is the same either way.
  rank: typeof rankCandidates = rankCandidates,
): Promise<CatalogSearchResult[]> {
  const q = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!enoughToSearch(q)) return []; // 1 char is too noisy for trigrams, unless it is a word

  if (isNeon()) return rank(await recallCatalog(db, q), q, limit);

  // PGlite: load the bounded active catalog and rank in JS — the SAME ranking the
  // offline client uses (rankCandidates is the shared source of truth).
  const rows = await db.select().from(catalogItems).where(eq(catalogItems.status, "active"));
  return rank(rows, q, limit);
}

/**
 * Every active row, in the autocomplete's result shape — the pool the import matcher
 * indexes by exact name (shared/catalogMatch.ts). The same whole-table read the PGlite
 * search path makes: the catalog is small and bounded, and an import is rare.
 */
export async function activeCatalogRows(db: Db): Promise<CatalogSearchResult[]> {
  const rows = await db.select().from(catalogItems).where(eq(catalogItems.status, "active"));
  return rows.map(toCatalogResult);
}

/** One variant of a product, with its citation: what the MCP product tool hands back. */
interface ProductVariant {
  id: number;
  variant: string | null;
  weightMg: number;
  weightSource: string;
  sourceUrl: string | null;
  verified: boolean;
  kcal: number | null;
}
interface CatalogProduct {
  brand: string | null;
  name: string;
  commonName: string | null;
  categoryHint: string | null;
  variants: ProductVariant[];
}

/**
 * One product and every active variant of it, by a row id (its siblings come along)
 * or by brand and name. A product is the rows sharing a folded brand and an
 * exact, case-insensitive name: the identity index is (brand, name, variant), and
 * this is that index minus its last column. Null when nothing matches.
 */
export async function productVariants(
  db: Db,
  ref: { id?: number; brand?: string; name?: string },
): Promise<CatalogProduct | null> {
  let anchor: { brand: string | null; name: string } | undefined;
  if (ref.id) {
    const rows = await db
      .select({ brand: catalogItems.brand, name: catalogItems.name })
      .from(catalogItems)
      .where(and(eq(catalogItems.id, ref.id), eq(catalogItems.status, "active")))
      .limit(1);
    anchor = rows[0];
  } else if (ref.name) {
    anchor = { brand: ref.brand ?? null, name: ref.name };
  }
  if (!anchor) return null;
  const rows = await db
    .select({
      id: catalogItems.id,
      brand: catalogItems.brand,
      name: catalogItems.name,
      variant: catalogItems.variant,
      commonName: catalogItems.commonName,
      categoryHint: catalogItems.categoryHint,
      weightMg: catalogItems.weightMg,
      weightSource: catalogItems.weightSource,
      sourceUrl: catalogItems.sourceUrl,
      verified: catalogItems.verified,
      kcal: catalogItems.kcal,
    })
    .from(catalogItems)
    .where(and(eq(catalogItems.status, "active"), sql`lower(${catalogItems.name}) = lower(${anchor.name})`));
  const wantBrand = foldForSearch(anchor.brand ?? "");
  const siblings = rows
    .filter((r) => foldForSearch(r.brand ?? "") === wantBrand)
    .sort(compareVersions);
  const first = siblings[0];
  if (!first) return null;
  return {
    brand: first.brand,
    name: first.name,
    commonName: first.commonName ?? null,
    categoryHint: first.categoryHint ?? null,
    variants: siblings.map((r) => ({
      id: r.id,
      variant: r.variant,
      weightMg: Number(r.weightMg),
      weightSource: r.weightSource,
      sourceUrl: r.sourceUrl ?? null,
      verified: r.verified,
      kcal: r.kcal ?? null,
    })),
  };
}

/**
 * Active catalog rows by id, in the search result's shape: what a row LINKED to the
 * catalog takes from it (the cited weight, the brand, the variant, the gear type),
 * the way a pick in the editor does. Ids that name nothing are simply absent.
 * `anyStatus` reads retired rows too: a piece linked to one still holds what it gave.
 */
export async function catalogRowsById(db: Db, ids: readonly number[], anyStatus = false): Promise<Map<number, CatalogSearchResult>> {
  const wanted = [...new Set(ids.filter(isCatalogId))];
  if (!wanted.length) return new Map();
  const rows = await db
    .select()
    .from(catalogItems)
    .where(anyStatus ? inArray(catalogItems.id, wanted) : and(inArray(catalogItems.id, wanted), eq(catalogItems.status, "active")));
  return new Map(rows.map((r) => [r.id, toCatalogResult(r)]));
}

/**
 * The live row each id now means, keyed by the id asked for: the row itself while it is
 * active, the row it was retired into while it is `merged`, absent when it was retired
 * with no successor or never existed. One hop is the whole walk: every seed aims each
 * retired row straight at a live one (scripts/seedRetire.ts), so a pointer at a row that
 * has itself retired lasts only until the next seed, and reads as absent until then.
 *
 * What every reader of a stored link goes through, because the seed retires rather than
 * deletes and a list row keeps the id it was picked under. The common case, every id
 * still active, costs the one query catalogRowsById would.
 */
export async function liveCatalogRows(db: Db, ids: readonly number[]): Promise<Map<number, CatalogSearchResult>> {
  const out = new Map<number, CatalogSearchResult>();
  for (const [id, row] of await liveRowsById(db, ids, LINKED_COLUMNS)) out.set(id, toCatalogResult(row));
  return out;
}

/** Each id's live row's typed axes (the `attributes` cell), following merges the way
 *  liveCatalogRows does; ids whose live row has none are left out. My Gear's specs.
 *  Reads the cell and what following a merge needs, not the search fields. */
export async function liveCatalogAttributes(db: Db, ids: readonly number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (const [id, row] of await liveRowsById(db, ids, SPEC_COLUMNS)) if (row.attributes) out.set(id, row.attributes);
  return out;
}

/**
 * What a LINKED row reads of the catalog, rather than the whole row: the citations and
 * the seed's own bookkeeping (the source and seed URLs, the quote, the timestamps) were
 * about half of every row read, and nothing on these paths shows them. MERGE_COLUMNS is
 * what walking a retired row to its successor needs, and every read takes it; the list
 * reads (liveCatalogRows, behind every list a share link or the editor opens and the
 * autosave's echo) add the search result's fields (toCatalogResult, whose row type
 * carries usage_count), and My Gear's specs add only the specs cell.
 */
const MERGE_COLUMNS = { id: catalogItems.id, status: catalogItems.status, mergedIntoId: catalogItems.mergedIntoId };
const SPEC_COLUMNS = { ...MERGE_COLUMNS, attributes: catalogItems.attributes };
const LINKED_COLUMNS = {
  ...MERGE_COLUMNS,
  brand: catalogItems.brand,
  name: catalogItems.name,
  variant: catalogItems.variant,
  weightMg: catalogItems.weightMg,
  weightSource: catalogItems.weightSource,
  verified: catalogItems.verified,
  usageCount: catalogItems.usageCount,
  searchTerms: catalogItems.searchTerms,
  commonName: catalogItems.commonName,
  categoryHint: catalogItems.categoryHint,
  kcal: catalogItems.kcal,
};
type CatalogRow = typeof catalogItems.$inferSelect;
/** A row read through one of the column sets above. */
type RowOf<C> = Pick<CatalogRow, keyof C & keyof CatalogRow>;

async function liveRowsById<C extends typeof MERGE_COLUMNS>(
  db: Db,
  ids: readonly number[],
  columns: C,
): Promise<Map<number, RowOf<C>>> {
  const asked = [...new Set(ids.filter(isCatalogId))];
  const out = new Map<number, RowOf<C>>();
  if (!asked.length) return out;
  const read = async (some: number[]) =>
    (await db.select(columns).from(catalogItems).where(inArray(catalogItems.id, some))) as unknown as RowOf<C>[];
  const rows = await read(asked);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const successorOf = (r: RowOf<C>) => (r.status === "merged" && isCatalogId(r.mergedIntoId) ? r.mergedIntoId : null);
  const targets = [...new Set(rows.map(successorOf).filter((id): id is number => id != null && !byId.has(id)))];
  if (targets.length) {
    for (const r of await read(targets)) byId.set(r.id, r);
  }
  for (const id of asked) {
    const row = byId.get(id);
    const successor = row && successorOf(row);
    const live = successor != null ? byId.get(successor) : row;
    if (live?.status === "active") out.set(id, live);
  }
  return out;
}

/**
 * Increment usage_count for catalog rows that were just added to a list. This is
 * what makes autocomplete self-improve: the gear people actually carry floats to
 * the top of the ranking. Best-effort + bounded; works on PGlite + Neon.
 */
export async function bumpUsage(db: Db, ids: number[]): Promise<void> {
  const clean = [...new Set(ids.filter(isCatalogId))].slice(0, 50);
  if (!clean.length) return;
  await db
    .update(catalogItems)
    .set({ usageCount: sql`usage_count + 1`, updatedAt: new Date() })
    .where(inArray(catalogItems.id, clean));
}

/** Normalize the recall-pool rows across drivers (neon-http vs pglite execute())
 *  into LocalCatalogRow — the shape rankCandidates() consumes. usage_count is
 *  carried through for the re-rank; rankCandidates() strips it from the returned
 *  CatalogSearchResult, so the public result shape is unchanged. */
function normalizeRows(res: unknown): LocalCatalogRow[] {
  const rows = (Array.isArray(res) ? res : (res as { rows?: unknown[] }).rows) ?? [];
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    brand: (r.brand as string | null) ?? null,
    name: String(r.name),
    variant: (r.variant as string | null) ?? null,
    weightMg: Number(r.weight_mg),
    weightSource: String(r.weight_source),
    verified: Boolean(r.verified),
    usageCount: Number(r.usage_count),
    searchTerms: (r.search_terms as string | null) ?? null,
    commonName: (r.common_name as string | null) ?? null,
    categoryHint: (r.category_hint as string | null) ?? null,
    // null-guarded: Number(null) is 0, and 0 would read as a claimed calorie count
    kcal: r.kcal == null ? null : Number(r.kcal),
  }));
}

// ===========================================================================
// Trust-tiered wiki corrections (Phase 3) — "fix a wrong weight for everyone".
// (A) personal weight overrides live in the user's list and never come here.
// (B) a "fix for everyone" lands here: uncited/community values are wiki-open
// (apply instantly); a verified value only auto-applies with a citation from a
// trusted manufacturer/retailer domain — otherwise it's recorded as `proposed`.
// Every change is logged to catalog_edits so it's auditable + one-click revertible.
// ===========================================================================

// Manufacturer + retailer domains whose citation lets a correction to a *verified*
// weight auto-promote. Conservative + extensible; everything else stays proposed
// (this is what closes the weight-poisoning hole — see the hardening notes).
// Never a review site: the catalog audit refuses one as the source of a maker's weight
// (REVIEW_DOMAINS, scripts/catalogChecks.ts), and an applied fix re-anchors the row's
// source_url to what it cites. Two were listed here as retailers until 2026-11-25;
// tests/catalog.test.ts holds every domain here to the audit's rule. Exported for that.
export const TRUSTED_DOMAINS = new Set([
  // retailers
  "rei.com", "backcountry.com", "moosejaw.com", "garagegrowngear.com", "enwild.com",
  // mainstream brands
  "thermarest.com", "bigagnes.com", "nemoequipment.com", "msrgear.com", "osprey.com",
  "ospreyeurope.com", "patagonia.com", "arcteryx.com", "montbell.com", "montbell.us",
  "seatosummit.com", "exped.com", "gregorypacks.com", "marmot.com", "rab.equipment",
  // cottage / UL brands
  "zpacks.com", "durstongear.com", "gossamergear.com", "hyperlitemountaingear.com",
  "ula-equipment.com", "enlightenedequipment.com", "katabaticgear.com", "tarptent.com",
  "sixmoondesigns.com", "mountainlaureldesigns.com", "borahgear.com", "nunatakusa.com",
  "westernmountaineering.com", "featheredfriends.com", "timmermade.com", "bonfus.com",
  "palantepacks.com", "swdbackpacks.com", "litesmith.com",
]);

/** True if `url` cites a trusted manufacturer/retailer domain (host or subdomain).
 *  Scheme-guarded by safeUrl first: javascript://zpacks.com/… parses a trusted hostname. */
export function isTrustedSource(url: string | undefined | null): boolean {
  const u = safeUrl(url);
  if (!u) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  for (const d of TRUSTED_DOMAINS) if (host === d || host.endsWith(`.${d}`)) return true;
  return false;
}

type CorrectionStatus = "applied" | "proposed" | "noop" | "rejected" | "notfound";
interface CorrectionOutcome {
  status: CorrectionStatus;
  weightMg?: number; // the catalog's current weight after the call
  itemName?: string;
  /** on a proposed fix, what it waits for: a source link, or somebody's check of a
   *  change this large */
  waitsFor?: "source" | "check";
}

/** How far a new weight may sit from the one a row has before somebody looks: 25 g or
 *  30%, whichever is more. Past it, the likelier story is the wrong row, the wrong size
 *  or a slipped decimal than a row that was that far off. */
export const bigWeightChange = (fromMg: number, toMg: number) => Math.abs(toMg - fromMg) > Math.max(25_000, 0.3 * fromMg);
/** How long back a row's fixes are added up (driftAnchor). */
const DRIFT_WINDOW_MS = 30 * 24 * 3_600_000;

/**
 * The weight a fix is measured from: what the row weighed before the fixes anyone sent
 * in the last thirty days, or since an admin last verified it if that is later. Not the
 * weight it has now, or a row could be walked anywhere a third at a time.
 */
async function driftAnchor(db: Db, id: number, nowMg: number): Promise<number> {
  const past = await db
    .select({ oldWeightMg: catalogEdits.oldWeightMg, undo: catalogEdits.undo })
    .from(catalogEdits)
    .where(and(eq(catalogEdits.catalogItemId, id), eq(catalogEdits.status, "applied"), gt(catalogEdits.createdAt, new Date(Date.now() - DRIFT_WINDOW_MS))))
    .orderBy(catalogEdits.id);
  let anchor: number | null = null;
  // a verification (the only edit with an undo) starts the count again
  for (const edit of past) anchor = edit.undo ? null : (anchor ?? Number(edit.oldWeightMg));
  return anchor ?? nowMg;
}

/** Submit a "fix for everyone" correction; applies or proposes per the trust tier. */
export async function proposeCorrection(
  db: Db,
  input: { catalogItemId: number; newWeightMg: number; sourceUrl?: string; reason?: string },
): Promise<CorrectionOutcome> {
  const id = Number(input.catalogItemId);
  if (!isCatalogId(id)) return { status: "rejected" };
  const newW = Math.round(input.newWeightMg);
  // 100 kg per-item ceiling — the SAME cap the list reducer clamps to (shared/ops)
  if (!Number.isFinite(newW) || newW <= 0 || newW > UNIT_WEIGHT_MAX_MG) return { status: "rejected" };

  const rows = await db.select().from(catalogItems).where(eq(catalogItems.id, id)).limit(1);
  const item = rows[0];
  if (!item) return { status: "notfound" };
  const itemName = itemDisplayName(item.brand, item.name, item.variant);
  const oldW = Number(item.weightMg);
  if (newW === oldW) return { status: "noop", weightMg: oldW, itemName };

  // Drop non-http(s) schemes before the value is stored or rendered as a link
  // (javascript:/data: citations are an XSS vector wherever one is shown as a link, and a
  // `javascript://trusted-domain/` URL would otherwise pass isTrustedSource).
  const safeSource = safeUrl(input.sourceUrl) ? input.sourceUrl!.slice(0, MAX_URL_LEN) : undefined;
  const cited = isTrustedSource(safeSource);
  // uncited/community values are wiki-open; a verified value needs a trusted citation.
  // An admin's in-app verification never moves on its own: applied here, the weight would
  // leave its quote and weight_source behind, describing a figure the row no longer holds.
  const sourced = item.verifiedBy == null && (!item.verified || cited);
  // And no fix moves a row far by itself, cited or not: the link is checked for its
  // site, not for what the page says, and nothing puts a moved weight back (the seed
  // leaves a corrected row alone). A large change waits for a person, as an admin's own
  // large change waits for a second word (catalogVerify.ts).
  const far = sourced && bigWeightChange(await driftAnchor(db, id, oldW), newW);
  const applies = sourced && !far;
  const status: "applied" | "proposed" = applies ? "applied" : "proposed";

  const edit = {
    catalogItemId: id,
    oldWeightMg: oldW,
    newWeightMg: newW,
    sourceUrl: safeSource ?? null,
    reason: input.reason?.slice(0, 500) ?? null,
    status,
  };
  // a fix that waits moves nothing: its line in the history is the only write
  if (!applies) {
    await db.insert(catalogEdits).values(edit);
    return { status, weightMg: oldW, itemName, waitsFor: far ? "check" : "source" };
  }
  // The history and the row are written in ONE statement (the edit as a data-modifying
  // CTE, which Postgres runs whether or not the update reads it), as a verification's are
  // (catalogVerify.ts): written apart, a weight write that failed left an "applied" edit
  // for a change that never happened, and its undo would restore a weight the row never left.
  const logged = db.$with("logged").as(db.insert(catalogEdits).values(edit).returning({ id: catalogEdits.id }));
  await db
    .with(logged)
    .update(catalogItems)
    .set({
      weightMg: newW,
      updatedAt: new Date(),
      // a cited fix also (re)anchors the citation
      ...(cited && safeSource ? { sourceUrl: safeSource } : {}),
    })
    .where(eq(catalogItems.id, id));
  return { status, weightMg: newW, itemName };
}

/** Recent catalog edits (newest first), all of them or one row's: the admin patrol feed
 *  (get_catalog_edits) that names the ids revert_catalog_edit takes. */
export async function recentChanges(db: Db, limit: number, catalogItemId?: number): Promise<RecentChange[]> {
  const rows = await db
    .select({
      id: catalogEdits.id,
      catalogItemId: catalogEdits.catalogItemId,
      brand: catalogItems.brand,
      name: catalogItems.name,
      variant: catalogItems.variant,
      oldWeightMg: catalogEdits.oldWeightMg,
      newWeightMg: catalogEdits.newWeightMg,
      status: catalogEdits.status,
      verification: sql<boolean>`${catalogEdits.undo} is not null`,
      sourceUrl: catalogEdits.sourceUrl,
      reason: catalogEdits.reason,
      createdAt: catalogEdits.createdAt,
    })
    .from(catalogEdits)
    .leftJoin(catalogItems, eq(catalogEdits.catalogItemId, catalogItems.id))
    .where(catalogItemId == null ? undefined : eq(catalogEdits.catalogItemId, catalogItemId))
    // Timestamps are commonly equal for back-to-back edits (including on
    // PGlite), so the serial id is the deterministic second half of "newest".
    // Without it get_catalog_edits can hand the stale-revert guard the newer edit
    // as though it were the older one.
    .orderBy(desc(catalogEdits.createdAt), desc(catalogEdits.id))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    catalogItemId: Number(r.catalogItemId),
    // the left join leaves brand/name/variant null for an edit whose item is gone
    itemName: itemDisplayName(r.brand, r.name ?? "", r.variant) || "(removed item)",
    oldWeightMg: Number(r.oldWeightMg),
    newWeightMg: Number(r.newWeightMg),
    status: r.status,
    verification: Boolean(r.verification),
    sourceUrl: r.sourceUrl ?? null,
    reason: r.reason ?? null,
    createdAt: toIso(r.createdAt),
  }));
}

/** The model year each row carries, by id: the researched year in its attributes cell, or
 *  the year its variant states. The search answers without attributes (the editor's
 *  ranker and offline snapshot don't carry them), so the connector reads them for its
 *  dozen rows with this. Lenient: a cell the build wrote can't be malformed, and a year an
 *  assistant can't read is left out, not an error. */
export async function modelYears(db: Db, ids: readonly number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: catalogItems.id, variant: catalogItems.variant, attributes: catalogItems.attributes })
    .from(catalogItems)
    .where(inArray(catalogItems.id, [...ids]));
  for (const r of rows) {
    const cell = Number(parseAttributeCell(r.attributes).get("year"));
    const year = Number.isInteger(cell) && cell > 0 ? cell : variantYear(r.variant);
    if (year != null) out.set(r.id, year);
  }
  return out;
}
