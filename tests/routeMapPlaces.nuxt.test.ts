// A day's places on the route map (Ryan, 2026-12-06: "show located places on the map
// too"): the ones picked from the place search, which know where they are, standing at
// their own coordinate in their kind's glyph. A press opens what it is, which day, where,
// and the way out to Google Maps the place's row has; it drops no pin on the route under
// it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { IconBed, IconBus } from "~/icons/central";
import { mountRouteMap } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

/** the days whose legs are drawn faded to the ground under them, by index */
const fadedDays = (root: HTMLElement) => {
  const map = mapIn(root)!;
  return map
    .layerIds()
    .filter((id) => /^route-leg-\d+$/.test(id) && map.getPaintProperty(id, "line-opacity") === 0)
    .map((id) => Number(id.slice("route-leg-".length)));
};

// beside the walk, off its line: a hotel down in the valley
const HOTEL = { id: "e1", label: "Hotel <b>Bouton</b> d'Or", what: "Hotel", lat: 45.38, lon: -121.7, day: 2, kind: "stay" as const };

async function mountWithPlace(places = [HOTEL]) {
  return mountRouteMap({ places }, { ready: (map) => map.querySelectorAll(".routemap__pin--place").length === places.length });
}

/** The glyph a pin stands in: the icon drawn inside its disc, under the balloon's own outline. */
const glyphOf = (pin: Element) => pin.querySelector("svg svg path")!.getAttribute("d");

describe("a day's located places on the route map", () => {
  it("stands each in its kind's glyph, pressed open to say what and which day, and the way to it", async () => {
    const { wrapper, root } = await mountWithPlace();
    const mark = root.querySelector<HTMLElement>(".routemap__pin--place")!;
    expect(glyphOf(mark)).toBe((IconBed[0]![1] as { d: string }).d);

    mark.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).not.toBeNull(), { interval: 25 });
    const popup = root.querySelector<HTMLElement>(".routemap__wp")!;
    // the place's name as the title, then the day and what it is that day, and no coordinate
    // (Ryan, 2026-12-08: "remove lat long"): where it is is the link's
    const lines = [...popup.querySelectorAll(".routemap__wptext > *")].map((l) => l.textContent);
    // a name somebody typed is text, never markup
    expect(lines).toEqual(["Hotel <b>Bouton</b> d'Or", "Day 2 · Hotel"]);
    expect(popup.querySelector("b")).toBeNull();
    const out = popup.querySelector<HTMLAnchorElement>("a")!;
    expect(out.textContent).toBe("Open in Google Maps");
    expect(out.href).toBe("https://www.google.com/maps/search/Hotel+%3Cb%3EBouton%3C%2Fb%3E+d'Or/@45.38000,-121.70000,17z");
    expect(out.target).toBe("_blank");
    // a press on a place is about the place: nothing is dropped on the route
    expect(wrapper.emitted("place")).toBeUndefined();
  });

  // Ryan, 2026-12-08: "don't [they] put the label off of the icon, too?" The place's name
  // stands beside its pin, as text, whatever was typed.
  it("wears its name beside its pin", async () => {
    const { root } = await mountWithPlace();
    const name = root.querySelector(".routemap__pin--place .routemap__pinname")!;
    expect(name.textContent).toBe("Hotel <b>Bouton</b> d'Or");
    expect(name.querySelector("b")).toBeNull();
  });

  // a waypoint is named only once somebody names it, and renaming it changes the name in place
  // rather than rebuilding the pins
  it("names a waypoint once it has a name, in place", async () => {
    const { wrapper, root } = await mountRouteMap(
      { waypoints: [{ id: "w1", kind: "water", alongM: 400 }] },
      { ready: (map) => map.querySelector(".routemap__pin") != null },
    );
    const pin = root.querySelector(".routemap__pin")!;
    expect(pin.querySelector(".routemap__pinname")).toBeNull();
    await wrapper.setProps({ waypoints: [{ id: "w1", kind: "water", alongM: 400, label: "Spring at the col" }] });
    await vi.waitFor(() => expect(pin.querySelector(".routemap__pinname")?.textContent).toBe("Spring at the col"), { interval: 25 });
    expect(root.querySelector(".routemap__pin")).toBe(pin);
  });

  // Ryan, 2026-12-07: "hotel is only one map pin not 7". A place several days name is one
  // pin, and its popup says each day it's on.
  it("stands a place several days name as one pin, saying each day", async () => {
    const again = { ...HOTEL, id: "e3", day: 3 };
    const shuttle = { id: "e4", label: "Hotel stop", what: "Bus", lat: 45.3801, lon: -121.7, day: 3, kind: "transport" as const };
    const { root } = await mountRouteMap(
      { places: [HOTEL, again, shuttle] },
      { ready: (map) => map.querySelectorAll(".routemap__pin--place").length > 0 },
    );
    expect(root.querySelectorAll(".routemap__pin--place")).toHaveLength(1);
    // the bed, not the bus: a night outranks the ride that gets you there
    const mark = root.querySelector<HTMLElement>(".routemap__pin--place")!;
    expect(glyphOf(mark)).toBe((IconBed[0]![1] as { d: string }).d);
    mark.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).not.toBeNull(), { interval: 25 });
    const facts = [...root.querySelectorAll(".routemap__wpfact")].map((l) => l.textContent);
    expect(facts).toEqual(["Day 2 · Hotel", "Day 3 · Hotel, Bus at Hotel stop"]);
  });

  it("follows the day's places as they're added, given a kind and removed", async () => {
    const { wrapper, root } = await mountWithPlace();
    const bus = { id: "e2", label: "Arnouva", what: "Bus", lat: 45.376, lon: -121.69, day: 1, kind: "transport" as const };
    await wrapper.setProps({ places: [HOTEL, bus] });
    await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin--place")).toHaveLength(2), { interval: 25 });
    // and a kind picked on the row redraws the place in its glyph
    await wrapper.setProps({ places: [{ ...HOTEL, kind: "transport" as const }, bus] });
    await vi.waitFor(() =>
      expect(glyphOf(root.querySelector(".routemap__pin--place")!)).toBe((IconBus[0]![1] as { d: string }).d),
    { interval: 25 });
    await wrapper.setProps({ places: [] });
    await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin--place")).toHaveLength(0), { interval: 25 });
  });
});

// The day chips under the map (Ryan, 2026-12-07: "have the map only show that one day"):
// a picked day keeps its own leg and marks, and the rest of the route is left as the
// ground line, so the day still reads as part of the walk.
describe("a day picked under the map", () => {
  const TWO_DAYS = { dayDistancesM: [700, 800] };
  const BAKERY = { id: "e2", label: "Bakery", what: "Breakfast", lat: 45.376, lon: -121.69, day: 1, kind: "food" as const };
  const ready = (root: HTMLElement) =>
    root.querySelectorAll(".routemap__pin--place").length === 2 && mapIn(root)?.getLayer("route-leg-1") != null;

  it("hides the other days' marks and fades their legs to the ground", async () => {
    const { root } = await mountRouteMap({ ...TWO_DAYS, places: [HOTEL, BAKERY], focusDay: 0 }, { ready });
    // told apart by glyph: the hotel (day 2) wears the bed, the bakery (day 1) doesn't
    const bed = (IconBed[0]![1] as { d: string }).d;
    const places = [...root.querySelectorAll<HTMLElement>(".routemap__pin--place")];
    const hotel = places.find((p) => glyphOf(p) === bed)!;
    const bakery = places.find((p) => p !== hotel)!;
    expect(bakery.classList.contains("is-away")).toBe(false);
    expect(hotel.classList.contains("is-away")).toBe(true);
    expect(fadedDays(root)).toEqual([1]);
    // its casing with it, or the faded day would still be drawn as its dark edge
    expect(mapIn(root)!.getPaintProperty("route-leg-casing-1", "line-opacity")).toBe(0);
  });

  it("shows everything again once the pick is cleared", async () => {
    const { wrapper, root } = await mountRouteMap({ ...TWO_DAYS, places: [HOTEL, BAKERY], focusDay: 1 }, { ready });
    expect(root.querySelectorAll(".routemap__pin.is-away")).toHaveLength(1);
    await wrapper.setProps({ focusDay: null });
    await vi.waitFor(() => expect(root.querySelectorAll(".routemap__pin.is-away")).toHaveLength(0), { interval: 25 });
    expect(fadedDays(root)).toEqual([]);
  });

  // Ryan, 2026-12-07: a popup left open over a pick pointed at a pin that had faded away, or
  // was flown past the map's edge, since a pick reframes the map and the fly makes no room
  // for it. So a pick closes it, even on a mark the picked day keeps.
  it("closes an open popup, even one on a mark the day keeps", async () => {
    const { wrapper, root } = await mountRouteMap({ ...TWO_DAYS, places: [HOTEL, BAKERY] }, { ready });
    const bed = (IconBed[0]![1] as { d: string }).d;
    const bakery = [...root.querySelectorAll<HTMLElement>(".routemap__pin--place")].find((p) => p.querySelector("path")!.getAttribute("d") !== bed)!;
    bakery.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).not.toBeNull(), { interval: 25 });

    await wrapper.setProps({ focusDay: 0 });
    expect(bakery.classList.contains("is-away")).toBe(false);
    await vi.waitFor(() => expect(root.querySelector(".routemap__wp")).toBeNull(), { interval: 25 });
  });
});

