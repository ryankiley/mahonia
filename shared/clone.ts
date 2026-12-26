import { uid } from "./id";
import type { Folder, Item, ListSnapshot, Person, Route, TripDay, Waypoint } from "./types";

/** Rows under fresh ids, and the old id → new id map for whatever points at them: where two
 *  rows share an id, the first of them. */
function remint<T extends { id: string }>(rows: readonly T[] = []): [T[], Map<string, string>] {
  const ids = new Map<string, string>();
  const copies = rows.map((r) => {
    const id = uid();
    if (!ids.has(r.id)) ids.set(r.id, id);
    return { ...r, id };
  });
  return [copies, ids];
}

/**
 * The payload for an independent copy of a list: fresh ids everywhere (so the
 * copy shares nothing with the source), folder→item, parent→child and
 * person→item links remapped, and packed state reset (a copy is a list to pack,
 * not a record of what was packed). Shared by the editor's "Duplicate this
 * list" and the read views' "Duplicate this list" so the two can't drift.
 */
export function cloneListData(
  src: Pick<ListSnapshot, "folders" | "items" | "days" | "waypoints" | "people" | "routes">,
): { folders: Folder[]; items: Item[]; days: TripDay[]; waypoints: Waypoint[]; people: Person[]; routes: Route[] } {
  const [folders, folderIds] = remint(src.folders);
  // People come along WITH their assignments — the crew is part of the plan being
  // copied (the next trip with the same people is exactly why you duplicate),
  // where `packed` below is a record of one packing and resets. Remapped like
  // folders because items point at them; a dangling assignee degrades to
  // unassigned, the same shape as a dangling folderId.
  const [people, personIds] = remint(src.people);
  // Every id first (mirrors jsonToListImport) so a child can re-point its parentId even
  // when the parent appears later in the array; a dangling parent degrades to
  // top-level, not a broken link that would render nowhere yet count in totals.
  // jsonToListImport's FURTHER healing (the self-parent guard) is
  // deliberately absent here: an import is untrusted text, while a clone's source
  // is an in-app snapshot whose invariants the reducer and the server's
  // normalizeListData already enforce — there is nothing to heal.
  const [copies, itemIds] = remint(src.items);
  const items = copies.map((i) => ({
    ...i,
    folderId: (i.folderId && folderIds.get(i.folderId)) || null,
    parentId: (i.parentId && itemIds.get(i.parentId)) || null,
    personId: (i.personId && personIds.get(i.personId)) || undefined,
    packed: false,
  }));
  // Days come along — the itinerary is part of the plan you're copying, not a record of
  // what happened, so unlike `packed` there is nothing here to reset. Fresh ids all the
  // same: the copy must share nothing with its source. Nothing references a day, so
  // there is no map to keep.
  // A trip's trails (ListData.routes) are pointed at by its walks and its pins, so theirs
  // is the one map the plan keeps: a reference with nowhere to go loses its trail, as a
  // dangling assignee loses its person.
  const [routes, routeIds] = remint(src.routes);
  const onRoute = <T extends { routeId?: string }>(x: T): T => {
    if (!x.routeId) return x;
    const { routeId, ...rest } = x;
    const to = routeIds.get(routeId);
    return (to ? { ...rest, routeId: to } : rest) as T;
  };
  const days = (src.days ?? []).map((d) => ({ ...d, id: uid(), ...(d.entries ? { entries: d.entries.map(onRoute) } : {}) }));
  // Waypoints likewise, and for the same reason: they belong to the plan. Fresh ids, the
  // route's two ends included, and no map — nothing references a waypoint either.
  //
  // The route geometry they are measured along is meta, so it is not this function's to
  // copy: the caller sends it beside this payload (pickListMeta), and the copy's pins
  // land on the same route their distances were measured along.
  const waypoints = (src.waypoints ?? [])
    .filter((w) => !w.routeId || routeIds.has(w.routeId))
    .map((w) => onRoute({ ...w, id: uid() }));
  return { folders, items, days, waypoints, people, routes };
}
