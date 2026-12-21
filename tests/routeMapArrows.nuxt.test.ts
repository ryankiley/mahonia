// The arrows on the trip map (app/utils/routeArrows): which way the walk goes, and both ways along
// ground it goes back over, which as one line looked walked once; on the map filling the window
// only, not on the page's small one (both Ryan, 2026-12-21).
import { enableAutoUnmount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { mapIn, resetFake } from "./helpers/fakeMapKit";
import { mountRouteMap } from "./helpers/routeMap";
import { joinPieces } from "~~/shared/polyline";
import { at, east, en } from "./helpers/trailTiles";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));

/** a kilometre out along a line, and back */
const OUT_AND_BACK = [...east(1000), ...[...east(1000)].reverse().slice(1)];

enableAutoUnmount(afterEach);
afterEach(resetFake);

async function open(points = OUT_AND_BACK, props: Parameters<typeof mountRouteMap>[0] = {}) {
  const { wrapper, root } = await mountRouteMap(props, { points });
  /** each stretch with arrows: both ways or one, and its ends in metres east of the start */
  const arrows = () =>
    mapIn(root)!
      .getSource<{ data: GeoJSON.FeatureCollection<GeoJSON.LineString> }>("route-arrows")!
      .data.features.map((f) => {
        const east = f.geometry.coordinates.map(([lon, lat]) => Math.round(en({ lon: lon!, lat: lat! }).e / 100) * 100);
        return `${String(f.properties!.icon).startsWith("route-arrows ") ? "both" : "one"} ${east[0]}-${east.at(-1)}`;
      })
      // a day ends within a step or two of the turn, and what's left of it holds no pill
      .filter((s) => !/ (\d+)-\1$/.test(s));
  /** the expand button, pressed: the map fills the window, or goes back into the page */
  const press = () => wrapper.find(".routemap__expand").trigger("click");
  return { arrows, press, wrapper };
}

describe("the arrows on the route", () => {
  it("are on the map filling the window, and not on the page's", async () => {
    const t = await open();
    expect(t.arrows()).toEqual([]);
    await t.press();
    expect(t.arrows()).toEqual(["both 1000-0"]);
    // a press while it is still opening is the same press
    await vi.waitFor(async () => {
      await t.press();
      expect(t.arrows()).toEqual([]);
    });
  });

  it("point one way along a walk that never doubles back", async () => {
    const t = await open([...east(1000), at(1000, 800)]);
    await t.press();
    expect(t.arrows()).toEqual(["one 0-1000"]);
  });

  it("point the picked day's own way along ground it shares with another", async () => {
    const t = await open(OUT_AND_BACK, { dayDistancesM: [1000, 1000] });
    await t.press();
    expect(t.arrows()).toEqual(["both 1000-0"]);
    await t.wrapper.setProps({ focusDay: 0 });
    await nextTick();
    expect(t.arrows()).toEqual(["one 0-1000"]);
    await t.wrapper.setProps({ focusDay: 1 });
    await nextTick();
    expect(t.arrows()).toEqual(["one 1000-0"]);
    // a rest day has no walk to point along
    await t.wrapper.setProps({ dayDistancesM: [1000, 1000, 0], focusDay: 2 });
    await nextTick();
    expect(t.arrows()).toEqual([]);
  });

  it("never cross from one part of a route to the next", async () => {
    // a kilometre, and another that starts 5 km north of its end
    const parts = [east(1000), [at(1000, 5000), at(2000, 5000)]];
    const t = await open(joinPieces(parts));
    await t.press();
    /** each line the arrows stand along, as how many kilometres north it runs */
    const north = () =>
      mapIn(t.wrapper.element as HTMLElement)!
        .getSource<{ data: GeoJSON.FeatureCollection<GeoJSON.LineString | GeoJSON.MultiLineString> }>("route-arrows")!
        .data.features.flatMap((f) => (f.geometry.type === "LineString" ? [f.geometry.coordinates] : f.geometry.coordinates))
        .map((line) => [...new Set(line.map(([lon, lat]) => Math.round(en({ lon: lon!, lat: lat! }).n / 1000)))]);
    expect(north()).toEqual([[0], [5]]);
    // one day that walks in both, picked or not
    await t.wrapper.setProps({ dayDistancesM: [2000] });
    await nextTick();
    expect(north()).toEqual([[0], [5]]);
    await t.wrapper.setProps({ focusDay: 0 });
    await nextTick();
    expect(north()).toEqual([[0], [5]]);
  });
});
