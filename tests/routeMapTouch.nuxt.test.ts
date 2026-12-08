// The inline route map gives one finger back to the page on a phone.
//
// A map that pans under one finger takes every swipe down the page that crosses its 320px
// strip: the terrain moves, and the page stops scrolling under your thumb. So while the map
// sits in the page its gestures are cooperative (MapLibre's own handler): one finger scrolls
// the page and two pan and pinch the map, and a wheel scrolls the page unless ⌘ or Ctrl is
// held. Expanded, the map IS the page, and every gesture is the map's. A mouse drags it
// either way: a drag is how a mouse pans, and it takes no scroll from anyone.
//
// What's read here is the handlers' state on the (fake) map, which is what MapLibre decides
// who a finger belongs to by.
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

async function open() {
  const { wrapper, root } = await mountRouteMap({});
  const map = mapIn(root)!;
  return {
    wrapper,
    oneFingerPans: () => !map.cooperativeGestures.isEnabled(),
    dragPans: () => map.dragPan.isEnabled(),
    // the figure carries the state classes (see the template); the mount's root element
    // is a wrapper around it, so it's found rather than assumed
    expanded: () => wrapper.element.querySelector(".routemap")!.classList.contains("is-expanded"),
    expand: () => wrapper.find(".routemap__expand").trigger("click"),
  };
}
const escape = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

describe("one finger on the route map", () => {
  it("belongs to the page while the map is inline", async () => {
    matching.add("(pointer: coarse)");
    const m = await open();
    expect(m.oneFingerPans()).toBe(false);
  });

  it("pans the map once it's expanded, and goes back to the page when it shrinks", async () => {
    matching.add("(pointer: coarse)");
    const m = await open();
    await m.expand();
    expect(m.expanded()).toBe(true);
    expect(m.oneFingerPans()).toBe(true);
    document.documentElement.dataset.input = "keyboard";
    escape();
    await vi.waitFor(() => expect(m.expanded()).toBe(false));
    expect(m.oneFingerPans()).toBe(false);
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
});
