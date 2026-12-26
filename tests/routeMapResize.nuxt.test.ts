// The route map as its box changes size: opened, closed, and put away with its tab.
//
// The camera through an expand and a close (Ryan, 2026-12-08: "make sure the map fully
// resizes smoothly. Especially when settling from expanded state back").
//
// Opening and closing move the camera themselves: the picture starts where it stood in the page
// and glides on the clip's beat, and a close lands it where the page's map will show it. The map's
// ResizeObserver re-frames the route on any new size, and both moves give it one: it jumped the
// picture to its end on the first frame of an open, and snapped it again once a close had landed.
// What's pinned here is that a report of the size a move causes, in the frames that move owns,
// leaves its camera alone, and that the next report after it is a resize like any other.
//
// The frames are held, so a report lands exactly where the browser's would: in the frame after
// the box changed, before the move has finished.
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

/** Frames that wait to be let go, so a test can act between two of them. */
const frames: FrameRequestCallback[] = [];
let holding = false;
function stubFrames() {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    if (holding) frames.push(cb);
    else setTimeout(() => cb(performance.now()), 0);
    return 0;
  });
}
function letFramesGo() {
  holding = false;
  for (const cb of frames.splice(0)) cb(performance.now());
}

async function mountMap(props: { waypoints?: { id: string; kind: string; alongM: number }[] } = {}) {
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
  stubFrames();
  const wrapper = mount(RouteMap, {
    props: { geometry: encodePolyline(WALK), dayDistancesM: [], ...props },
    attachTo: document.body,
  });
  const root = wrapper.element as HTMLElement;
  await vi.waitFor(() => expect(mapIn(root)?.getLayer("route-ground")).toBeDefined(), { interval: 25 });
  const figure = root.querySelector(".routemap")!;
  return {
    press: () => wrapper.find(".routemap__expand").trigger("click"),
    expanded: () => figure.classList.contains("is-expanded"),
    /** the clip is on its first frame, put where the map stands with no transition */
    clipStarting: () => root.querySelector(".routemap__frame.is-clip-start") != null,
    /** how many times the map has been painted at once (MapLibre's redraw) */
    painted: () => mapIn(root)!.redraws,
    pins: () => root.querySelectorAll(".routemap__pin").length,
    dots: () => root.querySelectorAll(".routemap__pin.is-dot").length,
    // the map's camera, which a new framing moves
    view: () => {
      const m = mapIn(root)!;
      const c = m.getCenter();
      return `${c.lng},${c.lat},${m.getZoom()}`;
    },
  };
}

// Ryan, 2026-12-08: "resizing the viewport makes the map flicker". A canvas given a new size is
// wiped, and MapLibre paints it again on its next frame, a frame too late: the one in between
// showed nothing. The size is reported before that frame is shown, and the map is painted then.
describe("the route map's picture when its box changes", () => {
  it("is painted again as the new size is reported, not a frame later", async () => {
    const map = await mountMap();
    const before = map.painted();
    box = { width: 700, height: 318 };
    report!();
    expect(map.painted()).toBe(before + 1);
    // a map put away with its tab has no box, and nothing to paint
    box = { width: 0, height: 0 };
    report!();
    expect(map.painted()).toBe(before + 1);
  });
});

describe("the route map's camera through an expand and a close", () => {
  it("opens from where the picture stood, the size the window gives it re-framing nothing", async () => {
    const map = await mountMap();
    holding = true;
    await map.press();
    // parked on the clip's first frame: the map is full size, and the camera stands the picture
    // where it stood in the page
    await vi.waitFor(() => expect(map.clipStarting()).toBe(true), { interval: 5 });
    const start = map.view();
    box = { width: 1280, height: 800 };
    report!();
    expect(map.view()).toBe(start);
    letFramesGo();
  });

  it("lands a close where it closed onto, and re-frames on the next resize after it", async () => {
    const map = await mountMap();
    await map.press();
    await vi.waitFor(() => expect(map.clipStarting()).toBe(false), { interval: 5 });
    holding = true;
    await map.press();
    await vi.waitFor(() => expect(map.expanded()).toBe(false), { timeout: 2_000, interval: 5 });
    // back in the page, in the frame after: the observer reports the page's size
    const landed = map.view();
    box = { width: 990, height: 318 };
    report!();
    expect(map.view()).toBe(landed);

    // the move over, a resize is the page's again, and frames the route
    letFramesGo();
    await new Promise((r) => setTimeout(r, 20));
    box = { width: 700, height: 318 };
    report!();
    expect(map.view()).not.toBe(landed);
  });
});

// Put away is not resized (Ryan, 2026-12-07: "I've noticed some lag" switching tabs). The
// editor keeps its Trip tab mounted and hides it, and a hidden map's box is 0×0. The map
// framed the route to that box, then framed it back at the next look at the tab: the zoom
// and the tiles redone, and every pin that had given way to a neighbour standing up while
// hidden, then shrinking to its dot again in front of you, on every switch to Trip.
describe("a route map put away with its tab", () => {
  it("keeps its view and its dots while hidden, so showing it again changes nothing", async () => {
    // two waypoints twenty metres apart: at the route's framing the second gives way to a dot
    const map = await mountMap({
      waypoints: [
        { id: "a", kind: "water", alongM: 600 },
        { id: "b", kind: "water", alongM: 620 },
      ],
    });
    await vi.waitFor(() => expect(map.pins()).toBe(2), { interval: 25 });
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
