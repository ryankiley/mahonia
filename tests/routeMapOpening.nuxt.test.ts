// How the trip map opens. It used to fill in a square of tiles at a time with the names landing
// among them, after asking for each of its files only once the one before had come. Now its
// style is asked for beside MapLibre, the route and its pins are there at once on plain ground,
// and the land comes in under the route in one piece: under a veil, and its names held clear,
// until the ground's tiles are in or three seconds have gone by (RouteMap's liftVeil). And where no
// map comes at all, the route is still drawn, alone.
//
// What MapLibre draws is its style's layers and their paint, so that is what's read here, off
// the fake map (helpers/fakeMapKit).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap } from "./helpers/routeMap";
import { fake, mapIn, resetFake } from "./helpers/fakeMapKit";
import { VEIL } from "~/utils/topoStyle";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);

// only the two the veil's wait and its fade are timed by: the map's own frames stay real
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetFake();
});

async function open(props: Parameters<typeof mountRouteMap>[0] = {}) {
  const { wrapper, root } = await mountRouteMap(props);
  const map = mapIn(root)!;
  const opacity = (id: string) => map.getPaintProperty(id, "text-opacity");
  return { map, opacity, root, wrapper };
}

describe("a map opening", () => {
  it("asks for the ground's style as it asks for MapLibre, not after", async () => {
    await open();
    expect(fake.kitAsked).toEqual(["light"]);
  });

  it("is its route on plain ground: the land under a veil, the route over it, the names held clear", async () => {
    const t = await open({ dayDistancesM: [800] });
    const ids = t.map.layerIds();
    const veil = ids.indexOf(VEIL);
    expect(veil).toBeGreaterThan(-1);
    for (const under of ["water", "road_path", "topo-trail"]) expect(ids.indexOf(under)).toBeLessThan(veil);
    for (const over of ["route-ground-casing", "route-ground", "route-leg-0"]) expect(ids.indexOf(over)).toBeGreaterThan(veil);
    expect(t.map.getPaintProperty(VEIL, "background-opacity")).toBeUndefined();
    expect(t.opacity("place_town")).toBe(0);
  });

  it("brings the land and the names in together once the ground's tiles are all in", async () => {
    const t = await open();
    // some of them, and all of another source's, are not all of the ground's
    t.map.tilesLand("openmaptiles", false);
    t.map.tilesLand("topo-dem");
    expect(t.map.getPaintProperty(VEIL, "background-opacity")).toBeUndefined();
    expect(t.opacity("place_town")).toBe(0);

    t.map.tilesLand("openmaptiles");
    expect(t.map.getPaintProperty(VEIL, "background-opacity")).toBe(0);
    expect(t.opacity("place_town")).toBeUndefined();
  });

  it("takes the veil off the map once it has faded, and the route stays where it was", async () => {
    const t = await open();
    t.map.tilesLand("openmaptiles");
    expect(t.map.getLayer(VEIL)).toBeDefined();
    vi.advanceTimersByTime(1000);
    expect(t.map.getLayer(VEIL)).toBeUndefined();
    const ids = t.map.layerIds();
    expect(ids.indexOf("route-ground")).toBeGreaterThan(ids.indexOf("road_path"));
    expect(ids.indexOf("route-ground")).toBeLessThan(ids.indexOf("place_town"));
  });

  it("waits out a slow signal, and not for ever: past three seconds the tiles show as they come", async () => {
    const t = await open();
    vi.advanceTimersByTime(2500);
    expect(t.opacity("place_town")).toBe(0);
    vi.advanceTimersByTime(600);
    expect(t.map.getPaintProperty(VEIL, "background-opacity")).toBe(0);
    expect(t.opacity("place_town")).toBeUndefined();
  });

  it("lifts once: tiles landing later change nothing", async () => {
    const t = await open();
    t.map.tilesLand("openmaptiles");
    vi.advanceTimersByTime(2000);
    t.map.setPaintProperty("place_town", "text-opacity", 0.5);
    t.map.tilesLand("openmaptiles");
    vi.advanceTimersByTime(2000);
    expect(t.opacity("place_town")).toBe(0.5);
  });

  it("holds nothing back on a change of unit: the ground there is swapped for one like it", async () => {
    const t = await open();
    await t.wrapper.setProps({ distanceUnit: "mi" });
    await vi.waitFor(() => expect(t.map.styles).toHaveLength(2), { interval: 25 });
    await vi.waitFor(() => expect(t.map.getLayer("route-ground")).toBeDefined(), { interval: 25 });
    expect(t.map.getLayer(VEIL)).toBeUndefined();
    expect(t.opacity("place_town")).toBeUndefined();
    // and the first ground's wait, still running when it was swapped, lifts nothing on the new one
    vi.advanceTimersByTime(5000);
    expect(t.opacity("place_town")).toBeUndefined();
  });

  it("has no veil over the plain ground of a map whose style didn't come", async () => {
    fake.styleFails = true;
    const t = await open();
    expect(t.map.getLayer(VEIL)).toBeUndefined();
  });
});

describe("the route where no map came", () => {
  const strokes = (root: HTMLElement) => [...root.querySelectorAll(".routemap__outline path")];

  it("is still drawn when MapLibre itself didn't arrive: the whole route, and each day over its stretch", async () => {
    fake.kitFails = true;
    const { root } = await mountRouteMap({ dayDistancesM: [800] }, { ready: (r) => r.querySelector(".routemap__note") !== null });
    await nextTick();
    const paths = strokes(root);
    // the ground's edge and line, then the one day's
    expect(paths).toHaveLength(4);
    const d = paths.map((p) => p.getAttribute("d")!);
    expect(d[0]).toBe(d[1]);
    expect(d[2]).toBe(d[3]);
    // the day covers the start of the route and not all of it
    expect(d[0]!.startsWith(d[2]!.split("L")[0]!)).toBe(true);
    expect(d[2]).not.toBe(d[0]);
    // an edge is wider than the line drawn over it
    expect(Number(paths[0]!.getAttribute("stroke-width"))).toBeGreaterThan(Number(paths[1]!.getAttribute("stroke-width")));
    expect(root.querySelector(".routemap__outline")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("is drawn in a browser that can't draw a map", async () => {
    fake.mapThrows = true;
    const { root } = await mountRouteMap({}, { ready: (r) => r.querySelector(".routemap__note") !== null });
    await nextTick();
    expect(strokes(root)).toHaveLength(2);
  });

  it("is not drawn beside a map, which draws the route itself", async () => {
    const t = await open();
    expect(t.root.querySelector(".routemap__outline")).toBeNull();
    fake.styleFails = true;
    const bare = await open();
    expect(bare.root.querySelector(".routemap__outline")).toBeNull();
  });
});
