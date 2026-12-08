import { beforeEach, describe, expect, it, vi } from "vitest";
import { LISTS_DDL, SNAPSHOTS_DDL } from "../server/utils/db";
import { applyOpsByEditHash, createList, getByEditHash, getByShareCode, listSnapshotsByEditHash, restoreSnapshotByEditHash } from "../server/utils/listRepo";
import { summarizeOps } from "../shared/changeSummary";
import { cloneListData } from "../shared/clone";
import { jsonToListImport, listToJson } from "../shared/exporters/json";
import { applyOps, MAX_HIKES_A_DAY, MAX_ROUTES, type Op } from "../shared/ops";
import { encodePolyline } from "../shared/polyline";
import { applyListDiff, diffListState, fullSnapToState, stateToFullSnap } from "../shared/snapshotDiff";
import type { DayEntry, ListData, ListState, Route, TripDay, Waypoint } from "../shared/types";
import { byToken, createTestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";

vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

// A TRIP OF SEVERAL TRAILS (ListData.routes): a national-park trip's Angels Landing and
// Navajo Loop, each read off its own map file, walked by the hikes that name it
// (DayEntry.routeId) and pinned along by the waypoints that do (Waypoint.routeId).
//
// The routes are the sixth entity list, and the references to them are the kind of thing
// that survives some boundaries and not others without an error anywhere: so, as
// tests/waypointRoundTrip.test.ts does for pins, this walks them through every one.

const ZION = encodePolyline([
  { lat: 37.259, lon: -112.951 },
  { lat: 37.262, lon: -112.948 },
  { lat: 37.269, lon: -112.947 },
]);
const BRYCE = encodePolyline([
  { lat: 37.623, lon: -112.167 },
  { lat: 37.621, lon: -112.163 },
  { lat: 37.624, lon: -112.161 },
]);

const ANGELS: Route = { id: "r-angels", name: "Angels Landing", geometry: ZION, distanceM: 8_700, ascentM: 450 };
const NAVAJO: Route = { id: "r-navajo", name: "Navajo Loop", geometry: BRYCE, distanceM: 2_200, ascentM: 160 };

const walk = (id: string, over: Partial<DayEntry> = {}): DayEntry => ({ id, label: "Hike", kind: "walk", ...over });

const state = (over: Partial<ListState> = {}): ListState => ({
  title: "Utah parks",
  displayUnit: "g",
  folders: [],
  items: [],
  version: 0,
  ...over,
});

/** a park trip as its ops build it: two trails, a hike on each, a pin on one */
const parkTrip = () =>
  applyOps(state(), [
    { t: "addRoute", route: ANGELS },
    { t: "addRoute", route: NAVAJO },
    { t: "addDay", day: { id: "d1", sortOrder: 0, entries: [walk("h1", { label: "Angels Landing", routeId: ANGELS.id })] } },
    { t: "addDay", day: { id: "d2", sortOrder: 1, entries: [walk("h2", { label: "Navajo Loop", routeId: NAVAJO.id })] } },
    { t: "addWaypoint", waypoint: { id: "w1", kind: "landmark", alongM: 3_000, routeId: ANGELS.id, label: "Scout Lookout" } },
  ]);

const routeIdsOf = (days: TripDay[] | undefined) => (days ?? []).flatMap((d) => (d.entries ?? []).map((e) => e.routeId));

describe("the reducer keeps a trip's trails", () => {
  it("adds one through the gate the list's own route takes, and refuses what isn't one", () => {
    const s = applyOps(state(), [
      { t: "addRoute", route: { ...ANGELS, name: "  Angels   Landing ", profile: "1300,1500,1760" } },
      { t: "addRoute", route: { id: "no-line", geometry: "", distanceM: 4_000 } },
      { t: "addRoute", route: { id: "no-length", geometry: BRYCE, distanceM: 0 } },
      { t: "addRoute", route: { ...NAVAJO, id: ANGELS.id } },
    ]);
    expect(s.routes).toEqual([{ ...ANGELS, name: "Angels Landing", profile: "1300,1500,1760" }]);
  });

  it(`holds at most ${MAX_ROUTES}`, () => {
    const ops: Op[] = Array.from({ length: MAX_ROUTES + 3 }, (_, i) => ({ t: "addRoute", route: { ...NAVAJO, id: `r${i}` } }));
    expect(applyOps(state(), ops).routes).toHaveLength(MAX_ROUTES);
  });

  it("renames one, and a blank name clears it", () => {
    const s = applyOps(parkTrip(), [{ t: "updateRoute", id: ANGELS.id, patch: { name: "Angels Landing via West Rim" } }]);
    expect(s.routes![0]!.name).toBe("Angels Landing via West Rim");
    expect("name" in applyOps(s, [{ t: "updateRoute", id: ANGELS.id, patch: { name: " " } }]).routes![0]!).toBe(false);
  });

  it("takes a new file whole, keeping the trail's name and dropping only its own pins", () => {
    const s = applyOps(parkTrip(), [
      { t: "addWaypoint", waypoint: { id: "w2", kind: "water", alongM: 900, routeId: NAVAJO.id } },
      { t: "updateRoute", id: ANGELS.id, patch: { geometry: BRYCE, distanceM: 9_100 } },
    ]);
    // the old climb went with the old file; the name is the owner's
    expect(s.routes![0]).toEqual({ id: ANGELS.id, name: "Angels Landing", geometry: BRYCE, distanceM: 9_100 });
    expect(s.waypoints!.map((w) => w.id)).toEqual(["w2"]);
  });

  it("and the same file again changes nothing", () => {
    const s = applyOps(parkTrip(), [{ t: "updateRoute", id: ANGELS.id, patch: { geometry: ZION, distanceM: 8_700 } }]);
    expect(s.waypoints!.map((w) => w.id)).toEqual(["w1"]);
    expect(s.routes![0]).toEqual(ANGELS);
  });

  it("removes one, keeping the hike that walked it and dropping the pins along it", () => {
    const s = applyOps(parkTrip(), [{ t: "removeRoute", id: ANGELS.id }]);
    expect(s.routes!.map((r) => r.id)).toEqual([NAVAJO.id]);
    expect(s.days![0]!.entries).toEqual([walk("h1", { label: "Angels Landing" })]);
    expect(routeIdsOf(s.days)).toEqual([undefined, NAVAJO.id]);
    expect(s.waypoints).toEqual([]);
  });

  it("drops a hike's trail it doesn't have, from a write that raced its removal", () => {
    const s = applyOps(parkTrip(), [
      { t: "addDay", day: { id: "d3", sortOrder: 2, entries: [walk("h3", { routeId: "gone" })] } },
      { t: "updateDay", id: "d1", patch: { entries: [walk("h1", { routeId: "gone" })] } },
    ]);
    expect(routeIdsOf(s.days)).toEqual([undefined, NAVAJO.id, undefined]);
  });

  it("refuses a pin on a trail it doesn't have", () => {
    const s = applyOps(parkTrip(), [{ t: "addWaypoint", waypoint: { id: "w9", kind: "water", alongM: 100, routeId: "gone" } }]);
    expect(s.waypoints!.map((w) => w.id)).toEqual(["w1"]);
  });

  it("leaves a hike's pins alone when the list's own trail changes", () => {
    const s = applyOps(parkTrip(), [
      { t: "setMeta", patch: { routeGeometry: ZION } },
      { t: "setMeta", patch: { routeGeometry: "" } },
    ]);
    expect(s.waypoints!.map((w) => w.id)).toEqual(["w1"]);
  });
});

describe("a day of several hikes", () => {
  it(`walks up to ${MAX_HIKES_A_DAY}`, () => {
    const entries = Array.from({ length: MAX_HIKES_A_DAY + 2 }, (_, i) => walk(`h${i}`));
    const s = applyOps(state(), [{ t: "addDay", day: { id: "d1", sortOrder: 0, entries } }]);
    expect(s.days![0]!.entries).toHaveLength(MAX_HIKES_A_DAY);
  });

  it("keeps a hike's own figures, bounded as a day's are", () => {
    const s = applyOps(state(), [
      { t: "addDay", day: { id: "d1", sortOrder: 0, entries: [walk("h1", { distanceM: 5_800.4, ascentM: -3, descentM: 99_999_999 })] } },
    ]);
    expect(s.days![0]!.entries).toEqual([walk("h1", { distanceM: 5_800 })]);
  });

  it("keeps the figures on the day while it walks once", () => {
    const s = applyOps(state(), [{ t: "addDay", day: { id: "d1", sortOrder: 0, distanceM: 8_000, ascentM: 450, entries: [walk("h1")] } }]);
    expect(s.days![0]).toMatchObject({ distanceM: 8_000, ascentM: 450 });
    expect(s.days![0]!.entries).toEqual([walk("h1")]);
  });

  it("moves them onto the first hike when a second is added, by any client", () => {
    const one = applyOps(state(), [{ t: "addDay", day: { id: "d1", sortOrder: 0, distanceM: 8_000, ascentM: 450, entries: [walk("h1")] } }]);
    const two = applyOps(one, [{ t: "updateDay", id: "d1", patch: { entries: [walk("h1"), walk("h2", { distanceM: 2_200 })] } }]);
    expect(two.days![0]!.distanceM).toBeUndefined();
    expect(two.days![0]!.ascentM).toBeUndefined();
    expect(two.days![0]!.entries).toEqual([walk("h1", { distanceM: 8_000, ascentM: 450 }), walk("h2", { distanceM: 2_200 })]);
  });

  it("where the first hike's own figure wins over the day's", () => {
    const s = applyOps(state(), [
      { t: "addDay", day: { id: "d1", sortOrder: 0, distanceM: 8_000, entries: [walk("h1", { distanceM: 6_000 }), walk("h2")] } },
    ]);
    expect(s.days![0]!.distanceM).toBeUndefined();
    expect(s.days![0]!.entries![0]!.distanceM).toBe(6_000);
  });

  it("and a figure typed on the day afterwards goes the same way", () => {
    const s = applyOps(state(), [
      { t: "addDay", day: { id: "d1", sortOrder: 0, entries: [walk("h1"), walk("h2")] } },
      { t: "updateDay", id: "d1", patch: { distanceM: 4_000 } },
    ]);
    expect(s.days![0]!.distanceM).toBeUndefined();
    expect(s.days![0]!.entries![0]!.distanceM).toBe(4_000);
  });
});

describe("a trip's trails survive every boundary in the chain", () => {
  it("the SNAPSHOT CHAIN", () => {
    const back = fullSnapToState(stateToFullSnap(parkTrip()));
    expect(back.routes).toEqual([ANGELS, NAVAJO]);
    expect(routeIdsOf(back.days)).toEqual([ANGELS.id, NAVAJO.id]);
    expect(back.waypoints![0]!.routeId).toBe(ANGELS.id);
  });

  it("the DIFF, both ways", () => {
    const before = state();
    const after = parkTrip();
    const added = diffListState(before, after);
    expect(added.routesUpsert).toHaveLength(2);
    expect(applyListDiff(before, added).routes).toEqual([ANGELS, NAVAJO]);

    const removed = applyOps(structuredClone(after), [{ t: "removeRoute", id: NAVAJO.id }]);
    const dropped = diffListState(after, removed);
    expect(dropped.routesDel).toEqual([NAVAJO.id]);
    expect(applyListDiff(after, dropped).routes).toEqual([ANGELS]);
  });

  it("the JSON BACKUP: fresh ids, every reference re-pointed", () => {
    const back = jsonToListImport(listToJson(parkTrip() as never))!;
    const [angels, navajo] = back.data.routes!;
    expect(back.data.routes!.map((r) => r.name)).toEqual(["Angels Landing", "Navajo Loop"]);
    expect([angels!.id, navajo!.id]).not.toContain(ANGELS.id);
    expect(routeIdsOf(back.data.days)).toEqual([angels!.id, navajo!.id]);
    expect(back.data.waypoints!.map((w) => w.routeId)).toEqual([angels!.id]);
  });

  it("…and a file that doesn't back a reference loses it", () => {
    const file = JSON.parse(listToJson(parkTrip() as never));
    file.routes = [file.routes[0], file.routes[0]]; // Angels twice, Navajo gone
    file.waypoints.push({ id: "w2", kind: "water", alongM: 100, routeId: NAVAJO.id } satisfies Waypoint);
    const back = jsonToListImport(JSON.stringify(file))!;
    expect(back.data.routes).toHaveLength(1);
    expect(routeIdsOf(back.data.days)).toEqual([back.data.routes![0]!.id, undefined]);
    expect(back.data.days![1]!.entries![0]).not.toHaveProperty("routeId");
    expect(back.data.waypoints!.map((w) => w.label)).toEqual(["Scout Lookout"]);
  });

  it("a DUPLICATE: fresh ids, every reference re-pointed", () => {
    const copy = cloneListData(parkTrip() as never);
    const ids = copy.routes.map((r) => r.id);
    expect(ids).not.toContain(ANGELS.id);
    expect(routeIdsOf(copy.days)).toEqual(ids);
    expect(copy.waypoints.map((w) => w.routeId)).toEqual([ids[0]]);
  });

  it("the CHANGE SUMMARY", () => {
    expect(summarizeOps([{ t: "addRoute", route: ANGELS }, { t: "addRoute", route: NAVAJO }])).toBe("Added 2 trails");
    expect(summarizeOps([{ t: "removeRoute", id: ANGELS.id }])).toBe("Removed 1 trail");
    expect(summarizeOps([{ t: "updateRoute", id: ANGELS.id, patch: { name: "x" } }])).toBe("Edited 1 trail");
  });
});

// The server's half, on a real database: the paths that write the row and the ones that
// answer it. A path that forgets the routes doesn't error; it writes [] over them on the
// next autosave, which is how waypoints were once lost.
describe("…and the server's", () => {
  let editToken: string;
  let shareCode: string;
  let minted: { routes?: Route[] };

  beforeEach(async () => {
    dbState.db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const trip = parkTrip();
    const made = await createList({
      title: "Utah parks",
      data: {
        folders: [],
        items: [],
        routes: trip.routes,
        waypoints: [...trip.waypoints!, { id: "w-ghost", kind: "water", alongM: 50, routeId: "gone" }],
        days: [...trip.days!, { id: "d3", sortOrder: 2, entries: [walk("h3", { routeId: "gone" })] }],
      } as ListData,
    });
    editToken = made.editToken;
    shareCode = made.snapshot.shareCode;
    minted = made.snapshot;
  });

  const edit = (ops: Op[]) => byToken(applyOpsByEditHash)(editToken, ops, dbState.db!);

  it("mints them, and heals what a raw create pointed at nothing", () => {
    expect(minted.routes).toEqual([ANGELS, NAVAJO]);
    const read = (minted as { days: TripDay[]; waypoints: Waypoint[] });
    expect(routeIdsOf(read.days)).toEqual([ANGELS.id, NAVAJO.id, undefined]);
    expect(read.waypoints.map((w) => w.id)).toEqual(["w1"]);
  });

  it("keeps them through the autosave echo and a read by edit link", async () => {
    expect((await edit([{ t: "updateDay", id: "d1", patch: { label: "Zion" } }]))!.routes).toEqual([ANGELS, NAVAJO]);
    expect((await byToken(getByEditHash)(editToken))!.routes).toEqual([ANGELS, NAVAJO]);
  });

  it("shares them, as public as the list's own route", async () => {
    const snap = (await getByShareCode(shareCode))!;
    expect(snap.routes).toEqual([ANGELS, NAVAJO]);
  });

  it("and a restore writes them back", async () => {
    await edit([{ t: "updateDay", id: "d1", patch: { label: "Zion" } }]);
    const cleared = await edit([{ t: "removeRoute", id: ANGELS.id }, { t: "removeRoute", id: NAVAJO.id }]);
    expect(cleared!.routes).toEqual([]);
    const points = await byToken(listSnapshotsByEditHash)(editToken, dbState.db!);
    const restored = await byToken(restoreSnapshotByEditHash)(editToken, points!.at(-1)!.id, dbState.db!);
    expect(restored!.routes).toEqual([ANGELS, NAVAJO]);
    expect(routeIdsOf(restored!.days)).toEqual([ANGELS.id, NAVAJO.id, undefined]);
  });
});
