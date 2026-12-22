// "Show my location" on the route map: the button under the expand button, the line over
// the map that says where the position puts you, and the dot, drawn where the phone is
// and not when it's a continent away (Ryan, 2026-12-07: "What about for when I'm far
// away. Eg my TMB trip but I'm in portland"). The page holds the position
// (app/composables/useHere); the map is handed it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import type { Here, HereFix } from "~/composables/useHere";
import { mountRouteMap, WALK } from "./helpers/routeMap";
import { mapIn, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(resetFake);

/** The circle of the phone's doubt: a polygon on the map's ground, or nothing. */
const halo = (root: HTMLElement) =>
  (mapIn(root)!.getSource<{ data: GeoJSON.FeatureCollection }>("here-halo")!.data.features[0]?.geometry ?? null) as GeoJSON.Polygon | null;

const fix = (over: Partial<HereFix> = {}): HereFix => ({
  kind: "on",
  offM: 8,
  alongM: 500,
  lineM: 500,
  day: null,
  lat: WALK[1]!.lat,
  lon: WALK[1]!.lon,
  accuracyM: 25,
  line: "On the route, 500 m from its start",
  ...over,
});
const on = (f: HereFix): Here => ({ state: "on", fix: f, message: f.line });
const OFF: Here = { state: "off", fix: null, message: null };

describe("the route map's location button", () => {
  it("is off until pressed, and a press asks the page", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    const button = root.querySelector<HTMLButtonElement>(".routemap__locate")!;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Show where you are on the map");
    expect(root.querySelector(".routemap__here")).toBeNull();
    button.click();
    expect(wrapper.emitted("locate")).toHaveLength(1);
  });

  it("isn't there on a page that holds no position", async () => {
    const { root } = await mountRouteMap({});
    expect(root.querySelector(".routemap__locate")).toBeNull();
  });

  it("on, says what the position means and draws the dot where the phone is", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    await wrapper.setProps({ here: on(fix()) });
    await vi.waitFor(() => expect(root.querySelector(".routemap__me")).not.toBeNull(), { interval: 25 });
    expect(root.querySelector(".routemap__locate")!.getAttribute("aria-pressed")).toBe("true");
    const line = root.querySelector(".routemap__here")!;
    expect(line.textContent).toBe("On the route, 500 m from its start");
    expect(line.getAttribute("role")).toBe("status");
    // the circle of the phone's doubt, round the dot, its 25 m on the ground
    const ring = halo(root)!.coordinates[0]!;
    const north = Math.max(...ring.map(([, lat]) => lat!));
    expect((north - WALK[1]!.lat) * 111_320).toBeCloseTo(25, 3);
  });

  it("shows the circle of doubt only once it stands clear of the dot, sooner for a vaguer fix", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    // the zoom it switches on at: nothing below it, all of it above
    const from = async (accuracyM: number) => {
      await wrapper.setProps({ here: on(fix({ accuracyM })) });
      await vi.waitFor(() => expect(halo(root)).not.toBeNull(), { interval: 25 });
      const [, , before, zoom, after] = mapIn(root)!.getPaintProperty("here-halo-edge", "line-opacity") as number[];
      expect([before, after]).toEqual([0, 1]);
      return zoom!;
    };
    const near = await from(25);
    // four times the doubt is the same size on the glass two zooms further out
    expect(await from(100)).toBeCloseTo(near - 2, 6);
  });

  it("far away, says how far and draws no dot", async () => {
    const { wrapper, root } = await mountRouteMap({ here: OFF });
    const far = fix({ kind: "far", offM: 8_612_000, lat: 45.52, lon: -122.68, line: "You’re 8,612 km from this route." });
    await wrapper.setProps({ here: on(far) });
    await vi.waitFor(() => expect(root.querySelector(".routemap__here")).not.toBeNull(), { interval: 25 });
    expect(root.querySelector(".routemap__here")!.textContent).toBe("You’re 8,612 km from this route.");
    expect(root.querySelector(".routemap__me")).toBeNull();
    expect(halo(root)).toBeNull();
  });

  it("turned off, takes the dot and the line away", async () => {
    const { wrapper, root } = await mountRouteMap({ here: on(fix()) }, { ready: (r) => r.querySelector(".routemap__me") !== null });
    await wrapper.setProps({ here: OFF });
    await vi.waitFor(() => expect(root.querySelector(".routemap__me")).toBeNull(), { interval: 25 });
    expect(halo(root)).toBeNull();
    expect(root.querySelector(".routemap__here")).toBeNull();
  });

  it("asking, says it's looking", async () => {
    const { root } = await mountRouteMap({ here: { state: "asking", fix: null, message: "Finding you…" } });
    expect(root.querySelector(".routemap__here")!.textContent).toBe("Finding you…");
    expect(root.querySelector(".routemap__locate")!.getAttribute("aria-label")).toBe("Stop showing where you are");
  });
});
