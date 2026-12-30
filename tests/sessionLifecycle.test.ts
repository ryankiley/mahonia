// The session half of authSession.ts — auth.test.ts covers the magic link; this
// covers what the redeemed link BUYS: the cookie-backed session, its sliding
// expiry, and the two ways out (this device, every device).
//
// The lifecycle functions read their connection through useDb() and their
// identity through a real H3 event's cookies, so the tests fabricate both: a
// PGlite database swapped in for useDb, and events built over bare node
// req/res mocks. That keeps the CODE under test unchanged — resolveSession is
// exercised exactly as a request would, cookie parsing and cookie re-setting
// included, which is where the sliding-expiry bug the refresh comment warns
// about would actually live.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../server/db/schema";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import { VAULT_DDL } from "../server/utils/vaultSchema";
import {
  HOST_SESSION_COOKIE,
  SESSION_COOKIE,
  allowSessionSweep,
  askingBrowserHash,
  consumeMagicToken,
  endAllSessions,
  endSession,
  findOrCreateUser,
  issueMagicToken,
  markAskingBrowser,
  redeemMagicLink,
  resolveSession,
  sessionOwnerMarker,
  startSession,
} from "../server/utils/authSession";
import { SESSION_HINT_COOKIE, SESSION_OWNER_COOKIE, SESSION_OWNER_PATTERN } from "../shared/session";
import { sha256Hex } from "../server/utils/tokens";
import { createTestDb, type TestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";
import { makeEvent, setCookieValue } from "./helpers/http";
import { signInCookie } from "./helpers/session";

// resolveSession/endSession/endAllSessions reach for useDb() themselves,
// so point it at this file's throwaway database.
vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

/** A visit carrying this Cookie header, or none: enough request for getCookie,
 *  enough response for setCookie. */
const visit = (cookie?: string) => makeEvent("/", { headers: cookie ? { cookie } : {} });

// Just past the un-exported 24h SESSION_REFRESH_AFTER_MS floor.
const STALE_AGE_MS = 25 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Sign a user in and hand back the raw cookie value a browser would replay. */
const signIn = async (db: TestDb, userId: number) => (await signInCookie(db, userId)).token;

let db: TestDb;
let userId: number;
beforeEach(async () => {
  db = await createTestDb(ACCOUNT_DDL, VAULT_DDL); // the session read joins the account's vault
  dbState.db = db;
  userId = (await findOrCreateUser(db, "ryan@example.com")).id;
});

describe("startSession → resolveSession", () => {
  it("round-trips: the cookie a sign-in sets is the credential resolve accepts", async () => {
    const start = visit();
    await startSession(start, db, userId, { sweep: true, unproven: false });
    const token = setCookieValue(start, SESSION_COOKIE)!;
    // the readable hint rides along, carrying no capability
    expect(setCookieValue(start, SESSION_HINT_COOKIE)).toBe("1");
    // and the owner marker: derived from the token's hash, never the id, so a
    // cookie anyone can read says nothing about the account or how many there are
    const owner = sessionOwnerMarker(sha256Hex(token));
    expect(setCookieValue(start, SESSION_OWNER_COOKIE)).toBe(owner);
    expect(owner).toMatch(/^[0-9a-f]{16}$/);
    expect(owner).toMatch(SESSION_OWNER_PATTERN);
    // only the hash ever touches the table — a dump mints no sign-in
    const rows = await db.select().from(schema.sessions);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(sha256Hex(token));

    const resolved = visit(`${SESSION_COOKIE}=${token}`);
    const user = await resolveSession(resolved);
    const account = (await db.select({ marker: schema.users.accountMarker }).from(schema.users))[0]!.marker;
    expect(user).toEqual({ id: userId, email: "ryan@example.com", displayName: null, owner, sweep: true, unproven: false, account, vaultId: null });
    // Sessions from before the marker existed acquire it without reissuing their
    // credential or writing the database.
    expect(setCookieValue(resolved, SESSION_OWNER_COOKIE)).toBe(owner);

    // per SESSION, by design: signing in again mints a different marker, which the
    // browser reads as a change of owner and starts its caches over
    const again = visit();
    await startSession(again, db, userId, { sweep: true, unproven: false });
    expect(setCookieValue(again, SESSION_OWNER_COOKIE)).toMatch(/^[0-9a-f]{16}$/);
    expect(setCookieValue(again, SESSION_OWNER_COOKIE)).not.toBe(owner);
    // ...while the ACCOUNT marker is the same on every session it has: what a
    // browser files unsent edits under has to still be there after a sign-in
    const second = await resolveSession(visit(`${SESSION_COOKIE}=${setCookieValue(again, SESSION_COOKIE)}`));
    expect(second!.account).toBe(account);
    expect(account).toMatch(/^[0-9a-f]{16}$/);
  });

  // The vault rides on the session read, so a vault endpoint doesn't go back for it:
  // none before the first capture, and the account's own once it has one.
  it("reads the account's vault in the same query, and only that account's", async () => {
    const cookie = `${SESSION_COOKIE}=${await signIn(db, userId)}`;
    expect((await resolveSession(visit(cookie)))!.vaultId).toBeNull();
    const other = (await findOrCreateUser(db, "someone@example.com")).id;
    await db.insert(schema.vaults).values({ userId: other });
    expect((await resolveSession(visit(cookie)))!.vaultId).toBeNull();
    const [mine] = await db.insert(schema.vaults).values({ userId }).returning();
    expect((await resolveSession(visit(cookie)))!.vaultId).toBe(mine!.id);
  });

  // Whether this browser's lists may follow it into the account unasked. Kept on
  // the session row because the browser's own storage is cleared under sessions
  // that live on, and a say-so that vanished with it stopped the sweep for good.
  it("carries whether the browser's lists may follow, and takes a later yes", async () => {
    const start = visit();
    await startSession(start, db, userId, { sweep: false, unproven: false });
    const cookie = `${SESSION_COOKIE}=${setCookieValue(start, SESSION_COOKIE)}`;
    expect((await resolveSession(visit(cookie)))!.sweep).toBe(false);

    // a yes with no session behind it changes nothing, and nobody else's session
    const bystander = await signIn(db, (await findOrCreateUser(db, "b@example.com")).id);
    await db.update(schema.sessions).set({ sweepOk: false }).where(eq(schema.sessions.tokenHash, sha256Hex(bystander)));
    await allowSessionSweep(visit(), db);
    await allowSessionSweep(visit(cookie), db);

    expect((await resolveSession(visit(cookie)))!.sweep).toBe(true);
    expect((await resolveSession(visit(`${SESSION_COOKIE}=${bystander}`)))!.sweep).toBe(false);
  });

  it("knows the browser that asked for a link by the cookie it left there", async () => {
    const ask = visit();
    const hash = markAskingBrowser(ask);
    const name = "mh_signin";
    const nonce = setCookieValue(ask, name)!;
    // the row keeps a hash; the raw value exists only in that browser
    expect(hash).toBe(sha256Hex(nonce));
    expect(askingBrowserHash(visit(`${name}=${nonce}`))).toBe(hash);
    expect(askingBrowserHash(visit())).toBeNull();
    expect(askingBrowserHash(visit(`${name}=somebody-else`))).not.toBe(hash);

    // the whole loop: only the asking browser's link redeems without a question
    const token = await issueMagicToken(db, userId, hash);
    const elsewhere = await redeemMagicLink(db, token, { browserHash: askingBrowserHash(visit()), confirmed: false });
    expect(elsewhere.kind).toBe("confirm");
    const here = await redeemMagicLink(db, token, {
      browserHash: askingBrowserHash(visit(`${name}=${nonce}`)),
      confirmed: false,
    });
    expect(here).toMatchObject({ kind: "ok", sameBrowser: true });
  });

  it("resolves nothing for no cookie, a made-up cookie, or an expired session", async () => {
    const token = await signIn(db, userId);
    expect(await resolveSession(visit())).toBeNull();
    expect(await resolveSession(visit(`${SESSION_COOKIE}=not-a-real-token`))).toBeNull();

    await db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.sessions.userId, userId));
    expect(await resolveSession(visit(`${SESSION_COOKIE}=${token}`))).toBeNull();
  });

  it("leaves a fresh session alone — no row write, no re-set cookie", async () => {
    const token = await signIn(db, userId);
    const before = (await db.select().from(schema.sessions))[0]!;

    const event = visit(`${SESSION_COOKIE}=${token}; ${SESSION_OWNER_COOKIE}=${sessionOwnerMarker(sha256Hex(token))}`);
    expect((await resolveSession(event))?.id).toBe(userId);

    // under the 24h refresh floor: the row is untouched and the response carries
    // no cookies — this is the write-per-request the floor exists to avoid
    const after = (await db.select().from(schema.sessions))[0]!;
    expect(after.lastUsedAt.getTime()).toBe(before.lastUsedAt.getTime());
    expect(after.expiresAt.getTime()).toBe(before.expiresAt.getTime());
    expect(event.node.res.getHeader("set-cookie")).toBeUndefined();
  });

  it("slides a session past the refresh floor: row bumped AND cookie re-set", async () => {
    const token = await signIn(db, userId);
    // age the session as though it were signed in 25h ago and unused since
    const staleLastUsed = new Date(Date.now() - STALE_AGE_MS);
    const staleExpiry = new Date(Date.now() + 65 * DAY_MS);
    await db
      .update(schema.sessions)
      .set({ lastUsedAt: staleLastUsed, expiresAt: staleExpiry })
      .where(eq(schema.sessions.userId, userId));

    const event = visit(`${SESSION_COOKIE}=${token}; ${SESSION_OWNER_COOKIE}=${sessionOwnerMarker(sha256Hex(token))}`);
    expect((await resolveSession(event))?.id).toBe(userId);

    const after = (await db.select().from(schema.sessions))[0]!;
    expect(after.lastUsedAt.getTime()).toBeGreaterThan(staleLastUsed.getTime());
    // a fresh 90-day window, not the old one shortened
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 80 * DAY_MS);
    // and the COOKIES slid with it — same token, new expiry. Without this the
    // browser drops the cookie 90 days after sign-in however often it's used.
    expect(setCookieValue(event, SESSION_COOKIE)).toBe(token);
    expect(setCookieValue(event, SESSION_HINT_COOKIE)).toBe("1");
    // the same session slid, so the same marker: the caches it keys survive a refresh
    expect(setCookieValue(event, SESSION_OWNER_COOKIE)).toBe(sessionOwnerMarker(sha256Hex(token)));
  });
});

describe("endSession — sign out THIS device", () => {
  it("deletes only the caller's row — other devices and other people stay signed in", async () => {
    const mine = await signIn(db, userId);
    const myOtherDevice = await signIn(db, userId);
    const otherId = (await findOrCreateUser(db, "someone@example.com")).id;
    const theirs = await signIn(db, otherId);

    const event = visit(`${SESSION_COOKIE}=${mine}`);
    await endSession(event);

    const left = (await db.select().from(schema.sessions)).map((r) => r.tokenHash);
    expect(left).not.toContain(sha256Hex(mine));
    expect(left).toContain(sha256Hex(myOtherDevice));
    expect(left).toContain(sha256Hex(theirs));
    // all session cookies cleared, and the dead token no longer resolves anywhere
    expect(setCookieValue(event, SESSION_COOKIE)).toBe("");
    expect(setCookieValue(event, SESSION_HINT_COOKIE)).toBe("");
    expect(setCookieValue(event, SESSION_OWNER_COOKIE)).toBe("");
    expect(await resolveSession(visit(`${SESSION_COOKIE}=${mine}`))).toBeNull();
  });

  it("is a safe no-op with no cookie at all", async () => {
    await signIn(db, userId);
    await endSession(visit());
    expect(await db.select().from(schema.sessions)).toHaveLength(1);
  });
});

describe("endAllSessions — sign out EVERYWHERE", () => {
  it("takes every session for the account — the caller's own included — and counts them", async () => {
    const mine = await signIn(db, userId);
    await signIn(db, userId);
    await signIn(db, userId);
    const otherId = (await findOrCreateUser(db, "someone@example.com")).id;
    const theirs = await signIn(db, otherId);

    const event = visit(`${SESSION_COOKIE}=${mine}`);
    expect(await endAllSessions(event, userId)).toBe(3);

    // deliberately not spared: the device you press the button on may be the
    // compromised one, so it goes too
    expect(await resolveSession(visit(`${SESSION_COOKIE}=${mine}`))).toBeNull();
    const left = await db.select().from(schema.sessions);
    expect(left).toHaveLength(1);
    expect(left[0]!.tokenHash).toBe(sha256Hex(theirs));
    expect(setCookieValue(event, SESSION_COOKIE)).toBe("");
  });

  it("reports zero for an account with nothing to end", async () => {
    expect(await endAllSessions(visit(), userId)).toBe(0);
  });

  // The button a person reaches for when they think someone else got in: a link that
  // somebody already holds would have started a new session a minute later.
  it("spends the sign-in links still out, and leaves another account's", async () => {
    const out = await issueMagicToken(db, userId);
    const otherId = (await findOrCreateUser(db, "someone@example.com")).id;
    const theirs = await issueMagicToken(db, otherId);
    await endAllSessions(visit(), userId);
    expect(await consumeMagicToken(db, out)).toBeNull();
    expect(await consumeMagicToken(db, theirs)).toMatchObject({ id: otherId });
  });
});

describe("signing in on a browser that is already signed in", () => {
  it("ends the session it replaces, which nothing could sign out afterwards", async () => {
    const before = await signIn(db, userId);
    const elsewhere = await signIn(db, userId);
    const again = visit(`${SESSION_COOKIE}=${before}`);
    await startSession(again, db, userId, { sweep: false, unproven: false });
    const now = setCookieValue(again, SESSION_COOKIE);

    expect(await resolveSession(visit(`${SESSION_COOKIE}=${before}`))).toBeNull();
    expect(await resolveSession(visit(`${SESSION_COOKIE}=${now}`))).toMatchObject({ id: userId });
    // another device's session is its own
    expect(await resolveSession(visit(`${SESSION_COOKIE}=${elsewhere}`))).toMatchObject({ id: userId });
  });
});

// Over https the session cookie carries the __Host- prefix, so no other host under the
// domain can plant one: a planted session signs a browser in to the planter's account.
describe("the session cookie's name over https", () => {
  const https = (cookie?: string) => makeEvent("/", { headers: { "x-forwarded-proto": "https", ...(cookie ? { cookie } : {}) } });

  it("is set with the prefix, and read back under it", async () => {
    const start = https();
    await startSession(start, db, userId, { sweep: true, unproven: false });
    const token = setCookieValue(start, HOST_SESSION_COOKIE)!;
    expect(token).toBeTruthy();
    expect(setCookieValue(start, SESSION_COOKIE)).toBeNull();
    expect((await resolveSession(https(`${HOST_SESSION_COOKIE}=${token}`)))!.id).toBe(userId);
  });

  it("moves a session from before the prefix onto it, the same token and the same expiry", async () => {
    const token = await signIn(db, userId);
    const event = https(`${SESSION_COOKIE}=${token}`);
    expect((await resolveSession(event))!.id).toBe(userId);
    expect(setCookieValue(event, HOST_SESSION_COOKIE)).toBe(token);
    expect(setCookieValue(event, SESSION_COOKIE)).toBe(""); // the old name, cleared
    expect(await db.select().from(schema.sessions)).toHaveLength(1);
  });

  it("reads the prefixed cookie when both are sent, whatever the other says", async () => {
    const mine = await signIn(db, userId);
    const other = (await findOrCreateUser(db, "planter@example.com")).id;
    const planted = await signIn(db, other);
    expect((await resolveSession(https(`${SESSION_COOKIE}=${planted}; ${HOST_SESSION_COOKIE}=${mine}`)))!.id).toBe(userId);
  });

  it("clears both names on sign-out", async () => {
    const token = await signIn(db, userId);
    const event = https(`${HOST_SESSION_COOKIE}=${token}`);
    await endSession(event);
    expect(setCookieValue(event, HOST_SESSION_COOKIE)).toBe("");
    expect(setCookieValue(event, SESSION_COOKIE)).toBe("");
    expect(await db.select().from(schema.sessions)).toHaveLength(0);
  });
});
