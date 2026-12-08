// A map put away is not a map resized (Ryan, 2026-12-07: "I've noticed some lag" switching
// tabs). The editor keeps its Trip tab mounted and hides it, and a hidden map's box is 0×0.
// The map framed the route to that box, then framed it back at the next look at the tab: the
// zoom and the tiles redone, and every pin that had given way to a neighbour standing up while
// hidden, then shrinking to its dot again in front of you, on every switch to Trip.
//
// Mounted here rather than through helpers/routeMap, whose ResizeObserver does nothing: this
// suite is about what the map does when its observer reports.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import RouteMap from "~/components/RouteMap.client.vue";
import { encodePolyline } from "~~/shared/polyline";
import { WALK } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetFake();
});

/** The map's box, as the browser would size it: what the map reads and what the observer reports. */
let box = { width: 990, height: 318 };
let report: (() => void) | undefined;

async function mountMap() {
  box = { width: 990, height: 318 };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => box.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => box.height);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        report = () => this.cb([{ contentRect: { ...box } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // two waypoints twenty metres apart: at the route's framing the second gives way to a dot
  const wrapper = mount(RouteMap, {
    props: {
      geometry: encodePolyline(WALK),
      dayDistancesM: [],
      waypoints: [
        { id: "a", kind: "water", alongM: 600 },
        { id: "b", kind: "water", alongM: 620 },
      ],
    },
    attachTo: document.body,
  });
  const root = wrapper.element as HTMLElement;
  await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin")).toHaveLength(2), { interval: 25 });
  return {
    dots: () => root.querySelectorAll(".routemap__pin.is-dot").length,
    // the map's camera, which a new framing moves
    view: () => {
      const m = mapIn(root)!;
      const c = m.getCenter();
      return `${c.lng},${c.lat},${m.getZoom()}`;
    },
  };
}

describe("a route map put away with its tab", () => {
  it("keeps its view and its dots while hidden, so showing it again changes nothing", async () => {
    const map = await mountMap();
    expect(map.dots()).toBe(1);
    const shown = map.view();

    box = { width: 0, height: 0 };
    report!();
    expect(map.dots()).toBe(1);
    expect(map.view()).toBe(shown);

    box = { width: 990, height: 318 };
    report!();
    expect(map.dots()).toBe(1);
    expect(map.view()).toBe(shown);
  });
});
