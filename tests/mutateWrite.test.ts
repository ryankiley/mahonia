import { describe, expect, it, vi } from "vitest";
import { CATALOG_DDL } from "../server/utils/catalog";
import { LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL } from "../server/utils/db";
import { applyOpsByEditHash, findByEditHash, getByEditHash, listSnapshotsByEditHash, MAX_LIST_BYTES, restoreSnapshotByEditHash } from "../server/utils/listRepo";
import { sha256Hex } from "../server/utils/tokens";
import { encodePolyline } from "../shared/polyline";
import type { ListData, ListSnapshot } from "../shared/types";
import { seedCatalogRow } from "./helpers/catalog";
import { createTestDb, makeList, type TestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";
import { folder, item } from "./helpers/list";

// getByEditHash, the fresh read the echo is held against, reaches for useDb()
vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

// THE AUTOSAVE'S WRITE AND ITS ECHO (applyOpsByEditHash). The write leaves the route's
// geometry out of the update when a batch didn't touch it, and reads back only the
// columns the answer is made of; the editor takes the answer as the list. So what is
// pinned here is what the editor and the next reader see: the track the row holds
// after an edit that left it alone, after one that changed it, and an answer that is
// the list a fresh read returns.

const TRACK = encodePolyline([
  { lat: 45.373, lon: -121.696 },
  { lat: 45.381, lon: -121.712 },
  { lat: 45.392, lon: -121.705 },
]);
const OTHER_TRACK = encodePolyline([
  { lat: 37.259, lon: -112.951 },
  { lat: 37.262, lon: -112.948 },
]);

async function seed(db: TestDb, data: ListData = { folders: [folder()], items: [item({ id: "i1", folderId: "f1", name: "Tent", unitWeightMg: 900_000 })] }) {
  const made = await makeList(db, "Timberline", {
    data,
    itemCount: data.items.length,
    version: 1,
    trailUrl: "https://www.alltrails.com/trail/us/oregon/timberline-trail",
    trailLabel: "Timberline Trail",
    routeGeometry: TRACK,
  });
  return sha256Hex(made.editToken);
}

/** The list as a fresh read by edit link returns it. No trail icon is stored here,
 *  so that read adds none, and the echo is held to the whole of it. */
async function fresh(db: TestDb, hash: string): Promise<ListSnapshot> {
  dbState.db = db;
  return (await getByEditHash(hash))!;
}

describe("the autosave writes the route only when a batch changed it", () => {
  it("keeps the stored track through an edit that doesn't touch it, in the row and the echo", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);

    const echo = await applyOpsByEditHash(hash, [{ t: "setMeta", patch: { title: "Timberline loop" } }], db);
    expect(echo!.routeGeometry).toBe(TRACK);
    expect(echo!.title).toBe("Timberline loop");
    const row = await findByEditHash(hash, db);
    expect(row!.routeGeometry).toBe(TRACK);
    expect(row!.version).toBe(2);
  });

  it("writes a changed track, and echoes it", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);

    const echo = await applyOpsByEditHash(hash, [{ t: "setMeta", patch: { routeGeometry: OTHER_TRACK } }], db);
    expect(echo!.routeGeometry).toBe(OTHER_TRACK);
    expect((await findByEditHash(hash, db))!.routeGeometry).toBe(OTHER_TRACK);
  });

  it("sets a track on a list that had none", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const made = await makeList(db, "No trail yet", { data: { folders: [], items: [] } });
    const hash = sha256Hex(made.editToken);

    const echo = await applyOpsByEditHash(hash, [{ t: "setMeta", patch: { routeGeometry: TRACK } }], db);
    expect(echo!.routeGeometry).toBe(TRACK);
    expect((await findByEditHash(hash, db))!.routeGeometry).toBe(TRACK);
  });

  it("restores the track a later edit cleared, from a point taken by an edit that left it alone", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);
    await applyOpsByEditHash(hash, [{ t: "setMeta", patch: { title: "Renamed" } }], db); // takes the point
    await applyOpsByEditHash(hash, [{ t: "setMeta", patch: { routeGeometry: "" } }], db);
    expect((await findByEditHash(hash, db))!.routeGeometry ?? null).toBeNull();

    const [point] = (await listSnapshotsByEditHash(hash, db))!;
    const restored = await restoreSnapshotByEditHash(hash, point!.id, db);
    expect(restored!.routeGeometry).toBe(TRACK);
    expect((await findByEditHash(hash, db))!.routeGeometry).toBe(TRACK);
  });
});

describe("the autosave's echo is the list a fresh read returns", () => {
  it("for a list with a route, items, and the version moved on", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);

    const echo = await applyOpsByEditHash(hash, [{ t: "updateItem", id: "i1", patch: { name: "Tent, solo" } }], db);
    expect(echo).toEqual(await fresh(db, hash));
    expect(echo!.version).toBe(2);
  });

  it("with catalog-linked rows named from the catalog as it reads now", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL, CATALOG_DDL);
    const retired = await seedCatalogRow(db, { brand: "Durston", name: "X-Mid 1", weightMg: 790_000, weightSource: "manufacturer", verified: true });
    const live = await seedCatalogRow(db, { brand: "Durston", name: "X-Mid 1 Solid", weightMg: 800_000, weightSource: "manufacturer", verified: true, attributes: "capacity=1" });
    await db.execute(`update catalog_items set status = 'merged', merged_into_id = ${live.id} where id = ${retired.id}` as never);
    const hash = await seed(db, {
      folders: [folder()],
      items: [
        item({ id: "i1", folderId: "f1", name: "old name", brand: "Durston", unitWeightMg: 790_000, catalogItemId: retired.id }),
        item({ id: "i2", folderId: "f1", name: "Stakes", unitWeightMg: 60_000 }),
      ],
    });

    const echo = await applyOpsByEditHash(hash, [{ t: "updateItem", id: "i2", patch: { qty: 2 } }], db);
    expect(echo!.items.find((i) => i.id === "i1")!.name).toBe("X-Mid 1 Solid");
    expect(echo).toEqual(await fresh(db, hash));
  });

  it("on the write that takes a recovery point, and the point holds the list as it was", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);

    const echo = await applyOpsByEditHash(hash, [{ t: "updateItem", id: "i1", patch: { name: "Tent v2" } }], db);
    expect(echo).toEqual(await fresh(db, hash));
    const points = (await listSnapshotsByEditHash(hash, db))!;
    expect(points).toHaveLength(1);
    expect(points[0]!.reason).toBe("Renamed Tent → Tent v2");
  });
});

// The per-field limits multiply out to some twenty megabytes of list, written whole on
// every save and read whole by every visitor to its share link. A batch that grows a
// list past the ceiling is refused whole; nothing is cut to fit.
describe("a list's stored size has a ceiling", () => {
  const note = "n".repeat(2_000);
  const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, k) => ({ t: "addItem" as const, item: item({ id: `big${from + k}`, folderId: "f1", name: `Row ${from + k}`, description: note }) }));

  it("refuses the batch that would take a list past it, and leaves the list as it stood", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    const hash = await seed(db);
    // 900 rows of the longest note a row takes is just under the ceiling
    for (let from = 0; from < 900; from += 300) expect(await applyOpsByEditHash(hash, rows(from, 300), db)).toBeTruthy();
    const before = await findByEditHash(hash, db);
    expect(Buffer.byteLength(JSON.stringify(before!.data))).toBeLessThan(MAX_LIST_BYTES);

    await expect(applyOpsByEditHash(hash, rows(900, 99), db)).rejects.toMatchObject({ statusCode: 413 });
    const after = await findByEditHash(hash, db);
    expect(after!.version).toBe(before!.version);
    expect((after!.data as ListData).items).toHaveLength(901);
  });

  it("still takes an edit that makes an oversized list smaller, and one that leaves it the same size", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, TRAIL_FAVICONS_DDL);
    // stored before there was a ceiling: a thousand rows of the longest note
    const data: ListData = { folders: [folder()], items: Array.from({ length: 1_000 }, (_, k) => item({ id: `old${k}`, folderId: "f1", name: `Row ${k}`, description: note })) };
    const hash = await seed(db, data);
    expect(Buffer.byteLength(JSON.stringify(data))).toBeGreaterThan(MAX_LIST_BYTES);

    const cut = await applyOpsByEditHash(hash, [{ t: "removeItem", id: "old0" }], db);
    expect(cut!.items).toHaveLength(999);
    await expect(applyOpsByEditHash(hash, [{ t: "updateItem", id: "old1", patch: { name: "A much longer name than Row 1 was" } }], db)).rejects.toMatchObject({ statusCode: 413 });
  });
});
