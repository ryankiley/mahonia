// List repository — all DB access for lists. Capability-based: callers hold an
// edit token (write) or a share code (read); the internal numeric id never
// leaves this module.

import { sweepWindow, toIso } from "./time";
import { createError } from "h3";
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, ne, notInArray, sql, type SQL } from "drizzle-orm";
import { listClaims, listSnapshots, lists, type ListRow, users } from "../db/schema";
import { applyOps, isOpObject, MAX_DAYS, MAX_FOLDERS, MAX_ITEMS, MAX_PEOPLE, MAX_ROUTES, MAX_WAYPOINTS, normalizeDay, normalizeFolder, normalizeItem, normalizeMetaFields, normalizePerson, normalizeRoute, normalizeWaypoint, tidyStoredList, type Op, MAX_TITLE_LEN, MAX_DESCRIPTION_LEN } from "../../shared/ops";
import { UNASSIGNED, uniquifyPersonNames } from "../../shared/people";
import { freshOps, type StampedOp } from "../../shared/opStamp";
import { bySortOrder, computeTotals, isBlankRow } from "../../shared/weights";
import {
  diffListState,
  fullSnapToState,
  reconstructChainAt,
  stateToFullSnap,
  type FullSnap,
} from "../../shared/snapshotDiff";
import { CLAIMED_LIST_CAP, LIST_META_KEYS, stateData } from "../../shared/types";
import type { CatalogSearchResult } from "../../shared/catalogSearch";
import type { ChangeAuthor, Item, ListData, ListMeta, ListMetaKey, ListSnapshot, ListState, SnapshotMeta, Totals } from "../../shared/types";
import { normalizeShareCode } from "../../shared/links";
import { LIST_PURGE_GRACE_DAYS, LIST_REAP_STALE_DAYS } from "../../shared/retention";
import { isRecord } from "../../shared/record";
import { MAX_SUMMARY_LEN, summarizeOps } from "../../shared/changeSummary";
import { normalizeDistanceUnit } from "../../shared/trailDistance";
import { normalizeRouteGeometry } from "../../shared/polyline";
import { tidyProse, tidyText } from "../../shared/tidyText";
import { displayHost, normalizeTrailUrl, safeUrl } from "../../shared/trailLink";
import { atomically, isUniqueViolation, useDb, type Db } from "./db";
import { getFavicon, warmFavicon } from "./trailFavicon";
import { liveCatalogRows } from "./catalog";
import { unitOf } from "./vaultRepo";
import { randomEditToken, randomShareCode, randomSlug, sha256Hex } from "./tokens";
import { stageCandidates, type CandidateObservation } from "./candidates";

// The denormalized weight-rollup columns, derived from a list's totals. Single-
// sourced so the create / mutate / restore writes all set the SAME set of columns
// — adding a rollup touches one place, not three (where they could drift).
function weightColumns(totals: Totals) {
  return {
    totalWeightMg: totals.totalMg,
    itemCount: totals.itemCount,
  };
}

/** Cap, normalize, first id wins (the reducer's add rule), keyed by id in the incoming
 *  order. A normalizer answers null for a row to drop rather than repair, and a row that
 *  is no object at all (a null in a create body) is dropped before one reads it. A list
 *  that is no array (the create route checks only folders and items) reads as none. */
function firstById<R, T extends { id: string }>(
  raw: readonly R[] | undefined,
  cap: number,
  normalize: (r: R) => T | null,
): Map<string, T> {
  const out = new Map<string, T>();
  const rows: readonly R[] = Array.isArray(raw) ? raw : [];
  for (const r of rows.slice(0, cap)) {
    if (!isRecord(r)) continue;
    const row = normalize(r);
    if (row && !out.has(row.id)) out.set(row.id, row);
  }
  return out;
}

// Normalize + cap inbound content through the SAME reducer helpers the mutate path
// uses, so the create/restore paths can never be a clamp-bypass into raw JSONB.
// Beyond the per-field clamps, this is the only write path that takes a WHOLE list
// at once, so the reducer's list-wide referential invariants (enforced per-op in
// ops.ts addItem/moveItem) must be re-applied in bulk here — otherwise a raw create
// POST can persist dangling refs that render nowhere yet still count in totals
// (invisible, UI-undeletable weight). The healing rules: unknown folderId →
// ungrouped, dangling/self parentId → top-level, one nesting level only, and a nested
// child always carries its parent's folderId. A JSON import relies on this:
// jsonToListImport normalizes each row and leaves the whole-list healing to the create.
function normalizeListData(raw?: Partial<ListData>): ListData {
  const folderIds = firstById(raw?.folders, MAX_FOLDERS, normalizeFolder);
  const folders = [...folderIds.values()];
  const byId = firstById(raw?.items, MAX_ITEMS, normalizeItem);
  const items = [...byId.values()];
  for (const it of items) {
    if (it.folderId && !folderIds.has(it.folderId)) it.folderId = null;
    if (it.parentId && (it.parentId === it.id || !byId.has(it.parentId))) it.parentId = null;
  }
  // enforce one level: children of a parent that is itself nested flatten to
  // top-level (the set is computed before the pass, so deeper chains fully unwind)
  const topLevel = new Set(items.filter((i) => i.parentId == null).map((i) => i.id));
  for (const it of items) if (it.parentId && !topLevel.has(it.parentId)) it.parentId = null;
  // a nested child rides in its parent's folder (the shared/types invariant the
  // reducer keeps on addItem/moveItem) — parents' folderIds are already healed above
  for (const it of items) if (it.parentId) it.folderId = byId.get(it.parentId)!.folderId;
  // Days need only the dedupe + cap: nothing references a day, so there are no dangling
  // pointers to heal. sortOrder is renumbered from the incoming order so a hand-edited
  // file with gaps or ties still imports in a sane sequence, the same treatment the JSON
  // importer gives folders.
  const days = [...firstById(raw?.days, MAX_DAYS, normalizeDay).values()];
  days.sort(bySortOrder).forEach((d, i) => (d.sortOrder = i));
  // A trip's trails: dedupe and cap, and the one reference the itinerary holds healed in
  // bulk, as the reducer heals it per op (ops healDayRoutes): a walk keeps its figures and
  // loses a trail the list doesn't have, and a pin on one is no pin (below).
  const routeIds = firstById(raw?.routes, MAX_ROUTES, normalizeRoute);
  const routes = [...routeIds.values()];
  for (const d of days) for (const e of d.entries ?? []) if (e.routeId && !routeIds.has(e.routeId)) delete e.routeId;
  // Waypoints, same dedupe and cap. WITHOUT this a snapshot restore drops every one of
  // them — the reconstructed data goes through here on its way to the row, and anything
  // this function doesn't carry simply isn't written.
  //
  // No sortOrder to renumber: a waypoint's place on the route IS its order. Sorted by
  // alongM so the stored order matches the walk, and normalizeWaypoint returns null for
  // anything that isn't a placed pin, which is dropped rather than repaired.
  const waypoints = [...firstById(raw?.waypoints, MAX_WAYPOINTS, normalizeWaypoint).values()].filter(
    (w) => !w.routeId || routeIds.has(w.routeId),
  );
  waypoints.sort((a, b) => a.alongM - b.alongM);
  // People: dedupe + cap like folders, renumbered like days — and then the one
  // referential invariant items hold against them, re-applied in bulk exactly as
  // folderId is above: an assignee this list doesn't have heals to unassigned,
  // or a raw create POST persists weight attributed to nobody the UI can show.
  // The filter's sentinel word is not an id (the addPerson arm refuses it too); a
  // crafted create carrying it is dropped here and its items heal below.
  const personIds = firstById(raw?.people, MAX_PEOPLE, (p) => {
    const person = normalizePerson(p);
    return person.id === UNASSIGNED ? null : person;
  });
  const people = [...personIds.values()];
  people.sort(bySortOrder).forEach((p, i) => (p.sortOrder = i));
  // names are unique per list (the reducer refuses a collision); a raw create or a
  // list written before that rule gets its repeats numbered rather than dropped —
  // dropping one would unassign the rows they carry
  uniquifyPersonNames(people);
  for (const it of items) if (it.personId && !personIds.has(it.personId)) it.personId = undefined;
  return { folders, items, days, waypoints, people, routes };
}

/**
 * The columns a list's snapshot is built from: everything rowToSnapshot and
 * withOwnerOnly read, and nothing they don't. A write that answers with the list
 * (the autosave) reads back these rather than `RETURNING *`, which also carried the
 * edit token's hash, the applied-op stamps and the bookkeeping columns, none of which
 * reach the answer. Typed into SnapshotRow below, so a column rowMeta starts to read
 * fails to compile until it is added here.
 *
 * Without `route_geometry`, the one column of these that can be large (a recorded
 * track, tens of kilobytes): a caller adds it itself, and the autosave already holds
 * the value it just wrote (see applyOpsByEditHash).
 */
const SNAPSHOT_COLUMNS = {
  publicSlug: lists.publicSlug,
  shareCode: lists.shareCode,
  title: lists.title,
  description: lists.description,
  displayUnit: lists.displayUnit,
  trailUrl: lists.trailUrl,
  trailLabel: lists.trailLabel,
  trailDistanceM: lists.trailDistanceM,
  trailDistanceUnit: lists.trailDistanceUnit,
  trailProfile: lists.trailProfile,
  trailAscentM: lists.trailAscentM,
  trailDescentM: lists.trailDescentM,
  startDate: lists.startDate,
  endDate: lists.endDate,
  data: lists.data,
  version: lists.version,
  updatedAt: lists.updatedAt,
};
/** What a snapshot is built from: SNAPSHOT_COLUMNS and the route. */
type SnapshotRow = Pick<ListRow, keyof typeof SNAPSHOT_COLUMNS | "routeGeometry">;

// The row's META columns as both the wire snapshot and the reducer state carry
// them — SQL nulls become absent fields. Shared by rowToSnapshot and rowToState so
// a column added to one can't be quietly missing from the other; what each adds on
// top (and, for the snapshot, deliberately leaves out) stays at its own site.
function rowMeta(row: SnapshotRow) {
  return {
    title: row.title,
    description: row.description ?? undefined,
    trailUrl: row.trailUrl ?? undefined,
    trailLabel: row.trailLabel ?? undefined,
    trailDistanceM: row.trailDistanceM ?? undefined,
    trailDistanceUnit: normalizeDistanceUnit(row.trailDistanceUnit),
    trailProfile: row.trailProfile ?? undefined,
    trailAscentM: row.trailAscentM ?? undefined,
    trailDescentM: row.trailDescentM ?? undefined,
    startDate: row.startDate ?? undefined,
    endDate: row.endDate ?? undefined,
    // through unitOf like every other read of a unit: the column is free text, and a
    // value that is no unit reads as grams (the fallback normalizeListMeta writes)
    displayUnit: unitOf(row.displayUnit) ?? "g",
    version: row.version,
  };
}

// trailFaviconDataUrl is NOT set here — it lives in a separate per-host table and is
// attached by attachTrailFavicon on the read paths. A snapshot without it is perfectly
// valid; the link just renders without a mark.
export function rowToSnapshot(row: SnapshotRow): ListSnapshot {
  const data = (row.data ?? { folders: [], items: [] }) as ListData;
  // Backfilled on the way out (see tidyStoredList). Rows written before the tidy existed
  // still hold their straight apostrophes and stray spaces; without this every list
  // made before it renders half-tidied the moment one field is retyped. Safe to mutate
  // `data` in place — `row` is a fresh object per query, not a shared cache entry.
  return tidyStoredList({
    ...rowMeta(row),
    shareCode: row.shareCode,
    slug: row.publicSlug,
    folders: data.folders ?? [],
    // WITHOUT `packed`. A tick is not a property of the gear, it is a record of how far
    // along the owner is with their own packing — and it was riding every share link,
    // unrendered but plainly in the payload, so a stranger could read which half of
    // somebody's kit was already in the bag. Nothing on a read path has ever displayed
    // it (checked: neither ReadonlyListView nor ReadonlyFolderSection reads the field),
    // so this removes something only a network tab could see.
    //
    // Stripped HERE rather than at each read path: every read starts from this
    // function, so omitting it is the only version that fails closed. withOwnerOnly puts
    // the real items back.
    //
    // WITHOUT the price and its currency either: they come onto a row with a piece
    // picked from My Gear, no list surface shows them, and on a share link they would
    // be what the owner paid, readable in the payload, printed in a reader's CSV, and
    // carried into a stranger's own gear by a duplicate.
    items: (data.items ?? []).map(({ packed: _packed, priceCents: _priceCents, currency: _currency, ...rest }) => rest),
    days: data.days ?? [],
    // People ride every read path, the same way days do — who carries what is
    // list CONTENT (the point of the feature is a friend seeing their half over
    // a share link), where `packed` above is one person's progress and waypoints
    // below are a location. The names are owner-typed labels, removable and
    // renameable like folder names.
    people: data.people ?? [],
    // The route and its waypoints ride every read path, like the days they belong to:
    // a share link shows the map, the pins and the facts read off the line (Ryan,
    // 2026-12-06: "show all the route info the editor sees"). They used to be owner-only,
    // on the reasoning that a recorded track can start where its walker lives; the
    // privacy page now says the route is shared with the list, so that is the owner's
    // call when they import one.
    waypoints: data.waypoints ?? [],
    routeGeometry: row.routeGeometry ?? undefined,
    // A trip's own trails, one per hike, ride with the list's route for the same reason
    routes: data.routes ?? [],
    // ISO string for the wire; the driver hands back a Date (neon/PGlite) or, in
    // some paths, an already-serialized string — normalize both.
    updatedAt: row.updatedAt ? toIso(row.updatedAt) : undefined,
  });
}

// Trickle-down: for items still linked to a catalog product (and not custom-
// renamed), display the catalog's CURRENT brand/name/variant rather than the flat
// snapshot baked in at add time — so catalog cleanups (e.g. variant normalization)
// reach existing lists. A row retired into a successor hands the link on: the row
// reads as the successor and carries its id (liveCatalogRows). The stored snapshot is
// the fallback only for a row retired with no successor.
// Display-only: never written back to the list's `data` (mutations go through
// applyOps on the stored row), so storage stays the user's original snapshot.
export async function hydrateCatalogNames(db: Db, snap: ListSnapshot): Promise<ListSnapshot> {
  return applyCatalogNames(snap, await liveCatalogRows(db, catalogIdsOf(snap.items)));
}

/**
 * The catalog ids a set of rows links to — every linked row, whatever its override
 * flags: each flag gates its OWN fields in applyCatalogNames (nameOverridden the
 * brand/name/variant, commonNameOverridden the gear type), so filtering on one here
 * would freeze the other's field too, and a row with both may still need its link
 * handed on to a successor. liveCatalogRows dedupes, drops an id past the column's
 * range (rows written before the reducer refused one are left un-hydrated rather than
 * failing every read of the list).
 */
function catalogIdsOf(items: readonly Item[]): number[] {
  return items.flatMap((i) => (typeof i.catalogItemId === "number" ? [i.catalogItemId] : []));
}

/** hydrateCatalogNames' second half, split out so a caller holding many lists (the
 *  account export) or a write in flight (the autosave) can fetch the rows its own way. */
function applyCatalogNames(snap: ListSnapshot, byId: Map<number, CatalogSearchResult>): ListSnapshot {
  if (!byId.size) return snap;
  snap.items = snap.items.map((it) => {
    if (it.catalogItemId == null) return it;
    const c = byId.get(it.catalogItemId);
    if (!c) return it;
    // each flag gates only its own fields: nameOverridden keeps the user's brand/name/
    // variant, commonNameOverridden keeps their gear type. A row can hold one and not the
    // other — a renamed product still tracks the catalog's gear type, and a row with a
    // hand-typed gear type still tracks the catalog's name.
    // tidied on the way OUT, the same pass the reducer applies on the way in. The
    // catalog is stored exactly as the seed CSV spells it — "Arc'teryx", "Men's", a
    // straight apostrophe in all 350-odd of them — and this function overwrites the
    // row's stored name on EVERY read. Without the tidy here, a catalog pick is saved
    // curly by the reducer and then re-displayed straight forever, so one list would
    // render its typed rows "Ryan’s tent" beside its linked rows "Arc'teryx Men's
    // Beta": the exact mixed spelling the tidy exists to prevent.
    //
    // Here rather than in the seed: the catalog is the product's own name and stays
    // byte-for-byte what the source says. This is a DISPLAY fold, so nothing about
    // catalog identity, search or dedup moves (foldForSearch strips both marks alike).
    const brand = c.brand ? tidyText(c.brand) : undefined;
    const variant = c.variant ? tidyText(c.variant) : undefined;
    const commonName = c.commonName ? tidyText(c.commonName) : undefined;
    return {
      ...it,
      // a retired row's successor takes the link over, so the row's weight check and
      // "suggest a fix" path point at a product that still exists
      ...(c.id !== it.catalogItemId ? { catalogItemId: c.id } : {}),
      ...(it.nameOverridden ? {} : { brand, name: tidyText(c.name), variant }),
      ...(it.commonNameOverridden ? {} : { commonName }),
    };
  });
  return snap;
}

/** Attach the trail site's favicon from the per-host cache, if we have one. Never
 *  throws and never blocks: an unknown host, a failed read or a known-bad icon all
 *  just mean the link renders without a mark. */
async function attachTrailFavicon(db: Db, snap: ListSnapshot): Promise<ListSnapshot> {
  if (!snap.trailUrl) return snap;
  try {
    const url = safeUrl(snap.trailUrl);
    const dataUrl = url ? await getFavicon(db, displayHost(url)) : null;
    if (dataUrl) snap.trailFaviconDataUrl = dataUrl;
  } catch {
    /* decoration — a read must never fail over a missing favicon */
  }
  return snap;
}

/** Everything a READ view needs on top of the raw row: catalog trickle-down plus the
 *  trail-link favicon. Single-sourced so the read paths can't drift apart.
 *
 *  Deliberately NOT used by the mutate path. The favicon is a data: URL of up to 64 KB
 *  (~87 KB base64), and applyOpsByEditHash returns on a 450 ms autosave debounce whose
 *  response the client adopts wholesale and mirrors into IndexedDB — so attaching it
 *  there re-shipped an immutable icon on every keystroke batch. The editor gets its icon
 *  once from getByEditHash, or from /api/trail-favicon while the list is still a draft.
 *
 *  `authorUserId` adds the byline, which belongs to the READ view only (/s, not the
 *  editor, where you are the author and being told so is noise).
 *
 *  The lookups hit different tables and touch different fields, so they run
 *  concurrently rather than paying each latency in series. */
async function hydrateForRead(
  db: Db,
  snap: ListSnapshot,
  authorUserId: number | null = null,
): Promise<ListSnapshot> {
  await Promise.all([
    hydrateCatalogNames(db, snap),
    attachTrailFavicon(db, snap),
    attachAuthorName(db, snap, authorUserId),
  ]);
  return snap;
}

function rowToState(row: ListRow): ListState {
  const data = (row.data ?? { folders: [], items: [] }) as ListData;
  // Tidied here too, and this is the half that makes the backfill STICK: ops apply on
  // top of this state and the result is what gets written back, so the first change of
  // any kind to an old list persists the tidied spelling for the whole list. No
  // migration step, no bulk rewrite — a list is fixed the next time it's used, and one
  // never touched again is still displayed correctly by rowToSnapshot.
  //
  // The clones happen first: this must not edit `row.data`, which the caller still
  // holds as the pre-op state for the change summary and the recovery snapshot. A diff
  // between a tidied before and a tidied after is also what keeps the backfill OUT of
  // the version history — the punctuation moves on both sides at once, so nothing
  // reads as an edit the user didn't make.
  return tidyStoredList({
    ...rowMeta(row),
    // Explicit here and ABSENT from rowMeta on purpose: the reducer state is the
    // owner's, so it carries the geometry; the snapshot must not (see rowToSnapshot
    // on why it's omitted there rather than left undefined).
    routeGeometry: row.routeGeometry ?? undefined,
    folders: structuredClone(data.folders ?? []),
    items: structuredClone(data.items ?? []),
    days: structuredClone(data.days ?? []),
    waypoints: structuredClone(data.waypoints ?? []),
    people: structuredClone(data.people ?? []),
    // without it the reducer's state has no routes, and the write after any edit stores none
    routes: structuredClone(data.routes ?? []),
  });
}

/** A list that is still here: active and not soft-deleted. Every live query — by
 *  token, by code, by claim — says it through this. */
export function isLive(): SQL | undefined {
  return and(eq(lists.status, "active"), isNull(lists.deletedAt));
}
const liveOnly = (col: typeof lists.editTokenHash | typeof lists.shareCode, val: string) =>
  and(eq(col, val), isLive());
/** This account's claims on lists that are still here: the WHERE the three reads of
 *  ALL an account's lists take, after joining list_claims to lists (the lists it shows,
 *  its takeout, the sign-in backfill). The read of ONE claimed list by its share code
 *  (claimRepo.claimedEditHash) spells its own, with the code between the two terms. */
export const claimedLiveBy = (userId: number): SQL | undefined => and(eq(listClaims.userId, userId), isLive());

// The "is this holder allowed to touch this live, non-deleted list" lookup.
//
// Split hash-first for the same reason rotateEditHash is: a SESSION's route to a
// list arrives as a hash, never as a token. claimRepo.claimedEditHash resolves a
// claim to `lists.edit_token_hash` precisely so a signed-in request can act on a
// list the browser doesn't hold the link for — and the server can't hash its way
// there, because it never had the raw value either.
export async function findByEditHash(editHash: string, db: Db): Promise<ListRow | null> {
  const rows = await db.select().from(lists).where(liveOnly(lists.editTokenHash, editHash)).limit(1);
  return rows[0] ?? null;
}

/**
 * findByEditHash narrowed to the id — same gate, one column.
 *
 * `lists` carries the whole gear list in its `data` JSONB, up to a thousand items,
 * and several callers of findByEditHash want nothing from the row but proof the
 * capability resolves and the id to act on. They were paying for the payload to
 * learn an integer. Same idiom versionByEditHash already uses for `version`.
 *
 * Shares `liveOnly`, so the gate itself is still written once and can't drift from
 * the full-row read.
 */
async function findIdByEditHash(editHash: string, db: Db): Promise<number | null> {
  const rows = await db
    .select({ id: lists.id })
    .from(lists)
    .where(liveOnly(lists.editTokenHash, editHash))
    .limit(1);
  return rows[0]?.id ?? null;
}

/**
 * findByEditHash for MANY hashes at once — same gate, one round trip, two columns.
 *
 * Lives here rather than in claimRepo so the "is this list live" condition stays
 * written exactly once: it shares `liveOnly`, and an inArray in place of the eq is
 * the only difference.
 *
 * Batched because claiming is the one path that resolves capabilities by the
 * hundred. Row by row it was a full SELECT * per token — the whole JSONB list
 * payload, fetched only to read an id — and on the neon-http driver, which has no
 * pipelining, 200 of those are 200 sequential HTTP round trips. Same conversion
 * captureVaultItems and stageCandidates already made, for the same reason.
 *
 * A hash with no live match is simply absent from the result. That preserves the
 * silence claimLists depends on: the caller learns how many of its tokens resolved,
 * never which, so a claim request can't be used to test whether a token exists.
 */
export async function findLiveByEditHashes(
  editHashes: string[],
  db: Db,
): Promise<{ id: number }[]> {
  if (!editHashes.length) return [];
  return db
    .select({ id: lists.id })
    .from(lists)
    .where(
      and(
        inArray(lists.editTokenHash, editHashes),
        isLive(),
      ),
    );
}

// ---- snapshots (vandalism recovery for the shared-edit-link model) ----
// snapshots are full copies of the list, so they dominate per-list storage. Keep a
// small recent window (vandalism recovery rarely needs deep history) — at ~1/10min,
// 5 points cover ~50 min of active editing across sessions.
const SNAPSHOT_THROTTLE_MS = 10 * 60_000; // at most one auto-snapshot per list / 10 min
const SNAPSHOT_CAP = 5; // keep the most recent N per list (older are pruned)
/** A list's snapshots newest first, the serial id breaking a tie between rows stamped
 *  in the same instant. One order for every read here: the chain's anchor, the prune
 *  and the reconstruction have to agree on which row is the newest. */
const NEWEST_FIRST = [desc(listSnapshots.createdAt), desc(listSnapshots.id)] as const;

/** An edit that wasn't a person's: one made through the connector. */
type EditActor = "assistant";

/**
 * The signed-in account behind an edit, asked for only when a recovery point is
 * actually taken (at most once per throttle window), so the session read stays off
 * the hot path. Best-effort like the capture: a failed lookup names nobody.
 */
type EditorLookup = () => Promise<number | null>;
async function lookupEditor(editor?: EditorLookup): Promise<number | null> {
  try {
    return editor ? await editor() : null;
  } catch {
    return null;
  }
}

/**
 * Whether the newest recovery point is already `actor`'s, inside the throttle window.
 * An assistant's edit takes a point of its own whatever the throttle says (so it shows
 * in recent changes, and restoring that point undoes it), but a burst of calls from the
 * same assistant is one entry, not five: otherwise it would push every earlier point,
 * the owner's included, out of the cap. Best-effort: a failed read says no.
 */
async function recentPointBy(db: Db, listId: number, actor: EditActor): Promise<boolean> {
  try {
    const [newest] = await db
      .select({ actor: listSnapshots.actor, createdAt: listSnapshots.createdAt })
      .from(listSnapshots)
      .where(eq(listSnapshots.listId, listId))
      .orderBy(...NEWEST_FIRST)
      .limit(1);
    return !!newest && newest.actor === actor && Date.now() - new Date(newest.createdAt).getTime() < SNAPSHOT_THROTTLE_MS;
  } catch {
    return false;
  }
}

/**
 * The newest recovery point of a list, which a capture demotes: the chain's anchor.
 * Only the three columns the demote reads, not the whole row. Read after the capture's
 * own write has landed, never beside it (see applyOpsByEditHash for why).
 */
type Anchor = { id: number; kind: string; snapshot: unknown } | undefined;
async function newestPoint(db: Db, listId: number): Promise<Anchor> {
  const [newest] = await db
    .select({ id: listSnapshots.id, kind: listSnapshots.kind, snapshot: listSnapshots.snapshot })
    .from(listSnapshots)
    .where(eq(listSnapshots.listId, listId))
    .orderBy(...NEWEST_FIRST)
    .limit(1);
  return newest;
}

/**
 * Insert a recovery point of `row`'s CURRENT state + prune to the cap. Best-effort
 * — NEVER throws (a snapshot failure must not break a write). The THROTTLE lives in
 * the caller (off the in-hand row's lastSnapshotAt) so the hot path needs no query.
 */
async function captureSnapshot(
  db: Db,
  row: ListRow,
  reason: string,
  by: { actor?: EditActor | null; editorUserId?: number | null } = {},
): Promise<void> {
  try {
    const cur = rowToState(row);
    // The newest snapshot is the chain anchor (a full `base`). We insert the new
    // full base on top and demote the previous anchor to a reverse-delta against
    // it — so only the newest row is ever a full copy. Reconstruction folds
    // newest→target (see shared/snapshotDiff), and pruning only drops the oldest
    // deltas (the anchor is the newest, never pruned) — no rebasing needed.
    const newest = await newestPoint(db, row.id);
    // The delta is computed from the row we just READ, before either write — so
    // the insert below can never be mistaken for the anchor being demoted.
    const demote =
      newest && newest.kind === "base"
        ? {
            id: newest.id,
            snapshot: diffListState(cur, fullSnapToState(newest.snapshot as FullSnap)),
          }
        : null;
    // The insert, the demote and the prune are ONE transaction (atomically), so a
    // capture that fails writes nothing and the chain keeps the anchor it had. The
    // catch below swallows the failure, so a half-applied capture would be silent, and
    // one half is not harmless: a demote without its insert leaves NO base.
    // reconstructChainAt returns null for a diff with no anchor, so every restore
    // 404s, and the next capture stacks a fresh base on an orphaned delta, silently
    // reconstructing WRONG history from then on. (When these were separate requests,
    // inserting first kept that from happening, at the price of two bases after a
    // failed demote. Older chains may still hold such a pair; a base resets the fold
    // in reconstructChainAt, so they read right.)
    //
    // The order inside still matters, to the prune: it keeps the newest SNAPSHOT_CAP
    // rows, so it runs after the insert has made the new base one of them (id
    // tie-breaks same-timestamp rows). The demoted row is second-newest, always kept.
    await atomically(db, (d) => {
      const kept = d
        .select({ id: listSnapshots.id })
        .from(listSnapshots)
        .where(eq(listSnapshots.listId, row.id))
        .orderBy(...NEWEST_FIRST)
        .limit(SNAPSHOT_CAP);
      return [
        d.insert(listSnapshots).values({
          listId: row.id,
          kind: "base",
          snapshot: stateToFullSnap(cur),
          itemCount: cur.items.length,
          version: row.version,
          reason,
          actor: by.actor ?? null,
          editorUserId: by.editorUserId ?? null,
        }),
        ...(demote
          ? [d.update(listSnapshots).set({ kind: "diff", snapshot: demote.snapshot }).where(eq(listSnapshots.id, demote.id))]
          : []),
        d.delete(listSnapshots).where(and(eq(listSnapshots.listId, row.id), notInArray(listSnapshots.id, kept))),
      ];
    });
  } catch {
    /* best-effort: never block a write on snapshotting */
  }
}

/** Reconstruct the full state at a snapshot id by folding the chain newest→target.
 *  Scoped to `listId`, which is also the ownership check: a snapshot id from some
 *  other list isn't in this chain, so it comes back null exactly like an unknown
 *  id (no cross-list oracle). */
async function reconstructSnapshotState(
  db: Db,
  listId: number,
  targetId: number,
): Promise<ListState | null> {
  const rows = await db
    .select()
    .from(listSnapshots)
    .where(eq(listSnapshots.listId, listId))
    .orderBy(...NEWEST_FIRST); // newest→oldest
  const idx = rows.findIndex((r) => r.id === targetId);
  if (idx < 0) return null;
  return reconstructChainAt(
    rows.map((r) => ({ kind: r.kind === "diff" ? "diff" : "base", snapshot: r.snapshot })),
    idx,
  );
}


/** List a list's recovery points (newest first), capability-gated (see editAuth). */
export async function listSnapshotsByEditHash(
  editHash: string,
  db?: Db,
  /** the signed-in reader, so their own changes read "You" */
  viewerUserId: number | null = null,
): Promise<SnapshotMeta[] | null> {
  const d = db ?? (await useDb());
  const listId = await findIdByEditHash(editHash, d);
  if (listId === null) return null;
  // partial select: this listing never reads the `snapshot` JSONB (the largest
  // column — a full list payload per row), so don't pull it over the wire
  const rows = await d
    .select({
      id: listSnapshots.id,
      version: listSnapshots.version,
      reason: listSnapshots.reason,
      actor: listSnapshots.actor,
      editorUserId: listSnapshots.editorUserId,
      createdAt: listSnapshots.createdAt,
      itemCount: listSnapshots.itemCount,
    })
    .from(listSnapshots)
    .where(eq(listSnapshots.listId, listId))
    .orderBy(...NEWEST_FIRST)
    .limit(SNAPSHOT_CAP);
  // Other editors by the name they CHOSE, never their email, and nothing for an
  // account without one (chosenNames). Ids never leave the server.
  const others = rows.map((r) => r.editorUserId).filter((u): u is number => u != null && u !== viewerUserId);
  const names = await chosenNames(d, others);
  const byOf = (r: (typeof rows)[number]): ChangeAuthor | null => {
    if (r.actor === "assistant") return { kind: "assistant" };
    if (r.editorUserId == null) return null;
    if (r.editorUserId === viewerUserId) return { kind: "you" };
    const name = names.get(r.editorUserId);
    return name ? { kind: "named", name } : null;
  };
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    reason: r.reason ?? null,
    by: byOf(r),
    createdAt: toIso(r.createdAt),
    itemCount: r.itemCount ?? 0,
  }));
}

/**
 * Restore a list to one of its snapshots (edit-token-gated). The overwritten
 * pre-restore state is snapshotted ("before restore") so a restore is itself
 * undoable. Returns
 * null when the token or snapshot id doesn't resolve to THIS caller's list (→ 404,
 * no cross-list oracle).
 */
export async function restoreSnapshotByEditHash(
  editHash: string,
  snapshotId: number,
  db?: Db,
  opts: { editor?: EditorLookup } = {},
): Promise<ListSnapshot | null> {
  const d = db ?? (await useDb());
  // id only: the CAS loop below re-reads the full row anyway, and it must, since
  // the version it writes against has to be read inside the retry.
  const ownerId = await findIdByEditHash(editHash, d);
  if (ownerId === null) return null;
  // reconstruct its full state from the reverse-delta chain — which is also what
  // verifies the snapshot is THIS caller's list (see reconstructSnapshotState)
  const s = await reconstructSnapshotState(d, ownerId, snapshotId);
  if (!s) return null; // unknown id, or not this caller's list

  // re-normalize through the SAME reducer helpers (defensive — a snapshot must not
  // be a clamp-bypass back into raw JSONB). The meta too, and through the same
  // function as createList: the title tidied like every item and folder name
  // normalizeListData just tidied (one operation must not return "Ryan’s tent" under
  // a title still reading "  Ryan's   Trip  "), and the trail fields through the same
  // gates as create/setMeta before they can re-enter a live row.
  const data = normalizeListData(s);
  const meta = normalizeListMeta(s);
  if (routeRefused(s, meta)) data.waypoints = (data.waypoints ?? []).filter((w) => w.routeId);
  const totals = computeTotals(data);

  // CAS like the mutate path: re-read + version-guard so a concurrent edit can't
  // be silently lost — and snapshot the overwritten state, so that edit is itself
  // recoverable.
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await findByEditHash(editHash, d);
    if (!row) return null;
    const updated = await d
      .update(lists)
      .set({
        // Every meta column, absent ones as null: a restore is a whole-list write, and
        // a column left out of an update keeps the LIVE value — the way body weight is
        // deliberately left standing (it never entered the chain), and the way geometry
        // (the one field an owner cannot retype; it came off a file they may no longer
        // have) must not be.
        ...nulled(meta),
        data,
        ...weightColumns(totals),
        version: row.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(lists.id, row.id), eq(lists.version, row.version)))
      .returning();
    if (updated[0]) {
      // Capture AFTER the CAS succeeds (mirroring the mutate path): the version
      // guard proves the in-hand `row` is exactly the state just overwritten, so
      // the pre-restore state (including any mid-loop concurrent edit) stays
      // recoverable — while failed attempts insert nothing. Capturing per attempt
      // would let a contended retry storm prune the whole recovery window with
      // post-vandalism states, which is the one scenario snapshots exist for.
      await captureSnapshot(d, row, "before restore", { editorUserId: await lookupEditor(opts.editor) });
      return withOwnerOnly(rowToSnapshot(updated[0]), updated[0]);
    }
    // version moved under us — retry against the latest
  }
  throw createError({ statusCode: 409, statusMessage: "Restore contention — retry" });
}

/**
 * The display names these accounts CHOSE, by id: the one read behind every name the
 * site shows for an account (a list's byline, who made a recent change, the owner of a
 * shared gear link).
 *
 * Only a display name the account chose is ever surfaced — never the email, never
 * a fallback derived from it. An account with no display name is absent from the
 * answer and stays anonymous, which is the default and the setting most people will
 * leave alone.
 */
async function chosenNames(db: Db, userIds: readonly number[]): Promise<Map<number, string>> {
  const names = new Map<number, string>();
  const ids = [...new Set(userIds)];
  if (!ids.length) return names;
  const found = await db
    .select({ id: users.id, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, ids));
  for (const u of found) {
    const name = u.displayName?.trim();
    if (name) names.set(u.id, name);
  }
  return names;
}

/** One account's chosen name, or undefined when it set none (chosenNames' rule). */
export async function chosenName(db: Db, userId: number): Promise<string | undefined> {
  return (await chosenNames(db, [userId])).get(userId);
}

/**
 * Resolve a list's maker to the name shown under its title on the read views
 * (chosenNames' rule).
 *
 * Attached at read time rather than denormalized onto the row so that renaming
 * yourself renames you everywhere at once, including on lists made years ago.
 */
async function attachAuthorName(
  db: Db,
  snap: ListSnapshot,
  authorUserId: number | null,
): Promise<ListSnapshot> {
  if (authorUserId == null) return snap;
  const name = await chosenName(db, authorUserId);
  if (name) snap.authorName = name;
  return snap;
}

/** The one live-row lookup behind /s and its social card — same normalization
 *  (the client's own normalizeShareCode, so the advertised case-insensitive
 *  Crockford contract can't drift between the two ends), same liveOnly
 *  predicate, so the card can't outlive (or outread) the page. */
async function liveRowByShareCode(code: string): Promise<{ db: Db; row: ListRow } | null> {
  const c = normalizeShareCode(code);
  if (!c) return null;
  const db = await useDb();
  const rows = await db.select().from(lists).where(liveOnly(lists.shareCode, c)).limit(1);
  return rows[0] ? { db, row: rows[0] } : null;
}

/**
 * The list as a reader gets it: rowToSnapshot, less any row nobody has put anything in
 * (shared/weights' isBlankRow). "Add an item" saves its blank with the next batch, and the
 * row removes itself on blur; leave the page with the cursor still in it and it never
 * does, so the list keeps it and the share link drew it as a bare "—". The editor's own
 * reads keep it (it tidies itself there); every share-code read builds on this one.
 */
function readerSnapshot(row: ListRow): ListSnapshot {
  const snap = rowToSnapshot(row);
  const items = snap.items.filter((i) => !isBlankRow(i, snap.items));
  return items.length === snap.items.length ? snap : { ...snap, items };
}

export async function getByShareCode(code: string): Promise<ListSnapshot | null> {
  const hit = await liveRowByShareCode(code);
  if (!hit) return null;
  return hydrateForRead(hit.db, readerSnapshot(hit.row), hit.row.authorUserId);
}

/**
 * The same lookup for the social-card image (/og/s), WITHOUT the read-view
 * hydration. The card draws only the title, the owner's unit and the weight
 * rollup — hydrateForRead's current catalog names, the trail favicon (a data:
 * URL of up to ~87 KB) and the author byline are all payload it never renders,
 * and none of them can move a total.
 */
export async function getCardByShareCode(code: string): Promise<ListSnapshot | null> {
  const hit = await liveRowByShareCode(code);
  return hit ? readerSnapshot(hit.row) : null;
}

/**
 * The same lookup for the Markdown twin (/s/{code}.md), hydrated only as far as the
 * text reads. listToMarkdown prints each item's CURRENT catalog name, so it needs the
 * trickle-down; it prints neither the trail favicon (a data: URL of up to ~87 KB) nor
 * the author byline, so it doesn't pay for those two reads. Sits between
 * getByShareCode (everything the page shows) and getCardByShareCode (the bare row).
 */
export async function getTextByShareCode(code: string): Promise<ListSnapshot | null> {
  const hit = await liveRowByShareCode(code);
  return hit ? hydrateCatalogNames(hit.db, readerSnapshot(hit.row)) : null;
}

/**
 * Attach the fields the OWNER may see and a viewer may not.
 *
 * rowToSnapshot omits each item's packed tick and price, so every read path starts
 * without them and has to ask. That is the wrong way
 * round from how it reads — but it is the only shape that fails CLOSED: every share-code
 * read (the /s page, its card, its Markdown, the connector's get_list) builds on
 * rowToSnapshot, and any read path added later will too. Opt-in means forgetting leaks
 * nothing; opt-out means forgetting publishes what somebody paid.
 *
 * This wrapper existed once before, for body weight, and three owner paths forgot to call
 * it — which is why tests/sharePrivacy.test.ts asserts BOTH halves: that a viewer never
 * gets these, and that every owner path does.
 */
function withOwnerOnly(snap: ListSnapshot, row: Pick<ListRow, "data">): ListSnapshot {
  // The packed ticks and the prices back onto the items, MATCHED BY ID rather than by
  // replacing the array. That distinction is the whole of this comment: the owner path
  // is `withOwnerOnly(await hydrateForRead(db, rowToSnapshot(row)), row)`, so by the time
  // this runs the items have already had their catalog names trickled down
  // (hydrateCatalogNames). Assigning `row.data.items` over the top would restore the tick
  // and silently undo that refresh — every renamed catalogue product reverting to the
  // name baked in when it was added, on the owner's view only.
  const stored = new Map((((row.data ?? {}) as ListData).items ?? []).map((i) => [i.id, i]));
  snap.items = snap.items.map((i) => {
    const own = stored.get(i.id);
    if (!own) return i;
    const { packed, priceCents, currency } = own;
    return {
      ...i,
      ...(packed == null ? {} : { packed }),
      ...(priceCents == null ? {} : { priceCents }),
      ...(currency == null ? {} : { currency }),
    };
  });
  return snap;
}

// Hash-first like findByEditHash, and for the same reason: the edit endpoints now
// take EITHER the bearer token or a session + claimed share code (see editAuth),
// and both arrive here as the hash. Nothing here takes a raw token any more: the
// suites, which are what genuinely hold one, hash it at the call site
// (tests/helpers/db.ts byToken) rather than this module carrying wrappers that
// imply a server caller that doesn't exist.
export async function getByEditHash(editHash: string): Promise<ListSnapshot | null> {
  const db = await useDb();
  const row = await findByEditHash(editHash, db);
  return row ? withOwnerOnly(await hydrateForRead(db, rowToSnapshot(row)), row) : null;
}

/**
 * THE VALIDATED META, as one object a write spreads — createList's insert and a
 * snapshot restore's update, the two paths that take a whole list's meta from outside
 * the reducer (the create route hands the body's LIST_META_KEYS through untouched, and
 * a snapshot is old, externally recoverable JSONB). EVERY meta field is validated here
 * and only here, typeof included.
 *
 * `satisfies Record<ListMetaKey, unknown>` is the load-bearing part: it fails to
 * compile unless every LIST_META_KEYS entry appears here. Without it a field added to
 * ListMeta would type-check the whole way in and then be dropped at the write, which
 * is the trip-dates bug relocated one hop — and on a restore it is worse than dropped:
 * an update that omits a column leaves the LIVE value standing, so the field would
 * read as restored while holding whatever was there before.
 *
 * An absent field is `undefined`, which an insert takes as the column default; a
 * restore must write `null` instead, or the omission above is exactly what happens —
 * see `nulled`.
 */
function normalizeListMeta(raw: Partial<Record<ListMetaKey, unknown>> = {}) {
  return {
    // Tidied as setMeta tidies it, and blank when there is none, which is a state the
    // reducer stores (the editor shows its ghosted placeholder). The name a brand-new
    // list starts with is createList's to give: a restore that gave it too handed a
    // list back under the words "Untitled list", a title it never had.
    title: tidyText((typeof raw.title === "string" ? raw.title : "").slice(0, MAX_TITLE_LEN)),
    // tidyProse, matching the setMeta case — apostrophes and invisibles yes, line
    // breaks kept, because this is the one text field that can hold paragraphs
    description: typeof raw.description === "string" && raw.description
      ? tidyProse(raw.description.slice(0, MAX_DESCRIPTION_LEN)) || undefined
      : undefined,
    // anything but a real unit is grams
    displayUnit: unitOf(raw.displayUnit) ?? "g",
    // re-validated, not just clamped — a create can carry an imported JSON backup's URL,
    // and safeUrl is what keeps a javascript: value out of the :href a stranger clicks
    trailUrl: normalizeTrailUrl(raw.trailUrl) ?? undefined,
    // The label, distance, unit, profile, climb, descent and dates, each by the rule the
    // setMeta op applies (the reducer's one table), so a date set on a draft means the
    // same thing after the draft is saved as it did before. Every one of the eight keys
    // comes back, undefined when unusable, which is what lets `nulled` clear its column.
    ...normalizeMetaFields(raw),
    routeGeometry: normalizeRouteGeometry(raw.routeGeometry),
  } satisfies Record<ListMetaKey, unknown>;
}

/**
 * Whether a whole list named a route that normalizeListMeta refused, in which case its
 * pins go with it, on a create and on a restore alike. A pin is a distance along the
 * route it was placed on, and setMeta empties them when a route is cleared for the same
 * reason: none is left measuring along a line the list no longer has. A list that named
 * no route keeps the pins it has (addWaypoint asks for none), and so does one whose
 * route passed: the canonical encoding stored for it is the same line.
 */
const routeRefused = (raw: { routeGeometry?: unknown } | undefined, meta: { routeGeometry?: string }) =>
  raw?.routeGeometry != null && meta.routeGeometry == null;

/** The same meta with every absent field as an explicit `null`, for an UPDATE. */
type Nulled<T> = { [K in keyof T]: undefined extends T[K] ? Exclude<T[K], undefined> | null : T[K] };
/** Every meta column off the state, PRESENT OR NOT. The reducer clears a field by
 *  deleting its key (setOrClear), so pickListMeta — which copies only the keys it
 *  finds — would hand the write nothing for a cleared field and the column would keep
 *  its old value. Walked off LIST_META_KEYS, so a new field reaches the write on its own. */
function allMeta(state: ListState): Pick<ListState, ListMetaKey> {
  return Object.fromEntries(LIST_META_KEYS.map((k) => [k, state[k]])) as Pick<ListState, ListMetaKey>;
}

function nulled<T extends object>(meta: T): Nulled<T> {
  return Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, v ?? null])) as Nulled<T>;
}

/**
 * Every live list this account has claimed, as the OWNER sees it: route, pins and
 * packing ticks included, catalog names trickled down. The account's own takeout
 * (server/api/account/export), and the one read path that answers a session rather
 * than an edit token yet still hands back the owner-only fields, because a claim IS
 * ownership (see claimRepo). Newest first, capped where the claim read is capped.
 */
export async function exportClaimedLists(db: Db, userId: number): Promise<ListSnapshot[]> {
  const rows = await db
    .select({ row: lists })
    .from(listClaims)
    .innerJoin(lists, eq(lists.id, listClaims.listId))
    .where(claimedLiveBy(userId))
    // the same order the claim read takes, id tiebreak and all, so the two cap alike
    .orderBy(desc(lists.updatedAt), desc(lists.id))
    .limit(CLAIMED_LIST_CAP);
  // catalog names only, not hydrateForRead: a backup carries no favicon. One catalog
  // read for every list together, rather than one per list.
  const snaps = rows.map(({ row }) => withOwnerOnly(rowToSnapshot(row), row));
  const byId = await liveCatalogRows(db, snaps.flatMap((s) => catalogIdsOf(s.items)));
  return snaps.map((s) => applyCatalogNames(s, byId));
}

export async function versionByEditHash(editHash: string): Promise<number | null> {
  const db = await useDb();
  const rows = await db
    .select({ version: lists.version })
    .from(lists)
    .where(liveOnly(lists.editTokenHash, editHash))
    .limit(1);
  return rows[0]?.version ?? null;
}

export async function createList(
  init?: Partial<ListMeta> & {
    data?: ListData;
    /** The signed-in maker, when there is one — stamped ONCE at creation, for the
     *  byline on the read views. Absent for the (still entirely normal) no-account
     *  case, and never re-pointed later: an edit link is shared, so "who else holds
     *  this" is a different question from "who wrote it". */
    authorUserId?: number;
  },
): Promise<{ editToken: string; snapshot: ListSnapshot }> {
  const db = await useDb();
  const editToken = randomEditToken();
  const editTokenHash = sha256Hex(editToken);
  // `|| `, not `??`: an unnamed draft now arrives with an EMPTY title (the editor shows
  // its ghosted placeholder instead of a literal), and a blank name would otherwise
  // produce a bare "-a1b2c3" slug and an empty row in "Your lists".
  // tidyText, not trim: a draft's title reaches storage HERE rather than through a
  // setMeta op, so without the same pass a list named on the draft would keep the
  // straight apostrophe (and the stray spaces) that the identical rename after saving
  // would have tidied. The `||` fallback still reads the tidied value, so a
  // whitespace-only title is "Untitled list" and not a bare "-a1b2c3" slug.
  const tidied = normalizeListMeta(init);
  const meta = { ...tidied, title: tidied.title || "Untitled list" };
  const { title, trailUrl } = meta;
  const data = normalizeListData(init?.data);
  if (routeRefused(init, meta)) data.waypoints = (data.waypoints ?? []).filter((w) => w.routeId);
  const totals = computeTotals(data);

  // Retry on slug/share_code unique collision (regenerated each attempt).
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const inserted = await db
        .insert(lists)
        .values({
          publicSlug: randomSlug(title),
          editTokenHash,
          shareCode: randomShareCode(),
          ...meta,
          data,
          ...weightColumns(totals),
          authorUserId: init?.authorUserId ?? null,
          version: 1,
        })
        .returning();
      // same warm as the mutate path — a list created WITH a trail link (a saved draft,
      // or a JSON-backup import) must get its mark too, not wait for the nightly sweep
      warmFavicon(db, trailUrl);
      // owner path — the creator gets their own route back, or a draft that had one
      // loses it the moment it is first saved
      return { editToken, snapshot: withOwnerOnly(rowToSnapshot(inserted[0]!), inserted[0]!) };
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
  throw createError({ statusCode: 500, statusMessage: "Could not allocate list code" });
}

/**
 * Owner-initiated delete: soft-delete the list this edit token holds. Reuses the
 * reaper's `deletedAt` model, so the list drops out of every capability lookup
 * (edit and share both go through `liveOnly`) the instant this runs, and
 * the nightly purge reclaims its storage + snapshots after the same grace window
 * (so a mistaken delete is admin-recoverable for `LIST_PURGE_GRACE_DAYS`). Returns
 * false if the token resolves to nothing (already deleted / never existed) → 404.
 */
export async function softDeleteByEditHash(editHash: string, db?: Db): Promise<boolean> {
  const d = db ?? (await useDb());
  const now = new Date();
  const gone = await d
    .update(lists)
    .set({ deletedAt: now, updatedAt: now })
    .where(liveOnly(lists.editTokenHash, editHash))
    .returning({ id: lists.id });
  return gone.length > 0;
}

/**
 * A batch in words, for its recovery point: the summary, or the plain "edit" when it
 * has nothing to say, or can't be worked out at all. It never throws. The summary is
 * read off ops a client sent, AFTER the write they caused has landed, and the reducer
 * passes over a malformed op that the summary may still try to read: a throw here
 * would answer a saved batch with an error, and the editor would send it again.
 */
function describeChange(ops: readonly Op[], before: Parameters<typeof summarizeOps>[1]): string {
  try {
    return summarizeOps(ops, before).slice(0, MAX_SUMMARY_LEN) || "edit";
  } catch {
    return "edit";
  }
}

/**
 * Apply a batch of ops via compare-and-set on version. Ops MERGE: if another
 * editor bumped the version between read and write, we re-read and re-apply onto
 * the latest state (so independent edits both land). Returns the authoritative
 * snapshot, or null if the list doesn't exist (→ 404).
 */
export async function applyOpsByEditHash(
  editHash: string,
  sent: StampedOp[],
  db?: Db,
  /** who is making the edit: an assistant (see EditActor), and the signed-in account
   *  behind it when there is one (see EditorLookup) */
  opts: { actor?: EditActor; editor?: EditorLookup } = {},
): Promise<ListSnapshot | null> {
  const d = db ?? (await useDb());
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await findByEditHash(editHash, d);
    if (!row) return null;

    const state = rowToState(row);
    // Ops the editor sent before and never heard back about are skipped, against what
    // this row has applied (shared/opStamp.ts), and read again on a retry, since the
    // row that wins a race may have applied them.
    const { fresh: ops, applied } = freshOps(sent, row.appliedThrough);
    if (!ops.length) {
      // every op a copy of one already applied: nothing to write, the list as it stands
      const catalogRows = await liveCatalogRows(d, catalogIdsOf(state.items));
      return withOwnerOnly(applyCatalogNames(rowToSnapshot(row), catalogRows), row);
    }
    // The list AS IT STANDS, kept before applyOps mutates it — this is what lets the
    // change summary below name things. An op is only `{ id }`, so a removal has
    // nothing to name itself with once applied; here the row is still present.
    //
    // The ROWS are copied, not just the arrays. applyOps updates in place
    // (`Object.assign(it, patch)`), so an array of the same references would have
    // reported the post-edit name as the pre-edit one — every rename would compare
    // equal to itself and be dismissed as a cosmetic tidy-up, and the summary would
    // come out empty. One level is enough: nothing nested is read here.
    const before = {
      items: state.items.map((i) => ({ ...i })),
      folders: state.folders.map((f) => ({ ...f })),
      days: (state.days ?? []).map((d) => ({ ...d })),
      people: (state.people ?? []).map((p) => ({ ...p })),
    };
    applyOps(state, ops);
    // EVERY entity the reducer holds, or the autosave quietly deletes the ones missed
    // here — this object IS what gets written to the row, so a key left off is a key
    // erased on the next keystroke batch. `waypoints` was exactly that: the reducer
    // placed the pin, this line dropped it, and the echo came back without it, so a
    // waypoint survived until the first save and then vanished. stateData is that
    // list of entities, the same one a full snapshot stores.
    const data = stateData(state);
    const totals = computeTotals(data);


    // Throttle off the in-hand row (no extra query). Stamping lastSnapshotAt in
    // the SAME CAS update serializes the decision by the version guard, so two
    // concurrent writers can't both snapshot (the loser retries + sees it set).
    const lastSnap = row.lastSnapshotAt ? new Date(row.lastSnapshotAt).getTime() : 0;
    // An assistant's edit is recorded whatever the throttle says, once per burst (see
    // recentPointBy); everyone else's, once per window.
    const doSnapshot =
      Date.now() - lastSnap >= SNAPSHOT_THROTTLE_MS ||
      (opts.actor !== undefined && !(await recentPointBy(d, row.id, opts.actor)));

    // every meta column, null for absent — the same LIST_META_KEYS walk create and
    // restore make, so a field added to the list reaches the mutate write on its own
    // (this was thirteen hand-written `x: state.x ?? null` lines). allMeta, NOT
    // pickListMeta: the reducer CLEARS a field by deleting its key, and a clear has
    // to land as null — a present-keys-only copy would leave the old value standing.
    //
    // Except the route's geometry when this batch left it as it was. It is the one meta
    // column that can be large (a recorded track runs to tens of kilobytes), and every
    // autosave sent it to the database again unchanged, which also had Postgres store a
    // fresh copy of it each time. Leaving an unchanged column out of the SET is safe under
    // the version check below: the update lands only on the version this row was read at,
    // and nothing writes the geometry without moving the version, so the column still
    // holds exactly `row.routeGeometry`. A batch that sets, changes or clears the route
    // still writes it, clear included (null against a stored track is a change).
    const { routeGeometry: geometry, ...meta } = nulled(allMeta(state));
    const routeGeometry = geometry ?? null; // nulled made it null when absent; the type can't tell
    const geometryChanged = routeGeometry !== (row.routeGeometry ?? null);

    // The catalog rows the echo below is hydrated from are read BESIDE the write, not
    // after it: the ids are known from the state already, and this is the autosave,
    // a round trip saved on every keystroke batch. A lost CAS wastes one cheap read.
    const [updated, catalogRows] = await Promise.all([d
      .update(lists)
      .set({
        ...meta,
        ...(geometryChanged ? { routeGeometry } : {}),
        data,
        ...weightColumns(totals),
        version: row.version + 1,
        updatedAt: new Date(),
        ...(doSnapshot ? { lastSnapshotAt: new Date() } : {}),
        ...(applied !== row.appliedThrough ? { appliedThrough: applied } : {}),
      })
      .where(and(eq(lists.id, row.id), eq(lists.version, row.version)))
      .returning(SNAPSHOT_COLUMNS), liveCatalogRows(d, catalogIdsOf(state.items))]);

    if (updated[0]) {
      // The row as written, for the echo. The geometry isn't read back: whether this
      // batch wrote it or left it alone, the column now holds `routeGeometry` (above).
      const written = { ...updated[0], routeGeometry };
      // pre-edit recovery point (best-effort; only ~once per throttle window)
      // `reason` carries the SUMMARY, not the constant "edit". The panel that reads
      // these listed five identical "Edited"s, because a recovery point stores no
      // description of the change — but the ops that caused it are right here, and
      // they are an exact one. Derived once on write; free to read back.
      //
      // Its reads (who is editing, then the chain's anchor) stay AFTER the write, once
      // per throttle window, though neither depends on it. Started beside the write, the
      // anchor read could see the same anchor as a restore whose capture is still in
      // flight on another device, and both would demote it, the second against the wrong
      // state, so that recovery point would later restore the wrong list. Two round trips
      // every ten minutes aren't worth widening that.
      if (doSnapshot)
        await captureSnapshot(d, row, describeChange(ops, before), {
          actor: opts.actor ?? null,
          editorUserId: await lookupEditor(opts.editor),
        });
      // community intake: stage typed (non-catalog) items touched by this batch so
      // the catalog can grow from real use. Best-effort — never break/slow a save.
      // "Touched" is any patch to what the candidate records: the name, but also the
      // brand, the size or version, the weight and the class. A row is named first
      // and weighed a moment later, in a later batch; staging on the name alone
      // recorded most typed rows weightless, and a candidate needs two weights to
      // become anything (candidates.ts). The upsert keeps the last observation, so
      // re-staging on each of these is what lets the weight catch up.
      try {
        const touched = new Set<string>();
        const STAGED_KEYS = ["name", "brand", "variant", "commonName", "unitWeightMg", "classification"] as const;
        for (const op of ops) {
          // applyOps ignores a malformed entry by design; a raw op.t would throw on a null
          if (!isOpObject(op)) continue;
          if (op.t === "addItem") touched.add(op.item.id);
          else if (op.t === "updateItem" && op.patch && STAGED_KEYS.some((k) => op.patch![k] !== undefined)) touched.add(op.id);
        }
        const typed: CandidateObservation[] = [];
        for (const it of state.items) {
          if (!touched.has(it.id) || it.catalogItemId != null || !it.name?.trim()) continue;
          typed.push({ brand: it.brand, name: it.name, variant: it.variant, commonName: it.commonName, weightMg: it.unitWeightMg, classification: it.classification });
        }
        if (typed.length) await stageCandidates(d, row.id, typed);
      } catch { /* intake must never break a list save */ }
      // Warm the trail site's favicon the first time we see its host, so the link
      // carries its mark straight away rather than waiting for the nightly sweep.
      // Only when the URL actually CHANGED in this batch — otherwise every item edit
      // on a list with a trail link would re-enter this (it early-outs on a cached
      // host, but that's still a query per save for no reason).
      // Deliberately not awaited: a slow third-party favicon must never hold up the
      // mutate response, and warmFavicon swallows its own failures.
      if (state.trailUrl !== row.trailUrl) warmFavicon(d, state.trailUrl);
      // catalog names only — see hydrateForRead on why the favicon stays off the write path
      // withOwnerOnly is NOT optional here. This is the autosave echo and the client
      // adopts it wholesale: without it every save hands the editor back a list with no
      // route, wiping the geometry out of the live state between keystrokes.
      return withOwnerOnly(applyCatalogNames(rowToSnapshot(written), catalogRows), written);
    }
    // version moved under us — retry against the latest
  }
  // extreme contention: refuse rather than silently drop the caller's ops.
  // The client's flush() catch re-queues and retries (no ops lost).
  throw createError({ statusCode: 409, statusMessage: "Save contention — retry" });
}

// ---- maintenance: reap near-empty abandoned lists -------------------------
// A list with 0 or 1 items and no trip isn't a real list — the editor won't even
// create a server row until a list has real content (hasRealContent in
// shared/localList), so these are fully-emptied drafts, a link asked for and never
// used, or direct-API junk. Left alone they only accrete, padding the table and
// burning slug/share-code space. A nightly cron soft-deletes the stale ones.
//
// The CONTENT test is item count (<= 1) and the trip (TRIP_IN_SQL): a real list (2+
// items, or a trip with any number) is NEVER eligible, however old — staleness is NOT
// grounds to delete a real list (a finished list can sit untouched forever and must
// survive). Staleness (updated_at) is only a debounce so we don't reap a near-empty
// list that's being actively built right now. Soft-delete (deleted_at, mirroring the
// rest of the schema) drops the row from every live query, frees the
// slug/share_code/edit_token (the unique indexes are WHERE deleted_at IS NULL), and
// stays reversible. The window is LIST_REAP_STALE_DAYS.

/** A trail of a trip of several, as a JSON path over a list's `data`. */
const ROUTE_HELD = "lax $.routes[*]";

/**
 * A day someone put something on, as a JSON path over a list's `data`: holdsTrip's
 * dayHoldsSomething (shared/localList). It asks whether each field is THERE, where the
 * JS asks whether it's filled, and for every day the reducer stores the two are the
 * same question, because normalizeDay keeps no blank text, no zero figure, no empty
 * rows and no `rest: false`. On anything else the path only ever keeps a list the JS
 * would let go, never the other way round. Lax, so a `days` that isn't an array, or
 * isn't there, is no day rather than an error that stops the sweep.
 */
const DAY_PUT_ON =
  "lax $.days[*] ? (exists(@.distanceM) || exists(@.ascentM) || exists(@.descentM) || exists(@.label) || exists(@.title) || exists(@.note) || exists(@.entries[*]) || exists(@.rest) || exists(@.night))";

/**
 * holdsTrip (shared/localList) in SQL: a trail (its link and title, a typed distance, a
 * route and its profile, a trail of a trip of several), the trip's dates, or a day
 * someone put something on. The reap keeps a list that holds one, however few items it
 * has: a trip planned before any gear is a list being made, not a list left behind.
 * tests/reapLists.test.ts runs both over the same lists.
 */
const TRIP_IN_SQL = sql`(
  coalesce(${lists.trailUrl}, '') <> ''
  OR coalesce(${lists.trailLabel}, '') <> ''
  OR coalesce(${lists.trailDistanceM}, 0) > 0
  OR coalesce(${lists.trailProfile}, '') <> ''
  OR coalesce(${lists.routeGeometry}, '') <> ''
  OR coalesce(${lists.startDate}, '') <> ''
  OR coalesce(${lists.endDate}, '') <> ''
  OR jsonb_path_exists(${lists.data}, ${ROUTE_HELD}::jsonpath)
  OR jsonb_path_exists(${lists.data}, ${DAY_PUT_ON}::jsonpath)
)`;

/**
 * Soft-delete near-empty abandoned lists (<= 1 item, no trip, untouched for
 * `staleDays`). Real lists (2+ items, or a trip) are never eligible, however stale.
 * Batched (`limit`) so one run can never issue an unbounded delete — a backlog just
 * drains over successive nights. Returns how many were reaped.
 */
export async function reapAbandonedLists(
  d: Db,
  opts?: { staleDays?: number; limit?: number },
): Promise<{ reaped: number }> {
  const { cutoff, limit } = sweepWindow(opts?.staleDays, LIST_REAP_STALE_DAYS, opts?.limit);

  // One statement: a bounded subquery picks the eligible ids and the UPDATE
  // soft-deletes them, counted via RETURNING. The jsonb_array_length guard is
  // belt-and-suspenders: reap only rows whose ACTUAL item array holds <= 1 item, so
  // a drifted item_count rollup can't cause a real (2+ item) list to be reaped. The
  // trip test reads columns and `data` the reap index doesn't hold, so like the
  // length guard it's a recheck on the rows the index has already narrowed to; a
  // trip-only list sits in that index for good and is rechecked each night, a cheap
  // read per list.
  const eligible = d
    .select({ id: lists.id })
    .from(lists)
    .where(
      and(
        isLive(),
        lte(lists.itemCount, 1),
        sql`jsonb_array_length(coalesce(${lists.data} -> 'items', '[]'::jsonb)) <= 1`,
        sql`NOT ${TRIP_IN_SQL}`,
        lt(lists.updatedAt, cutoff),
      ),
    )
    .limit(limit);
  const now = new Date();
  const reaped = await d
    .update(lists)
    .set({ deletedAt: now, updatedAt: now })
    .where(inArray(lists.id, eligible))
    .returning({ id: lists.id });
  return { reaped: reaped.length };
}

// Second stage: HARD-delete rows that have sat soft-deleted past the grace window,
// so the storage is actually reclaimed (soft-delete alone only hides the row). The
// grace period (LIST_PURGE_GRACE_DAYS) is the reversible window — long enough that a
// mistaken reap can be spotted and restored before it's gone for good. Applies to
// ANY soft-deleted list, not just reaped ones (a general purge keyed on deleted_at
// age). Cascades to each list's snapshots, which hold full-copy payloads and are
// the real storage weight; an empty reaped list rarely has any, but other
// soft-deleted lists can.

/**
 * Permanently delete lists soft-deleted more than `graceDays` ago (+ their
 * snapshots and the claims accounts held on them). Batched (`limit`) like the reaper so one run can't issue an unbounded
 * delete. Returns how many list rows were purged.
 */
export async function purgeDeletedLists(
  d: Db,
  opts?: { graceDays?: number; limit?: number },
): Promise<{ purged: number }> {
  const { cutoff, limit } = sweepWindow(opts?.graceDays, LIST_PURGE_GRACE_DAYS, opts?.limit);

  const doomed = await d
    .select({ id: lists.id })
    .from(lists)
    .where(and(isNotNull(lists.deletedAt), lt(lists.deletedAt, cutoff)))
    .limit(limit);
  if (!doomed.length) return { purged: 0 };
  const ids = doomed.map((r) => r.id);

  // drop what hangs off the lists first (no DB-level FK, so this is manual), then the rows
  await d.delete(listSnapshots).where(inArray(listSnapshots.listId, ids));
  // The claims accounts held on them too. Every read of a claim joins a live list, so
  // one left behind is never seen again and nothing could ever remove it: it would
  // sit in the table for good, one per account per purged list. So the lists go last:
  // if this fails they are still there for the next run to start from.
  await d.delete(listClaims).where(inArray(listClaims.listId, ids));
  await d.delete(lists).where(inArray(lists.id, ids));
  return { purged: ids.length };
}

/**
 * Revoke the current edit token and issue a new one.
 *
 * ROTATION IS A REVOCATION, so it also drops the account claims on this list.
 * Without that, anyone who had claimed the list would keep full write access
 * through their session after the owner rotated to cut off a leaked link — the one
 * mechanism the product has for taking access back would silently not work against
 * exactly the people it exists to stop. See server/utils/claimRepo.ts for what a
 * claim is: a saved capability, which is why revoking the capability must revoke it.
 *
 * This is also what makes it safe to OFFER claiming at all. Opening an edit link
 * on a new device is indistinguishable, server-side, from being sent someone
 * else's — so claiming has to be a question the human answers, and a wrong answer
 * has to be undoable by the owner. This is that undo.
 *
 * Two claims survive, and only two:
 *  • `keepUserId` — whoever is doing the rotating. They're already being handed the
 *    new token, so dropping their claim would only lock them out of their own action.
 *  • the list's `author_user_id` — the person who made it. Otherwise a holder of a
 *    shared link could rotate and strip the creator's access, which is the reverse
 *    of what this endpoint is for.
 */
export async function rotateEditHash(
  editHash: string,
  keepUserId?: number,
  db?: Db,
): Promise<string | null> {
  const next = randomEditToken();
  const nextHash = sha256Hex(next);
  // The new hash and the dropped claims are ONE transaction. As two requests, a
  // failed delete answered 500 after the new hash had committed: the new token was
  // never handed out and the old one no longer opened the list, so an owner without
  // an account (the token is their only credential) lost it for good.
  //
  // Both are built before either runs, so the delete can't be handed the row the
  // update returns. It finds the list by the NEW hash instead, which only the row
  // this update wrote can carry; when the update matched nothing, nothing carries it
  // and the delete deletes nothing.
  const [updated] = await atomically(db ?? (await useDb()), (d) => {
    const rotated = d.select({ id: lists.id }).from(lists).where(eq(lists.editTokenHash, nextHash));
    // the byline, spared the same way; a null one is left out, or the NOT IN below
    // would meet a null and match nothing at all
    const author = d
      .select({ id: lists.authorUserId })
      .from(lists)
      .where(and(eq(lists.editTokenHash, nextHash), isNotNull(lists.authorUserId)));
    return [
      // keyed on the OLD token (not find-by-token then update-by-id): when two rotates
      // race — owner vs leaked-token holder, or the owner's own two tabs — the loser's
      // WHERE matches nothing and it 404s, instead of a 200 carrying a token that was
      // already overwritten (a silent, permanent lockout: the token is the only
      // credential). `liveOnly` keeps the active/not-deleted gate.
      d
        .update(lists)
        .set({ editTokenHash: nextHash, updatedAt: new Date() })
        .where(liveOnly(lists.editTokenHash, editHash))
        .returning({ id: lists.id }),
      d
        .delete(listClaims)
        .where(
          and(
            inArray(listClaims.listId, rotated),
            notInArray(listClaims.userId, author),
            typeof keepUserId === "number" ? ne(listClaims.userId, keepUserId) : undefined,
          ),
        ),
    ];
  });
  return updated[0] ? next : null;
}
