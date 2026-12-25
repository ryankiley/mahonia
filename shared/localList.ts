// On-device durability for the editor. The editor queues edits as Ops and flushes
// them to the server; this module backs that queue with the browser's IndexedDB so
// an unsaved draft or an un-acked op survives a reload, a crash, or a dropped
// connection. Pure + framework-agnostic (so it's unit-testable); the IndexedDB
// plumbing lives in app/composables/useLocalListStore.ts.
//
// Imports only a TYPE from the reducer, and that is load-bearing: the claimed-list
// composable reads a key helper from here, the session plugin pulls that composable
// in, and so this file is on every page's boot path. A value import of applyOps
// (which rebaseOnto used to make here) carried the whole reducer and everything it
// folds in — the trail, polyline and profile arithmetic — onto the About page and
// the share views, none of which edit anything.

import type { Op } from "./ops";
import type { Item, ListMeta, ListSnapshot, TripDay } from "./types";

/** A list persisted to this browser's IndexedDB so its edits survive a reload. */
export interface LocalListRecord {
  snapshot: ListSnapshot;
  pending: Op[]; // ops applied locally but not yet acknowledged by the server
  updatedAt: number;
  /** For a claimed open only: the account this copy was written for, as its
   *  account marker. The copy is that account's view of the list, so no other
   *  account's session reads it. */
  account?: string;
}

/** Whether a row has anything on it to save, or to read. */
export const hasNameOrWeight = (i: Pick<Item, "name" | "unitWeightMg">): boolean => i.name.trim() !== "" || i.unitWeightMg > 0;

/**
 * A list "has content" once any ITEM carries a name or a weight, or once it holds a
 * trip (holdsTrip). The editor doesn't save a draft to the server, links and all,
 * until then, so opening the site and bouncing leaves no row behind; the sync line
 * reads the same gate to say "Saved on device" only when there's something saved.
 * Asking for a link saves a list whatever it holds (useGearList's saveDraft).
 */
export function hasRealContent(s: ListSnapshot): boolean {
  return s.items.some(hasNameOrWeight) || holdsTrip(s);
}

/** The list's fields that are each a trip on their own: a typed distance, a route's line,
 *  its profile (holdsTrip). */
export const TRIP_META_KEYS = [
  "trailDistanceM", "trailProfile", "routeGeometry",
] as const satisfies readonly (keyof ListMeta)[];
/** The trip's dates, which are one only as a pair (holdsTrip). */
export const TRIP_DATE_KEYS = ["startDate", "endDate"] as const satisfies readonly (keyof ListMeta)[];
/** A day's fields that each put something on it (holdsTrip). */
export const DAY_KEYS = [
  "distanceM", "ascentM", "descentM", "label", "title", "note", "entries", "rest", "night",
] as const satisfies readonly (keyof TripDay)[];

/**
 * Whether a list holds a trip someone planned: a typed distance or a route
 * (TRIP_META_KEYS), a trail of a trip of several, both of the trip's dates, or a day
 * with something on it (DAY_KEYS). A trip is often where a list starts (Ryan,
 * 2026-12-20: "Yes, save it"), so it saves a draft (hasRealContent), and the nightly
 * reap keeps a list that holds one however few items it has (reapAbandonedLists says
 * this rule in SQL, built from the same keys).
 *
 * Not a trip on its own: a title, the people coming, a trail link or its title, one
 * date (the range picker stores the start on the first press), a day added and left
 * empty, or the distance's unit. Each is something set while circling a list never made.
 *
 * Each field is read for being THERE, as SQL's IS NOT NULL and jsonpath's exists() read
 * it: the reducer stores a blank one as absent, never as "", 0, false or [].
 */
function holdsTrip(s: ListSnapshot): boolean {
  return (
    TRIP_META_KEYS.some((k) => s[k] != null) ||
    TRIP_DATE_KEYS.every((k) => s[k] != null) ||
    !!s.routes?.length ||
    !!s.days?.some((d) => DAY_KEYS.some((k) => d[k] != null))
  );
}

/** Fixed key for the single in-progress, not-yet-saved draft (one at a time). */
export const DRAFT_KEY = "__draft__";

/** IndexedDB key for a list: its edit token, or the draft slot before first save. */
export const localKey = (editToken: string): string => editToken || DRAFT_KEY;

/** IndexedDB key for a CLAIMED open — a list reached by share code + session, with
 *  no edit token on this device. Prefixed so it can never collide with a token
 *  (tokens are base64url and never contain ":"). A device that later opens the
 *  same list's edit link gets a separate record under the token, which is fine:
 *  the claimed record simply goes quiet, and re-opening by claim drains any queue
 *  it was still holding. */
export const CLAIMED_KEY_PREFIX = "code:";
export const claimedLocalKey = (shareCode: string): string => `${CLAIMED_KEY_PREFIX}${shareCode}`;
export const isClaimedKey = (key: string): boolean => key.startsWith(CLAIMED_KEY_PREFIX);

/** Where the account `account` (its marker) keeps its copy of the claimed open
 *  `claimedKey`: a slot of its own, so two accounts that hold one list never write
 *  the same record. Still under the claimed prefix, and never another list's slot
 *  (a share code contains no ":"). */
export const accountSlot = (claimedKey: string, account: string): string => `${claimedKey}:${account}`;

/** Whether a session of the account `account` (its marker, or null with nobody
 *  signed in) may read the copy stored under the list's own key `key`, which is
 *  where a claimed open's was kept before each account had a slot. Every copy but
 *  a claimed open's belongs to the device; a claimed open's belongs to the account
 *  that wrote it. One from before the stamp existed has nothing to compare and is
 *  still read (useLocalListStore says why). */
export const copyReadableBy = (key: string, record: Pick<LocalListRecord, "account">, account: string | null): boolean =>
  !isClaimedKey(key) || record.account === undefined || record.account === account;
