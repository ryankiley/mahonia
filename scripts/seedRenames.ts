// A catalog row whose variant was tidied keeps its id (2026-09-12). Lives beside the
// seeder rather than in it so a test can run it on PGlite; seed-catalog.ts calls it
// before its upsert.
import { eq } from "drizzle-orm";
import { catalogItems, vaultItems } from "../server/db/schema";
import { vaultNormKey } from "../shared/vault";
import type { Db } from "../server/utils/db";
import { identity, SEP, type CatalogCsvRow } from "./catalogCsv";
import { seedManaged } from "../shared/catalogQuality";
import { isYearStamp, variantYear } from "../shared/modelYear";

const product = (brand: string | null, name: string, weightMg: number, sourceUrl: string | null) =>
  `${brand ?? ""}${SEP}${name}${SEP}${weightMg}${SEP}${sourceUrl ?? ""}`;

/**
 * brand + name + variant is a row's identity, so a variant tidied in the research
 * ("Medium, JP 3" → "JP 3") reaches the upsert as a row it has never seen and the retire
 * as a row the CSV no longer wants: the product would be inserted under a new id and
 * retired under the old, and every list row linked to the old id would lose its live
 * name and its "suggest a fix" path. So a seed-managed row the CSV no longer names and
 * a CSV row the database does not hold yet, with the same brand, name, weight and
 * source, ONE of each, are the same product under a new variant: the row takes the new
 * variant, id kept, and My Gear's rows under the old text move with it (they are keyed
 * on it, vaultNormKey). The row's weight and source here are the research's as the seed
 * last wrote them (seed_weight_mg, seed_source_url), not the row's own: a row holding a
 * visitor's correction is still the product the research describes, and matched on its
 * corrected weight it would be retired and added again without the correction. Two
 * orphans or two newcomers for one product are not a rename — a size split, a size
 * dropped — and are left to the upsert and the retire. Idempotent: a renamed row is
 * neither orphan nor newcomer the next time.
 */
export async function renameMovedVariants(db: Db, rows: readonly CatalogCsvRow[]): Promise<{ catalog: number; vault: number }> {
  const stamped = await stampModelYears(db, rows);
  const moved = await renameByProduct(db, rows);
  return { catalog: stamped.catalog + moved.catalog, vault: stamped.vault + moved.vault };
}

type Held = { id: number; brand: string | null; name: string; variant: string | null };

/** The row takes `next` as its variant, id kept, and My Gear's rows under the old text
 *  move with it (they are keyed on it, vaultNormKey). */
async function moveVariant(db: Db, old: Held, next: string | null): Promise<number> {
  await db.update(catalogItems).set({ variant: next }).where(eq(catalogItems.id, old.id));
  let vault = 0;
  const mine = await db
    .select({ id: vaultItems.id })
    .from(vaultItems)
    .where(eq(vaultItems.normKey, vaultNormKey(old.brand, old.name, old.variant)));
  for (const r of mine) {
    try {
      await db.update(vaultItems).set({ variant: next, normKey: vaultNormKey(old.brand, old.name, next) }).where(eq(vaultItems.id, r.id));
      vault++;
    } catch {
      /* the person already holds the new form: two rows for one thing, theirs to merge */
    }
  }
  return vault;
}

/**
 * A revision's stamp (2026-12-05): when a maker sells a second year of a product, the
 * research writes the older row's variant with its year ("Medium" → "Medium, 2025") and
 * adds the newer ("Medium, 2026"). The held "Medium" is the row people picked, so it takes
 * the stamp, id kept, whatever its weight or link now say: the older row is usually
 * re-cited to an archived page (the maker's page describes the new model), and two years
 * can weigh the same, so the product match below could not tell the years apart — it
 * would hand the old id to the new model, or retire the old row. Paired one variant at a
 * time, so a product sold in many sizes pairs size by size.
 *
 * Where two years of one variant arrive at once, the one at the weight the seed last
 * wrote (an in-app row's own weight) is the held row's; where the weight singles out
 * neither, the oldest year is: the row was picked as the model on sale then, and every
 * newer year is an addition. A row an admin verified in the app is stamped too
 * (it is otherwise the database's, not the research's): left alone it would stay live
 * beside both years. A community row never is.
 */
async function stampModelYears(db: Db, rows: readonly CatalogCsvRow[]): Promise<{ catalog: number; vault: number }> {
  const held = await db
    .select({ id: catalogItems.id, brand: catalogItems.brand, name: catalogItems.name, variant: catalogItems.variant, seedWeightMg: catalogItems.seedWeightMg, weightMg: catalogItems.weightMg, verified: catalogItems.verified, status: catalogItems.status })
    .from(catalogItems);
  const heldIdentities = new Set(held.map((r) => identity(r.brand, r.name, r.variant)));
  const wanted = new Set(rows.map((r) => identity(r.brand, r.name, r.variant)));
  const newcomers = new Map<string, CatalogCsvRow[]>();
  for (const r of rows) {
    if (variantYear(r.variant) == null || heldIdentities.has(identity(r.brand, r.name, r.variant))) continue;
    newcomers.getOrInsertComputed(`${r.brand ?? ""}${SEP}${r.name}`, () => []).push(r);
  }
  const taken = new Set<CatalogCsvRow>();
  let catalog = 0;
  let vault = 0;
  for (const r of held) {
    if (!r.verified || r.status !== "active" || variantYear(r.variant) != null || wanted.has(identity(r.brand, r.name, r.variant))) continue;
    const candidates = (newcomers.get(`${r.brand ?? ""}${SEP}${r.name}`) ?? []).filter((n) => !taken.has(n) && isYearStamp(r.variant, n.variant));
    if (!candidates.length) continue;
    const weighs = Number(r.seedWeightMg ?? r.weightMg);
    const atWeight = candidates.filter((n) => n.weightMg === weighs);
    const pool = atWeight.length ? atWeight : candidates;
    const to = pool.reduce((a, b) => (variantYear(b.variant)! < variantYear(a.variant)! ? b : a));
    taken.add(to);
    vault += await moveVariant(db, r, to.variant);
    catalog++;
  }
  return { catalog, vault };
}

async function renameByProduct(db: Db, rows: readonly CatalogCsvRow[]): Promise<{ catalog: number; vault: number }> {
  const held = await db
    .select({ id: catalogItems.id, brand: catalogItems.brand, name: catalogItems.name, variant: catalogItems.variant, seedWeightMg: catalogItems.seedWeightMg, seedSourceUrl: catalogItems.seedSourceUrl, verified: catalogItems.verified, verifiedBy: catalogItems.verifiedBy })
    .from(catalogItems);
  const heldIdentities = new Set(held.map((r) => identity(r.brand, r.name, r.variant)));
  const wanted = new Set(rows.map((r) => identity(r.brand, r.name, r.variant)));

  const orphans = new Map<string, typeof held>();
  for (const r of held) {
    if (!seedManaged(r) || r.seedWeightMg == null || wanted.has(identity(r.brand, r.name, r.variant))) continue;
    const key = product(r.brand, r.name, Number(r.seedWeightMg), r.seedSourceUrl);
    orphans.getOrInsertComputed(key, () => []).push(r);
  }
  const newcomers = new Map<string, CatalogCsvRow[]>();
  for (const r of rows) {
    if (heldIdentities.has(identity(r.brand, r.name, r.variant))) continue;
    const key = product(r.brand, r.name, r.weightMg, r.sourceUrl);
    newcomers.set(key, [...(newcomers.get(key) ?? []), r]);
  }

  let catalog = 0;
  let vault = 0;
  for (const [key, from] of orphans) {
    const to = newcomers.get(key);
    if (from.length !== 1 || to?.length !== 1) continue;
    vault += await moveVariant(db, from[0]!, to[0]!.variant);
    catalog++;
  }
  return { catalog, vault };
}
