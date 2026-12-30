// Boots a Nuxt app, like every *.nuxt.test.ts file; the rest of tests/ is plain TS on
// the node environment and should stay that way — see vitest.config.ts.
//
// Why this can't be plain TS: what is under test isn't a decision a pure function
// makes, it's an ORDERING hazard between side effects that only exist inside the live
// controller — a batch out in a request, dispose() and later edits writing the
// on-device record, and the request settling after both. A helper extracted for
// testability would be exercising a different shape than the one that breaks. So: boot
// Nuxt, stub the two boundaries (the fetch and the IndexedDB store), and drive the real
// singleton through the real sequence.
//
// Real timers, but not the real waits: the 450 ms flush debounce and the 1.5 s retry
// backoff are each shortened through the seam the composable exports for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "./helpers/storage";
import { gear, snapshotFor as baseSnapshot } from "./helpers/list";
import { memoryListStore, passVaultFetch } from "./helpers/gearList";
import { vaultRow } from "./helpers/vault";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError, readBody } from "h3";
import { DRAFT_KEY, localKey, type LocalListRecord } from "~~/shared/localList";
import { tidyStoredList, type Op } from "~~/shared/ops";
import type { StampedOp } from "~~/shared/opStamp";
import { computeTotals } from "~~/shared/weights";
import type { Folder, Item, ListSnapshot } from "~~/shared/types";
import type { VaultEntry } from "~~/shared/vault";
import { vaultNormKey } from "~~/shared/vault";
import { addVaultKit } from "~/composables/useVaultUnfold";
import { _setFlushBackoff, _setFlushDebounce } from "~/composables/useGearList";
import { madeHere } from "~/composables/useMyLists";
import { resumeTarget } from "~~/shared/switcher";

// ---- the on-device store, in memory ------------------------------------------
// Stands in for useLocalListStore's IndexedDB. Deep-copies on write exactly as the
// real one does (it JSON round-trips to strip Vue's reactive proxy), so a test can
// never accidentally assert against a live reference to the controller's own state.
const records = new Map<string, LocalListRecord>();
// The vault only ASKS someone who has one — the prompt is an offer to put gear
// somewhere, and signed out there is nowhere. These cases are about the question
// itself, so they're run as a holder of a vault; the signed-out path has its own
// case at the end of the file.
// mutable, so a case can drive a sign-in without leaving the list
const hasVault = ref(true);
mockNuxtImport("useVaultAccess", () => () => ({
  hasVault,
  vaultKnown: ref(true),
  vaultFetch: passVaultFetch,
}));

mockNuxtImport("useLocalListStore", () => () => memoryListStore(records));

// ---- localStorage -------------------------------------------------------------
// Node's own `localStorage` global is inert without --localstorage-file (every
// method throws), and "Your lists" lives there. A Map-backed stub is what the browser
// actually gives us, and it makes the store clearable between tests — which Node's,
// notably, is not.
const storage = stubLocalStorage();

// the flush behind every dispatch, and the first retry after a failed one — every
// case here waits out the first, and one waits out the second
_setFlushDebounce(20);
_setFlushBackoff(300);

// ---- the network --------------------------------------------------------------
const TOKEN = "test-edit-token";
const snapshotFor = (title: string, version = 1): ListSnapshot =>
  baseSnapshot({ shareCode: "SNAPCODE0001", slug: "test-list-aaa111", title, version });

// Routes go through registerEndpoint, NOT a $fetch global stub: under the Nuxt
// environment $fetch is already bound to test-utils' own mock, which 404s anything
// unregistered — a plain vi.stubGlobal never gets a look in (the controller just
// reports the list "missing" and no flush is ever attempted).
// What /api/edit/list hands back. A `let` because the vault-prompt suite below
// needs lists with actual gear in them (an empty one has nothing to capture, so it
// could never raise the question).
let listResponse: ListSnapshot = snapshotFor("Original");
// set to make the read fail the way a dropped connection does (not a 404)
let listFails = false;
registerEndpoint("/api/edit/list", () => {
  if (listFails) throw createError({ statusCode: 503 });
  return { snapshot: listResponse };
});
registerEndpoint("/api/edit/changes", () => ({ version: 1 })); // the live-sync poll
registerEndpoint("/api/catalog/use", () => ({})); // fire-and-forget ranking ping
// What My Gear holds of the keys the open list asks about, as [normKey, weightMg]
// tuples. `heldGear` is what these cases pretend the vault has; empty by default,
// because they are about capture and an empty vault makes every row a genuine one.
let heldGear: [string, number | null][] = [];
let amongCalls = 0;
let amongFails = false;
registerEndpoint("/api/vault/among", {
  method: "POST",
  handler: async (event) => {
    amongCalls++;
    if (amongFails) throw createError({ statusCode: 503 });
    const body = await readBody<{ normKeys?: string[] }>(event);
    const asked = new Set(body?.normKeys ?? []);
    return { keys: heldGear.filter(([k]) => asked.has(k)) };
  },
});

// Counted so a case can say nothing reached My Gear. The REAL response shape, echoing
// what captureVaultItemsReporting returns.
let captureCalls = 0;
registerEndpoint("/api/vault/capture", { method: "POST", handler: async (event) => {
  captureCalls++;
  const body = await readBody<{ items?: { name: string; normKey: string; weightMg: number }[] }>(event);
  const items = body?.items ?? [];
  return { ok: true, captured: items.length, keys: items.map((i) => [i.normKey, i.weightMg]) };
} });

// The link a rotate mints. A constant, because the one thing the rotate tests
// need from the endpoint is that the token CHANGES.
const ROTATED_TOKEN = "rotated-edit-token";
// A draft's first save. Echoes what it was sent, the way the server builds the list from
// the body; `createGate`, when set, holds the answer until the case settles it.
let createGate: Promise<void> | null = null;
let createCalls = 0;
registerEndpoint("/api/lists/create", {
  method: "POST",
  handler: async (event) => {
    createCalls++;
    const body = await readBody<{ title?: string; data: Pick<ListSnapshot, "folders" | "items"> }>(event);
    if (createGate) await createGate;
    return {
      editToken: "created-edit-token",
      snapshot: baseSnapshot({
        shareCode: "CREATED00001",
        slug: "created-list-ccc333",
        title: body.title ?? "Untitled list",
        folders: body.data.folders,
        items: body.data.items,
      }),
    };
  },
});

// Open by default; a case that needs the answer to land late sets a gate and opens it.
let rotateGate: Promise<void> | null = null;
registerEndpoint("/api/edit/rotate", {
  method: "POST",
  handler: async () => {
    if (rotateGate) await rotateGate;
    return { editToken: ROTATED_TOKEN };
  },
});

// Put back to a recovery point. Records what it was sent, and when, against the
// mutates: what restore promises is that nothing queued is sent after it.
let restoreCalls: { snapshotId: unknown; auth: string | undefined; mutatesBefore: number }[] = [];
let restoreFails = false;
// holds the answer back until the case opens it, as rotateGate does
let restoreGate: Promise<void> | null = null;
registerEndpoint("/api/edit/restore", {
  method: "POST",
  handler: async (event) => {
    const body = await readBody<{ snapshotId?: unknown }>(event);
    restoreCalls.push({ snapshotId: body?.snapshotId, auth: event.headers.get("authorization") ?? undefined, mutatesBefore: mutateCalls });
    if (restoreGate) await restoreGate;
    if (restoreFails) throw createError({ statusCode: 404 });
    return { snapshot: snapshotFor("Restored", 9) };
  },
});

// The mutate is left hanging until the test settles it by hand — that pending window
// IS the bug's window, and controlling it is the whole point.
let mutateCalls = 0;
type Settle = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
let settleMutate: Settle;
// every request in the order it arrived, with the ops it carried — for the cases
// where two are out at once and each has to be settled on its own
let mutates: (Settle & { ops: Op[] })[] = [];
registerEndpoint("/api/edit/mutate", {
  method: "POST",
  handler: async (event) => {
    const { ops } = await readBody<{ ops: Op[] }>(event);
    mutateCalls++;
    return new Promise((resolve, reject) => {
      settleMutate = { resolve, reject };
      mutates.push({ ops, resolve, reject });
    });
  },
});

// flush() is debounced behind a dispatch (20 ms here, see the seam above) and isn't
// exported, so the test waits for the request to actually leave rather than reaching
// inside.
const awaitMutateInFlight = () =>
  vi.waitFor(() => expect(mutateCalls).toBe(1), { timeout: 5_000, interval: 25 });

// How the cases start: the controller with a list loaded.
const opened = async (token = TOKEN) => {
  const c = useGearList();
  await c.load({ token });
  return c;
};

/** The "Your lists" row filed under an edit link. */
const rowFor = (token: string) =>
  useMyLists().entries.value.find((e) => e.editToken === token);

// Every dial above, back to its rest position before each case — the superset of what
// the five suites below each used to reset for themselves. Each suite then sets only
// the list it serves. Clearing a dial a suite never touches costs nothing and means a
// case cannot inherit another suite's state through a dial nobody thought to list.
beforeEach(() => {
  records.clear();
  listFails = false;
  rotateGate = null;
  createGate = null;
  createCalls = 0;
  storage.clear(); // "Your lists"
  mutateCalls = 0;
  mutates = [];
  captureCalls = 0;
  restoreCalls = [];
  restoreFails = false;
  restoreGate = null;
  heldGear = []; // the vault's answer is not module-scoped — it lives on the open list
  amongCalls = 0;
  amongFails = false;
  hasVault.value = true;
  // ...and the session behind that vault, with the cookie that names it
  document.cookie = "mh_session_owner=1; path=/";
  useState("session").value = {
    state: "signedIn",
    user: { owner: "1", email: "a@example.com", displayName: null, sweep: true, account: "aaaa" },
  };
});
afterEach(() => {
  // the controller is a module singleton: hand it back clean, and stop its poll
  useGearList().dispose();
});

describe("useGearList — a batch still out when the editor moved on", () => {
  beforeEach(() => {
    listResponse = snapshotFor("Original");
  });

  const failed = () => createError({ statusCode: 500, statusMessage: "network" });
  const queued = () => records.get(localKey(TOKEN))?.pending;
  // long enough for a settled request's continuation to run, before asserting that it
  // wrote nothing
  const settled = () => new Promise((r) => setTimeout(r, 50));

  // The rule this suite holds: the on-device record keeps every op the server has not
  // acknowledged to the list that is open. A batch out in a request is still in the
  // queue, so leaving mid-flight writes it to the record with everything else, and
  // nothing has to be put back when the request then fails.
  it("keeps the in-flight ops in that list's on-device record", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed while leaving" });

    await awaitMutateInFlight();

    // the SPA navigation lands mid-flight
    c.dispose();
    await vi.waitFor(() => expect(queued()).toMatchObject([{ t: "setMeta" }]));

    // ...and only THEN does the request fail (the connection that dropped is often
    // why they left)
    settleMutate.reject(failed());
    await settled();

    expect(queued()).toMatchObject([{ t: "setMeta", patch: { title: "Renamed while leaving" } }]);
    expect(records.get(localKey(TOKEN))?.snapshot.title).toBe("Renamed while leaving");
    // the batch already out was not sent a second time on the way out
    expect(mutateCalls).toBe(1);
  });

  // The answer to a batch that lands after the editor left is never read, so the record
  // cannot know it landed. It stays queued and goes again on the next open, under the
  // stamp it went with the first time, which is how the server knows it for a copy and
  // skips it (shared/opStamp.ts) rather than undoing whatever happened in between.
  it("sends a batch that landed after the editor left again on the next open, under the same stamp", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed while leaving" });

    await awaitMutateInFlight();
    c.dispose();
    settleMutate.resolve({ snapshot: snapshotFor("Renamed while leaving", 2) });
    await settled();
    expect(queued()).toMatchObject([{ t: "setMeta", patch: { title: "Renamed while leaving" } }]);

    listResponse = snapshotFor("Renamed while leaving", 2);
    await c.load({ token: TOKEN });
    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
    const [sent, again] = [mutates[0]!.ops[0] as StampedOp, mutates[1]!.ops[0] as StampedOp];
    expect(again).toMatchObject({ t: "setMeta", patch: { title: "Renamed while leaving" } });
    expect(sent.from).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sent.seq).toBe(1);
    expect([again.from, again.seq]).toEqual([sent.from, sent.seq]);
  });

  // Each op is stamped once, when it is queued: the session that queued it and its place
  // in that session's queue. A new session (the next open) stamps its own from 1.
  it("stamps each queued op with its session and its place in that session's queue", async () => {
    const c = await opened();
    c.setMeta({ title: "One" });
    c.setMeta({ description: "Two" });
    await awaitMutateInFlight();
    const [a, b] = mutates[0]!.ops as StampedOp[];
    expect([a!.seq, b!.seq]).toEqual([1, 2]);
    expect(b!.from).toBe(a!.from);
    settleMutate.resolve({ snapshot: snapshotFor("One", 2) });
    await settled();

    await c.load({ token: TOKEN });
    c.setMeta({ title: "Three" });
    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
    const [c3] = mutates[1]!.ops as StampedOp[];
    expect(c3!.seq).toBe(1);
    expect(c3!.from).not.toBe(a!.from);
  });

  // An edit queued BEHIND the batch in flight. Leaving sends nothing more while that
  // batch is out: sent on its own, the later edit could land first, and the server,
  // which skips an op at or below what its session already reached, would then take
  // the earlier batch for a copy. It stays in the record behind the batch, in the order
  // the two were made, and the next open sends both.
  it("sends nothing more on leaving while a batch is out, and keeps both when it fails", async () => {
    const c = await opened();
    c.setMeta({ title: "T1" });
    await awaitMutateInFlight();
    c.setMeta({ description: "D2" });

    c.dispose();
    await settled();
    expect(mutateCalls).toBe(1);

    mutates[0]!.reject(failed());
    await settled();
    expect(queued()).toMatchObject([
      { t: "setMeta", patch: { title: "T1" } },
      { t: "setMeta", patch: { description: "D2" } },
    ]);

    // the server saw neither; the next open puts both back
    await c.load({ token: TOKEN });
    expect(c.snapshot.value).toMatchObject({ title: "T1", description: "D2" });
  });

  // No leaving at all: a later edit's write to the device, made while a batch is out,
  // carries that batch too — a tab killed there has lost nothing. Once the batch is
  // acknowledged it leaves the queue, and only the later edit goes in the next request.
  it("writes the in-flight batch with a later edit, and drops it once acknowledged", async () => {
    const c = await opened();
    c.setMeta({ title: "T1" });
    await awaitMutateInFlight();
    c.setMeta({ description: "D2" });

    await vi.waitFor(() =>
      expect(records.get(localKey(TOKEN))?.snapshot.description).toBe("D2"),
    );
    expect(queued()).toMatchObject([
      { t: "setMeta", patch: { title: "T1" } },
      { t: "setMeta", patch: { description: "D2" } },
    ]);

    settleMutate.resolve({ snapshot: snapshotFor("T1", 2) });
    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
    expect(mutates[1]!.ops).toMatchObject([{ t: "setMeta", patch: { description: "D2" } }]);
    await vi.waitFor(() =>
      expect(queued()).toMatchObject([{ t: "setMeta", patch: { description: "D2" } }]),
    );
    // the edit made mid-flight still stands on the adopted snapshot
    expect(c.snapshot.value).toMatchObject({ title: "T1", description: "D2" });
  });

  // And the ordinary failure path — still on the same list: the batch stays queued in
  // memory for the retry, and on the device.
  it("retries the batch when the failure happens on the list still open", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed in place" });

    await awaitMutateInFlight();
    settleMutate.reject(createError({ statusCode: 500, statusMessage: "boom" }));

    await vi.waitFor(() => {
      const rec = records.get(localKey(TOKEN));
      expect(rec?.pending).toHaveLength(1);
      expect(rec?.pending[0]).toMatchObject({ t: "setMeta" });
    });
    // The op is still in the in-memory queue: flush() only fires when `pending` is
    // non-empty, so a second attempt is the proof.
    // (Deliberately NOT asserting status === "error" here — the failure sets it, then
    // the retry sets "saving" a backoff later, so that assertion races the very retry
    // this behaviour is for.)
    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
  });

  // A 200 that carries no list (a middlebox answering for the server) acknowledges
  // nothing: the batch stays queued and goes again after the backoff.
  it("keeps the batch queued when a 200 answer carries no snapshot, and sends it again", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed in place" });

    await awaitMutateInFlight();
    settleMutate.resolve({});

    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
    expect(mutates[1]!.ops).toMatchObject([{ t: "setMeta", patch: { title: "Renamed in place" } }]);
    expect(queued()).toMatchObject([{ t: "setMeta", patch: { title: "Renamed in place" } }]);
  });

  // A batch out under the old link when this device replaces it comes back 404: the
  // link it went under is dead, not the list. It goes again under the new one, where
  // it used to mark the list gone and stop queueing every edit after it.
  it("sends a batch refused under a link replaced mid-flight again, rather than calling the list gone", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed during a rotate" });
    await awaitMutateInFlight();
    expect(await c.rotate()).toBe(ROTATED_TOKEN);
    settleMutate.reject(createError({ statusCode: 404 }));
    await vi.waitFor(() => expect(mutateCalls).toBe(2), { timeout: 5_000, interval: 25 });
    expect(c.status.value).not.toBe("missing");
  });

  it("still calls the list gone on a 404 under the link it holds", async () => {
    const c = await opened();
    c.setMeta({ title: "Renamed after it went" });
    await awaitMutateInFlight();
    settleMutate.reject(createError({ statusCode: 404 }));
    await vi.waitFor(() => expect(c.status.value).toBe("missing"));
  });
});

describe("useGearList — restoring a recovery point", () => {
  beforeEach(() => {
    listResponse = snapshotFor("Original");
  });

  it("asks under the list's link and shows the list it gets back", async () => {
    const c = await opened();
    expect(await c.restore(7)).toBe(true);
    expect(restoreCalls).toEqual([{ snapshotId: 7, auth: `Bearer ${TOKEN}`, mutatesBefore: 0 }]);
    expect(c.snapshot.value).toMatchObject({ title: "Restored", version: 9 });
    await vi.waitFor(() => expect(records.get(localKey(TOKEN))?.snapshot.title).toBe("Restored"));
  });

  // Sent after, a queued edit would land on top of the restored list and bring back
  // part of what the restore undid.
  it("sends what is still queued first, and restores only once it has landed", async () => {
    const c = await opened();
    c.setMeta({ title: "Typed just before" });
    await awaitMutateInFlight();
    const restoring = c.restore(7);
    await new Promise((r) => setTimeout(r, 50));
    expect(restoreCalls).toHaveLength(0);

    settleMutate.resolve({ snapshot: snapshotFor("Typed just before", 2) });
    expect(await restoring).toBe(true);
    expect(restoreCalls).toMatchObject([{ snapshotId: 7, mutatesBefore: 1 }]);
    expect(c.snapshot.value?.title).toBe("Restored");
  });

  it("restores nothing while a queued edit isn't landing, and leaves the list alone", async () => {
    const c = await opened();
    c.setMeta({ title: "Typed just before" });
    await awaitMutateInFlight();
    const restoring = c.restore(7);
    settleMutate.reject(createError({ statusCode: 500 }));
    expect(await restoring).toBe(false);
    expect(restoreCalls).toHaveLength(0);
    expect(c.snapshot.value?.title).toBe("Typed just before");
  });

  // Sent alongside the restore, an edit could reach the server first and be undone by
  // it, then leave the queue on the flush's answer with nothing left to put back. So it
  // waits for the restore's answer, and goes on top of the list that answer brings.
  it("holds an edit typed while the restore is out, then sends it on top", async () => {
    let answer!: () => void;
    restoreGate = new Promise<void>((r) => (answer = r));
    const c = await opened();
    const restoring = c.restore(7);
    await vi.waitFor(() => expect(restoreCalls).toHaveLength(1));
    c.setMeta({ title: "Typed during the restore" });
    // past the flush debounce: nothing may leave while the restore is out
    await new Promise((r) => setTimeout(r, 100));
    expect(mutateCalls).toBe(0);

    answer();
    expect(await restoring).toBe(true);
    expect(c.snapshot.value).toMatchObject({ title: "Typed during the restore", version: 9 });
    await awaitMutateInFlight();
    expect(mutates[0]!.ops).toMatchObject([{ t: "setMeta", patch: { title: "Typed during the restore" } }]);
  });

  // Leaving while the restore is out sends nothing either: what was typed meanwhile
  // could reach the server first and be undone by the restore. It stays on the device
  // and goes on top of the restored list from the next open.
  it("sends nothing on leaving while the restore is out, and keeps what was typed", async () => {
    let answer!: () => void;
    restoreGate = new Promise<void>((r) => (answer = r));
    const c = await opened();
    const restoring = c.restore(7);
    await vi.waitFor(() => expect(restoreCalls).toHaveLength(1));
    c.setMeta({ title: "Typed during the restore" });

    c.dispose();
    await new Promise((r) => setTimeout(r, 100));
    expect(mutateCalls).toBe(0);
    expect(records.get(localKey(TOKEN))?.pending).toMatchObject([{ t: "setMeta", patch: { title: "Typed during the restore" } }]);
    answer();
    await restoring;
  });

  it("changes nothing when the server refuses", async () => {
    restoreFails = true;
    const c = await opened();
    expect(await c.restore(7)).toBe(false);
    expect(restoreCalls).toHaveLength(1);
    expect(c.snapshot.value).toMatchObject({ title: "Original", version: 1 });
  });
});

// The server applies an op after its trip through JSON, where a key holding undefined
// is gone and NaN is null. The editor applies, queues and stores that same form, so
// the list on screen is the one the server will answer with.
describe("useGearList — an edit applies here as it will on the server", () => {
  it("leaves a day's distance standing when the patch names it as undefined", async () => {
    listResponse = { ...snapshotFor("Original"), days: [{ id: "d1", sortOrder: 0, distanceM: 12_000 }] };
    const c = await opened();
    expect(c.snapshot.value?.days?.[0]?.distanceM).toBe(12_000);
    c.updateDay("d1", { distanceM: undefined });
    expect(c.snapshot.value?.days?.[0]?.distanceM).toBe(12_000);
  });
});

// ---------------------------------------------------------------------------
// What My Gear holds of the open list's gear
// ---------------------------------------------------------------------------
// The rows' Save buttons render against this answer, and it lives on the open list,
// so it is tested through the controller that owns it. Nothing here sends gear: a
// list never adds to My Gear on its own (listGearStaysOnList has that rule).
const folder = (over: Partial<Folder> = {}): Folder => ({
  id: "f1",
  name: "Shelter",
  // no default class: Classification has no null member, but weights.ts reads this
  // as `?? "base"` — this is the shape that guard is for, so the fixture keeps it.
  defaultClassification: null as never,
  sortOrder: 0,
  colorKey: "green",
  ...over,
});
const withGear = (items: Item[], folders: Folder[] = [folder()]): ListSnapshot => ({
  ...snapshotFor("A friend's list"),
  folders,
  items,
});

describe("useGearList — what My Gear holds of this list", () => {
  beforeEach(() => {
    listResponse = withGear([gear()]);
  });

  // Opening a list writes nothing to it. A water row stored with a count before the
  // reducer folded one reads back folded (tidyStoredList, on the server's reads and on the
  // device copy's), so there is no fix for the open to send.
  const countedWater = () =>
    withGear([
      gear(),
      gear({ id: "i3", name: "Water", brand: undefined, qty: 3, unitWeightMg: 3_000_000, classification: "consumable" }),
    ]);
  const onDevice = (snapshot: ListSnapshot) =>
    records.set(localKey(TOKEN), { snapshot, pending: [], updatedAt: 1 });

  it("reads a stored water count off the device copy folded, weighing what it did", async () => {
    onDevice(countedWater());
    listFails = true; // the device copy is all there is
    const c = await opened();
    expect(c.status.value).toBe("offline");
    expect(c.snapshot.value?.items.find((i) => i.id === "i3")).toMatchObject({ qty: 1, unitWeightMg: 9_000_000 });
    expect(c.totals.value?.totalMg).toBe(computeTotals(countedWater()).totalMg);
  });

  it("sends no write, and captures nothing, on opening such a list", async () => {
    onDevice(countedWater());
    // the server reads its row through the same tidy
    listResponse = tidyStoredList(countedWater());
    const c = await opened();
    expect(c.snapshot.value?.items.find((i) => i.id === "i3")).toMatchObject({ qty: 1, unitWeightMg: 9_000_000 });
    await new Promise((r) => setTimeout(r, 100)); // past the flush debounce
    expect(mutateCalls).toBe(0);
    expect(records.get(localKey(TOKEN))?.pending).toEqual([]);
    expect(captureCalls).toBe(0);
  });

  // ---- what My Gear holds, of THIS list's gear ---------------------------
  //
  // This lived in an app-wide singleton once, with a test file of its own. Two
  // reviews of that shape produced 27 findings, about twenty of them consequences
  // of its lifetime — so the answer moved onto the open list, and its behaviour is
  // tested through the controller that owns it.

  it("asks the vault about the list it just opened, and only about that list's gear", async () => {
    const item = listResponse.items[0]!;
    const key = vaultNormKey(item.brand, item.name, item.variant);
    heldGear = [[key, item.unitWeightMg], ["something else entirely", 1_000]];
    const c = await opened();
    await vi.waitFor(() => expect(c.vaultGearAsked.value.has(key)).toBe(true));
    // the ask is scoped, so the answer is too — the vault's other gear is not here
    expect([...c.vaultGear.value.keys()]).toEqual([key]);
    expect(c.vaultGear.value.get(key)).toBe(item.unitWeightMg);
    expect(c.vaultGearSettled.value).toBe(true);
  });

  it("drops one list's answer when the next opens, without being told to", async () => {
    // THE reason this is per-list. An app-wide cache had to be told: an epoch to
    // tell one account's answer from the next, a reset hooked into sign-out, a
    // merge rule for a read racing a capture. State that dies with the list it
    // describes needs none of it.
    const item = listResponse.items[0]!;
    const key = vaultNormKey(item.brand, item.name, item.variant);
    heldGear = [[key, item.unitWeightMg]];
    const c = await opened();
    await vi.waitFor(() => expect(c.vaultGear.value.size).toBe(1));

    heldGear = [];
    listResponse = withGear([gear({ name: "Kakwa 55", brand: "Durston" })]);
    await c.load({ token: "another-edit-token" });
    expect(c.vaultGear.value.has(key)).toBe(false);
    await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));
    expect(c.vaultGear.value.size).toBe(0);
  });

  it("asks nothing at all when there is no vault to ask", async () => {
    hasVault.value = false;
    try {
      const c = await opened();
      await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));
      // settled as an ANSWER — nothing is banked, so every worthy row keeps its
      // button — and without a request, which is what keeps a visitor with no
      // account off this endpoint entirely
      expect(amongCalls).toBe(0);
      expect(c.vaultGearAsked.value.size).toBeGreaterThan(0);
      expect(c.vaultGear.value.size).toBe(0);
    } finally {
      hasVault.value = true;
    }
  });

  it("settles even when the ask fails, rather than holding every button back", async () => {
    // offline, rate-limited, a blip. A row waits only while its gear is
    // unanswered, so an ask that never settles is a save button hidden on every
    // row of every list with no way back.
    amongFails = true;
    const c = await opened();
    await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));
    expect(c.vaultGearAsked.value.size).toBeGreaterThan(0);
    expect(c.vaultGear.value.size).toBe(0);
  });

  it("re-asks when someone signs in without leaving the list", async () => {
    // The one thing a per-list answer cannot work out for itself, and finding #1
    // of the first review: signing in from the editor never navigates, so nothing
    // reopens the list. Without the controller's session watcher the rows would
    // still be rendering against the signed-out answer — every one of them
    // offering to save gear the new account banked months ago.
    hasVault.value = false;
    const item = listResponse.items[0]!;
    const key = vaultNormKey(item.brand, item.name, item.variant);
    const c = await opened();
    await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));
    expect(c.vaultGear.value.size).toBe(0);

    heldGear = [[key, item.unitWeightMg]];
    hasVault.value = true; // a passkey sign-in, same page, no navigation
    await vi.waitFor(() => expect(c.vaultGear.value.has(key)).toBe(true));
  });

  it("asks again about gear the list gains after it opened", async () => {
    // A row typed in later has no answer, so it would offer to save gear the
    // vault already holds — the original bug, in miniature, on rows added since.
    const c = await opened();
    await vi.waitFor(() => expect(c.vaultGearSettled.value).toBe(true));

    const late = vaultNormKey("Durston", "Kakwa 55", null);
    heldGear = [[late, 900_000]];
    const id = c.addBlankItem(c.snapshot.value!.folders[0]!.id);
    c.updateItem(id, { name: "Kakwa 55", brand: "Durston", unitWeightMg: 900_000 });
    await vi.waitFor(() => expect(c.vaultGear.value.get(late)).toBe(900_000), { timeout: 3_000 });
  });
});

// ---------------------------------------------------------------------------
// A kit from My Gear, onto a list — and taken back off with one Undo.
// ---------------------------------------------------------------------------
describe("useGearList — addVaultKit", () => {
  const entry = (over: Partial<VaultEntry> & { id: number; normKey: string; name: string }): VaultEntry =>
    vaultRow({ weightMg: 100_000, ...over });
  const pot = entry({ id: 1, normKey: "pot", name: "Pot", weightMg: 120_000 });
  const lighter = entry({ id: 2, normKey: "lighter", name: "Lighter", weightMg: 11_000 });
  const kit = entry({
    id: 3,
    normKey: "cook kit",
    name: "Cook kit",
    kind: "kit",
    ownWeightMg: 20_000,
    weightMg: 142_000,
    parts: [
      { id: 1, qty: 1, name: "Pot", weightMg: 120_000 },
      { id: 2, qty: 2, name: "Lighter", weightMg: 11_000 },
    ],
  });

  beforeEach(() => {
    listResponse = withGear([gear()]);
  });

  it("lands the kit as a group at its own weight, its items under it at their counts", async () => {
    const c = await opened();
    const id = addVaultKit(c, kit, null, [pot, lighter, kit]);
    const items = c.snapshot.value!.items;
    expect(items.find((i) => i.id === id)).toMatchObject({ name: "Cook kit", unitWeightMg: 20_000 });
    expect(items.filter((i) => i.parentId === id).map((i) => [i.name, i.qty])).toEqual([["Pot", 1], ["Lighter", 2]]);
  });

  it("lands a kit that knows its bag as that bag, under the kit's name", async () => {
    const c = await opened();
    const id = addVaultKit(c, { ...kit, bag: { brand: "Acme", name: "Stuff Sack", catalogItemId: 7 } }, null, [pot, lighter, kit]);
    expect(c.snapshot.value!.items.find((i) => i.id === id)).toMatchObject({ groupName: "Cook kit", brand: "Acme", name: "Stuff Sack", catalogItemId: 7, unitWeightMg: 20_000 });
  });

  // the pane's add and a name-field pick are one rule (vaultRowFields): the pane used
  // to drop the unit the piece reads in on /gear, which the pick carried
  it("adds a piece from My Gear in its own unit, as a name-field pick does", async () => {
    const c = await opened();
    const id = c.addVaultItem(entry({ id: 9, normKey: "mug", name: "Mug", weightMg: 107_700, entryUnit: "oz" }), null);
    expect(c.snapshot.value!.items.find((i) => i.id === id)).toMatchObject({ name: "Mug", unitWeightMg: 107_700, entryUnit: "oz", weightOverridden: true });
  });

  it("offers an undo that takes the whole group back off", async () => {
    const c = await opened();
    const before = c.snapshot.value!.items.length;
    const id = addVaultKit(c, kit, null, [pot, lighter, kit]);
    c.offerUndoAdd("Cook kit", id);
    expect(c.pendingUndo.value).toMatchObject({ label: "Cook kit", verb: "Added" });
    c.undoRemove();
    expect(c.snapshot.value!.items).toHaveLength(before);
  });
});

// ---------------------------------------------------------------------------
// "Your lists" — the device registry the switcher actually reads
// ---------------------------------------------------------------------------
// The list switcher renders REGISTRY rows, not the open snapshot, so a
// rename is only as fast as the row behind it. It used to be updated from one
// place: the reply to a successful flush. In the live controller — the only place
// this shape exists — that put a debounce and a round trip between typing a name
// and reading it back, and dispose()'s parting flush made it worse than slow: it
// sends blind and drops the reply, so a rename typed on the way OUT of the editor
// never reached the row at all.
//
// The path that surfaces it is the ordinary one: duplicate a list, rename the copy
// to the trail you're actually packing for, open the switcher.
describe("useGearList — keeping 'Your lists' in step with a rename", () => {
  beforeEach(() => {
    listResponse = snapshotFor("Timberline Trail (copy)"); // as a duplicate arrives
  });

  it("renames the row without waiting for the server", async () => {
    const c = await opened();
    expect(rowFor(TOKEN)?.title).toBe("Timberline Trail (copy)");

    c.setMeta({ title: "Eagle Creek" });

    // Synchronously, with no mutate settled and none even sent yet — the reducer
    // here is the server's, so the row can be right before the wire agrees.
    expect(rowFor(TOKEN)?.title).toBe("Eagle Creek");
    expect(mutateCalls).toBe(0);
  });

  it("keeps the new name when the editor is left before the flush lands", async () => {
    const c = await opened();
    c.setMeta({ title: "Eagle Creek" });
    await awaitMutateInFlight();

    c.dispose(); // straight back into the switcher to open something else

    expect(rowFor(TOKEN)?.title).toBe("Eagle Creek");
    settleMutate.resolve({ snapshot: snapshotFor("Eagle Creek", 2) });
  });

  // touch() is update-only for a reason — "Remove from device" has to stick — and
  // the optimistic call must not become the thing that quietly re-adds a row.
  it("does not resurrect a list removed from this device", async () => {
    const c = await opened();
    useMyLists().forget(TOKEN);

    c.setMeta({ title: "Eagle Creek" });

    expect(rowFor(TOKEN)).toBeUndefined();
  });

  // The row shows a name and a unit, never a weight, so a weight edit is no reason to
  // rewrite the whole registry to storage on every keystroke.
  it("leaves the registry alone for an edit that only moves the weight", async () => {
    listResponse = withGear([gear()]);
    const c = await opened();
    // the first edit of a list notes on its row that it was changed here, once
    c.updateItem("i1", { unitWeightMg: 500_000 });
    const registry = useMyLists().entries.value;

    c.updateItem("i1", { unitWeightMg: 600_000 });

    expect(c.totals.value?.totalMg).toBe(600_000);
    expect(useMyLists().entries.value).toBe(registry);
  });
});

// ---------------------------------------------------------------------------
// the bare address and a list opened from someone's edit link
// ---------------------------------------------------------------------------
// An edit link to a blank list, opened once, used to be where the bare address landed
// next: it looks like a fresh draft, and a trip built there is the sender's to read.
describe("useGearList — the bare address after opening someone's edit link", () => {
  beforeEach(() => {
    listResponse = snapshotFor("Untitled");
    // the registry is a module singleton: start from a browser that holds no lists
    useMyLists().entries.value = [];
  });
  const resume = () => resumeTarget(useMyLists().entries.value);

  it("does not resume a list that was only opened, however often", async () => {
    const c = await opened();
    expect(rowFor(TOKEN)).toMatchObject({ origin: "opened" });
    expect(resume()).toBeNull();

    c.dispose();
    await opened();
    expect(resume()).toBeNull();
  });

  it("resumes it once an edit has been made here, and after it is opened again", async () => {
    const c = await opened();
    c.setMeta({ title: "Our trip" });

    expect(rowFor(TOKEN)?.changedHere).toBe(true);
    expect(resume()?.to).toContain(`#${TOKEN}`);

    c.dispose();
    await opened();
    expect(resume()?.to).toContain(`#${TOKEN}`);
  });

  it("keeps a rotated list's origin on its new row, and counts the rotate as a change", async () => {
    const c = await opened();
    expect(await c.rotate()).toBe(ROTATED_TOKEN);
    expect(rowFor(ROTATED_TOKEN)).toMatchObject({ origin: "opened", changedHere: true });
  });

  it("does not call a rotated list made here when it had no row to say otherwise", async () => {
    const c = await opened();
    useMyLists().forget(TOKEN); // removed from this device, the link still open
    expect(await c.rotate()).toBe(ROTATED_TOKEN);
    expect(rowFor(ROTATED_TOKEN)?.origin).toBe("opened");
    expect(madeHere(rowFor(ROTATED_TOKEN)!)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// a rotate that lands after the editor moved on
// ---------------------------------------------------------------------------
// "Replace link" is a round trip, and nothing stops the switcher being used while it's
// out. The answer is about the list that asked; the list on screen by then must keep
// its own link, and the rotated one must keep its new link (its old one is dead).
describe("useGearList — a rotate that lands after the editor moved on", () => {
  const OTHER = "other-edit-token";

  it("leaves the list now open alone, and keeps the rotated list's new link", async () => {
    listResponse = snapshotFor("Rotated list");
    const c = await opened();
    await vi.waitFor(() => expect(records.get(localKey(TOKEN))?.snapshot.title).toBe("Rotated list"));

    let land!: () => void;
    rotateGate = new Promise((r) => (land = r));
    const rotating = c.rotate();

    // the switcher, mid-flight — to a different list, with its own share code
    listResponse = baseSnapshot({ shareCode: "OTHERCODE001", slug: "other-list-bbb222", title: "Another list" });
    await c.load({ token: OTHER });
    land();

    // nothing for the screen: its address and toast belong to a list that's gone
    expect(await rotating).toBeNull();
    // the open list still writes with its own link, and its row and copy survive
    expect(c.editToken).toBe(OTHER);
    expect(rowFor(OTHER)?.title).toBe("Another list");
    // the rotated list kept the only link that still opens it...
    expect(rowFor(ROTATED_TOKEN)?.title).toBe("Rotated list");
    expect(rowFor(TOKEN)).toBeUndefined();
    // ...and its on-device copy moved with it
    await vi.waitFor(() => expect(records.get(localKey(ROTATED_TOKEN))?.snapshot.title).toBe("Rotated list"));
    expect(records.has(localKey(TOKEN))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// a draft whose first save fails
// ---------------------------------------------------------------------------
describe("useGearList — the units a new list starts in", () => {
  // the browser's language list, as each case sets it
  let languages: string[] = [];
  let spy: { mockRestore: () => void };
  beforeEach(() => {
    languages = [];
    spy = vi.spyOn(navigator, "languages", "get").mockImplementation(() => languages);
    listResponse = snapshotFor("Original"); // a list kept in grams
    // "Your lists" is held in memory past the storage the outer beforeEach clears, and
    // the cases before these leave lists in it
    useMyLists().entries.value = [];
  });
  afterEach(() => spy.mockRestore());

  it("starts a US reader with no list here in ounces and miles", () => {
    languages = ["en-US", "en"];
    const c = useGearList();
    c.startDraft();
    expect(c.snapshot.value).toMatchObject({ displayUnit: "oz", trailDistanceUnit: "mi" });
  });

  it("starts a German reader with no list here in grams and kilometres", () => {
    languages = ["de-DE", "de"];
    const c = useGearList();
    c.startDraft();
    expect(c.snapshot.value).toMatchObject({ displayUnit: "g", trailDistanceUnit: "km" });
  });

  it("starts in the weight unit of the list last opened here, whatever the region", async () => {
    languages = ["en-US"];
    const c = await opened();
    c.dispose();
    c.startDraft();
    expect(c.snapshot.value).toMatchObject({ displayUnit: "g", trailDistanceUnit: "mi" });
  });
});

describe("useGearList — a draft whose first save fails", () => {
  it("doesn't replay what was typed during the failed save over what was typed after", async () => {
    const c = useGearList();
    c.startDraft();
    const id = c.addBlankItem(null);

    // the first real content starts the create; hold it, and make it fail
    let fail!: (e: unknown) => void;
    createGate = new Promise((_, reject) => (fail = reject));
    c.updateItem(id, { name: "Duplex" });
    c.updateItem(id, { unitWeightMg: 100_000 }); // typed while the create is out
    fail(createError({ statusCode: 503 }));
    await vi.waitFor(() => expect(c.status.value).toBe("error"));

    // the correction, after the failure: it starts the next create itself
    createGate = null;
    c.updateItem(id, { unitWeightMg: 200_000 });
    await vi.waitFor(() => expect(c.editToken).toBe("created-edit-token"));

    // the list is created holding the correction, and nothing puts the old value back
    expect(c.snapshot.value?.items.find((i) => i.id === id)?.unitWeightMg).toBe(200_000);
    await new Promise((r) => setTimeout(r, 60)); // past the flush debounce
    expect(mutateCalls).toBe(0);
  });

  // The create can answer once the editor has gone elsewhere (another list, /gear). The
  // list exists by then, and that answer holds its only edit link.
  it("keeps the list a late first save made, in Your lists", async () => {
    useMyLists().forget("created-edit-token"); // the case above made one by this token
    const c = useGearList();
    c.startDraft();
    const id = c.addBlankItem(null);
    let land!: () => void;
    createGate = new Promise((resolve) => (land = () => resolve()));
    c.updateItem(id, { name: "Duplex" });
    await new Promise((r) => setTimeout(r, 20));
    c.dispose(); // the editor moves on while the create is out
    land();
    await vi.waitFor(() => expect(useMyLists().entries.value.some((e) => e.editToken === "created-edit-token")).toBe(true));
    // and the draft that made it is let go, so the next New list doesn't make it twice
    await vi.waitFor(() => expect(records.has(DRAFT_KEY)).toBe(false));
  });
});

// ---------------------------------------------------------------------------
// a draft saved because one of its links was asked for
// ---------------------------------------------------------------------------
// The first-real-content rule keeps a visitor who only looked from leaving a row
// behind. Asking for a link is not looking: saveDraft makes the list whatever it holds.
describe("useGearList — a draft saved because its link was asked for", () => {
  beforeEach(() => {
    useMyLists().forget("created-edit-token"); // an earlier case made one by this token
  });

  it("saves a list with nothing in it, title and all", async () => {
    const c = useGearList();
    c.startDraft();
    c.setMeta({ title: "Loowit, August" });
    await new Promise((r) => setTimeout(r, 60)); // a title alone still saves nothing
    expect(createCalls).toBe(0);

    expect(await c.saveDraft()).toBe(true);
    expect(c.editToken).toBe("created-edit-token");
    expect(c.snapshot.value?.shareCode).toBe("CREATED00001");
    expect(c.snapshot.value?.title).toBe("Loowit, August");
    expect(c.snapshot.value?.items).toEqual([]);
    // and it is a list like any other from here: in Your lists, off the draft slot
    expect(useMyLists().entries.value.some((e) => e.editToken === "created-edit-token")).toBe(true);
    expect(records.has(DRAFT_KEY)).toBe(false);
  });

  it("waits on a first save already out instead of making the list twice", async () => {
    const c = useGearList();
    c.startDraft();
    let land!: () => void;
    createGate = new Promise((resolve) => (land = () => resolve()));
    c.updateItem(c.addBlankItem(null), { name: "Duplex" }); // real content: the create leaves
    await vi.waitFor(() => expect(createCalls).toBe(1));

    const asked = c.saveDraft();
    land();
    expect(await asked).toBe(true);
    expect(createCalls).toBe(1);
  });

  it("is a no-op on a list that is already saved", async () => {
    const c = useGearList();
    c.startDraft();
    expect(await c.saveDraft()).toBe(true);
    expect(await c.saveDraft()).toBe(true);
    expect(createCalls).toBe(1);
  });

  it("answers false when the save fails, and leaves an empty draft as it was", async () => {
    const c = useGearList();
    c.startDraft();
    createGate = Promise.reject(createError({ statusCode: 503 }));
    createGate.catch(() => {}); // the handler awaits it; this only quiets the unhandled warning
    expect(await c.saveDraft()).toBe(false);
    expect(c.editToken).toBe("");
    // nothing is unsaved by the content rule: no "Not saved", and no retry behind it
    expect(c.status.value).toBe("synced");
    await new Promise((r) => setTimeout(r, 400)); // past the 300 ms backoff
    expect(createCalls).toBe(1);

    // asking again is the retry
    createGate = null;
    expect(await c.saveDraft()).toBe(true);
  });

  it("answers false offline without trying", async () => {
    const c = useGearList();
    c.startDraft();
    window.dispatchEvent(new Event("offline"));
    try {
      expect(await c.saveDraft()).toBe(false);
      expect(createCalls).toBe(0);
    } finally {
      window.dispatchEvent(new Event("online"));
    }
  });

  it("answers false when the editor moved on before the save landed", async () => {
    const c = useGearList();
    c.startDraft();
    let land!: () => void;
    createGate = new Promise((resolve) => (land = () => resolve()));
    const asked = c.saveDraft();
    await vi.waitFor(() => expect(createCalls).toBe(1));
    c.startDraft(); // New list, while the create is out
    land();
    expect(await asked).toBe(false); // this draft has no link; the one saved is in Your lists
    expect(c.editToken).toBe("");
  });
});

// ---------------------------------------------------------------------------
// a draft that holds a trip and no gear
// ---------------------------------------------------------------------------
// A first-time user who builds the trip before the gear used to have no links to any of
// it until they added an item. A trip is content now (hasRealContent), so the edit that
// makes one saves the list.
describe("useGearList — a draft saved by its trip", () => {
  beforeEach(() => {
    useMyLists().forget("created-edit-token"); // an earlier case made one by this token
  });

  it("saves a list once both its dates are set, and not on the first", async () => {
    const c = useGearList();
    c.startDraft();
    // as the range picker commits them, the start on the first press
    c.setMeta({ startDate: "2027-06-01", endDate: "" });
    await new Promise((r) => setTimeout(r, 60));
    expect(createCalls).toBe(0);

    c.setMeta({ startDate: "2027-06-01", endDate: "2027-06-04" });
    await vi.waitFor(() => expect(c.editToken).toBe("created-edit-token"));
    expect(createCalls).toBe(1);
    expect(useMyLists().entries.value.some((e) => e.editToken === "created-edit-token")).toBe(true);
  });

  it("saves a list once a day has a distance, and not when the day is only added", async () => {
    const c = useGearList();
    c.startDraft();
    const day = c.addDay();
    await new Promise((r) => setTimeout(r, 60)); // an empty day saves nothing
    expect(createCalls).toBe(0);

    c.updateDay(day, { distanceM: 13_700 });
    await vi.waitFor(() => expect(c.editToken).toBe("created-edit-token"));
    expect(createCalls).toBe(1);
  });
});
