// An edit leaves the map where it was made (Ryan, 2026-12-08: "clicking done shouldn't zoom me
// out to the whole route map"), as each change saves and as shrinking the map leaves it.
//
// The map puts a new route in frame whole, and rightly for a file just imported: its pan and
// zoom were onto ground the new route may not touch. The line an edit saves comes back from the
// list the same way, as a new geometry, and was framed whole too, under somebody who had zoomed
// in to do the editing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { decodePolyline, encodePolyline } from "~~/shared/polyline";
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
    await vi.waitFor(() => expect(root.querySelector(".routemap__tools")).not.toBeNull(), { timeout: 2_000, interval: 10 });
    m.jumpTo({ center: [WALK[2]!.lon, WALK[2]!.lat], zoom: 15 });
    const before = view();
    // a trip of one day has no days to list, and nothing to press to keep a change or throw one
    // away: undo does that
    expect(root.querySelector(".routemap__editbar")).toBeNull();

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
    expect(root.querySelector(".routemap__tools")).not.toBeNull();
    expect(view()).toBe(before);
    await wrapper.find(".routemap__expand").trigger("click");
    await vi.waitFor(() => expect(root.querySelector(".routemap__tools")).toBeNull(), { interval: 10 });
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
    const { wrapper, root } = await mountRouteMap({ saveRoute: async () => {}, segmentDays: () => ({ of: [[0, 1]], said: false, count: 2 }) });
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

// The offer stands on the map where the line ends, while the pen is out: in the bar it read as
// the whole list's (Ryan, 2026-12-21).
describe("Double back, on the map", () => {
  it("comes with the pen at the last line's end, and goes once the walk is back at its start", async () => {
    const { wrapper, root, saved } = await zoomedIn();
    const tag = () => root.querySelector<HTMLButtonElement>(".routemap__back");
    await wrapper.find('[aria-label="Edit the route"]').trigger("click");
    await vi.waitFor(() => expect(root.querySelector(".routemap__tools")).not.toBeNull(), { timeout: 2_000, interval: 10 });
    expect(tag()).toBeNull();
    await wrapper.find('[aria-label="Draw a line"]').trigger("click");
    await vi.waitFor(() => expect(tag()).not.toBeNull(), { interval: 10 });
    tag()!.click();
    await vi.waitFor(() => expect(saved).toHaveLength(1), { interval: 10 });
    const line = decodePolyline(saved[0]!.geometry);
    expect(line.at(-1)).toEqual(line[0]);
    await vi.waitFor(() => expect(tag()).toBeNull(), { timeout: 2_000, interval: 10 });
  });
});

// "draw it on the map" beside a trail link (RouteStart) opens the map with the pen out
describe("drawing asked for from outside the map", () => {
  it("opens the edit on the day asked for", async () => {
    const { wrapper, root } = await mountRouteMap(
      { dayDistancesM: [0, 0, 0], saveRoute: async () => {}, segmentDays: () => ({ of: [], said: false, count: 3 }) },
      { points: [], ready: (r) => r.querySelector(".routemap__draw") != null },
    );
    void (wrapper.vm as unknown as { draw: (day?: number) => Promise<void> }).draw(1);
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Draw day 2"]')?.getAttribute("aria-pressed")).toBe("true"), { timeout: 2_000, interval: 10 });
    expect(root.querySelector('[aria-label="Draw day 1"]')?.getAttribute("aria-pressed")).toBe("false");
  });
});
