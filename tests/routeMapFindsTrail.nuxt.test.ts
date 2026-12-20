// A trip map with no route opens where the trail is (a first-time walkthrough, 2026-12-20:
// "Draw the route on the map" on a list linked to the Lost Coast Trail opened on the whole
// world). First that it has: the route, the day's places that know where they are, the trail's
// name asked of the place search (our /api/places, never the trail's own link), the world.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";
import RouteMap from "~/components/RouteMap.client.vue";
import { encodePolyline } from "~~/shared/polyline";
import type { MapPlace } from "~~/shared/places";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import { WALK } from "./helpers/routeMap";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);

/** what the place search was asked, and how it answers: a hit, nothing, or a failure, when let */
const asked: string[] = [];
let answer: () => Promise<unknown> = async () => ({ places: [] });
registerEndpoint("/api/places", async (event) => {
  asked.push(String(getQuery(event).q ?? ""));
  return answer();
});
const TRAILHEAD = { name: "Lost Coast Trail", detail: "Path · Humboldt County, California", lat: 40.0274, lon: -124.0727 };

afterEach(() => {
  asked.length = 0;
  answer = async () => ({ places: [] });
  vi.unstubAllGlobals();
  resetFake();
});

async function open(props: { geometry?: string; trailName?: string; places?: MapPlace[] }) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const wrapper = mount(RouteMap, { props: { geometry: "", dayDistancesM: [], ...props }, attachTo: document.body });
  const root = wrapper.element as HTMLElement;
  await vi.waitFor(() => expect(mapIn(root)?.getLayer("route-ground")).toBeDefined(), { interval: 10 });
  const map = mapIn(root)!;
  const at = () => ({ lon: +map.getCenter().lng.toFixed(4), lat: +map.getCenter().lat.toFixed(4), zoom: +map.getZoom().toFixed(2) });
  return { wrapper, map, at };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("a map with no route, opening", () => {
  it("goes to the trail its name finds, close enough to see the paths", async () => {
    answer = async () => ({ places: [TRAILHEAD] });
    const { at } = await open({ trailName: "Lost Coast Trail" });
    await vi.waitFor(() => expect(at()).toEqual({ lon: -124.0727, lat: 40.0274, zoom: 13 }), { interval: 10 });
    expect(asked).toEqual(["Lost Coast Trail"]);
  });

  it("is the world when the search finds nothing, or fails", async () => {
    const { at } = await open({ trailName: "Nowhere Trail" });
    await settle();
    expect(asked).toEqual(["Nowhere Trail"]);
    expect(at()).toEqual({ lon: 0, lat: 0, zoom: 1 });

    answer = async () => {
      throw new Error("photon is down");
    };
    const again = await open({ trailName: "Lost Coast Trail" });
    await settle();
    expect(again.at()).toEqual({ lon: 0, lat: 0, zoom: 1 });
  });

  it("leaves a map the reader has already moved where they put it", async () => {
    let found = () => {};
    const later = new Promise<void>((r) => (found = r));
    answer = async () => {
      await later;
      return { places: [TRAILHEAD] };
    };
    const { map, at } = await open({ trailName: "Lost Coast Trail" });
    await vi.waitFor(() => expect(asked).toHaveLength(1), { interval: 10 });
    map.jumpTo({ center: [-120, 38], zoom: 6 });
    found();
    await settle();
    expect(at()).toEqual({ lon: -120, lat: 38, zoom: 6 });
  });

  it("frames the day's places that know where they are, and asks nothing", async () => {
    const hotel: MapPlace = { id: "p1", label: "Hotel Bouton d’Or", what: "Check in", day: 1, kind: "stay", lat: 45.7922, lon: 6.9644 };
    const { at } = await open({ trailName: "Tour du Mont Blanc", places: [hotel] });
    await settle();
    expect(at()).toEqual({ lon: 6.9644, lat: 45.7922, zoom: 14 });
    expect(asked).toEqual([]);
  });

  it("asks nothing when there's a route to frame, or no name to look for", async () => {
    await open({ geometry: encodePolyline(WALK), trailName: "Timberline Trail" });
    await open({});
    await settle();
    expect(asked).toEqual([]);
  });
});
