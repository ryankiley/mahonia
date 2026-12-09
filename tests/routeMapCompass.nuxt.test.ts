// The trip map turns, and its compass says which way is up and turns it back (Ryan, 2026-12-08:
// "can the user rotate the map view? if not, we need to allow this"); the map's own names keep
// clear of the pins and their names (of a hotel's name printed through a town's: "some
// unfortunate collisions"); a fit keeps the route out from under the map's buttons and the
// pins' names on the map ("clicking on some things like day 4 don't avoid the map controls",
// "fit won't always fit names inside"); and a pin's card opens clear of them ("some map pin
// popovers openings collide with 'location isn't allowed' message").
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap, WALK } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  resetFake();
});

const compassIn = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__compass")!;

describe("the trip map's compass", () => {
  it("lets the map turn, and says which way is up as it does", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    expect(map.options.dragRotate).not.toBe(false);
    expect(compassIn(root).classList.contains("is-north")).toBe(true);
    expect(compassIn(root).getAttribute("aria-label")).toMatch(/^Facing north\./);

    map.setBearing(-100);
    await nextTick();
    expect(compassIn(root).classList.contains("is-north")).toBe(false);
    expect(compassIn(root).getAttribute("aria-label")).toMatch(/^Facing west\./);
    expect(compassIn(root).textContent?.trim()).toBe("W");
    // the dial turns the other way, so its mark stays on north
    expect(root.querySelector<SVGElement>(".routemap__dial")!.style.rotate).toBe("100deg");
  });

  it("turns the map back to north when pressed", async () => {
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    map.setBearing(60);
    await nextTick();
    compassIn(root).click();
    await nextTick();
    expect(map.getBearing()).toBe(0);
    expect(compassIn(root).classList.contains("is-north")).toBe(true);
  });

  // Ryan, 2026-12-09: "an apple trackpad can do rotate with two fingers ... can we too?" WebKit
  // hands a page the trackpad's two fingers as gesture events, with the turn in degrees
  // (clockwise is positive) and the pinch as a scale; MapLibre listens for neither.
  describe("under two fingers on a trackpad", () => {
    const gesture = (type: string, rotation: number, scale = 1) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      return Object.assign(e, { rotation, scale, clientX: 120, clientY: 90 });
    };
    const hostIn = (root: HTMLElement) => root.querySelector<HTMLElement>(".routemap__canvas")!;

    it("turns with the fingers, and the page keeps still", async () => {
      const { root } = await mountRouteMap();
      const map = mapIn(root)!;
      const start = gesture("gesturestart", 0);
      hostIn(root).dispatchEvent(start);
      expect(start.defaultPrevented).toBe(true);
      hostIn(root).dispatchEvent(gesture("gesturechange", 40));
      // the map's ground follows the fingers round: clockwise, which is a bearing to the west of north
      expect(map.getBearing()).toBeLessThan(-30);
      expect(map.getBearing()).toBeGreaterThanOrEqual(-40);
      hostIn(root).dispatchEvent(gesture("gestureend", 40));
      await nextTick();
      expect(compassIn(root).classList.contains("is-north")).toBe(false);
    });

    it("pinches the map nearer without turning it, a wobble of the fingers being no turn", async () => {
      const { root } = await mountRouteMap();
      const map = mapIn(root)!;
      const zoom = map.getZoom();
      hostIn(root).dispatchEvent(gesture("gesturestart", 0));
      hostIn(root).dispatchEvent(gesture("gesturechange", 3, 2));
      expect(map.getZoom()).toBeCloseTo(zoom + 1, 5);
      expect(map.getBearing()).toBe(0);
    });

    it("goes back to north when the fingers leave it nearly there", async () => {
      const { root } = await mountRouteMap();
      const map = mapIn(root)!;
      map.setBearing(30);
      hostIn(root).dispatchEvent(gesture("gesturestart", 0));
      hostIn(root).dispatchEvent(gesture("gesturechange", 32));
      expect(map.getBearing()).not.toBe(0);
      hostIn(root).dispatchEvent(gesture("gestureend", 32));
      expect(map.getBearing()).toBe(0);
    });

    it("leaves a phone's two fingers to the map's own touch handling", async () => {
      const { root } = await mountRouteMap();
      const map = mapIn(root)!;
      hostIn(root).dispatchEvent(new Event("touchstart", { bubbles: true }));
      const start = gesture("gesturestart", 0);
      hostIn(root).dispatchEvent(start);
      hostIn(root).dispatchEvent(gesture("gesturechange", 40));
      expect(start.defaultPrevented).toBe(false);
      expect(map.getBearing()).toBe(0);
    });
  });

  it("keeps a turned map turned when a day is picked and framed", async () => {
    const { wrapper, root } = await mountRouteMap({ dayDistancesM: [800] });
    const map = mapIn(root)!;
    map.setBearing(45);
    await wrapper.setProps({ focusDay: 0 });
    await nextTick();
    expect(map.getBearing()).toBe(45);
  });
});

describe("the room the pins keep among the map's own names", () => {
  it("holds a box the size of each pin and of its name, on the name's side, at the top of the style", async () => {
    measureNames({ w: 80, h: 16 });
    const { root } = await mountRouteMap(
      { waypoints: [{ id: "w1", kind: "water", alongM: 400, label: "Spring at the col" }] },
      { ready: (r) => r.querySelector(".routemap__pinname") != null },
    );
    const map = mapIn(root)!;
    type Room = { properties: { img: string; anchor: string; offset: [number, number] } };
    const rooms = () => map.getSource<{ data: { features: Room[] } }>("pin-room")?.data.features ?? [];
    await vi.waitFor(() => expect(rooms().length).toBe(2), { interval: 25 });

    expect(map.layerIds().at(-1)).toBe("pin-room");
    const [pin, name] = rooms().map((f) => f.properties);
    expect(pin).toMatchObject({ img: "room-23x23", anchor: "center", offset: [0, 0] });
    // the name's box starts past the marker's half and the gap, on its right
    expect(name!.img).toBe("room-80x16");
    expect(name!.anchor).toBe("left");
    expect(name!.offset[0]).toBeCloseTo(22.333 / 2 + 5, 2);
    expect(map.images.get("room-80x16")).toEqual({ width: 80, height: 16 });
  });
});

/** happy-dom lays nothing out: a pin's name measures as a browser would set it */
function measureNames(name?: { w: number; h: number }) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return name && this.classList.contains("routemap__pinname") ? name.w : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return name && this.classList.contains("routemap__pinname") ? name.h : 0;
  });
}
type Rect = { x: number; y: number; w: number; h: number };
/** the bars where the CSS stands them, in a 400 by 320 map at the window's corner */
const ZOOM_BAR: Rect = { x: 9, y: 9, w: 36, h: 72 };
const OUR_BAR: Rect = { x: 355, y: 9, w: 36, h: 72 };
const domRect = ({ x, y, w, h }: Rect) => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON() {} }) as DOMRect;
/** happy-dom lays nothing out: the map and its bars, and whatever else `more` places, by class;
 *  the boxes it returns are the ones it answers from */
function layOut(name?: { w: number; h: number }, more: Record<string, Rect> = {}) {
  const boxes: Record<string, Rect> = { routemap__canvas: { x: 0, y: 0, w: 400, h: 320 }, routemap__zoom: ZOOM_BAR, routemap__controls: OUR_BAR, ...more };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const cls = Object.keys(boxes).find((c) => this.classList.contains(c));
    return domRect(cls ? boxes[cls]! : { x: 0, y: 0, w: 0, h: 0 });
  });
  measureNames(name);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("routemap__canvas") ? 400 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("routemap__canvas") ? 320 : 0;
  });
  // to move something later
  return boxes;
}
const under = (p: { x: number; y: number }, r: Rect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

describe("a fit around the map's buttons and the pins' names", () => {
  it("frames a picked day with none of its route under the bars in the top corners", async () => {
    layOut();
    // up a valley side, along the top and down again: a day whose top corners are the map's
    const ARCH = [
      { lat: 45.37, lon: -121.7 },
      { lat: 45.39, lon: -121.7 },
      { lat: 45.39, lon: -121.66 },
      { lat: 45.37, lon: -121.66 },
    ];
    const { wrapper, root } = await mountRouteMap({ dayDistancesM: [10_000] }, { points: ARCH });
    await wrapper.setProps({ focusDay: 0 });
    await nextTick();
    const map = mapIn(root)!;
    for (const p of ARCH) {
      const at = map.project({ lng: p.lon, lat: p.lat });
      expect(under(at, ZOOM_BAR)).toBe(false);
      expect(under(at, OUR_BAR)).toBe(false);
    }
  });

  it("frames the route in the middle of the map's height while the credit is open along its foot", async () => {
    // the credit opens as the map does, across the foot, and folds to its (i) a moment later
    layOut(undefined, {
      routemap__attribution: { x: 20, y: 289, w: 371, h: 22 },
      "routemap__credit-toggle": { x: 369, y: 289, w: 22, h: 22 },
    });
    const { root } = await mountRouteMap();
    const map = mapIn(root)!;
    const ys = WALK.map((p) => map.project({ lng: p.lon, lat: p.lat }).y);
    expect(Math.min(...ys)).toBeCloseTo(320 - Math.max(...ys), 6);
  });

  it("leaves room for a tall name at the top of the map", async () => {
    // three lines of a long name, on the walk's last metre, which a fit puts at the top
    const NAME = { w: 60, h: 48 };
    layOut(NAME);
    const end = WALK.at(-1)!;
    const { wrapper, root } = await mountRouteMap(
      { dayDistancesM: [3000], waypoints: [{ id: "w1", kind: "water", alongM: 2500, label: "Source of the long stream" }] },
      { ready: (r) => r.querySelector(".routemap__pinname") != null },
    );
    await wrapper.setProps({ focusDay: 0 });
    await nextTick();
    const at = mapIn(root)!.project({ lng: end.lon, lat: end.lat });
    expect(at.y - NAME.h / 2).toBeGreaterThanOrEqual(4);
    // and the walk is all on the map, the end with it
    expect(at.x).toBeLessThanOrEqual(400);
  });
});

describe("a pin's card, opened clear of what floats over the map", () => {
  /** a pin pressed open, its card laid out at `card` (its face at `face`, which a card opened
   *  from its corner steps out from it), with the location line at the map's foot */
  const FINDING = { state: "asking", fix: null, message: "Finding you…" } as const;
  async function openCard(
    card: Rect,
    here: { state: "asking" | "off"; fix: null; message: string | null } = FINDING,
    face: Rect = card,
  ) {
    layOut(undefined, {
      "maplibregl-popup": card,
      "maplibregl-popup-content": face,
      routemap__here: { x: 120, y: 284, w: 160, h: 28 },
    });
    const { wrapper, root } = await mountRouteMap(
      { here, waypoints: [{ id: "w1", kind: "water", alongM: 400 }] },
      { ready: (r) => r.querySelector(".routemap__pin") != null },
    );
    const pan = vi.spyOn(mapIn(root)!, "panBy");
    root.querySelector(".routemap__pin")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector(".maplibregl-popup")).not.toBeNull(), { interval: 25 });
    return Object.assign(pan, { wrapper });
  }

  it("pans the map up until a card reaching the foot stands 8 above the location line", async () => {
    // the card's foot at 300, the line's top at 284
    const pan = await openCard({ x: 100, y: 120, w: 220, h: 180 });
    expect(pan).toHaveBeenCalledWith([0, 24], expect.anything(), expect.anything());
  });

  it("pans an open card up off the location line when the line arrives after it", async () => {
    const pan = await openCard({ x: 100, y: 120, w: 220, h: 180 }, { state: "off", fix: null, message: null });
    expect(pan).not.toHaveBeenCalled();
    await pan.wrapper.setProps({ here: FINDING });
    await vi.waitFor(() => expect(pan).toHaveBeenCalledWith([0, 24], expect.anything(), expect.anything()), { interval: 25 });
  });

  it("pans the map up until a card hanging off the map's foot stands 8 above it", async () => {
    // a card clear of the line, its foot at 330 on a map 320 tall, under our bar (its foot at 81)
    const pan = await openCard({ x: 290, y: 150, w: 100, h: 180 });
    expect(pan).toHaveBeenCalledWith([0, 18], expect.anything(), expect.anything());
  });

  it("pans the map down until a card reaching the top stands 8 under the zoom bar", async () => {
    // the card's top at 40, the bar's foot at 81
    const pan = await openCard({ x: 10, y: 40, w: 220, h: 150 });
    expect(pan).toHaveBeenCalledWith([0, -49], expect.anything(), expect.anything());
  });

  it("pans the map right until a card stepped out past the map's left side stands 8 in from it", async () => {
    // a pin at the map's left edge, its card opened from the corner and stepped out 35 left
    const pan = await openCard({ x: 10, y: 120, w: 220, h: 150 }, FINDING, { x: -25, y: 120, w: 220, h: 150 });
    expect(pan).toHaveBeenCalledWith([-33, 0], expect.anything(), expect.anything());
  });

  it("pans the map left until a card stepped out past the map's right side stands 8 in from it", async () => {
    // the card's face ends at 420 on a map 400 wide
    const pan = await openCard({ x: 165, y: 120, w: 220, h: 150 }, FINDING, { x: 200, y: 120, w: 220, h: 150 });
    expect(pan).toHaveBeenCalledWith([28, 0], expect.anything(), expect.anything());
  });
});

describe("the pins' names, laid out again as what floats over the map moves", () => {
  it("shows a name the open credit hid once the credit has folded to its (i)", async () => {
    // an open credit as big as the map, so it covers the name wherever the fit puts it
    const boxes = layOut({ w: 80, h: 16 }, { routemap__attribution: { x: 0, y: 0, w: 400, h: 320 } });
    const { root } = await mountRouteMap(
      { waypoints: [{ id: "w1", kind: "water", alongM: 400, label: "Spring at the col" }] },
      { ready: (r) => r.querySelector(".routemap__pinname") != null },
    );
    const tag = root.querySelector(".routemap__pinname")!;
    await vi.waitFor(() => expect(tag.classList.contains("is-crowded")).toBe(true), { interval: 25 });

    boxes.routemap__attribution = { x: 369, y: 289, w: 22, h: 22 };
    root.querySelector(".routemap__attribution")!.dispatchEvent(new Event("transitionend", { bubbles: true }));
    await vi.waitFor(() => expect(tag.classList.contains("is-crowded")).toBe(false), { interval: 25 });
  });
});
