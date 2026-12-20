// A trip map with no route opens where the trail is (a first-time walkthrough, 2026-12-20:
// "Draw the route on the map" on a list linked to the Lost Coast Trail opened on the whole
// world). First that it has: the route, the day's places that know where they are, the trail's
// name asked of the place search (our /api/places, never the trail's own link), the world.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";
import type { MapPlace } from "~~/shared/places";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import { mountRouteMap } from "./helpers/routeMap";
import { PHOTON } from "./helpers/photonHits";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);

/** what the place search was asked, and how it answers: its hits, or a failure, when let */
const asked: string[] = [];
let answer: () => Promise<unknown> = async () => ({ places: [] });
registerEndpoint("/api/places", async (event) => {
  asked.push(String(getQuery(event).q ?? ""));
  return answer();
});
const LOST_COAST = PHOTON["Lost Coast Trail"]!;
const WORLD = { lon: 0, lat: 0, zoom: 1 };
const THERE = { lon: +(-124.24038).toFixed(4), lat: +(40.17805).toFixed(4), zoom: 13 };

afterEach(() => {
  asked.length = 0;
  answer = async () => ({ places: [] });
  vi.unstubAllGlobals();
  resetFake();
});

/** the map mounted with no route unless one is given, and where it stands */
async function open(props: { geometry?: string; trailName?: string; places?: MapPlace[]; distanceUnit?: "mi" | "km" }) {
  const { wrapper, root } = await mountRouteMap(props, { points: [] });
  const map = mapIn(root)!;
  const at = () => ({ lon: +map.getCenter().lng.toFixed(4), lat: +map.getCenter().lat.toFixed(4), zoom: +map.getZoom().toFixed(2) });
  return { wrapper, map, at };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
/** an answer held back until `found()` lets it come */
function later(places: unknown[]) {
  let found = () => {};
  const held = new Promise<void>((r) => (found = r));
  answer = async () => {
    await held;
    return { places };
  };
  return () => found();
}

describe("a map with no route, opening", () => {
  it("goes to the trail its name finds, close enough to see the paths", async () => {
    answer = async () => ({ places: LOST_COAST });
    const { at } = await open({ trailName: "Lost Coast Trail" });
    await vi.waitFor(() => expect(at()).toEqual(THERE), { interval: 10 });
    expect(asked).toEqual(["Lost Coast Trail"]);
  });

  it("is the world when the search finds nothing, or fails", async () => {
    const { at } = await open({ trailName: "Nowhere Trail" });
    await settle();
    expect(asked).toEqual(["Nowhere Trail"]);
    expect(at()).toEqual(WORLD);

    answer = async () => {
      throw new Error("photon is down");
    };
    const again = await open({ trailName: "Lost Coast Trail" });
    await settle();
    expect(again.at()).toEqual(WORLD);
  });

  it("is the world when that name is a street in five states", async () => {
    answer = async () => ({ places: PHOTON["Timberline Trail"] });
    const { at } = await open({ trailName: "Timberline Trail" });
    await settle();
    expect(asked).toEqual(["Timberline Trail"]);
    expect(at()).toEqual(WORLD);
  });

  it("leaves a map the reader has already moved where they put it", async () => {
    const found = later(LOST_COAST);
    const { map, at } = await open({ trailName: "Lost Coast Trail" });
    await vi.waitFor(() => expect(asked).toHaveLength(1), { interval: 10 });
    map.jumpTo({ center: [-120, 38], zoom: 6 });
    found();
    await settle();
    expect(at()).toEqual({ lon: -120, lat: 38, zoom: 6 });
  });

  it("doesn't jump a map that is moving as the answer comes", async () => {
    const found = later(LOST_COAST);
    const { map, at } = await open({ trailName: "Lost Coast Trail" });
    await vi.waitFor(() => expect(asked).toHaveLength(1), { interval: 10 });
    map.moving = true;
    found();
    await settle();
    expect(at()).toEqual(WORLD);
  });

  it("still goes to the trail after a restyle of a map nobody has moved", async () => {
    const found = later(LOST_COAST);
    const { wrapper, map, at } = await open({ trailName: "Lost Coast Trail", distanceUnit: "km" });
    await vi.waitFor(() => expect(asked).toHaveLength(1), { interval: 10 });
    // the trip read in miles: the ground drawn again in feet, a new style the map jumps to as it
    // loads, which moves nothing on a map still on the world
    await wrapper.setProps({ distanceUnit: "mi" });
    await vi.waitFor(() => expect(map.styles.length).toBe(2), { interval: 10 });
    await settle();
    expect(at()).toEqual(WORLD);
    found();
    await vi.waitFor(() => expect(at()).toEqual(THERE), { interval: 10 });
  });

  it("frames the day's places that know where they are, and asks nothing", async () => {
    const hotel: MapPlace = { id: "p1", label: "Hotel Bouton d’Or", what: "Check in", day: 1, kind: "stay", lat: 45.7922, lon: 6.9644 };
    const { at } = await open({ trailName: "Tour du Mont Blanc", places: [hotel] });
    await settle();
    expect(at()).toEqual({ lon: 6.9644, lat: 45.7922, zoom: 14 });
    expect(asked).toEqual([]);
  });

  it("asks nothing when there's a route to frame, or no name to look for", async () => {
    await mountRouteMap({ trailName: "Timberline Trail" });
    await open({});
    await settle();
    expect(asked).toEqual([]);
  });
});
