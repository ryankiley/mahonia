// The buttons over the route map: 3D, show my location, and the way back to what it frames.
// The compass and the room the buttons keep are in routeMapCompass.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap, WALK } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import type { Here, HereFix } from "~/composables/useHere";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  resetFake();
});

// The trip map leans back to show its ground (Ryan, 2026-12-09: "can we 3D tilt the map?"), by
// the 3D button under the zoom. What the button says and when the ground is laid; the look of
// the lean itself is the Browser pane's to show.
describe("the trip map's tilt", () => {
  const buttonIn = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__tilt button")!;
  const beat = () => new Promise((r) => setTimeout(r, 0));

  // The button's word names where a press is taking the map, from the press: read off the lean
  // itself, 2D stayed up for the whole of the map's way back down and changed as it landed.
  it("the button's word follows the press, not the map's way there", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    const button = buttonIn(root);
    button.click();
    await nextTick();
    expect(map.getPitch()).toBeGreaterThan(0);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    // a move that is still on its way: asked for, not yet anywhere
    map.easeTo = () => map;
    button.click();
    await nextTick();
    expect(map.getPitch()).toBeGreaterThan(0);
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  // Ryan, 2026-12-09, of the first lean dropping frames: "see if it's something to fix". Raised
  // ground draws the map through programs of its own, and the first frame to need them stops to
  // build them. Reaching for the button lays a ground of no height, so that frame is one in
  // which nothing moves; it is built once for a map.
  it("lays a ground of no height as the reader reaches for the button, once", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    const laid = vi.spyOn(map, "setTerrain");
    buttonIn(root).dispatchEvent(new Event("pointerenter"));
    expect(laid).toHaveBeenCalledTimes(1);
    expect(laid.mock.calls[0]![0]).toMatchObject({ source: "topo-terrain" });
    expect((laid.mock.calls[0]![0] as { exaggeration: number }).exaggeration).toBeLessThan(0.01);
    expect(map.getPitch()).toBe(0);
    // drawn, and let go: a flat map at rest carries no ground
    await beat();
    expect(map.terrain).toBeNull();
    laid.mockClear();
    buttonIn(root).dispatchEvent(new Event("pointerenter"));
    buttonIn(root).dispatchEvent(new Event("pointerdown"));
    expect(laid).not.toHaveBeenCalled();
  });

  it("a press that comes first waits for those frames before the map leans", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    map.holdFrames = true;
    buttonIn(root).click();
    await nextTick();
    // the word has gone to 2D and the ground is laid; the map has not moved
    expect(buttonIn(root).getAttribute("aria-pressed")).toBe("true");
    expect(map.terrain).toMatchObject({ source: "topo-terrain" });
    expect(map.getPitch()).toBe(0);
    await beat();
    expect(map.terrain).not.toBeNull();
    // two frames: the ground's programs are built over its first two
    map.frame();
    expect(map.getPitch()).toBe(0);
    map.frame();
    expect(map.getPitch()).toBeGreaterThan(0);
  });

  it("a press taken back before those frames leaves the map flat", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    map.holdFrames = true;
    buttonIn(root).click();
    await nextTick();
    buttonIn(root).click();
    await nextTick();
    map.frame();
    map.frame();
    expect(map.getPitch()).toBe(0);
    expect(buttonIn(root).getAttribute("aria-pressed")).toBe("false");
  });
});

// "Show my location" on the route map: the button under the expand button, the line over
// the map that says where the position puts you, and the dot, drawn where the phone is
// and not when it's a continent away (Ryan, 2026-12-07: "What about for when I'm far
// away. Eg my TMB trip but I'm in portland"). The page holds the position
// (app/composables/useHere); the map is handed it.
describe("the route map's location button", () => {
  /** The circle of the phone's doubt: a polygon on the map's ground, or nothing. */
  const halo = (root: HTMLElement) =>
    (mapIn(root)!.getSource<{ data: GeoJSON.FeatureCollection }>("here-halo")!.data.features[0]?.geometry ?? null) as GeoJSON.Polygon | null;

  const fix = (over: Partial<HereFix> = {}): HereFix => ({
    kind: "on",
    offM: 8,
    alongM: 500,
    lineM: 500,
    day: null,
    lat: WALK[1]!.lat,
    lon: WALK[1]!.lon,
    accuracyM: 25,
    line: "On the route, 500 m from its start",
    ...over,
  });
  const on = (f: HereFix): Here => ({ state: "on", fix: f, message: f.line });
  const OFF: Here = { state: "off", fix: null, message: null };

  it("is off until pressed, and a press asks the page", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    const button = root.querySelector<HTMLButtonElement>(".routemap__locate")!;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Show where you are on the map");
    expect(root.querySelector(".routemap__here")).toBeNull();
    button.click();
    expect(wrapper.emitted("locate")).toHaveLength(1);
  });

  it("isn't there on a page that holds no position", async () => {
    const { root } = await mountRouteMap({});
    expect(root.querySelector(".routemap__locate")).toBeNull();
  });

  it("on, says what the position means and draws the dot where the phone is", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    await wrapper.setProps({ here: on(fix()) });
    await vi.waitFor(() => expect(root.querySelector(".routemap__me")).not.toBeNull(), { interval: 25 });
    expect(root.querySelector(".routemap__locate")!.getAttribute("aria-pressed")).toBe("true");
    const line = root.querySelector(".routemap__here")!;
    expect(line.textContent).toBe("On the route, 500 m from its start");
    expect(line.getAttribute("role")).toBe("status");
    // the circle of the phone's doubt, round the dot, its 25 m on the ground
    const ring = halo(root)!.coordinates[0]!;
    const north = Math.max(...ring.map(([, lat]) => lat!));
    expect((north - WALK[1]!.lat) * 111_320).toBeCloseTo(25, 3);
  });

  it("shows the circle of doubt only once it stands clear of the dot, sooner for a vaguer fix", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    // the zoom it switches on at: nothing below it, all of it above
    const from = async (accuracyM: number) => {
      await wrapper.setProps({ here: on(fix({ accuracyM })) });
      await vi.waitFor(() => expect(halo(root)).not.toBeNull(), { interval: 25 });
      const [, , before, zoom, after] = mapIn(root)!.getPaintProperty("here-halo-edge", "line-opacity") as number[];
      expect([before, after]).toEqual([0, 1]);
      return zoom!;
    };
    const near = await from(25);
    // four times the doubt is the same size on the glass two zooms further out
    expect(await from(100)).toBeCloseTo(near - 2, 6);
  });

  it("far away, says how far and draws no dot", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    const far = fix({ kind: "far", offM: 8_612_000, lat: 45.52, lon: -122.68, line: "You’re 8,612 km from this route." });
    await wrapper.setProps({ here: on(far) });
    await vi.waitFor(() => expect(root.querySelector(".routemap__here")).not.toBeNull(), { interval: 25 });
    expect(root.querySelector(".routemap__here")!.textContent).toBe("You’re 8,612 km from this route.");
    expect(root.querySelector(".routemap__me")).toBeNull();
    expect(halo(root)).toBeNull();
  });

  it("turned off, takes the dot and the line away", async () => {
    const { wrapper, root } = await mountRouteMap({ here: on(fix()) }, { ready: (r) => r.querySelector(".routemap__me") !== null });
    await wrapper.setProps({ here: OFF });
    await vi.waitFor(() => expect(root.querySelector(".routemap__me")).toBeNull(), { interval: 25 });
    expect(halo(root)).toBeNull();
    expect(root.querySelector(".routemap__here")).toBeNull();
  });

  it("asking, says it's looking", async () => {
    const { root } = await mountRouteMap({ here: { state: "asking", fix: null, message: "Finding you…" } });
    expect(root.querySelector(".routemap__here")!.textContent).toBe("Finding you…");
    expect(root.querySelector(".routemap__locate")!.getAttribute("aria-label")).toBe("Stop showing where you are");
  });
});

// A map moved off what it frames offers the way back (Ryan, 2026-12-22: "I want a way on the
// map if I zoom too far away to center the content again"): a button that comes once the route,
// or a trip's places on a map with no route, is mostly out of view or half the size it was,
// frames it again when pressed, and goes.
describe("the way back to what the map is of", () => {
  const back = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__reframe");
  /** a move of the reader's: one that doesn't say it's the map's own */
  async function move(root: HTMLElement, to: { zoomBy?: number; lat?: number }) {
    const map = mapIn(root)!;
    const { lng, lat } = map.getCenter();
    map.jumpTo({ center: { lng, lat: to.lat ?? lat }, zoom: map.getZoom() + (to.zoomBy ?? 0) });
    await nextTick();
  }
  const place = (id: string, lat: number, lon: number) => ({ id, label: id, what: "Hotel", lat, lon, day: 1, kind: "stay" as const });

  it("comes once the route is well under its size, and takes it back", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    const home = map.getZoom();
    expect(back(root)).toBeNull();
    await move(root, { zoomBy: -0.5 });
    expect(back(root)).toBeNull();
    await move(root, { zoomBy: -1 });
    expect(back(root)!.getAttribute("aria-label")).toBe("Show the whole route");

    back(root)!.click();
    await nextTick();
    expect(map.getZoom()).toBeCloseTo(home, 5);
    await vi.waitFor(() => expect(back(root)).toBeNull());
  });

  it("comes once the route is dragged out of view", async () => {
    const { root } = await mountRouteMap();
    await move(root, { lat: 10 });
    expect(back(root)).not.toBeNull();
  });

  it("leaves a reader zoomed in on a stretch of the route alone", async () => {
    const { root } = await mountRouteMap();
    await move(root, { zoomBy: 2, lat: 45.38 });
    expect(back(root)).toBeNull();
  });

  it("works on a map of places with no route", async () => {
    const { root } = await mountRouteMap(
      { places: [place("Beppu", 33.28, 131.49), place("Aso", 32.95, 131.12)] },
      { points: [], ready: (r) => r.querySelectorAll(".routemap__pin--place").length === 2 },
    );
    await move(root, { zoomBy: -2 });
    expect(back(root)!.getAttribute("aria-label")).toBe("Show the whole trip");
  });
});
