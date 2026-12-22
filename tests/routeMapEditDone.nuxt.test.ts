// An edit leaves the map where it was made (Ryan, 2026-12-08: "clicking done shouldn't zoom me
// out to the whole route map"), as each change saves and as shrinking the map leaves it.
//
// The map puts a new route in frame whole, and rightly for a file just imported: its pan and
// zoom were onto ground the new route may not touch. The line an edit saves comes back from the
// list the same way, as a new geometry, and was framed whole too, under somebody who had zoomed
// in to do the editing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { encodePolyline } from "~~/shared/polyline";
import type { Reshaped } from "~~/shared/routeEdit";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import { mountRouteMap, WALK } from "./helpers/routeMap";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
// an edit that asks the trails nothing: a rub takes no routing
vi.mock("~/utils/trails", () => ({ routeOnMapTrails: vi.fn(), snapToMapTrails: vi.fn() }));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  resetFake();
});

/** The map with a route to edit, looked at up close by hand, as an edit is made. */
async function zoomedIn() {
  const saved: Reshaped[] = [];
  const { wrapper, root } = await mountRouteMap({
    // the list takes the line and hands it back as the route's
    saveRoute: async (_old, r) => {
      if (typeof r === "string") return;
      saved.push(r);
      await wrapper.setProps({ geometry: r.geometry });
    },
  });
  const m = mapIn(root)!;
  m.jumpTo({ center: [WALK[2]!.lon, WALK[2]!.lat], zoom: 15 });
  const view = () => `${m.getCenter().lng},${m.getCenter().lat},${m.getZoom()}`;
  return { wrapper, root, m, view, saved };
}

describe("the map's view when the route changes", () => {
  it("stays where it was as an edit saves, and shrinking the map leaves it", async () => {
    const { wrapper, root, m, view, saved } = await zoomedIn();
    await wrapper.find('[aria-label="Edit the route"]').trigger("click");
    await vi.waitFor(() => expect(root.querySelector(".routemap__editbar")).not.toBeNull(), { timeout: 2_000, interval: 10 });
    m.jumpTo({ center: [WALK[2]!.lon, WALK[2]!.lat], zoom: 15 });
    const before = view();
    // nothing to press to keep a change, or to throw one away: undo does that
    const ways = () => wrapper.findAll(".routemap__editactions .btn").map((b) => b.text());
    expect(ways()).toEqual(["New segment", "Double back"]);

    // the eraser, rubbed from the third point of the walk off its end: the walk ends sooner
    await wrapper.find('[aria-label="Erase part of the line"]').trigger("click");
    const px = (i: number, t = 0) => {
      const a = m.project([WALK[i]!.lon, WALK[i]!.lat]);
      const b = m.project([WALK[i + 1]?.lon ?? WALK[i]!.lon, WALK[i + 1]?.lat ?? WALK[i]!.lat]);
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    };
    const from = px(2);
    m.fire("mousedown", {
      point: from,
      lngLat: { lng: WALK[2]!.lon, lat: WALK[2]!.lat },
      originalEvent: { button: 0, clientX: from.x, clientY: from.y },
      preventDefault: () => {},
    });
    for (const t of [0.25, 0.5, 0.75, 1]) window.dispatchEvent(new MouseEvent("pointermove", { clientX: px(2, t).x, clientY: px(2, t).y }));
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: px(3).x, clientY: px(3).y }));

    await vi.waitFor(() => expect(saved).toHaveLength(1), { interval: 10 });
    expect(root.querySelector(".routemap__editbar")).not.toBeNull();
    expect(view()).toBe(before);
    await wrapper.find(".routemap__expand").trigger("click");
    await vi.waitFor(() => expect(root.querySelector(".routemap__editbar")).toBeNull(), { interval: 10 });
    expect(saved).toHaveLength(1);
    expect((wrapper.props() as { geometry: string }).geometry).toBe(saved[0]!.geometry);
    expect(view()).toBe(before);
  });

  it("goes to the whole of a route swapped for another", async () => {
    const { wrapper, view } = await zoomedIn();
    const before = view();
    await wrapper.setProps({ geometry: encodePolyline(WALK.map((p) => ({ lat: p.lat + 0.2, lon: p.lon + 0.2 }))) });
    expect(view()).not.toBe(before);
  });
});

// The edit's own bar stands along the map's foot, where the opened map had framed the route's
// lower end: a route in two areas opened with the lower one under it.
describe("the map's view as the pen opens", () => {
  /** the opened map, 1200 by 800, and the edit's bar 48 tall and 12 up from its foot */
  function boxed() {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.matches(".routemap__editbar") ? new DOMRect(300, 740, 600, 48) : new DOMRect(0, 0, 1200, 800);
    });
  }
  afterEach(() => vi.restoreAllMocks());
  const open = async (moved: boolean) => {
    boxed();
    const { wrapper, root } = await mountRouteMap({ saveRoute: async () => {} });
    const m = mapIn(root)!;
    if (moved) m.jumpTo({ center: [WALK[0]!.lon, WALK[0]!.lat], zoom: 15 });
    await wrapper.find('[aria-label="Edit the route"]').trigger("click");
    await vi.waitFor(() => expect(root.querySelector(".routemap__editbar")).not.toBeNull(), { timeout: 2_000, interval: 10 });
    await new Promise((r) => setTimeout(r, 50));
    return m;
  };

  it("has the whole route clear of the edit's bar", async () => {
    const m = await open(false);
    const ys = WALK.map((p) => m.project([p.lon, p.lat]).y);
    expect(Math.max(...ys)).toBeLessThan(740);
    expect(Math.min(...ys)).toBeGreaterThan(0);
  });

  it("stays where the reader had put it", async () => {
    expect((await open(true)).getZoom()).toBe(15);
  });
});
