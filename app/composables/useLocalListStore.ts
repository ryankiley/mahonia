import { CLAIMED_KEY_PREFIX, accountSlot, isClaimedKey, type LocalListRecord } from "~~/shared/localList";
import { idbRequest } from "~~/shared/idb";
import { sessionAccount } from "../utils/sessionOwner";
import { toRaw } from "vue";

// Thin promise wrapper over IndexedDB — the on-device backing for the editor's op
// queue (see shared/localList.ts). One object store, key→LocalListRecord. Every
// call is best-effort: if IndexedDB is unavailable (private mode, quota, SSR) the
// store quietly no-ops and the editor falls back to today's in-memory behaviour —
// persistence must never block or break an edit.

const DB_NAME = "mahonia";
const STORE = "lists";
const DB_VERSION = 1;

const tx = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) =>
  idbRequest(DB_NAME, DB_VERSION, STORE, mode, run);

// JSON.stringify's replacer for set(): each value as the object under its reactive
// proxy, where it is one. toRaw hands back anything else unchanged, so a plain record
// serialises exactly as it would without this.
const unproxied = (_key: string, value: unknown) => toRaw(value);

// A CLAIMED open's copy (a list reached by share code + session) is the account's
// view of that list: the route line and waypoints the share link withholds, and
// whatever was typed and not yet sent. So it is the account's the way My Gear's
// copy is, and it used to be the one per-account thing that outlived a sign-out:
// the next person at this browser opened the same address and was shown it.
//
// So a copy is kept in a slot of its ACCOUNT's (accountSlot), which only that
// account's sessions read or write. The account, not the session: a session is new
// with every sign-in, and edits typed offline have to be there when their person
// comes back, whichever session that is. For the same reason leaving an account
// (delClaimed) drops only the copies with nothing unsent in them; one still
// holding edits waits, unreadable to anyone else, for its account to return.
//
// A slot each, rather than one record per list that the wrong account is refused:
// two accounts can hold the same list, and with one record between them the second
// to open it here would write its copy over the first's unsent edits.

// ONE READ HELD FOR THE LOAD THAT ASKED FOR IT. The editor page reads the list it is
// opening before the editor mounts (readAhead, useGearList), and the load that follows
// takes the answer from here instead of reading again — with no await once it has
// landed, so the editor's first render already has the list, and the same read still
// in flight when it hasn't, so a slow device doesn't pay for a second one.
// One slot, not a cache, and it belongs to the navigation that filled it. Only a load
// for ITS key takes it: a load for another list in between (a retry, the online watcher)
// passes it by rather than throwing it away from under the open it was read for. And it
// is served only while it's fresh: an open that never came (a navigation cancelled or
// superseded) leaves a read that ages out instead of being handed to some later open of
// that list, whose copy may have been written since by another tab. A write to its key
// here drops it at once.
const HELD_FRESH_MS = 2000; // the read and its load are one navigation apart: ~250 ms at most
type Held = {
  key: string;
  read: Promise<LocalListRecord | undefined>;
  landed?: { record: LocalListRecord | undefined };
  at: number;
};
let held: Held | undefined;
/** Empty the held read — a test seam, so one case's read can't reach the next. */
export function _dropHeldRead(): void {
  held = undefined;
}

export function useLocalListStore() {
  const enabled = import.meta.client && typeof indexedDB !== "undefined";

  const read = (slot: string) => tx<LocalListRecord | undefined>("readonly", (s) => s.get(slot));

  /** Where `key`'s record is kept: under the key itself, or for a claimed open in
   *  its account's slot. That is whoever is signed in, unless the caller names the
   *  account: an open list writes to the account it was opened through, which a
   *  sign-in or sign-out in another tab can have replaced under it. Null for a
   *  claimed open with no account to file it under (the session not yet answered):
   *  nothing is read and nothing written, rather than a copy anyone could read or
   *  one nobody could. */
  function slotFor(key: string, account = sessionAccount()): string | null {
    if (!isClaimedKey(key)) return key;
    return account ? accountSlot(key, account) : null;
  }

  async function get(key: string): Promise<LocalListRecord | undefined> {
    if (!enabled) return undefined;
    try {
      const slot = slotFor(key);
      return slot ? await read(slot) : undefined;
    } catch {
      return undefined;
    }
  }

  async function set(key: string, record: LocalListRecord, account?: string): Promise<void> {
    if (held?.key === key) held = undefined;
    if (!enabled) return;
    try {
      const slot = slotFor(key, account);
      if (!slot) return;
      // The snapshot is a Vue reactive proxy, which IndexedDB's structured clone
      // rejects (DataCloneError). A JSON round-trip yields the plain, serialisable
      // data we actually want to persist — the record is JSON-safe by construction.
      //
      // Serialised from the objects UNDER the proxies (unproxied, below), which writes
      // the same text: a reactive proxy shows exactly its target's keys and values, so
      // the only thing the detour bought was a trap on every property read, and those
      // traps were most of the cost. Measured on a 220-row list after one row was
      // removed (a removal leaves the rows array holding proxies), 1.3 ms a write came
      // down to 0.43 ms in node, with byte-identical output.
      const plain: LocalListRecord = JSON.parse(JSON.stringify(record, unproxied));
      await tx("readwrite", (s) => s.put(plain, slot));
    } catch {
      /* best-effort */
    }
  }

  /** Drop `key`'s record. For a claimed open that is one account's copy (the
   *  signed-in one's, or `account`'s) and no other: another account's may hold
   *  edits it has yet to send. `keepUnsent` leaves a copy that still holds some, as
   *  delClaimed does: one this page has nothing in may be another tab's, kept with an
   *  edit it couldn't send. */
  async function del(key: string, account?: string, { keepUnsent = false } = {}): Promise<void> {
    if (held?.key === key) held = undefined;
    if (!enabled) return;
    try {
      const slot = slotFor(key, account);
      if (!slot) return;
      if (keepUnsent && (await read(slot))?.pending?.length) return;
      await tx("readwrite", (s) => s.delete(slot));
    } catch {
      /* best-effort */
    }
  }

  /** The account these were kept for has left: drop the claimed opens' copies,
   *  whichever account's, except any still holding edits that never reached the
   *  server. So a copy outlives its account's session only while it holds some. */
  async function delClaimed(): Promise<void> {
    if (held && isClaimedKey(held.key)) held = undefined;
    if (!enabled) return;
    try {
      const range = IDBKeyRange.bound(CLAIMED_KEY_PREFIX, `${CLAIMED_KEY_PREFIX}\uffff`);
      const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys(range));
      await Promise.all(
        keys.map(async (key) => {
          // read by key, one at a time: the copy judged is the copy deleted
          const record = await tx<LocalListRecord | undefined>("readonly", (s) => s.get(key));
          if (!record?.pending?.length) await tx("readwrite", (s) => s.delete(key));
        }),
      );
    } catch {
      /* best-effort */
    }
  }

  /** Read `key` now and hold the read for the next take(). Resolves once it lands. */
  function prefetch(key: string): Promise<void> {
    const h: Held = { key, read: get(key), at: performance.now() };
    held = h;
    // first on the promise, so `landed` is set before anyone awaiting this resumes
    return h.read.then((record) => void (h.landed = { record }));
  }

  /** The read prefetch(key) started, and only once: `landed` if it has. Undefined for
   *  any other key (which leaves it held) or once it has aged out (which drops it), and
   *  the caller reads for itself. */
  function take(key: string): Held | undefined {
    const h = held;
    if (!h) return undefined;
    if (performance.now() - h.at > HELD_FRESH_MS) {
      held = undefined;
      return undefined;
    }
    if (h.key !== key) return undefined;
    held = undefined;
    return h;
  }

  return { get, set, del, delClaimed, prefetch, take };
}
