import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { csvToCatalogRows } from "../scripts/catalogCsv";
import { CATALOG_CSV } from "../scripts/paths";
import * as schema from "../server/db/schema";
import { CATALOG_DDL, CATALOG_NEON_DDL, FOLDED_MARKS, recallCatalog } from "../server/utils/catalog";
import { runDdl } from "../server/utils/ddl";
import { rankProducts, toCatalogResult, type LocalCatalogRow } from "../shared/catalogSearch";
import type { TestDb } from "./helpers/db";

// The search production runs: its recall is SQL that only Neon gets (searchCatalog), so
// every other suite ranks the whole table in JS and never sees it. This one hands PGlite
// the extension that SQL needs and asks the real catalog, and the answer has to be the
// one the whole-table ranker gives: a row the SQL drops is a row nobody can find.
let db: TestDb;
let all: LocalCatalogRow[];

beforeAll(async () => {
  const pg = await PGlite.create({ extensions: { unaccent } });
  db = drizzle(pg, { schema });
  await runDdl(db, CATALOG_NEON_DDL);
  await runDdl(db, CATALOG_DDL);
  const seed = csvToCatalogRows(readFileSync(CATALOG_CSV, "utf8")).map((r) => ({
    brand: r.brand || null,
    name: r.name,
    variant: r.variant || null,
    weightMg: r.weightMg,
    weightSource: r.weightSource,
    searchTerms: r.searchTerms || null,
    commonName: r.commonName || null,
    verified: true,
  }));
  for (let i = 0; i < seed.length; i += 500) await db.insert(schema.catalogItems).values(seed.slice(i, i + 500));
  await db.insert(schema.catalogItems).values({ name: "Zzyzx Retired Tent", weightMg: 1, weightSource: "manufacturer", status: "removed" });
  const rows = await db.select().from(schema.catalogItems).where(eq(schema.catalogItems.status, "active"));
  all = rows.map((r) => ({ ...toCatalogResult(r), usageCount: r.usageCount }));
});

describe("the catalog search's SQL recall", () => {
  it.each([
    "tent", "te", "sleeping bag", "sleeping b", "rucksack", "pro", // a kind of gear, or half a word
    "zpacks duplex", "duplx", "x-mid", "durston xmid pro 2", "half dome", "nb10000", // a product, a typo
    "Fjällräven", "fjallraven", "norrona", "æ", // accents, both ways round
    "ＭＳＲ", "-15f", "5.10", "n/a", "10 f quilt", "women's", // width and marks
    "big agnes copper spur hv ul2 bikepack", "qqqqq", "--",
  ])("answers %j as the whole-table ranker does", async (q) => {
    const recalled = await recallCatalog(db, q);
    expect(rankProducts(recalled, q)).toEqual(rankProducts(all, q));
  });

  it("leaves most of the table behind for a product's name", async () => {
    const recalled = await recallCatalog(db, "zpacks duplex");
    expect(recalled.length).toBeGreaterThan(0);
    expect(recalled.length).toBeLessThan(all.length / 5);
  });

  it("leaves out a retired row", async () => {
    expect(rankProducts(await recallCatalog(db, "zzyzx retired"), "zzyzx retired").map((r) => r.name)).not.toContain("Zzyzx Retired Tent");
  });

  // A mark the SQL doesn't fold leaves the word beside it short of trigrams, which only
  // shows on a row near the gate, so the list is held to the catalog directly.
  it("folds every mark the catalog's names carry", () => {
    const marks = new Set(all.flatMap((r) => `${r.brand ?? ""} ${r.name} ${r.searchTerms ?? ""}`.match(/[^\p{L}\p{N}\p{M} ]/gu) ?? []));
    expect(marks.size).toBeGreaterThan(5);
    expect([...marks].filter((m) => !FOLDED_MARKS.includes(m))).toEqual([]);
  });
});
