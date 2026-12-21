// The map draws the whole route, whether or not any of it has been planned.
//
// The legs are cut from the itinerary, so a route with no days had no legs — and the map
// drew nothing but its end pins on a sheet of contours. A file imported a minute ago, the
// one moment a person most wants to see where the line goes, was the moment the map had
// the least to show. The same held for the ground past the last planned day. So the
// whole track is drawn first as neutral ground, and each day's leg lands over its stretch.
//
// MapLibre draws the lines as layers of its style, so that is what's read here, off the
// fake map (helpers/fakeMapKit): which layers there are, in what order, and their paint.
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { mountRouteMap } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import { dayColorSequence } from "~~/shared/categories";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

/** Mount over the walk, with the days given, once the route is on the map. */
async function open(dayDistancesM: number[]) {
  const { wrapper, root } = await mountRouteMap({ dayDistancesM });
  const map = mapIn(root)!;
  const ours = () => map.layerIds().filter((id) => id.startsWith("route-"));
  return { map, ours, wrapper };
}

describe("the route on the map", () => {
  // The report: an imported route drew nothing on the map until a day was planned.
  it("is drawn as ground when no day has been planned", async () => {
    const t = await open([]);
    expect(t.ours()).toEqual(["route-ground-casing", "route-ground", "route-arrows"]);
    const line = t.map.getSource<{ data: GeoJSON.FeatureCollection }>("route")!.data;
    expect(line.features).toHaveLength(1);
    expect((line.features[0]!.geometry as GeoJSON.LineString).coordinates).toHaveLength(4);
  });

  // With a plan, the ground is still there UNDER the day — drawn first, so the coloured
  // leg lands on top of it and what stays visible is what nobody has claimed.
  it("keeps the ground under the day legs, ground first", async () => {
    const t = await open([800]);
    expect(t.ours()).toEqual(["route-ground-casing", "route-ground", "route-leg-casing-0", "route-leg-0", "route-arrows"]);
  });

  // Planning after the fact: the itinerary changing rebuilds the lines, and the ground
  // has to survive that rebuild rather than being drawn once at mount.
  it("survives the itinerary changing", async () => {
    const t = await open([]);
    await t.wrapper.setProps({ dayDistancesM: [800] });
    await nextTick();
    expect(t.ours().filter((id) => id === "route-ground")).toHaveLength(1);
    expect(t.ours()).toContain("route-leg-0");
    await t.wrapper.setProps({ dayDistancesM: [] });
    await nextTick();
    expect(t.ours()).toEqual(["route-ground-casing", "route-ground", "route-arrows"]);
  });

  // Over the ground and its roads, and under its NAMES, as a phone's own map draws a route
  // (Ryan, 2026-12-08: "should we allow names to draw over the map line?"): a village the
  // walk passes through keeps its name readable, on its halo, rather than cut by the line.
  // The circle round you is over the route, faint enough to read it through.
  it("is drawn over the ground and its roads, under every name on it", async () => {
    const t = await open([800]);
    const ids = t.map.layerIds();
    const ours = ["route-ground-casing", "route-ground", "route-leg-casing-0", "route-leg-0", "here-halo", "here-halo-edge"];
    const from = ids.indexOf(ours[0]!);
    expect(ids.slice(from, from + ours.length)).toEqual(ours);
    const types = ids.map((id) => t.map.getLayer(id)!.type);
    expect(types.slice(0, from)).not.toContain("symbol");
    expect(types.slice(from + ours.length).length).toBeGreaterThan(0);
    expect(new Set(types.slice(from + ours.length))).toEqual(new Set(["symbol"]));
  });
});

// THE ROUTE HAS AN EDGE. The ground has its own trails and contours, with the most detail
// exactly where the route matters: each line is drawn over a wider casing of its own, in a
// different colour from its fill. Which colour the edge is, is a palette call; that there
// is one is the obligation.
describe("each line on the map", () => {
  const pairs = [
    ["route-ground-casing", "route-ground"],
    ["route-leg-casing-0", "route-leg-0"],
  ];

  it("has a casing drawn under it, wider than it", async () => {
    const t = await open([800]);
    for (const [casing, line] of pairs) {
      const ids = t.map.layerIds();
      expect(ids.indexOf(casing!)).toBeLessThan(ids.indexOf(line!));
      expect(t.map.getPaintProperty(casing!, "line-width")).toBeGreaterThan(t.map.getPaintProperty(line!, "line-width") as number);
    }
  });

  // Each edge is worked out from its line's colour (utils/routeInk), so the colours have to
  // be real ones here: the tokens are given values on the page, as the stylesheet would.
  it("has a casing in a different colour from the line over it", async () => {
    const page = document.documentElement.style;
    const tokens = ["var(--map-route-ground)", ...dayColorSequence(1)].map((v) => /var\((--[\w-]+)\)/.exec(v)![1]!);
    tokens.forEach((name, i) => page.setProperty(name, ["rgb(143, 143, 143)", "rgb(224, 46, 150)"][i]!));
    onTestFinished(() => tokens.forEach((name) => page.removeProperty(name)));
    const t = await open([800]);
    for (const [casing, line] of pairs) {
      const [c, l] = [t.map.getPaintProperty(casing!, "line-color"), t.map.getPaintProperty(line!, "line-color")];
      expect(c).toBeTruthy();
      expect(l).toBeTruthy();
      expect(c).not.toBe(l);
    }
  });
});
