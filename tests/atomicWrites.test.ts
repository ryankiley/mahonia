// The writes that change several rows at once land whole or not at all.
//
// atomically (server/utils/db.ts) sends them to Neon as one batch (one HTTP request, one
// transaction) and runs them on PGlite as one transaction. Each case below makes one
// statement in the middle of a write fail, the way a timeout or a dropped request
// would, and checks that nothing before it stayed written. The failure is a
// statement-level trigger that raises, so the table itself is untouched and the
// statement fails whether or not it would have matched a row.
//
// Every case runs twice: through PGlite's own driver, and through drizzle's neon-http
// driver over a client that hands its statements to this same PGlite (neonOver). CI
// has no Neon to reach, and the second run is what puts the batch path itself, the
// SQL it sends and the results it maps back, under test.

import type { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "../server/db/schema";
import { listSnapshots, lists, users, vaultItems, vaultKitParts } from "../server/db/schema";
import { atomically, LISTS_DDL, SNAPSHOTS_DDL, type Db } from "../server/utils/db";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import { CATALOG_DDL } from "../server/utils/catalog";
import { VAULT_DDL } from "../server/utils/vaultSchema";
import { deleteAccount } from "../server/utils/accountRepo";
import { claimLists, claimedEditHash } from "../server/utils/claimRepo";
import { applyOpsByEditHash, findByEditHash, listSnapshotsByEditHash, restoreSnapshotByEditHash, rotateEditHash } from "../server/utils/listRepo";
import { applyVaultItemOp, captureKit, setKitParts, vaultItemById } from "../server/utils/vaultRepo";
import { sha256Hex } from "../server/utils/tokens";
import { kitFromGroup } from "../shared/vaultKit";
import type { Item } from "../shared/types";
import { createTestDb, makeList, type TestDb } from "./helpers/db";
import { folder, item } from "./helpers/list";

let db: TestDb;

/**
 * drizzle's neon-http driver, over a client that runs each statement on `db`'s PGlite.
 * Neon's own client returns a query lazily, run when awaited or, inside `transaction`,
 * together; this one does the same, and runs a transaction's statements in one PGlite
 * transaction, which is what Neon does with them.
 */
function neonOver(over: TestDb): Db {
  const pg = (over as unknown as { $client: PGlite }).$client;
  type Query = { sql: string; params: unknown[]; opts?: { arrayMode?: boolean } };
  const run = async (q: Query, on: Pick<PGlite, "query"> = pg) => {
    const r = await on.query(q.sql, q.params, { rowMode: q.opts?.arrayMode ? "array" : "object" });
    return { rows: r.rows, fields: r.fields, rowCount: r.affectedRows ?? r.rows.length, command: "" };
  };
  const query = (sqlText: string, params: unknown[], opts?: Query["opts"]) => {
    const q: Query = { sql: sqlText, params, opts };
    return { ...q, then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => run(q).then(ok, fail) };
  };
  const transaction = (queries: Query[]) =>
    pg.transaction(async (tx) => {
      const out = [];
      for (const q of queries) out.push(await run(q, tx));
      return out;
    });
  return drizzleNeon({ client: Object.assign(query, { transaction }) as never, schema }) as unknown as Db;
}

/** The two ways a write reaches the database: the handle the call under test is given. */
const DRIVERS: [string, () => Db][] = [
  ["PGlite, one transaction", () => db],
  ["neon-http, one batch", () => neonOver(db)],
];

/** Every `op` on `table` fails from here on. Answers the way to undo it. */
async function breakOn(table: string, op: "insert" | "update" | "delete"): Promise<() => Promise<unknown>> {
  await db.execute(
    sql.raw(
      `create or replace function injected_failure() returns trigger language plpgsql as $$
       begin raise exception 'injected failure: % on %', tg_op, tg_table_name; end $$`,
    ),
  );
  const name = `fail_${table}_${op}`;
  await db.execute(sql.raw(`create trigger ${name} before ${op} on ${table} for each statement execute function injected_failure()`));
  return () => db.execute(sql.raw(`drop trigger ${name} on ${table}`));
}

const count = async (table: string, where = "true"): Promise<number> => {
  const r = await db.execute(sql.raw(`select count(*)::int as n from ${table} where ${where}`));
  return Number((r as unknown as { rows: { n: number }[] }).rows[0]!.n);
};

describe.each(DRIVERS)("atomically, %s", (_, writer) => {
  const EMPTY = { folders: [], items: [] };
  beforeEach(async () => {
    db = await createTestDb(LISTS_DDL);
  });

  it("runs the statements in order, each seeing the ones before, and answers each one's result", async () => {
    const [made, seen] = await atomically(writer(), (d) => [
      d.insert(lists).values({ publicSlug: "a", editTokenHash: "h-a", shareCode: "A", data: EMPTY }).returning({ id: lists.id }),
      d.select({ n: sql<number>`count(*)::int` }).from(lists),
    ]);
    expect(made).toHaveLength(1);
    expect(seen).toEqual([{ n: 1 }]);
  });

  it("writes nothing when a later statement fails", async () => {
    const write = atomically(writer(), (d) => [
      d.insert(lists).values({ publicSlug: "a", editTokenHash: "h-a", shareCode: "A", data: EMPTY }),
      // the same share code: the live-list unique index refuses it
      d.insert(lists).values({ publicSlug: "b", editTokenHash: "h-b", shareCode: "A", data: EMPTY }),
    ]);
    await expect(write).rejects.toThrow();
    expect(await count("lists")).toBe(0);
  });
});

describe.each(DRIVERS)("rotating an edit link, %s", (_, writer) => {
  beforeEach(async () => {
    db = await createTestDb(LISTS_DDL, ACCOUNT_DDL);
  });

  // The lockout this guards: the new hash committed, the claims delete failed, the
  // request answered 500, and the new token was never handed out. The old token no
  // longer opened the list, and without an account the token is the only way in.
  it("keeps the old link working when dropping the claims fails", async () => {
    const list = await makeList(db);
    const guest = 2;
    await claimLists(db, guest, [list.editToken]);
    const heal = await breakOn("list_claims", "delete");

    await expect(rotateEditHash(sha256Hex(list.editToken), undefined, writer())).rejects.toThrow();
    expect(await findByEditHash(sha256Hex(list.editToken), db)).not.toBeNull();
    expect(await claimedEditHash(db, guest, list.shareCode)).toBe(sha256Hex(list.editToken));

    // and once the failure passes, the same press goes through
    await heal();
    const next = await rotateEditHash(sha256Hex(list.editToken), undefined, writer());
    expect(next).toBeTruthy();
    expect(await findByEditHash(sha256Hex(next!), db)).not.toBeNull();
    expect(await findByEditHash(sha256Hex(list.editToken), db)).toBeNull();
    expect(await claimedEditHash(db, guest, list.shareCode)).toBeNull();
  });
});

describe.each(DRIVERS)("closing an account, %s", (_, writer) => {
  beforeEach(async () => {
    db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, ACCOUNT_DDL, VAULT_DDL);
  });

  it("leaves the account whole when the last statement fails", async () => {
    const [user] = await db.insert(users).values({ email: "ryan@example.com" }).returning();
    const [v] = await db.insert(schema.vaults).values({ userId: user!.id }).returning();
    const [tent, kit] = await db
      .insert(vaultItems)
      .values([
        { vaultId: v!.id, normKey: "tent-x", name: "Tent X", weightMg: 900_000 },
        { vaultId: v!.id, normKey: "shelter-kit", name: "Shelter kit", kind: "kit", weightMg: 20_000 },
      ])
      .returning();
    await db.insert(vaultKitParts).values({ kitId: kit!.id, partId: tent!.id, qty: 1, sortOrder: 0 });
    await db.insert(schema.sessions).values({ tokenHash: "sess", userId: user!.id, expiresAt: new Date(Date.now() + 60_000) });
    const list = await makeList(db, "Sierra", { authorUserId: user!.id });
    await claimLists(db, user!.id, [list.editToken]);
    await breakOn("users", "delete");

    await expect(deleteAccount(writer(), user!.id, { deleteLists: true })).rejects.toThrow();
    expect(await count("users")).toBe(1);
    expect(await count("vaults")).toBe(1);
    expect(await count("vault_items")).toBe(2);
    expect(await count("vault_kit_parts")).toBe(1);
    expect(await count("sessions")).toBe(1);
    expect(await count("list_claims")).toBe(1);
    const [after] = await db.select().from(lists).where(eq(lists.id, list.id));
    expect(after).toMatchObject({ deletedAt: null, authorUserId: user!.id });
  });
});

describe.each(DRIVERS)("a kit's parts, %s", (_, writer) => {
  let vault = 0;
  const piece = async (name: string, grams: number): Promise<number> => {
    const res = await applyVaultItemOp(db, vault, { t: "add", name, weightMg: grams * 1000 });
    if (!res || !("item" in res)) throw new Error(`could not add ${name}`);
    return res.item.id;
  };
  const partsOf = async (kitId: number) =>
    (await db.select().from(vaultKitParts).where(eq(vaultKitParts.kitId, kitId))).map((p) => p.partId);

  beforeEach(async () => {
    db = await createTestDb(VAULT_DDL, CATALOG_DDL);
    const [v] = await db.insert(schema.vaults).values({}).returning();
    vault = v!.id;
  });

  it("keeps the parts a kit had when writing the new ones fails", async () => {
    const stove = await piece("PocketRocket 2", 73);
    const pot = await piece("Toaks 750", 103);
    const kit = await piece("Cook kit", 0);
    await setKitParts(writer(), vault, kit, [{ id: stove }], { ownWeightMg: 20_000 });
    expect(await partsOf(kit)).toEqual([stove]);
    await breakOn("vault_kit_parts", "insert");

    await expect(setKitParts(writer(), vault, kit, [{ id: stove }, { id: pot }], { ownWeightMg: 5_000 })).rejects.toThrow();
    expect(await partsOf(kit)).toEqual([stove]);
    expect(await vaultItemById(db, vault, kit)).toMatchObject({ kind: "kit", ownWeightMg: 20_000 });
  });

  it("leaves a piece a piece when saving its group as a kit fails at the links", async () => {
    const row = (name: string, grams: number, over: Partial<Item> = {}): Item =>
      item({ id: `i-${name}`, folderId: "f1", name, unitWeightMg: grams * 1000, ...over });
    const group = [row("Cook kit", 20, { id: "g" }), row("PocketRocket 2", 73, { parentId: "g" })];
    const made = kitFromGroup(group[0]!, group)!;
    const old = await piece("Cook kit", 218);
    await breakOn("vault_kit_parts", "insert");

    await expect(captureKit(writer(), vault, made.kit, made.parts, { overwriteWeight: true })).rejects.toThrow();
    const after = await vaultItemById(db, vault, old);
    expect(after?.kind).toBeUndefined();
    expect(after?.weightMg).toBe(218_000);
  });
});

describe.each(DRIVERS)("a recovery point, %s", (_, writer) => {
  beforeEach(async () => {
    db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
  });

  // A capture swallows its own failure so the save it rides on still lands. Half
  // applied, it used to leave a second base behind; now it leaves the chain as it was.
  it("is all or nothing: a failed capture leaves the chain as it was, and the save lands", async () => {
    const { editToken, row } = await makeList(db, "Orig", {
      data: { folders: [folder()], items: [item({ id: "i1", name: "Tent" })] },
      itemCount: 1,
    });
    const hash = sha256Hex(editToken);
    await applyOpsByEditHash(hash, [{ t: "updateItem", id: "i1", patch: { name: "Tent v2" } }], writer());
    const [first] = (await listSnapshotsByEditHash(hash, db))!;
    // past the throttle, so the next edit captures again, demoting the first point
    await db.update(lists).set({ lastSnapshotAt: new Date(0) }).where(eq(lists.id, row.id));
    await breakOn("list_snapshots", "update");

    const saved = await applyOpsByEditHash(hash, [{ t: "updateItem", id: "i1", patch: { name: "Tent v3" } }], writer());
    expect(saved!.items[0]!.name).toBe("Tent v3");
    expect(await db.select({ id: listSnapshots.id, kind: listSnapshots.kind }).from(listSnapshots)).toEqual([
      { id: first!.id, kind: "base" },
    ]);
    const restored = await restoreSnapshotByEditHash(hash, first!.id, writer());
    expect(restored!.items[0]!.name).toBe("Tent");
  });
});
