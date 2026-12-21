// A route reshaped or drawn on the map, into the list (app/composables/useRouteSave): a first
// route goes in as a new one, and an edit keeps the list's pins where they stand, with the
// heights of what's new read off the ground.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import { useRouteSave } from "~/composables/useRouteSave";
import { encodePolyline } from "~~/shared/polyline";
import { profileToString } from "~~/shared/profileCodec";
import type { LatLon } from "~~/shared/routeCodec";
import { reshape, RouteEditor } from "~~/shared/routeEdit";
import type { TripDayRange } from "~~/shared/tripDay";
import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import { snapshotFor } from "./helpers/list";
// P: a point this many metres east and north of the helpers' corner, in the Alps
import { at as P, east } from "./helpers/trailTiles";

// the ground's heights come from the trails worker; here, from what a test says
const { heightsOnMapTerrain } = vi.hoisted(() => ({ heightsOnMapTerrain: vi.fn() }));
vi.mock("~/utils/trails", () => ({ heightsOnMapTerrain }));
beforeEach(() => heightsOnMapTerrain.mockReset());

const pin = (id: string, alongM: number) => ({ id, kind: "water", alongM }) as Waypoint;

function saving(over: Partial<ListSnapshot>, pins: Waypoint[] = []) {
  const snapshot = ref(snapshotFor(over));
  // the list's own meta change, as the editor's applies it
  const setMeta = vi.fn((patch: Partial<ListSnapshot>) => void (snapshot.value = { ...snapshot.value, ...patch }));
  const controller = { setMeta, reshapeRoute: vi.fn() };
  const { saveRoute: save, replaced } = useRouteSave({
    snapshot,
    ranges: ref<TripDayRange[]>([]),
    stored: computed<TripDay[]>(() => []),
    waypoints: ref(pins),
    controller,
  });
  return { save, controller, replaced, snapshot };
}

describe("saving a route drawn on the map", () => {
  it("puts a first route in as a new one, its climb from the ground", async () => {
    // a list with no route: the list seeds its ends from a new line, so it goes in alone
    heightsOnMapTerrain.mockResolvedValue([1000, 1100, 1250, 1200]);
    const { save, controller } = saving({});
    const ed = new RouteEditor([]);
    ed.begin();
    ed.extend([{ points: [P(0, 0), P(1000, 0)], onTrail: true }], "end");
    ed.commit();
    const r = reshape([], ed.legs, undefined);
    await save([], r);
    expect(controller.reshapeRoute).not.toHaveBeenCalled();
    expect(controller.setMeta).toHaveBeenCalledTimes(1);
    expect(controller.setMeta.mock.calls[0]![0]).toMatchObject({
      routeGeometry: r.geometry,
      trailDistanceM: r.trailM,
      trailAscentM: 250,
      trailDescentM: 50,
    });
  });

  it("says when a first route's length takes the place of a typed distance", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    const draw = async (over: Partial<ListSnapshot>) => {
      const s = saving(over);
      const ed = new RouteEditor([]);
      ed.begin();
      ed.extend([{ points: [P(0, 0), P(1000, 0)], onTrail: true }], "end");
      ed.commit();
      const r = reshape([], ed.legs, undefined);
      await s.save([], r);
      return { ...s, r };
    };
    // 25 km typed, a kilometre drawn: said, with both figures
    const typed = await draw({ trailDistanceM: 25_000 });
    expect(typed.replaced.value).toEqual({ wasM: 25_000, nowM: typed.r.trailM });
    // about the figure the drawing wrote: a distance typed over it has nothing to be told
    typed.snapshot.value = { ...typed.snapshot.value, trailDistanceM: 2_000 };
    expect(typed.replaced.value).toBeNull();
    // the same figure as typed, near enough, is no news
    expect((await draw({ trailDistanceM: 1_010 })).replaced.value).toBeNull();
    // nor is nothing typed
    expect((await draw({})).replaced.value).toBeNull();
  });

  it("keeps the pins of a reshaped route where they stand, and reads the new stretch's heights", async () => {
    const old = east(3000);
    const { save, controller } = saving(
      {
        routeGeometry: encodePolyline(old),
        trailDistanceM: 3000,
        trailProfile: profileToString(Array.from({ length: 240 }, () => 1000)),
        trailAscentM: 100,
        trailDescentM: 100,
      },
      [pin("a", 500), pin("b", 2500)],
    );
    // the middle kilometre swung 400 m north, which climbs 300 m and comes back down
    const swung = (pts: readonly LatLon[]) => pts.some((p) => p.lat > P(0, 100).lat);
    heightsOnMapTerrain.mockImplementation(async (_origin: string, pts: LatLon[] = []) => (swung(pts) ? [1000, 1300, 1000] : [1000, 1000]));
    const ed = new RouteEditor(old);
    ed.begin();
    const k = ed.insertAt(1500);
    ed.move(k, [
      { points: [P(1000, 0), P(1000, 400), P(1500, 400)], onTrail: true },
      { points: [P(1500, 400), P(2000, 400), P(2000, 0)], onTrail: true },
    ]);
    ed.commit();
    const r = reshape(old, ed.legs, 3000);
    await save(old, r);
    expect(controller.setMeta).not.toHaveBeenCalled();
    const [patch, pins] = controller.reshapeRoute.mock.calls[0]!;
    expect(patch).toMatchObject({ routeGeometry: r.geometry, trailDistanceM: r.trailM, trailAscentM: 400, trailDescentM: 400 });
    const at = Object.fromEntries((pins as Waypoint[]).map((p) => [p.id, p.alongM]));
    expect(at.a).toBeCloseTo(500, -1);
    expect(at.b).toBeCloseTo(2500 + 800, -1);
  });
});
