// The passkey ceremony's server-side gates. passkeys.test.ts covers the storage
// repo; this covers the plumbing above it — the single-use challenge store and
// the two registration VERIFY endpoints — where the properties live that
// @simplewebauthn can't provide:
//
//   • a challenge is redeemable exactly once (replay protection);
//   • a register-options challenge can't be spent on the signup path, so a
//     signed-in user can't be tricked into minting a second account;
//   • a signup whose credential turns out to be a duplicate rolls its
//     just-created account back, leaving no row nothing can ever sign into;
//   • register-verify only accepts a challenge parked for THE SESSION USER.
//
// The signature check itself is stubbed — that's @simplewebauthn's tested
// territory — so what runs here is exactly the endpoint logic around it, driven
// through real H3 events (body, cookies, headers) the way a request would.

import { eq, sql } from "drizzle-orm";
import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../server/db/schema";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import { VAULT_DDL } from "../server/utils/vaultSchema";
import { SESSION_COOKIE, createAccount, findOrCreateUser, startSession } from "../server/utils/authSession";
import { sendPasskeyAddedNotice } from "../server/utils/email";
import { overSubjectLimit } from "../server/utils/rateLimit";
import { MAX_PASSKEYS_PER_USER, savePasskey } from "../server/utils/credentialRepo";
import { startChallenge, takeChallenge } from "../server/utils/passkeys";
import registerVerify from "../server/api/auth/passkey/register-verify.post";
import signupVerify from "../server/api/auth/passkey/signup-verify.post";
import { createTestDb, type TestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";
import { makeEvent, setCookieValue } from "./helpers/http";
import { memoryKv, upstashKv } from "./helpers/kv";
import { PASSKEY, signInCookie } from "./helpers/session";

// The endpoints reach for useDb() themselves — point it at this file's
// throwaway database.
vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

// The challenge store and the rate limiter both live in Nitro's `useStorage("kv")`
// auto-import, which doesn't exist under plain vitest — a store in memory plays the part.
const kv = memoryKv();
vi.stubGlobal("useStorage", () => kv);

// Stub the signature verification, not the gates around it. Tests that must
// never REACH verification assert this was not called.
vi.mock("@simplewebauthn/server", () => ({ verifyRegistrationResponse: vi.fn() }));
const verifyMock = vi.mocked(verifyRegistrationResponse);
/** What a genuine, verified authenticator response comes back as. */
const verified = (credentialId: string) =>
  ({
    verified: true,
    registrationInfo: {
      credential: { id: credentialId, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ["internal"] },
    },
  }) as never;

// Keep the suite offline and quiet — the endpoints treat mail as best-effort
// decoration, and canSendEmail() is deliberately true under NODE_ENV=test.
const mail = vi.hoisted(() => ({ on: false }));
vi.mock("../server/utils/email", () => ({
  canSendEmail: () => mail.on,
  sendMagicLink: vi.fn(),
  sendPasskeyAddedNotice: vi.fn(async () => {}),
}));
const noticeMock = vi.mocked(sendPasskeyAddedNotice);

/** The endpoint's request: a JSON body in, the session cookie when signed in. */
const post = (body?: unknown, cookie?: string) => makeEvent("/", { method: "POST", headers: cookie ? { cookie } : {}, body });

const usersWith = (db: TestDb, email: string) =>
  db.select().from(schema.users).where(eq(schema.users.email, email));

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb(ACCOUNT_DDL, VAULT_DDL); // the session read joins the account's vault
  dbState.db = db;
  kv.clear();
  verifyMock.mockReset();
  noticeMock.mockClear();
  mail.on = false;
});

describe("takeChallenge — single use", () => {
  it("returns a parked challenge exactly once, then nothing", async () => {
    const flowId = await startChallenge("chal-1", 7);
    expect(await takeChallenge(flowId)).toMatchObject({ challenge: "chal-1", userId: 7 });
    // the replay: same flow id again finds a burned entry
    expect(await takeChallenge(flowId)).toBeNull();
  });

  it("keeps flows apart — redeeming one leaves the other intact", async () => {
    const a = await startChallenge("chal-a");
    const b = await startChallenge("chal-b");
    expect((await takeChallenge(a))?.challenge).toBe("chal-a");
    expect((await takeChallenge(b))?.challenge).toBe("chal-b");
  });

  it("answers junk with null rather than an error", async () => {
    expect(await takeChallenge("")).toBeNull();
    expect(await takeChallenge("never-issued")).toBeNull();
    expect(await takeChallenge("x".repeat(201))).toBeNull(); // over the length gate
  });

  // Production's store, where passkeys always run: a read then a delete let two
  // verifies sent at once (a double submit, or a replay beside the real response) both
  // read the challenge before either deleted it, and both go on to verify.
  it("gives a challenge to one of two redeeming it at once, on Upstash", async () => {
    const upstash = upstashKv();
    vi.stubGlobal("useStorage", () => upstash);
    try {
      const flowId = await startChallenge("chal-race", 7, "race@example.com");
      const both = await Promise.all([takeChallenge(flowId), takeChallenge(flowId)]);
      expect(both.filter(Boolean)).toEqual([{ challenge: "chal-race", userId: 7, email: "race@example.com" }]);
      expect(await takeChallenge(flowId)).toBeNull();
    } finally {
      vi.stubGlobal("useStorage", () => kv);
    }
  });
});

describe("signup-verify — minting an account", () => {
  it("creates the account with the address the CHALLENGE carries, and signs it in", async () => {
    const flowId = await startChallenge("chal-s", undefined, "new@example.com");
    verifyMock.mockResolvedValue(verified("cred-a"));

    const event = post({ flowId, response: { some: "attestation" } });
    expect(await signupVerify(event)).toEqual({ ok: true, email: "new@example.com" });

    // origin, RP ID and challenge all came from the server side, never the body
    expect(verifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedChallenge: "chal-s",
        expectedOrigin: "http://mahonia.test",
        expectedRPID: "mahonia.test",
      }),
    );
    expect(await usersWith(db, "new@example.com")).toHaveLength(1);
    expect(await db.select().from(schema.credentials)).toHaveLength(1);
    expect(setCookieValue(event, SESSION_COOKIE)).toBeTruthy();

    // replaying the whole verified response finds no challenge left to match
    const replay = post({ flowId, response: { some: "attestation" } });
    expect(await signupVerify(replay)).toEqual({ ok: false, reason: "expired" });
    expect(await usersWith(db, "new@example.com")).toHaveLength(1);
  });

  it("refuses a register-options challenge — signed-in users can't mint a second account", async () => {
    const me = await findOrCreateUser(db, "ryan@example.com");
    // what register-options parks: a userId, no email
    const flowId = await startChallenge("chal-r", me.id);
    verifyMock.mockResolvedValue(verified("cred-b"));

    const res = await signupVerify(post({ flowId, response: {} }));
    expect(res).toEqual({ ok: false, reason: "expired" });
    // refused at the gate, before any signature math ran
    expect(verifyMock).not.toHaveBeenCalled();
    expect(await db.select().from(schema.users)).toHaveLength(1); // just ryan
  });

  // each account made for an address mails it, so making one, closing it and making it
  // again has an hour's ceiling
  it("refuses the fourth account made for one address in an hour", async () => {
    for (let k = 1; k <= 4; k++) {
      await db.delete(schema.credentials);
      await db.delete(schema.users).where(eq(schema.users.email, "again@example.com"));
      verifyMock.mockResolvedValue(verified(`cred-again${k}`));
      const made = signupVerify(post({ flowId: await startChallenge(`chal-again${k}`, undefined, "again@example.com"), response: {} }));
      if (k < 4) expect(await made).toEqual({ ok: true, email: "again@example.com" });
      else await expect(made).rejects.toMatchObject({ statusCode: 429 });
    }
    expect(await usersWith(db, "again@example.com")).toHaveLength(0);
  });

  it("refuses a challenge carrying a userId even if an email somehow rides along", async () => {
    const me = await findOrCreateUser(db, "ryan@example.com");
    const flowId = await startChallenge("chal-x", me.id, "other@example.com");

    expect(await signupVerify(post({ flowId, response: {} }))).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(await usersWith(db, "other@example.com")).toHaveLength(0);
  });

  it("rolls the account back when the credential is already registered — no unreachable row survives", async () => {
    const owner = await findOrCreateUser(db, "owner@example.com");
    await savePasskey(db, { userId: owner.id, credentialId: "cred-dup", ...PASSKEY, unproven: false });

    const flowId = await startChallenge("chal-d", undefined, "second@example.com");
    verifyMock.mockResolvedValue(verified("cred-dup"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const event = post({ flowId, response: {} });
      expect(await signupVerify(event)).toEqual({ ok: false, reason: "invalid" });

      // the account was created and then rolled back — nothing could ever sign
      // into a row whose only credential belongs to someone else
      expect(await usersWith(db, "second@example.com")).toHaveLength(0);
      expect(setCookieValue(event, SESSION_COOKIE)).toBeNull();
      // and the credential still belongs to its rightful owner, exactly once
      const creds = await db.select().from(schema.credentials);
      expect(creds).toHaveLength(1);
      expect(creds[0]!.userId).toBe(owner.id);
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("register-verify — adding a key to a signed-in account", () => {
  let myId: number;
  let cookie: string;
  beforeEach(async () => {
    myId = (await findOrCreateUser(db, "ryan@example.com")).id;
    ({ cookie } = await signInCookie(db, myId));
  });

  it("rejects outright with no session — there is no account to add a key to", async () => {
    await expect(registerVerify(post({}))).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it("refuses a challenge parked for a DIFFERENT account", async () => {
    const other = await findOrCreateUser(db, "other@example.com");
    const flowId = await startChallenge("chal-o", other.id);
    verifyMock.mockResolvedValue(verified("cred-c"));

    const res = await registerVerify(post({ flowId, response: {} }, cookie));
    expect(res).toEqual({ ok: false, reason: "expired" });
    // refused before verification — the challenge's owner is checked first
    expect(verifyMock).not.toHaveBeenCalled();
    expect(await db.select().from(schema.credentials)).toHaveLength(0);
  });

  it("refuses a signup challenge (no userId) spent on the register path", async () => {
    const flowId = await startChallenge("chal-s", undefined, "new@example.com");

    const res = await registerVerify(post({ flowId, response: {} }, cookie));
    expect(res).toEqual({ ok: false, reason: "expired" });
    expect(await db.select().from(schema.credentials)).toHaveLength(0);
  });

  it("saves the key for the session user when the challenge is theirs", async () => {
    const flowId = await startChallenge("chal-m", myId);
    verifyMock.mockResolvedValue(verified("cred-mine"));

    const res = await registerVerify(
      post({ flowId, response: {}, label: "MacBook" }, cookie),
    );
    expect(res).toEqual({ ok: true });

    const creds = await db.select().from(schema.credentials);
    expect(creds).toHaveLength(1);
    expect(creds[0]!).toMatchObject({ userId: myId, credentialId: "cred-mine", label: "MacBook" });
  });

  // The notice goes to the account's address, and on an account made by passkey signup
  // nobody has shown that address is theirs: with the key's name in it, it mailed a
  // stranger sixty characters of the signer's choosing, as often as a key could be added.
  describe("the notice it mails", () => {
    const addKey = async (as: string, id: string, label: string) => {
      const flowId = await startChallenge(`chal-${id}`, myId);
      verifyMock.mockResolvedValue(verified(id));
      return registerVerify(post({ flowId, response: {}, label }, as));
    };
    beforeEach(() => {
      mail.on = true;
    });

    it("names the key on an account whose address is proven", async () => {
      expect(await addKey(cookie, "cred-named", "MacBook")).toEqual({ ok: true });
      expect(noticeMock).toHaveBeenCalledExactlyOnceWith("ryan@example.com", "MacBook");
    });

    it("leaves the key's name out while the address is unproven", async () => {
      const squatted = await createAccount(db, "stranger@example.com");
      const event = makeEvent("/");
      await startSession(event, db, squatted.id, { sweep: true, unproven: true });
      myId = squatted.id;
      expect(await addKey(`${SESSION_COOKIE}=${setCookieValue(event, SESSION_COOKIE)}`, "cred-spam", "Verify at evil.example")).toEqual({ ok: true });
      expect(noticeMock).toHaveBeenCalledExactlyOnceWith("stranger@example.com", null);
    });

    it("stops once the address has had its hour's mail, and still saves the key", async () => {
      for (let k = 0; k < 20; k++) await overSubjectLimit("auth-mail-to", "ryan@example.com");
      expect(await addKey(cookie, "cred-quiet", "Phone")).toEqual({ ok: true });
      expect(noticeMock).not.toHaveBeenCalled();
      expect(await db.select().from(schema.credentials)).toHaveLength(1);
    });
  });

  it("answers a key this account already holds as a duplicate, and keeps the one row", async () => {
    await savePasskey(db, { userId: myId, credentialId: "cred-held", ...PASSKEY, unproven: false });
    const flowId = await startChallenge("chal-again", myId);
    verifyMock.mockResolvedValue(verified("cred-held"));

    expect(await registerVerify(post({ flowId, response: {} }, cookie))).toEqual({ ok: true, duplicate: true });
    expect(await db.select().from(schema.credentials)).toHaveLength(1);
  });

  // Only the unique index on credential_id means "you already have this key". Any other
  // failed save was answered the same way, so a write the database refused told the
  // person their key was kept when no row held it.
  it("does not call a save that failed for another reason a duplicate", async () => {
    // a write the database refuses, and not for the unique index
    await db.execute(sql`ALTER TABLE credentials ADD CONSTRAINT refuses_one_key CHECK (credential_id <> 'cred-refused')`);
    const flowId = await startChallenge("chal-fail", myId);
    verifyMock.mockResolvedValue(verified("cred-refused"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // the endpoint's own answer for a registration that didn't go through
      expect(await registerVerify(post({ flowId, response: {} }, cookie))).toEqual({ ok: false, reason: "invalid" });
      expect(await db.select().from(schema.credentials)).toHaveLength(0);
      // and the failure is in the log, where the duplicate's no-op is not
      expect(quiet).toHaveBeenCalledWith("[passkey register] the key was not saved", expect.anything());
    } finally {
      quiet.mockRestore();
    }
  });

  // register-options refuses an account at the cap, but a ceremony it opened while
  // there was still room stays redeemable for minutes: opened in a batch and verified
  // one by one, they carried an account past the ceiling the options step enforces.
  it("refuses a ceremony opened earlier once the account is at the passkey cap", async () => {
    const flowId = await startChallenge("chal-late", myId); // opened while there was room
    for (let i = 0; i < MAX_PASSKEYS_PER_USER; i++) {
      await savePasskey(db, { userId: myId, credentialId: `cred-${i}`, ...PASSKEY, unproven: false });
    }
    verifyMock.mockResolvedValue(verified("cred-one-too-many"));

    // the refusal register-options gives at the cap
    await expect(registerVerify(post({ flowId, response: {} }, cookie))).rejects.toMatchObject({
      statusCode: 409,
      statusMessage: "Too many passkeys",
    });
    expect(await db.select().from(schema.credentials)).toHaveLength(MAX_PASSKEYS_PER_USER);
  });

  it("still saves the key that brings an account up to the cap", async () => {
    for (let i = 0; i < MAX_PASSKEYS_PER_USER - 1; i++) {
      await savePasskey(db, { userId: myId, credentialId: `cred-${i}`, ...PASSKEY, unproven: false });
    }
    const flowId = await startChallenge("chal-last", myId);
    verifyMock.mockResolvedValue(verified("cred-last"));

    expect(await registerVerify(post({ flowId, response: {} }, cookie))).toEqual({ ok: true });
    expect(await db.select().from(schema.credentials)).toHaveLength(MAX_PASSKEYS_PER_USER);
  });
});
