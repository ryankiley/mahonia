import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "../server/db/schema";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import {
  MAGIC_LINK_TTL_MS,
  MAX_LIVE_LINKS,
  claimUnverifiedAccount,
  consumeMagicToken,
  createAccount,
  findOrCreateUser,
  issueMagicToken,
  normalizeEmail,
  reapUnusedAccounts,
  redeemMagicLink,
  sweepExpiredAuth,
} from "../server/utils/authSession";
import { mintAccessToken, resolveBearer } from "../server/utils/accessTokens";
import { existingCredentialIds, savePasskey } from "../server/utils/credentialRepo";
import { sha256Hex } from "../server/utils/tokens";
import { LISTS_DDL, SNAPSHOTS_DDL } from "../server/utils/db";
import { mintVault } from "../server/utils/vaultAuth";
import { VAULT_DDL } from "../server/utils/vaultSchema";
import { setVaultShare, sharedGearByCode, vaultShareCode } from "../server/utils/vaultShare";
import { createTestDb, makeList, type TestDb } from "./helpers/db";
import { PASSKEY } from "./helpers/session";

describe("normalizeEmail — the identity rule", () => {
  it("lowercases and trims, so one person is one account", () => {
    expect(normalizeEmail("  Alex@Example.COM ")).toBe("alex@example.com");
  });

  it("rejects what obviously isn't an address", () => {
    for (const bad of ["", "   ", "nope", "a@b", "two @spaces.com", "@example.com", "a@.com", 42, null, undefined])
      expect(normalizeEmail(bad as unknown)).toBeNull();
  });

  it("rejects an address with anything invisible in it", () => {
    // shown back as "Sign in as ...?": a direction override or a zero-width
    // character there dresses one address as another
    for (const bad of ["a\u202Emoc.elpmaxe@b.com", "ry\u200Ban@example.com", "ryan@exam\u2060ple.com"])
      expect(normalizeEmail(bad)).toBeNull();
  });

  it("rejects a mailbox dressed as an address", () => {
    // a mail provider reads a display name, a list or a comment as written, so each of
    // these was an address that mailed someone else
    for (const bad of ["x<victim@evil.example>", "a,b@example.com", '"q"@example.com', "a(b)@example.com", "a;b@example.com", "a@[203.0.113.7].com", "a\\b@example.com"])
      expect(normalizeEmail(bad)).toBeNull();
    for (const good of ["first.last+tag@example.com", "o'neil@example.co.uk", "a_b-c@sub.example.com"])
      expect(normalizeEmail(good)).toBe(good);
  });

  it("rejects an absurdly long address rather than storing it", () => {
    expect(normalizeEmail(`${"a".repeat(250)}@example.com`)).toBeNull();
  });
});

describe("findOrCreateUser", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb(ACCOUNT_DDL);
  });

  it("creates on first sight and returns the same account after", async () => {
    const a = await findOrCreateUser(db, "ryan@example.com");
    const b = await findOrCreateUser(db, "ryan@example.com");
    expect(b.id).toBe(a.id);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });

  it("keeps different addresses apart", async () => {
    const a = await findOrCreateUser(db, "a@example.com");
    const b = await findOrCreateUser(db, "b@example.com");
    expect(a.id).not.toBe(b.id);
  });
});

describe("magic links", () => {
  let db: TestDb;
  let userId: number;
  beforeEach(async () => {
    db = await createTestDb(ACCOUNT_DDL);
    userId = (await findOrCreateUser(db, "ryan@example.com")).id;
  });

  it("stores only the hash — the raw token is never written down", async () => {
    const token = await issueMagicToken(db, userId);
    const rows = await db.select().from(schema.authTokens);
    expect(rows[0]!.tokenHash).toBe(sha256Hex(token));
    expect(rows.some((r) => r.tokenHash === token)).toBe(false);
  });

  it("redeems once, then never again", async () => {
    const token = await issueMagicToken(db, userId);
    expect((await consumeMagicToken(db, token))?.id).toBe(userId);
    // the replay a forwarded email (or a second click) would produce
    expect(await consumeMagicToken(db, token)).toBeNull();
  });

  it("refuses an unknown or empty token", async () => {
    expect(await consumeMagicToken(db, "")).toBeNull();
    expect(await consumeMagicToken(db, "not-a-real-token")).toBeNull();
  });

  it("refuses an expired token", async () => {
    const token = await issueMagicToken(db, userId);
    await db
      .update(schema.authTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.authTokens.userId, userId));
    expect(await consumeMagicToken(db, token)).toBeNull();
  });

  // Every new link used to spend the one before it, so anyone who knew an address could
  // keep its owner out by asking for a link in their name every few seconds.
  it("keeps the newest few links good, so a stranger's ask doesn't spend the owner's", async () => {
    const mine = await issueMagicToken(db, userId);
    for (let k = 1; k < MAX_LIVE_LINKS; k++) await issueMagicToken(db, userId);
    expect((await consumeMagicToken(db, mine))?.id).toBe(userId);
  });

  it("spends the oldest link once more are out than are kept", async () => {
    const oldest = await issueMagicToken(db, userId);
    const next = await issueMagicToken(db, userId);
    for (let k = 1; k < MAX_LIVE_LINKS; k++) await issueMagicToken(db, userId);
    expect(await consumeMagicToken(db, oldest)).toBeNull();
    expect((await consumeMagicToken(db, next))?.id).toBe(userId);
  });

  it("spends the other links still out when one is used", async () => {
    const first = await issueMagicToken(db, userId);
    const second = await issueMagicToken(db, userId);
    expect((await consumeMagicToken(db, second))?.id).toBe(userId);
    // an inbox holds no working key once its owner has signed in
    expect(await consumeMagicToken(db, first)).toBeNull();
  });

  it("keeps one user's link from opening another's account", async () => {
    const otherId = (await findOrCreateUser(db, "someone@example.com")).id;
    const token = await issueMagicToken(db, otherId);
    expect((await consumeMagicToken(db, token))?.id).toBe(otherId);
  });
});

// Account pre-hijacking, the unverified-email variant: passkey signup takes an
// address from an unauthenticated body, so anyone can create an account with a
// stranger's address and leave a discoverable passkey on it. Because sign-in
// resolves by address, the stranger later lands in that same row — and the
// passkey re-opens it whenever the attacker likes.
//
// The whole defence is one rule: a link redeemed against an address is the only
// proof anyone holds that inbox, so the first time that proof arrives, everything
// on the account that predates it goes. These tests are that rule from both ends
// — it has to fire on the attack, and it must never fire on an ordinary sign-in.
// The link a stranger sends you. It is a real link to THEIR account, and it used to
// sign in whichever browser opened it, without a word: your browser became theirs,
// and the lists it had made followed into their account. So a link now knows which
// browser asked for it, and every other browser is asked first.
describe("a sign-in link signs in only the browser that asked, unasked", () => {
  let db: TestDb;
  let userId: number;
  const asker = sha256Hex("the asking browser's nonce");
  beforeEach(async () => {
    db = await createTestDb(ACCOUNT_DDL);
    userId = (await findOrCreateUser(db, "ryan@example.com")).id;
  });
  const unspent = async () => (await db.select().from(schema.authTokens)).filter((r) => !r.consumedAt).length;

  it("redeems at once in the browser that asked", async () => {
    const token = await issueMagicToken(db, userId, asker);
    const out = await redeemMagicLink(db, token, { browserHash: asker, confirmed: false });
    // `sameBrowser` is what lets this browser's lists follow the sign-in unasked
    expect(out).toMatchObject({ kind: "ok", user: { id: userId }, sameBrowser: true });
  });

  it("asks first anywhere else, names the account, and spends nothing", async () => {
    const token = await issueMagicToken(db, userId, asker);
    for (const browserHash of [null, sha256Hex("some other browser")]) {
      const out = await redeemMagicLink(db, token, { browserHash, confirmed: false });
      expect(out).toEqual({ kind: "confirm", email: "ryan@example.com", asked: true, evicts: false });
    }
    // still good for the yes that follows
    expect(await unspent()).toBe(1);
  });

  it("redeems once the person has said yes", async () => {
    const token = await issueMagicToken(db, userId, asker);
    const out = await redeemMagicLink(db, token, { browserHash: null, confirmed: true });
    // signed in, and no more: a yes is one press, and the lists wait for their own
    expect(out).toMatchObject({ kind: "ok", user: { id: userId }, sameBrowser: false });
    expect(await unspent()).toBe(0);
  });

  it("is not made the asking browser by saying yes", async () => {
    const token = await issueMagicToken(db, userId, asker);
    const out = await redeemMagicLink(db, token, { browserHash: sha256Hex("another"), confirmed: true });
    expect(out).toMatchObject({ kind: "ok", sameBrowser: false });
  });

  it("asks everyone about a link no browser asked for", async () => {
    // the welcome mail after a passkey signup: whoever opens it wasn't the asker
    const token = await issueMagicToken(db, userId);
    // a browser with no nonce must not match a row with no hash
    const out = await redeemMagicLink(db, token, { browserHash: null, confirmed: false });
    // `asked: false`, so the page doesn't tell them it was asked for elsewhere
    expect(out).toMatchObject({ kind: "confirm", asked: false });
  });

  it("says when signing in will clear the account of whoever was there first", async () => {
    // a passkey signup nobody has proved the address for: the page has to say what
    // redeeming does, because for one of its two readers that is the whole point
    const squatted = await createAccount(db, "taken@example.com");
    const token = await issueMagicToken(db, squatted!.id);
    const out = await redeemMagicLink(db, token, { browserHash: null, confirmed: false });
    expect(out).toMatchObject({ kind: "confirm", email: "taken@example.com", evicts: true });
  });

  it("gives a dead link one answer, asked or confirmed", async () => {
    const token = await issueMagicToken(db, userId, asker);
    await consumeMagicToken(db, token);
    for (const confirmed of [false, true]) {
      expect(await redeemMagicLink(db, token, { browserHash: asker, confirmed })).toEqual({ kind: "invalid" });
      expect(await redeemMagicLink(db, "never-issued", { browserHash: asker, confirmed })).toEqual({ kind: "invalid" });
    }
    expect(await redeemMagicLink(db, "", { browserHash: asker, confirmed: true })).toEqual({ kind: "invalid" });
  });
});

describe("an address is only a claim until a link comes back", () => {
  let db: TestDb;
  beforeEach(async () => {
    // the claim also reaches the vault, the lists and their recovery points
    db = await createTestDb(ACCOUNT_DDL, VAULT_DDL, LISTS_DDL, SNAPSHOTS_DDL);
  });

  const liveSession = (userId: number, tokenHash: string) =>
    db
      .insert(schema.sessions)
      .values({ tokenHash, userId, expiresAt: new Date(Date.now() + 60_000) });

  const addPasskey = (userId: number, credentialId: string) =>
    savePasskey(db, { userId, credentialId, ...PASSKEY, label: null, unproven: false });

  const sessionHashes = async () =>
    (await db.select().from(schema.sessions)).map((r) => r.tokenHash);

  const isVerified = async (id: number) =>
    (await db.select().from(schema.users).where(eq(schema.users.id, id)))[0]!.emailVerified;

  /** What verify.post.ts does once a link is redeemed, in its order. */
  async function signInWithLink(token: string) {
    const user = await consumeMagicToken(db, token);
    if (!user) return null;
    if (!user.emailVerified) await claimUnverifiedAccount(db, user.id);
    return user;
  }

  it("records which signup route made the account", async () => {
    // the passkey route never mails the address, so it has proved nothing
    const bySignup = await createAccount(db, "passkey@example.com");
    expect(await isVerified(bySignup.id)).toBe(false);
    // the magic-link route is a round trip through the inbox by construction
    const byLink = await findOrCreateUser(db, "link@example.com");
    expect(await isVerified(byLink.id)).toBe(true);
  });

  it("leaves an account unproved when the insert says nothing about verification", async () => {
    // Both real insert paths name the column explicitly, so the COLUMN DEFAULT is
    // the backstop: a future one that forgets lands on unproved, which is the side
    // that fails safe.
    await db.execute(sql.raw(`insert into users (email) values ('bare@example.com')`));
    const [bare] = await db.select().from(schema.users).where(eq(schema.users.email, "bare@example.com"));
    expect(bare!.emailVerified).toBe(false);
  });

  it("evicts the passkey and every session when the address's owner first signs in", async () => {
    // the attacker: a passkey signup against an address that isn't theirs, plus
    // the session it started and another opened later
    const seeded = await createAccount(db, "ryan@example.com");
    await addPasskey(seeded.id, "attacker-key");
    await liveSession(seeded.id, "attacker-signup");
    await liveSession(seeded.id, "attacker-later");

    // the real owner asks for a sign-in link, and is handed the attacker's row —
    // that resolution is the vulnerability, and it is NOT what gets fixed
    const found = await findOrCreateUser(db, "ryan@example.com");
    expect(found.id).toBe(seeded.id);
    // asking for a link proves nothing, so it must not disarm the eviction
    expect(await isVerified(found.id)).toBe(false);

    const token = await issueMagicToken(db, found.id);
    expect((await signInWithLink(token))?.id).toBe(seeded.id);

    // the passkey that could re-open the account at will is gone...
    expect(await existingCredentialIds(db, seeded.id)).toHaveLength(0);
    // ...and so is every session it had already started
    expect(await sessionHashes()).toEqual([]);
    // the address is proved now, so this happens exactly once
    expect(await isVerified(seeded.id)).toBe(true);
  });

  it("evicts the tokens the stranger minted too, and an app code not yet traded", async () => {
    // A session is all minting takes, and the passkey signup hands one over: a write
    // token in a config file, and an app allowed seconds ago whose code is still out.
    const seeded = await createAccount(db, "ryan@example.com");
    const minted = await mintAccessToken(db, seeded.id, { label: "mine now", scope: "write", unproven: false });
    await db.insert(schema.oauthCodes).values({
      codeHash: sha256Hex("pending-code"),
      userId: seeded.id,
      clientId: "client",
      clientName: "Some app",
      redirectUri: "https://example.com/cb",
      codeChallenge: "x",
      scope: "write",
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(await resolveBearer(db, minted!.token)).not.toBeNull();

    await signInWithLink(await issueMagicToken(db, seeded.id));

    // neither may outlive the proof: either would keep reading and writing the
    // owner's gear and lists with nothing on the account page to say so
    expect(await resolveBearer(db, minted!.token)).toBeNull();
    expect(await db.select().from(schema.accessTokens)).toEqual([]);
    expect(await db.select().from(schema.oauthCodes)).toEqual([]);
  });

  // What outlives every credential: a link INTO the account. Left on, /g/CODE went on
  // showing whatever the owner then put in My Gear, under the name they chose; and a
  // list the stranger still holds the edit link to went on carrying the owner's byline.
  it("turns off the gear share link the stranger left on, and takes the account's name off their lists", async () => {
    const seeded = await createAccount(db, "ryan@example.com");
    const vaultId = await mintVault(db, seeded.id);
    const code = await setVaultShare(db, vaultId, true);
    const theirs = await makeList(db, "Planted", { authorUserId: seeded.id });
    await db.insert(schema.listSnapshots).values({ listId: theirs.id, version: 1, snapshot: { meta: {}, data: { folders: [], items: [] } } as never, editorUserId: seeded.id });
    expect(await sharedGearByCode(db, code!)).not.toBeNull();

    await signInWithLink(await issueMagicToken(db, seeded.id));

    expect(await sharedGearByCode(db, code!)).toBeNull();
    expect(await vaultShareCode(db, vaultId)).toBeNull();
    const [list] = await db.select().from(schema.lists).where(eq(schema.lists.id, theirs.id));
    expect(list!.authorUserId).toBeNull();
    expect((await db.select().from(schema.listSnapshots))[0]!.editorUserId).toBeNull();
    // the owner's own, made once the address is proven, stay: this happens once
    const mine = await setVaultShare(db, vaultId, true);
    await signInWithLink(await issueMagicToken(db, seeded.id));
    expect(await vaultShareCode(db, vaultId)).toBe(mine);
  });

  it("leaves an ordinary sign-in alone — a second device doesn't sign the first one out", async () => {
    const user = await findOrCreateUser(db, "ryan@example.com");
    await liveSession(user.id, "phone");

    const token = await issueMagicToken(db, user.id);
    await signInWithLink(token);

    // an eviction firing here would log people out of their own devices every
    // time they used a sign-in link
    expect(await sessionHashes()).toEqual(["phone"]);
  });

  it("never touches a verified account's passkeys, however many times it signs in", async () => {
    const user = await findOrCreateUser(db, "ryan@example.com");
    await addPasskey(user.id, "their-own-key");

    for (const _ of [1, 2]) {
      const token = await issueMagicToken(db, user.id);
      await signInWithLink(token);
    }

    expect(await existingCredentialIds(db, user.id)).toHaveLength(1);
  });

  it("disarms after the takeover: a passkey added afterwards survives", async () => {
    const seeded = await createAccount(db, "ryan@example.com");
    await addPasskey(seeded.id, "attacker-key");
    await signInWithLink(await issueMagicToken(db, seeded.id));

    // now it's genuinely their account, and their own key has to stick
    await addPasskey(seeded.id, "owner-key");
    await signInWithLink(await issueMagicToken(db, seeded.id));
    expect(await existingCredentialIds(db, seeded.id)).toHaveLength(1);
  });

  it("keeps its hands off every other account", async () => {
    const seeded = await createAccount(db, "ryan@example.com");
    await addPasskey(seeded.id, "attacker-key");
    const bystander = await findOrCreateUser(db, "someone@example.com");
    await addPasskey(bystander.id, "bystander-key");
    await liveSession(bystander.id, "bystander-session");

    await signInWithLink(await issueMagicToken(db, seeded.id));

    expect(await existingCredentialIds(db, bystander.id)).toHaveLength(1);
    expect(await sessionHashes()).toEqual(["bystander-session"]);
  });
});

describe("sweepExpiredAuth", () => {
  let db: TestDb;
  let userId: number;
  beforeEach(async () => {
    db = await createTestDb(ACCOUNT_DDL);
    userId = (await findOrCreateUser(db, "ryan@example.com")).id;
  });

  it("drops expired sessions and leaves live ones", async () => {
    await db.insert(schema.sessions).values([
      { tokenHash: "live", userId, expiresAt: new Date(Date.now() + 60_000) },
      { tokenHash: "dead", userId, expiresAt: new Date(Date.now() - 60_000) },
    ]);
    await sweepExpiredAuth(db);
    const rows = await db.select().from(schema.sessions);
    expect(rows.map((r) => r.tokenHash)).toEqual(["live"]);
  });

  it("drops long-spent links but keeps a just-consumed one briefly", async () => {
    // a link consumed seconds ago stays, so a double-click gets "already used"
    // rather than a bare "unknown link" while the first click sets up its session
    await db.insert(schema.authTokens).values([
      { tokenHash: "fresh-consumed", userId, expiresAt: new Date(Date.now() + 60_000), consumedAt: new Date() },
      {
        tokenHash: "old-consumed",
        userId,
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: new Date(Date.now() - MAGIC_LINK_TTL_MS - 60_000),
      },
      { tokenHash: "expired", userId, expiresAt: new Date(Date.now() - 60_000) },
    ]);
    await sweepExpiredAuth(db);
    const rows = await db.select().from(schema.authTokens);
    expect(rows.map((r) => r.tokenHash)).toEqual(["fresh-consumed"]);
  });
});

// Asking for a sign-in link makes the account's row, for any address anyone types.
describe("reapUnusedAccounts", () => {
  let db: TestDb;
  const MONTHS_AGO = new Date(Date.now() - 45 * 86_400_000);
  const aged = async (email: string) => {
    const { id } = await findOrCreateUser(db, email);
    await db.update(schema.users).set({ createdAt: MONTHS_AGO, lastSeenAt: MONTHS_AGO }).where(eq(schema.users.id, id));
    return id;
  };
  const left = async () => (await db.select().from(schema.users)).map((u) => u.email).sort();
  beforeEach(async () => {
    db = await createTestDb(ACCOUNT_DDL, VAULT_DDL, LISTS_DDL, SNAPSHOTS_DDL);
  });

  it("drops an account a month old that nobody got into, and frees its address", async () => {
    await aged("typed-by-a-script@example.com");
    await findOrCreateUser(db, "asked-today@example.com");
    expect(await reapUnusedAccounts(db)).toBe(1);
    expect(await left()).toEqual(["asked-today@example.com"]);
    // the address is an account again the next time a link is asked for
    await findOrCreateUser(db, "typed-by-a-script@example.com");
    expect(await left()).toHaveLength(2);
  });

  it("keeps an account that holds anything at all", async () => {
    const signedIn = await aged("signed-in@example.com");
    await db.insert(schema.sessions).values({ tokenHash: "s", userId: signedIn, expiresAt: new Date(Date.now() + 60_000) });
    const passkey = await aged("passkey@example.com");
    await savePasskey(db, { userId: passkey, credentialId: "cred-kept", ...PASSKEY, label: null, unproven: false });
    const waiting = await aged("link-in-the-inbox@example.com");
    await issueMagicToken(db, waiting);
    const token = await aged("token@example.com");
    await mintAccessToken(db, token, { label: "Claude", scope: "read", unproven: false });
    const gear = await aged("gear@example.com");
    await mintVault(db, gear);
    const lists = await aged("lists@example.com");
    const list = await makeList(db, "Theirs");
    await db.insert(schema.listClaims).values({ userId: lists, listId: list.id });
    const named = await aged("named@example.com");
    await db.update(schema.users).set({ displayName: "Ryan" }).where(eq(schema.users.id, named));
    const seen = await aged("came-back@example.com");
    await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, seen));

    expect(await reapUnusedAccounts(db)).toBe(0);
    expect(await left()).toHaveLength(8);
  });
});
