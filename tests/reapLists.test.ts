import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { listClaims, lists, listSnapshots } from "../server/db/schema";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import { LISTS_DDL, SNAPSHOTS_DDL } from "../server/utils/db";
import { createList, purgeDeletedLists, reapAbandonedLists } from "../server/utils/listRepo";
import { STARTER_FOLDERS } from "../shared/categories";
import { hasRealContent } from "../shared/localList";
import { applyOps, type DayPatch, type Op } from "../shared/ops";
import { pickListMeta, stateData, type ListData, type ListSnapshot } from "../shared/types";
import { createTestDb, makeList, type TestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";

vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

// Repo against a fresh in-memory PGlite (mirrors discovery.test.ts), with the
// snapshots table too — the purge cascades into it.

const DAY = 86_400_000;
const oneItem: ListData = {
  folders: [],
  items: [{ id: "i1", folderId: null, name: "Tent", unitWeightMg: 500_000, qty: 1, classification: null, sortOrder: 0 }],
};
const twoItems: ListData = {
  folders: [],
  items: [
    { id: "i1", folderId: null, name: "Tent", unitWeightMg: 500_000, qty: 1, classification: null, sortOrder: 0 },
    { id: "i2", folderId: null, name: "Quilt", unitWeightMg: 400_000, qty: 1, classification: null, sortOrder: 1 },
  ],
};

// A new list as the editor opens it (startDraft): the starter folders, no item, no title,
// then the edits a person makes, through the reducer as the editor makes them.
const draftAfter = (ops: Op[]): ListSnapshot => {
  const folders = STARTER_FOLDERS.map((p, i) => ({
    id: `f${i}`, name: p.name, colorKey: p.colorKey, defaultClassification: p.defaultClassification, sortOrder: i,
  }));
  const s: ListSnapshot = { title: "", description: "", displayUnit: "g", folders, items: [], shareCode: "", slug: "", version: 0 };
  applyOps(s, ops);
  return s;
};

let seq = 0;
/** An empty, private, live list. Default rows look "just touched" so only tests
 *  that WANT staleness set updatedAt. */
const seed = async (db: TestDb, o: Partial<typeof lists.$inferInsert> = {}) =>
  (await makeList(db, `List ${++seq}`, { updatedAt: new Date(), ...o })).row;

const stale = () => new Date(Date.now() - 40 * DAY); // past the 30-day default

const liveIds = async (db: TestDb) =>
  (await db.select({ id: lists.id, deletedAt: lists.deletedAt }).from(lists))
    .filter((r) => r.deletedAt == null)
    .map((r) => r.id);

describe("reapAbandonedLists — soft-deletes near-empty abandoned lists", () => {
  it("reaps a stale empty (0-item) list", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const row = await seed(db, { updatedAt: stale() });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(1);
    const after = (await db.select().from(lists).where(sql`id = ${row.id}`))[0]!;
    expect(after.deletedAt).toBeInstanceOf(Date); // soft-deleted, not hard-deleted
  });

  it("reaps a stale one-item list", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    await seed(db, { updatedAt: stale(), itemCount: 1, data: oneItem });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(1);
  });

  it("NEVER reaps a real list (2+ items), however stale — the Loowit rule", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    // a finished list untouched for a year must survive: staleness is not grounds
    await seed(db, { updatedAt: new Date(Date.now() - 365 * DAY), itemCount: 2, data: twoItems });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(0);
  });

  it("leaves a near-empty list touched within the window (staleness is only a debounce)", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    await seed(db, { updatedAt: new Date(Date.now() - 5 * DAY), itemCount: 1, data: oneItem });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(0);
  });

  it("guards against a drifted item_count (rollup says 0 but data holds 2 items)", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    // the actual JSONB item array (2) wins over a stale count → real list, survives
    await seed(db, { updatedAt: stale(), itemCount: 0, data: twoItems });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(0);
  });

  it("ignores non-active (hidden/removed) and already-deleted rows", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    await seed(db, { updatedAt: stale(), status: "hidden" });
    await seed(db, { updatedAt: stale(), status: "removed" });
    await seed(db, { updatedAt: stale(), deletedAt: new Date() });
    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(0);
  });

  it("reaps only the eligible rows in a mixed table", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const doomedEmpty = await seed(db, { updatedAt: stale() });
    const doomedOne = await seed(db, { updatedAt: stale(), itemCount: 1, data: oneItem });
    const keepFresh = await seed(db, { updatedAt: new Date() });
    const keepReal = await seed(db, { updatedAt: new Date(Date.now() - 365 * DAY), itemCount: 2, data: twoItems });

    const { reaped } = await reapAbandonedLists(db);
    expect(reaped).toBe(2);
    const live = await liveIds(db);
    expect(live.sort()).toEqual([keepFresh.id, keepReal.id].sort());
    expect(live).not.toContain(doomedEmpty.id);
    expect(live).not.toContain(doomedOne.id);
  });

  it("respects a custom staleDays window", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    await seed(db, { updatedAt: new Date(Date.now() - 10 * DAY) });
    expect((await reapAbandonedLists(db, { staleDays: 30 })).reaped).toBe(0); // 10d < 30d
    expect((await reapAbandonedLists(db, { staleDays: 7 })).reaped).toBe(1); // 10d > 7d
  });

  it("respects the batch limit (backlog drains over runs)", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    for (let i = 0; i < 3; i++) await seed(db, { updatedAt: stale() });
    expect((await reapAbandonedLists(db, { limit: 2 })).reaped).toBe(2);
    expect((await reapAbandonedLists(db, { limit: 2 })).reaped).toBe(1);
    expect((await reapAbandonedLists(db, { limit: 2 })).reaped).toBe(0);
  });
});

// A trip is the one thing besides gear that saves a new list (hasRealContent), and the
// reap keeps a list that holds one however few items it has (holdsTrip in
// shared/localList). One table for both: each case is the edits the app sends, run
// through the reducer onto a new draft and stored as the draft's first save stores it.
describe("a trip saves a new list and keeps it from the reap", () => {
  const LINK = "https://www.alltrails.com/trail/us/california/lost-coast-trail";
  const ROUTE = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
  const meta = (patch: Extract<Op, { t: "setMeta" }>["patch"]): Op[] => [{ t: "setMeta", patch }];
  // as the Trip tab makes a day: added empty, then filled in
  const day = (patch?: DayPatch): Op[] => [
    { t: "addDay", day: { id: "d1", sortOrder: 0 } },
    ...(patch ? [{ t: "updateDay", id: "d1", patch } as const] : []),
  ];
  const cases: [what: string, ops: Op[], trip: boolean][] = [
    ["nothing", [], false],
    ["a title", meta({ title: "Lost Coast, June" }), false],
    ["the people coming", [{ t: "addPerson", person: { id: "p1", name: "Sam", sortOrder: 0 } }], false],
    ["a trail link alone", meta({ trailUrl: LINK }), false],
    ["a link and its title", meta({ trailUrl: LINK, trailLabel: "Lost Coast Trail" }), false],
    // the range picker stores the start on the first press (ListHead's commitDates)
    ["a start date alone", meta({ startDate: "2027-06-01", endDate: "" }), false],
    ["both dates", meta({ startDate: "2027-06-01", endDate: "2027-06-04" }), true],
    ["the distance's unit", meta({ trailDistanceUnit: "km" }), false],
    ["a typed distance", meta({ trailDistanceM: 40_000 }), true],
    ["a route", meta({ routeGeometry: ROUTE }), true],
    ["a route's profile", meta({ trailProfile: "10,40,25" }), true],
    ["a trail of a trip of several", [{ t: "addRoute", route: { id: "r1", geometry: ROUTE, distanceM: 8_000 } }], true],
    ["an empty added day", day(), false],
    ["a day with only a rest flag", day({ rest: true }), true],
    ["a day's distance", day({ distanceM: 13_700 }), true],
    ["where a night is", day({ label: "Cooskie Creek" }), true],
    ["a night in a hut", day({ night: "hut" }), true],
    ["a day's title", day({ title: "Along the black sands" }), true],
    ["a day's note", day({ note: "Cross Sea Lion Gulch at low tide" }), true],
    ["a row on a day", day({ entries: [{ id: "e1", label: "Shuttle to Black Sands" }] }), true],
  ];
  const notTrips = cases.filter(([, , trip]) => !trip).map(([what]) => what).sort();

  /** Each case's draft after `first` and its own edits, saved as the app saves it (the
   *  create body, over the wire) and left a year untouched; then the reap. Names the
   *  cases whose list went. */
  const reapedAfter = async (first: Op[]) => {
    const db = (dbState.db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL));
    const whatByCode = new Map<string, string>();
    for (const [what, ops] of cases) {
      const s = draftAfter([...first, ...ops]);
      const { snapshot } = await createList(JSON.parse(JSON.stringify({ ...pickListMeta(s), data: stateData(s) })));
      whatByCode.set(snapshot.shareCode, what);
    }
    await db.update(lists).set({ updatedAt: new Date(Date.now() - 365 * DAY) });
    await reapAbandonedLists(db);
    const rows = await db.select({ code: lists.shareCode, deletedAt: lists.deletedAt }).from(lists);
    return rows.filter((r) => r.deletedAt).map((r) => whatByCode.get(r.code)!).sort();
  };

  it("saves a new list once it holds a trip", () => {
    for (const [what, ops, trip] of cases) expect(hasRealContent(draftAfter(ops)), what).toBe(trip);
  });

  it("keeps a list that holds a trip, however stale, and reaps one that doesn't", async () => {
    expect(await reapedAfter([])).toEqual(notTrips);
  });

  it("does the same with one item on the list", async () => {
    const tent = { id: "i1", folderId: "f0", name: "Tent", unitWeightMg: 900_000, qty: 1, classification: null, sortOrder: 0 };
    expect(await reapedAfter([{ t: "addItem", item: tent }])).toEqual(notTrips);
  });

  it("isn't stopped by a list whose days or routes aren't lists", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const year = new Date(Date.now() - 365 * DAY);
    const odd = { folders: [], items: [], days: "Cooskie Creek", routes: 3 } as unknown as ListData;
    await seed(db, { updatedAt: year, data: odd });
    // whether that one goes or stays, the sweep runs on and takes the empty list beside it
    const empty = await seed(db, { updatedAt: year });
    await reapAbandonedLists(db);
    expect(await liveIds(db)).not.toContain(empty.id);
  });
});

const softDeleted = (days: number) => new Date(Date.now() - days * DAY);

const rowCount = async (db: TestDb) =>
  (await db.select({ id: lists.id }).from(lists)).length;

describe("purgeDeletedLists — hard-deletes rows past the grace window", () => {
  it("purges a list soft-deleted longer than the grace period", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { deletedAt: softDeleted(100) }); // > 90-day default
    const { purged } = await purgeDeletedLists(db);
    expect(purged).toBe(1);
    expect(await rowCount(db)).toBe(0); // physically gone, not just hidden
  });

  it("keeps a recently soft-deleted list inside the grace window", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { deletedAt: softDeleted(10) }); // < 90 days → still recoverable
    const { purged } = await purgeDeletedLists(db);
    expect(purged).toBe(0);
    expect(await rowCount(db)).toBe(1);
  });

  it("never touches a live (not soft-deleted) list", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { deletedAt: null, updatedAt: softDeleted(400) }); // ancient but alive
    const { purged } = await purgeDeletedLists(db);
    expect(purged).toBe(0);
    expect(await rowCount(db)).toBe(1);
  });

  it("cascades: drops the purged list's snapshots too", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    const row = await seed(db, { deletedAt: softDeleted(100) });
    await db.insert(listSnapshots).values({
      listId: row.id,
      kind: "base",
      snapshot: {} as never, // shape irrelevant to the purge
      itemCount: 0,
      version: 1,
    });
    expect((await db.select().from(listSnapshots)).length).toBe(1);
    const { purged } = await purgeDeletedLists(db);
    expect(purged).toBe(1);
    expect((await db.select().from(listSnapshots)).length).toBe(0); // orphan snapshots gone
  });

  it("cascades: drops the claims accounts held on the purged list, and no other list's", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    const gone = await seed(db);
    const kept = await seed(db);
    // two accounts filed the list that goes, one of them the list that stays
    await db.insert(listClaims).values([
      { userId: 1, listId: gone.id },
      { userId: 2, listId: gone.id },
      { userId: 1, listId: kept.id },
    ]);
    // deleted by whoever held its link, and past the grace
    await db.update(lists).set({ deletedAt: softDeleted(100) }).where(eq(lists.id, gone.id));

    expect((await purgeDeletedLists(db)).purged).toBe(1);
    // a claim on a list that no longer exists is a row nothing can ever read or remove
    expect(await db.select().from(listClaims).where(eq(listClaims.listId, gone.id))).toHaveLength(0);
    expect((await db.select().from(listClaims)).map((c) => c.listId)).toEqual([kept.id]);
  });

  // A list purged ahead of its claims would strand them: nothing reads a claim on a
  // list that is gone, so nothing could remove it. The list has to outlive a failure.
  it("leaves a list for the next run when its claims can't be dropped", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { deletedAt: softDeleted(100) });
    await db.execute(sql`alter table list_claims rename to list_claims_away`); // the delete fails

    await expect(purgeDeletedLists(db)).rejects.toThrow();
    expect(await rowCount(db)).toBe(1);

    await db.execute(sql`alter table list_claims_away rename to list_claims`);
    expect((await purgeDeletedLists(db)).purged).toBe(1);
    expect(await rowCount(db)).toBe(0);
  });

  it("does not immediately purge a list the reaper just soft-deleted", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { updatedAt: stale() });
    expect((await reapAbandonedLists(db)).reaped).toBe(1); // deleted_at = now
    expect((await purgeDeletedLists(db)).purged).toBe(0); // inside the grace window
    expect(await rowCount(db)).toBe(1); // soft-deleted, still recoverable
  });

  it("respects a custom graceDays window", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    await seed(db, { deletedAt: softDeleted(20) });
    expect((await purgeDeletedLists(db, { graceDays: 30 })).purged).toBe(0); // 20d < 30d
    expect((await purgeDeletedLists(db, { graceDays: 7 })).purged).toBe(1); // 20d > 7d
  });

  it("respects the batch limit (backlog drains over runs)", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL);
    for (let i = 0; i < 3; i++) await seed(db, { deletedAt: softDeleted(100) });
    expect((await purgeDeletedLists(db, { limit: 2 })).purged).toBe(2);
    expect((await purgeDeletedLists(db, { limit: 2 })).purged).toBe(1);
    expect((await purgeDeletedLists(db, { limit: 2 })).purged).toBe(0);
  });
});
