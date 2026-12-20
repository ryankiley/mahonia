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
import type { ListSnapshot, TripDay } from "./types";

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

/**
 * A list "has content" once any ITEM carries a name or a weight, or once it holds a
 * TRIP (holdsTrip). The editor doesn't save a draft to the server, links and all,
 * until then, so opening the site and bouncing leaves no row behind; the sync line
 * reads the same gate to say "Saved on device" only when there's something saved.
 *
 * A trip counts because a trip is often where a list starts: a first-time user set the
 * trail, the dates and the days' miles, drew the route, and had no links to any of it
 * until they added an item (Ryan, 2026-12-20: "Yes, save it").
 *
 * Deliberately NOT counted: a title, the people coming, and the starter folders. Each is
 * something you can set while circling a list you never actually make. Asking for a
 * link saves a list whatever it holds (useGearList's saveDraft).
 */
export function hasRealContent(s: ContentFields): boolean {
  return s.items.some((i) => i.name.trim() !== "" || i.unitWeightMg > 0) || holdsTrip(s);
}

/** What hasRealContent reads: the items, and what holdsTrip reads. */
export type ContentFields = Pick<ListSnapshot, "items"> & TripFields;

/** What holdsTrip reads: the trail's fields, the dates, the days and the trails of a
 *  trip of several. All optional on a list, as they are on ListSnapshot. */
export type TripFields = Pick<
  ListSnapshot,
  "trailUrl" | "trailLabel" | "trailDistanceM" | "trailProfile" | "routeGeometry" | "startDate" | "endDate" | "days" | "routes"
>;

/**
 * Whether a list holds a trip someone planned: a trail (its link, a typed distance, a
 * route drawn or read off a file, a trail of a trip of several), the trip's dates, or a
 * day with something put on it (a distance, a climb, where the night is or what kind
 * of night it is, a title, a note, a row, a rest day). A day added and left empty doesn't count, and neither does
 * the distance's unit, which is a way of reading a number and not the number.
 *
 * The nightly reap keeps such a list however few items it holds, and says this same
 * rule in SQL (TRIP_IN_SQL in server/utils/listRepo.ts); tests/reapLists.test.ts
 * holds the two to each other.
 */
export function holdsTrip(s: TripFields): boolean {
  const trail = !!(s.trailUrl || s.trailLabel || s.trailProfile || s.routeGeometry || s.routes?.length);
  return trail || (s.trailDistanceM ?? 0) > 0 || !!(s.startDate || s.endDate) || !!s.days?.some(dayHoldsSomething);
}

/** A day someone put something on (see holdsTrip). Text is stored trimmed and absent
 *  when blank (normalizeDay), so a present string is a typed one. */
function dayHoldsSomething(d: TripDay): boolean {
  const figures = [d.distanceM, d.ascentM, d.descentM].some((m) => (m ?? 0) > 0);
  return figures || !!(d.label || d.title || d.note || d.entries?.length || d.rest || d.night);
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
