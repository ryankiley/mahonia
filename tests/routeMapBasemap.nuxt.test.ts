// The ground under the route, as the mounted map asks for it: the topographic map in the
// device's light or dark mode, its heights in the trip's own unit, the credit its licences
// ask for, and what the map says when the ground can't be had. The style itself is
// utils/topoStyle's (topoStyle.test.ts); the policy that lets it be fetched is csp.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap, WALK } from "./helpers/routeMap";
import { fake, mapIn, resetFake } from "./helpers/fakeMapKit";
import { stubLocalStorage } from "./helpers/storage";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);

/** The device's dark mode, and who's listening for it to change. */
let dark = false;
let schemeListeners: (() => void)[] = [];
beforeEach(() => {
  dark = false;
  schemeListeners = [];
  vi.spyOn(window, "matchMedia").mockImplementation((q: string) => {
    const scheme = q === "(prefers-color-scheme: dark)";
    return {
      // read when asked, as the browser's is: the device can change under a list already handed out
      get matches() {
        return scheme && dark;
      },
      media: q,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => scheme && schemeListeners.push(fn),
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetFake();
});

const TOPO = ["topo-hillshade", "topo-contour-minor", "topo-contour-major", "topo-contour-label", "topo-trail", "topo-peak"];
const ids = (root: HTMLElement) => mapIn(root)!.layerIds();

describe("the ground under the route", () => {
  it("is the topographic map, in the device's light mode", async () => {
    const { root } = await mountRouteMap();
    expect(fake.styleAsked).toEqual(["light"]);
    for (const id of TOPO) expect(ids(root)).toContain(id);
    expect(root.querySelector(".routemap")!.classList.contains("is-bare")).toBe(false);
    expect(root.querySelector(".routemap__note")).toBeNull();
  });

  it("is drawn dark on a dark device, and drawn again when the device changes, route and all", async () => {
    dark = true;
    const { root } = await mountRouteMap({ dayDistancesM: [800] });
    expect(fake.styleAsked).toEqual(["dark"]);
    const map = mapIn(root)!;
    dark = false;
    for (const fn of schemeListeners) fn();
    await vi.waitFor(() => expect(map.styles).toHaveLength(2), { interval: 25 });
    expect(fake.styleAsked).toEqual(["dark", "light"]);
    // the swap takes every layer with it; the route goes back on the new style as it loads
    await vi.waitFor(() => expect(map.getLayer("route-leg-0")).toBeDefined(), { interval: 25 });
    expect(ids(root)).toContain("route-ground");
    expect(map.getSource<{ data: GeoJSON.FeatureCollection }>("route")!.data.features).toHaveLength(1);
  });

  it("measures its contours and peaks in the trip's unit, feet on a trip in miles", async () => {
    const { wrapper, root } = await mountRouteMap();
    expect(fake.contoursAsked).toEqual(["m"]);
    await wrapper.setProps({ distanceUnit: "mi" });
    await vi.waitFor(() => expect(mapIn(root)!.styles).toHaveLength(2), { interval: 25 });
    expect(fake.contoursAsked).toEqual(["m", "ft"]);
  });

  // Past zoom 17 the vector tiles are only stretched, so the map goes no deeper, and its +
  // says so rather than doing nothing when pressed.
  it("stops at the deepest zoom it is drawn to", async () => {
    const SHORT = [WALK[0]!, { lat: WALK[0]!.lat + 0.0001, lon: WALK[0]!.lon + 0.0001 }];
    const { root } = await mountRouteMap({}, { points: SHORT });
    const map = mapIn(root)!;
    expect(map.getMaxZoom()).toBe(17);
    expect(map.getZoom()).toBe(17);
    const [zoomIn, zoomOut] = [...root.querySelectorAll<HTMLButtonElement>(".routemap__zoom button")];
    expect(zoomIn!.disabled).toBe(true);
    expect(zoomOut!.disabled).toBe(false);
    zoomOut!.click();
    await nextTick();
    expect(map.getZoom()).toBe(16);
    expect(zoomIn!.disabled).toBe(false);
  });

  // A condition of use, not a courtesy: OpenStreetMap's data (ODbL), the OpenMapTiles schema
  // OpenFreeMap's tiles are cut to, and Mapterhorn's elevation, each linked to its terms.
  it("credits whose map it is, each linked to its terms, in a tab of its own", async () => {
    const { root } = await mountRouteMap();
    const links = [...root.querySelectorAll<HTMLAnchorElement>(".routemap__credit a")];
    expect(links.map((a) => [a.textContent, a.href])).toEqual([
      ["OpenFreeMap", "https://openfreemap.org/"],
      ["© OpenMapTiles", "https://www.openmaptiles.org/"],
      ["© OpenStreetMap", "https://www.openstreetmap.org/copyright"],
      ["© Mapterhorn", "https://mapterhorn.com/attribution"],
    ]);
    for (const a of links) {
      expect(a.target).toBe("_blank");
      expect(a.rel).toBe("noopener noreferrer");
    }
    // as a line of words, not names run together
    expect(root.querySelector(".routemap__credit")!.textContent!.trim()).toBe("OpenFreeMap © OpenMapTiles © OpenStreetMap | © Mapterhorn");
  });
});

// OpenStreetMap's guidelines let the credit fold away once the reader has used the map, or
// five seconds after it's shown, provided an (i) brings it back (Ryan, 2026-12-07: "can any
// of these be hidden more"). And once shown, it needn't be shown again: on this browser's
// later maps it starts as the (i) (Ryan, 2026-12-09: "can it show first time only?").
describe("the credit folding to its (i)", () => {
  const credit = (root: HTMLElement) => root.querySelector<HTMLElement>(".routemap__credit")!;
  const toggle = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__credit-toggle")!;
  // folded, the line is still there, at no width, and out of reach (inert, aria-hidden)
  const isOpen = (root: HTMLElement) => credit(root).getAttribute("aria-hidden") === "false" && !credit(root).hasAttribute("inert");

  /** The browser saying the map is on screen, when the test says so. */
  let onScreen: ((e: { isIntersecting: boolean }[]) => void) | undefined;
  let stored: Map<string, string>;
  beforeEach(() => {
    stored = stubLocalStorage();
    onScreen = undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
          onScreen = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is open as the map first shows, its (i) saying so", async () => {
    const { root } = await mountRouteMap();
    expect(isOpen(root)).toBe(true);
    expect(toggle(root).getAttribute("aria-expanded")).toBe("true");
    expect(toggle(root).getAttribute("aria-controls")).toBe(credit(root).id);
  });

  it("folds when the reader moves the map, and not when the map moves itself", async () => {
    const { wrapper, root } = await mountRouteMap();
    const map = mapIn(root)!;
    // the map framing a new place on its own
    await wrapper.setProps({ places: [{ id: "e1", label: "Hotel", what: "Hotel", lat: 45.371, lon: -121.69, day: 1, kind: "stay" as const }] });
    await nextTick();
    expect(isOpen(root)).toBe(true);
    map.zoomOut();
    await nextTick();
    expect(isOpen(root)).toBe(false);
    expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
  });

  it("folds on a tap on the map, and opens again from its (i)", async () => {
    const { root } = await mountRouteMap();
    mapIn(root)!.fire("click", { point: { x: 10, y: 10 }, lngLat: { lng: 0, lat: 0 } });
    await nextTick();
    expect(isOpen(root)).toBe(false);
    toggle(root).click();
    await nextTick();
    expect(isOpen(root)).toBe(true);
    toggle(root).click();
    await nextTick();
    expect(isOpen(root)).toBe(false);
  });

  it("folds five seconds after the map comes on screen, not after it's drawn", async () => {
    const { root } = await mountRouteMap();
    vi.useFakeTimers();
    vi.advanceTimersByTime(10_000);
    await nextTick();
    expect(isOpen(root)).toBe(true);
    onScreen!([{ isIntersecting: true }]);
    vi.advanceTimersByTime(4_900);
    await nextTick();
    expect(isOpen(root)).toBe(true);
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(isOpen(root)).toBe(false);
  });

  it("opens on the first map only: once it has been on screen, later maps start as its (i)", async () => {
    const first = await mountRouteMap();
    expect(isOpen(first.root)).toBe(true);
    onScreen!([{ isIntersecting: true }]);
    first.wrapper.unmount();

    const { root } = await mountRouteMap();
    expect(isOpen(root)).toBe(false);
    expect(toggle(root).getAttribute("aria-expanded")).toBe("false");
    // and its (i) still opens it, and nothing folds it behind the reader's back
    toggle(root).click();
    await nextTick();
    expect(isOpen(root)).toBe(true);
    vi.useFakeTimers();
    vi.advanceTimersByTime(10_000);
    await nextTick();
    expect(isOpen(root)).toBe(true);
  });

  it("isn't counted as shown while the map was drawn but never on screen", async () => {
    const first = await mountRouteMap();
    onScreen!([{ isIntersecting: false }]);
    first.wrapper.unmount();
    expect(stored.size).toBe(0);
    const { root } = await mountRouteMap();
    expect(isOpen(root)).toBe(true);
  });

  it("opens on every map where the browser won't keep the note", async () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    const first = await mountRouteMap();
    onScreen!([{ isIntersecting: true }]);
    first.wrapper.unmount();
    const { root } = await mountRouteMap();
    expect(isOpen(root)).toBe(true);
  });
});

describe("the view", () => {
  // Re-framing under somebody who has just zoomed in on a col is the rudest thing a map can
  // do. The map's own moves carry a mark the reader's don't, and that is how they're told apart.
  // just south of the walk's start, and so near enough to it to be framed in
  const HOTEL = { id: "e1", label: "Hotel", what: "Hotel", lat: 45.371, lon: -121.69, day: 1, kind: "stay" as const };

  it("takes in a new place near the route while the view is still the map's own", async () => {
    const { wrapper, root } = await mountRouteMap();
    const before = mapIn(root)!.getZoom();
    await wrapper.setProps({ places: [HOTEL] });
    await nextTick();
    expect(mapIn(root)!.getZoom()).toBeLessThan(before);
  });

  it("stays where the reader moved it", async () => {
    const { wrapper, root } = await mountRouteMap();
    const map = mapIn(root)!;
    map.zoomOut();
    const theirs = map.getZoom();
    await wrapper.setProps({ places: [HOTEL] });
    await nextTick();
    expect(map.getZoom()).toBe(theirs);
  });
});

describe("when the map can't be drawn", () => {
  it("says the ground didn't come, and still draws the route on plain ground", async () => {
    fake.styleFails = true;
    const { root } = await mountRouteMap({ dayDistancesM: [800] });
    expect(root.querySelector(".routemap")!.classList.contains("is-bare")).toBe(true);
    expect(root.querySelector(".routemap__note")!.textContent).toBe("Map tiles couldn’t load. The route is still drawn.");
    expect(ids(root).filter((id) => id.startsWith("topo-"))).toEqual([]);
    expect(ids(root)).toContain("route-leg-0");
  });

  it("says so once the map's own tiles have failed a few times, and not for a patch of contours", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    for (let i = 0; i < 10; i++) map.fire("error", { sourceId: "topo-contours" });
    for (let i = 0; i < 3; i++) map.fire("error", { sourceId: "openmaptiles" });
    await nextTick();
    expect(root.querySelector(".routemap__note")).toBeNull();
    map.fire("error", { sourceId: "openmaptiles" });
    await nextTick();
    expect(root.querySelector(".routemap__note")!.textContent).toBe("Map tiles couldn’t load. The route is still drawn.");
  });

  // offline, on a device that has never opened a map: MapLibre is kept from the first open on
  it("says the map needs a connection when MapLibre itself didn't arrive", async () => {
    fake.kitFails = true;
    const { root } = await mountRouteMap({}, { ready: (r) => r.querySelector(".routemap__note") !== null });
    expect(root.querySelector(".routemap__note")!.textContent).toBe("The map couldn’t load. It needs a connection the first time it opens.");
    expect(root.querySelector(".routemap__zoom")).toBeNull();
    expect(root.querySelector(".routemap__credit")).toBeNull();
  });

  it("says when this browser can't draw a map at all, and offers no zoom", async () => {
    fake.mapThrows = true;
    const { root } = await mountRouteMap({}, { ready: (r) => r.querySelector(".routemap__note") !== null });
    expect(root.querySelector(".routemap__note")!.textContent).toBe("This browser couldn’t draw the map.");
    expect(root.querySelector(".routemap__zoom")).toBeNull();
  });
});
