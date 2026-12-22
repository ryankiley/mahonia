// A route reshaped or drawn on the map, into the list (app/composables/useRouteSave): a first
// route goes in as a new one, and an edit keeps the list's pins where they stand, with the
// heights of what's new read off the ground.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import { useRouteSave } from "~/composables/useRouteSave";
import { cumulativeM, decodePolyline, encodePolyline, routePieces } from "~~/shared/polyline";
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

function saving(over: Partial<ListSnapshot>, pins: Waypoint[] = [], days: TripDay[] = [], stretches: TripDayRange[] = []) {
  const snapshot = ref(snapshotFor(over));
  // the list's own meta change, as the editor's applies it
  const setMeta = vi.fn((patch: Partial<ListSnapshot>) => void (snapshot.value = { ...snapshot.value, ...patch }));
  const controller = { setMeta, reshapeRoute: vi.fn(), sayPieces: vi.fn() };
  const { saveRoute: save, replaced } = useRouteSave({
    snapshot,
    ranges: ref(stretches),
    stored: computed(() => days),
    waypoints: ref(pins),
    controller,
  });
  return { save, controller, replaced, snapshot };
}

describe("saving the days that walk each segment", () => {
  const first = east(2000);
  const second = east(1000).map((p) => ({ ...p, lat: p.lat - 0.3 }));
  /** the first area's line, and the second's drawn after it */
  const edited = () => {
    const ed = new RouteEditor(first);
    ed.begin();
    ed.addPiece([{ points: second, onTrail: true }]);
    ed.commit();
    return reshape(first, ed.legs, undefined);
  };
  const lengths = (geometry: string) => routePieces(decodePolyline(geometry)).map((p) => Math.round(cumulativeM(p).at(-1)! / 100));

  it("tells each day its own once the line is in", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    const { save, controller } = saving({ routeGeometry: encodePolyline(first) }, [pin("spring", 500)]);
    await save(first, edited(), [[1, 2], [3]]);
    expect(lengths(controller.reshapeRoute.mock.calls[0]![0].routeGeometry)).toEqual([20, 10]);
    expect(controller.sayPieces.mock.calls).toEqual([[[[1, 2], [3]]]]);
    expect(controller.sayPieces.mock.invocationCallOrder[0]).toBeGreaterThan(controller.reshapeRoute.mock.invocationCallOrder[0]!);
  });

  it("puts a segment walked first at the front, the pins of the rest with it", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    const { save, controller } = saving({ routeGeometry: encodePolyline(first) }, [{ ...pin("head", 0), kind: "trailhead", label: "First area" }, pin("spring", 500), { ...pin("finish", 1990), kind: "end" }]);
    await save(first, edited(), [[2, 3], [0]]);
    const [patch, pins] = controller.reshapeRoute.mock.calls[0]!;
    expect(lengths(patch.routeGeometry)).toEqual([10, 20]);
    // 500 m along its own line still, after the kilometre now before it
    const before = cumulativeM(routePieces(decodePolyline(patch.routeGeometry))[0]!).at(-1)!;
    expect(Math.abs(pins.find((p: Waypoint) => p.id === "spring").alongM - before - 500)).toBeLessThan(2);
    // the route still has its two ends, where it starts and finishes now
    const ends = ["trailhead", "end"].map((kind) => pins.filter((p: Waypoint) => p.kind === kind));
    expect(ends.map((e) => e.length)).toEqual([1, 1]);
    expect(ends[0]![0]).toMatchObject({ alongM: 0 });
    expect(ends[0]![0].label).toBeUndefined();
    expect(Math.abs(ends[1]![0].alongM - cumulativeM(decodePolyline(patch.routeGeometry)).at(-1)!)).toBeLessThan(15);
    expect(controller.sayPieces.mock.calls).toEqual([[[[0], [2, 3]]]]);
  });

  it("lets a day put on a new segment walk it, whatever was typed for where it was", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    // the second day typed 5 km with 100 m of the line left to it
    const days = [{ id: "d1", sortOrder: 0, distanceM: 1900 }, { id: "d2", sortOrder: 1, distanceM: 5000 }];
    const stretches = [{ fromM: 0, toM: 1900 }, { fromM: 1900, toM: 2000 }];
    const { save, controller } = saving({ routeGeometry: encodePolyline(first), trailDistanceM: 2000 }, [], days, stretches);
    await save(first, edited(), [[0], [1]]);
    const sent = controller.reshapeRoute.mock.calls[0]![2];
    expect(sent.find((d: { id: string }) => d.id === "d2")).toEqual({ id: "d2", distanceM: "" });
    expect(Math.abs(sent.find((d: { id: string }) => d.id === "d1").distanceM - 1900)).toBeLessThan(15);
  });

  it("keeps a distance typed past the route's end", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    const { save, controller } = saving({ routeGeometry: encodePolyline(first), trailDistanceM: 2000 }, [], [{ id: "d1", sortOrder: 0, distanceM: 5000 }], [{ fromM: 0, toM: 2000 }]);
    await save(first, edited());
    expect(controller.reshapeRoute.mock.calls[0]![2]).toEqual([]);
  });

  it("leaves the days alone where nobody said", async () => {
    heightsOnMapTerrain.mockResolvedValue([1000, 1000]);
    const { save, controller } = saving({ routeGeometry: encodePolyline(first) });
    await save(first, edited());
    expect(controller.sayPieces).not.toHaveBeenCalled();
  });
});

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
