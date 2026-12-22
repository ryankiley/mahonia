// A map moved off what it frames offers the way back (Ryan, 2026-12-22: "I want a way on the
// map if I zoom too far away to center the content again"): a button that comes once the route,
// or a trip's places on a map with no route, is mostly out of view or half the size it was,
// frames it again when pressed, and goes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

const back = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__reframe");
/** a move of the reader's: one that doesn't say it's the map's own */
async function move(root: HTMLElement, to: { zoomBy?: number; lat?: number }) {
  const map = mapIn(root)!;
  const { lng, lat } = map.getCenter();
  map.jumpTo({ center: { lng, lat: to.lat ?? lat }, zoom: map.getZoom() + (to.zoomBy ?? 0) });
  await nextTick();
}
const place = (id: string, lat: number, lon: number) => ({ id, label: id, what: "Hotel", lat, lon, day: 1, kind: "stay" as const });

describe("the way back to what the map is of", () => {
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
