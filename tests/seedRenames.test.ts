// The reseed's rename detection (scripts/seedRenames): a seed-managed row the CSV no
// longer names and a CSV row the database lacks, same product (brand, name, weight,
// source), one of each, is that row under a new variant — it KEEPS ITS ID, so list rows
// linked to it keep their link, and My Gear's rows move with it, key included. Run on
// PGlite against the real tables.
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "../server/db/schema";
import { CATALOG_DDL } from "../server/utils/catalog";
import { VAULT_DDL } from "../server/utils/vaultSchema";
import type { CatalogCsvRow } from "../scripts/catalogCsv";
import { renameMovedVariants } from "../scripts/seedRenames";
import { upsertSeedRows } from "../scripts/seedUpsert";
import { vaultNormKey } from "../shared/vault";
import { seedCatalogRow } from "./helpers/catalog";
import { createTestDb, type TestDb } from "./helpers/db";

const URL = "https://usshop.goldwin-global.com/products/gl05140";
const csv = (over: Partial<CatalogCsvRow>): CatalogCsvRow => ({
  brand: "Goldwin",
  name: "GORE-TEX 3L Jacket",
  commonName: "Rain jacket",
  variant: "JP 3",
  attributes: { size: "JP 3" },
  attributesUnpublished: [],
  categoryHint: "clothing",
  weightMg: 420_000,
  kcal: null,
  weightSource: "manufacturer",
  sourceUrl: URL,
  quote: "Weight: 420 g",
  searchTerms: null,
  ...over,
});
const seeded = { brand: "Goldwin", name: "GORE-TEX 3L Jacket", variant: "Medium, JP 3", weightMg: 420_000, weightSource: "manufacturer", sourceUrl: URL, verified: true, usageCount: 2 };

describe("renameMovedVariants", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb(CATALOG_DDL, VAULT_DDL);
  });

  it("moves a row to its new variant in place, id and usage kept, and is idempotent", async () => {
    const old = await seedCatalogRow(db, seeded);
    const other = await seedCatalogRow(db, { ...seeded, name: "Star Trail Pack", variant: "JP 3", weightMg: 178_000, sourceUrl: "https://usshop.goldwin-global.com/products/gm95181" });
    const rows = [csv({}), csv({ name: "Star Trail Pack", variant: "JP 3", weightMg: 178_000, sourceUrl: "https://usshop.goldwin-global.com/products/gm95181" })];

    expect(await renameMovedVariants(db, rows)).toEqual({ catalog: 1, vault: 0 });
    const after = await db.select().from(schema.catalogItems);
    expect(after).toHaveLength(2);
    expect(after.find((r) => r.id === old.id)).toMatchObject({ variant: "JP 3", usageCount: 2 });
    expect(after.find((r) => r.id === other.id)!.variant).toBe("JP 3");

    expect(await renameMovedVariants(db, rows)).toEqual({ catalog: 0, vault: 0 });
  });

  it("is not a rename when the weight or source differs, or the orphan is a community row", async () => {
    const old = await seedCatalogRow(db, seeded);
    expect((await renameMovedVariants(db, [csv({ weightMg: 430_000 })])).catalog).toBe(0);
    expect((await renameMovedVariants(db, [csv({ sourceUrl: "https://eushop.goldwin-global.com/products/gl05140" })])).catalog).toBe(0);
    expect((await db.select().from(schema.catalogItems)).find((r) => r.id === old.id)!.variant).toBe("Medium, JP 3");

    await db.update(schema.catalogItems).set({ verified: false }).where(eq(schema.catalogItems.id, old.id));
    expect((await renameMovedVariants(db, [csv({})])).catalog).toBe(0);
    // nor a row an admin verified in the app: the database's, not the research's
    await db.update(schema.catalogItems).set({ verified: true, verifiedBy: 7 }).where(eq(schema.catalogItems.id, old.id));
    expect((await renameMovedVariants(db, [csv({})])).catalog).toBe(0);
  });

  it("moves a row holding a visitor's correction, which the upsert then keeps", async () => {
    await upsertSeedRows(db, [csv({ variant: "Medium, JP 3" })]);
    const [old] = await db.select().from(schema.catalogItems);
    // the corrected weight and its citation, as proposeCorrection leaves them on the row
    const fix = "https://usshop.goldwin-global.com/products/gl05140?spec";
    await db.update(schema.catalogItems).set({ weightMg: 425_000, sourceUrl: fix }).where(eq(schema.catalogItems.id, old!.id));

    expect(await renameMovedVariants(db, [csv({})])).toEqual({ catalog: 1, vault: 0 });
    expect((await upsertSeedRows(db, [csv({})])).kept.map((k) => [k.id, k.liveMg])).toEqual([[old!.id, 425_000]]);
    expect(await db.select().from(schema.catalogItems)).toEqual([expect.objectContaining({ id: old!.id, variant: "JP 3", weightMg: 425_000, sourceUrl: fix })]);
  });

  it("leaves a size split or a size dropped alone: one orphan, one newcomer, or nothing", async () => {
    await seedCatalogRow(db, seeded);
    // one orphan, two newcomers at the same weight and page: a split, not a rename
    expect((await renameMovedVariants(db, [csv({ variant: "JP 3" }), csv({ variant: "JP 4" })])).catalog).toBe(0);
    // two orphans, one newcomer: a size dropped and the other renamed — ambiguous, left to the prune
    await seedCatalogRow(db, { ...seeded, variant: "Large, JP 4" });
    expect((await renameMovedVariants(db, [csv({ variant: "JP 3" })])).catalog).toBe(0);
  });

  it("moves My Gear's rows with the catalog, key included", async () => {
    await seedCatalogRow(db, seeded);
    await db.execute(sql`insert into vaults (id, user_id) values (1, 1)`).catch(() => {});
    const key = vaultNormKey("Goldwin", "GORE-TEX 3L Jacket", "Medium, JP 3");
    const [row] = await db.insert(schema.vaultItems).values({ vaultId: 1, normKey: key, brand: "Goldwin", name: "GORE-TEX 3L Jacket", variant: "Medium, JP 3", weightMg: 420_000 } as never).returning();
    expect(await renameMovedVariants(db, [csv({})])).toEqual({ catalog: 1, vault: 1 });
    const [after] = await db.select().from(schema.vaultItems).where(eq(schema.vaultItems.id, row!.id));
    expect(after).toMatchObject({ variant: "JP 3", normKey: vaultNormKey("Goldwin", "GORE-TEX 3L Jacket", "JP 3") });
  });

  // A revision (2026-12-05): the research stamps the older row's year and adds the newer.
  describe("a model year stamped on the row people picked", () => {
    const ARCHIVE = `https://web.archive.org/web/20250601000000/${URL}`;
    const jp3 = { ...seeded, variant: "JP 3" };

    it("keeps the old id on the older year when both years weigh the same and the old row is re-cited", async () => {
      const old = await seedCatalogRow(db, jp3);
      await db.execute(sql`insert into vaults (id, user_id) values (1, 1)`).catch(() => {});
      await db.insert(schema.vaultItems).values({ vaultId: 1, normKey: vaultNormKey("Goldwin", "GORE-TEX 3L Jacket", "JP 3"), brand: "Goldwin", name: "GORE-TEX 3L Jacket", variant: "JP 3", weightMg: 420_000 } as never);
      // the product match alone would pair the old row with the 2026 (same weight, same
      // maker URL) and hand the old model's links to the new one
      const rows = [csv({ variant: "JP 3, 2025", sourceUrl: ARCHIVE }), csv({ variant: "JP 3, 2026" })];
      expect(await renameMovedVariants(db, rows)).toEqual({ catalog: 1, vault: 1 });
      expect((await db.select().from(schema.catalogItems)).find((r) => r.id === old.id)!.variant).toBe("JP 3, 2025");
      expect((await db.select().from(schema.vaultItems))[0]).toMatchObject({ variant: "JP 3, 2025" });
      expect(await renameMovedVariants(db, rows)).toEqual({ catalog: 0, vault: 0 });
    });

    it("pairs size by size, where two sizes share a weight and a page", async () => {
      const m = await seedCatalogRow(db, jp3);
      const l = await seedCatalogRow(db, { ...jp3, variant: "JP 4" });
      const rows = [csv({ variant: "JP 3, 2025" }), csv({ variant: "JP 4, 2025" }), csv({ variant: "JP 3, 2026", weightMg: 400_000 }), csv({ variant: "JP 4, 2026", weightMg: 400_000 })];
      expect((await renameMovedVariants(db, rows)).catalog).toBe(2);
      const after = await db.select().from(schema.catalogItems);
      expect(after.find((r) => r.id === m.id)!.variant).toBe("JP 3, 2025");
      expect(after.find((r) => r.id === l.id)!.variant).toBe("JP 4, 2025");
    });

    it("stamps a row an admin verified in the app, so no third row is left live", async () => {
      const old = await seedCatalogRow(db, { ...jp3, verifiedBy: 7 });
      expect((await renameMovedVariants(db, [csv({ variant: "JP 3, 2025" }), csv({ variant: "JP 3, 2026", weightMg: 400_000 })])).catalog).toBe(1);
      expect((await db.select().from(schema.catalogItems)).find((r) => r.id === old.id)!.variant).toBe("JP 3, 2025");
    });

    it("never stamps a community row", async () => {
      await seedCatalogRow(db, { ...jp3, verified: false });
      expect((await renameMovedVariants(db, [csv({ variant: "JP 3, 2025" })])).catalog).toBe(0);
    });

    it("gives the old id to the year at its seeded weight, else to the oldest year", async () => {
      // the catalog row had already been overwritten to the newer model's 400 g
      const overwritten = await seedCatalogRow(db, { ...jp3, weightMg: 400_000 });
      const pick = await seedCatalogRow(db, { ...jp3, name: "Star Trail Pack", weightMg: 178_000 });
      const rows = [
        csv({ variant: "JP 3, 2025" }),
        csv({ variant: "JP 3, 2026", weightMg: 400_000 }),
        csv({ name: "Star Trail Pack", variant: "JP 3, 2024", weightMg: 181_000 }),
        csv({ name: "Star Trail Pack", variant: "JP 3, 2026", weightMg: 175_000 }),
      ];
      expect((await renameMovedVariants(db, rows)).catalog).toBe(2);
      const after = await db.select().from(schema.catalogItems);
      expect(after.find((r) => r.id === overwritten.id)!.variant).toBe("JP 3, 2026");
      expect(after.find((r) => r.id === pick.id)!.variant).toBe("JP 3, 2024");
    });

    it("keeps a visitor's correction on the older year", async () => {
      await upsertSeedRows(db, [csv({})]);
      const [old] = await db.select().from(schema.catalogItems);
      await db.update(schema.catalogItems).set({ weightMg: 425_000, sourceUrl: `${URL}?spec` }).where(eq(schema.catalogItems.id, old!.id));
      const rows = [csv({ variant: "JP 3, 2025" }), csv({ variant: "JP 3, 2026", weightMg: 400_000 })];
      expect((await renameMovedVariants(db, rows)).catalog).toBe(1);
      await upsertSeedRows(db, rows);
      const after = await db.select().from(schema.catalogItems);
      expect(after.find((r) => r.id === old!.id)).toMatchObject({ variant: "JP 3, 2025", weightMg: 425_000 });
      expect(after.find((r) => r.variant === "JP 3, 2026")).toMatchObject({ weightMg: 400_000 });
    });
  });
});
