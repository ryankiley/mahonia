// The trip map leans back to show its ground (Ryan, 2026-12-09: "can we 3D tilt the map?"), by
// the 3D button under the zoom. What the button says and when the ground is laid; the look of
// the lean itself is the Browser pane's to show.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.restoreAllMocks();
  resetFake();
});

const buttonIn = (root: HTMLElement) => root.querySelector<HTMLButtonElement>(".routemap__tilt button")!;
const beat = () => new Promise((r) => setTimeout(r, 0));

describe("the trip map's tilt", () => {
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
