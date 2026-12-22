// A trail link with no route says it only gave the name, and offers the two ways to one
// (RouteStart), on the trip's own link and on a hike's.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { ref } from "vue";
import RouteStart from "~/components/RouteStart.vue";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import { encodePolyline } from "~~/shared/polyline";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { blankList } from "./helpers/list";
import { fake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
fake.kitFails = true;
const controller = { snapshot: ref<ListSnapshot | undefined>(undefined), addWaypoint: vi.fn() };
mockNuxtImport("useGearList", () => () => controller);
enableAutoUnmount(afterEach);

const LINK = "https://www.alltrails.com/trail/japan/oita/mount-taisen";
const OTHER = "https://www.alltrails.com/trail/japan/kumamoto/mount-aso";
const LINE = encodePolyline([{ lat: 45.33, lon: -121.71 }, { lat: 45.36, lon: -121.66 }]);
const hiked = (id: string, sortOrder: number, trailUrl?: string, over: Partial<TripDay> = {}): TripDay => ({
  id,
  sortOrder,
  entries: [{ id: `w${id}`, kind: "walk", label: "Hike", trailUrl }],
  ...over,
}) as TripDay;
const shown = (over: Partial<ListSnapshot>) => {
  const w = mount(TrailPlanPanel, { props: { snapshot: blankList(over), personFilter: null }, attachTo: document.body });
  const says = (root: { text: () => string }) => root.text().includes("This link only gives us the name.");
  return { w, days: w.findAll(".plan__day").map(says) };
};

describe("a trail link with no route", () => {
  it("leaves the trip's own to the map's pen, which says how a route goes in", async () => {
    fake.kitFails = false;
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const { w, days } = shown({ trailUrl: LINK, days: [hiked("d1", 0, LINK)] });
    await vi.waitFor(() => expect(w.find(".routemap__draw").exists()).toBe(true), { timeout: 5_000, interval: 25 });
    expect(w.get(".routemap__draw").text()).toBe("Draw route or add a map file");
    expect(days).toEqual([false]);
    // pressed once, the tip has said it: from then on the name is only the button's own
    await w.get(".routemap__draw").trigger("click");
    const again = shown({ trailUrl: LINK, days: [hiked("d1", 0, LINK)] }).w;
    await vi.waitFor(() => expect(again.find(".routemap__draw").exists()).toBe(true), { timeout: 5_000, interval: 25 });
    expect(again.get(".routemap__draw").text()).toBe("");
    expect(again.get(".routemap__draw").attributes("aria-label")).toBe("Draw route or add a map file");
    localStorage.clear();
    fake.kitFails = true;
    vi.unstubAllGlobals();
  });

  it("says so for a hike's own, on the days no line is walked", () => {
    const days = [hiked("d1", 0, LINK), hiked("d2", 1), hiked("d3", 2, OTHER)];
    expect(shown({ days }).days).toEqual([true, false, true]);
    // the first day's line is in: only the third is still without one
    days[0] = { ...days[0]!, pieces: [0] };
    expect(shown({ days, routeGeometry: LINE, trailDistanceM: 5000 }).days).toEqual([false, false, true]);
  });
});

it("keeps a file's notice once the route is in, with no way left to replace the route", async () => {
  const w = mount(RouteStart, { props: { offer: true, unit: "km", into: async () => {} } });
  const input = w.get<HTMLInputElement>("input[type=file]");
  Object.defineProperty(input.element, "files", { value: [new File(["no route in here"], "t.gpx")] });
  await input.trigger("change");
  await vi.waitFor(() => expect(w.find("[role=alert]").exists()).toBe(true));
  await w.setProps({ offer: false });
  expect(w.find("[role=alert]").exists()).toBe(true);
  expect(w.find("input[type=file]").exists()).toBe(false);
});
