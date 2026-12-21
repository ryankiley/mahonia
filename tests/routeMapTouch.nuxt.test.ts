// A finger on the route map is the map's, as on a phone's own map: one pans it, inline or
// expanded (Ryan, 2026-12-08: "On mobile I can't pan the map without two fingers"). It was the
// page's while the map sat in the page, so a swipe down the page could cross its strip.
//
// A wheel is the page's while the map is inline, so a page scrolled past it doesn't stop to
// zoom it: it zooms the map only with ⌘ or Ctrl held, which is also how a trackpad reports a
// pinch. Expanded, the map IS the page, and the wheel zooms it. A mouse drags the map either
// way: a drag is how a mouse pans, and it takes no scroll from anyone.
//
// What's read here is the handlers' state on the (fake) map, which is what MapLibre decides
// who a gesture belongs to by.
//
// Also pinned: the close's wait. It re-parks the map after the clip's slide, which under
// reduced motion or from the keyboard (Escape) is no slide at all — and the map used to sit
// over the page for the full beat anyway.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { mountRouteMap } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

/** Which media queries match, per case. */
let matching = new Set<string>();
beforeEach(() => {
  matching = new Set();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: matching.has(q),
        media: q,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  delete document.documentElement.dataset.input;
});

async function open(props: Parameters<typeof mountRouteMap>[0] = {}) {
  const { wrapper, root } = await mountRouteMap(props);
  const map = mapIn(root)!;
  return {
    wrapper,
    oneFingerPans: () => !map.cooperativeGestures.isEnabled(),
    /** whether a wheel over the map, with these keys held, is the map's: set as it passes the
     *  frame on its way down, before MapLibre's own handler on the canvas reads it */
    wheelZooms: (keys: { metaKey?: boolean; ctrlKey?: boolean } = {}) => {
      const wheel = new WheelEvent("wheel", { bubbles: true });
      // happy-dom's WheelEvent drops the keys it's given, so they're put on the event itself
      for (const [key, held] of Object.entries(keys)) Object.defineProperty(wheel, key, { value: held });
      root.querySelector(".maplibregl-canvas-container")!.dispatchEvent(wheel);
      return map.scrollZoom.isEnabled();
    },
    dragPans: () => map.dragPan.isEnabled(),
    // the figure carries the state classes (see the template); the mount's root element
    // is a wrapper around it, so it's found rather than assumed
    expanded: () => wrapper.element.querySelector(".routemap")!.classList.contains("is-expanded"),
    expand: () => wrapper.find(".routemap__expand").trigger("click"),
    /** the edit's own bar is up */
    editing: () => wrapper.findAll("button").some((b) => b.text() === "Done"),
  };
}
const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

describe("a gesture on the route map", () => {
  it("pans the map under one finger, inline and expanded", async () => {
    matching.add("(pointer: coarse)");
    const m = await open();
    expect(m.oneFingerPans()).toBe(true);
    await m.expand();
    expect(m.expanded()).toBe(true);
    expect(m.oneFingerPans()).toBe(true);
  });

  it("leaves a wheel to the page while the map is inline, unless ⌘ or Ctrl is held", async () => {
    const m = await open();
    expect(m.wheelZooms()).toBe(false);
    expect(m.wheelZooms({ metaKey: true })).toBe(true);
    // a trackpad's pinch
    expect(m.wheelZooms({ ctrlKey: true })).toBe(true);
    expect(m.wheelZooms()).toBe(false);
    await m.expand();
    expect(m.wheelZooms()).toBe(true);
    document.documentElement.dataset.input = "keyboard";
    escape();
    await vi.waitFor(() => expect(m.expanded()).toBe(false));
    expect(m.wheelZooms()).toBe(false);
  });

  it("drags the map everywhere with a mouse, as it always has", async () => {
    const m = await open();
    expect(m.dragPans()).toBe(true);
    await m.expand();
    expect(m.dragPans()).toBe(true);
  });
});

describe("closing the expanded map", () => {
  // the 630ms beat is for watching the clip slide home; with no slide there is nothing
  // to wait for
  it("is immediate from the keyboard", async () => {
    const m = await open();
    await m.expand();
    document.documentElement.dataset.input = "keyboard";
    escape();
    await Promise.resolve();
    expect(m.expanded()).toBe(false);
  });

  it("is immediate under reduced motion", async () => {
    matching.add("(prefers-reduced-motion: reduce)");
    const m = await open();
    await m.expand();
    await m.expand(); // the same button shrinks it
    await Promise.resolve();
    expect(m.expanded()).toBe(false);
  });

  it("waits out the slide for a pointer, with motion on", async () => {
    const m = await open();
    await m.expand();
    await m.expand();
    await Promise.resolve();
    expect(m.expanded()).toBe(true); // still sliding home
    await vi.waitFor(() => expect(m.expanded()).toBe(false), { timeout: 2_000 });
  });

  // the edit started in the window as it closed, and was left in the page's small map, whose
  // buttons and gestures aren't the edit's
  it("opens back out for an edit asked for while it slides home", async () => {
    const m = await open({ saveRoute: async () => {} });
    await m.expand();
    await m.expand();
    expect(m.expanded()).toBe(true); // still sliding home
    await m.wrapper.get('[aria-label="Edit the route"]').trigger("click");
    await vi.waitFor(() => expect(m.editing()).toBe(true), { timeout: 2_000 });
    await new Promise((r) => setTimeout(r, 900)); // past the close's own beat
    expect(m.editing()).toBe(true);
    expect(m.expanded()).toBe(true);
  });
});
