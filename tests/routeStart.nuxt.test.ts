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

  const ways = (w: ReturnType<typeof shown>["w"]) => w.findAll(".plan__day").map((d) => d.find(".routestart__btn").exists());

  it("says so on the first hike without a line, with a button on each", () => {
    const days = [hiked("d1", 0, LINK), hiked("d2", 1), hiked("d3", 2, OTHER)];
    const before = shown({ days });
    expect(before.days).toEqual([true, false, false]);
    expect(ways(before.w)).toEqual([true, false, true]);
    // the first day's line is in: only the third is still without one
    days[0] = { ...days[0]!, pieces: [0] };
    const after = shown({ days, routeGeometry: LINE, trailDistanceM: 5000 });
    expect(after.days).toEqual([false, false, true]);
    expect(ways(after.w)).toEqual([false, false, true]);
  });

  it("closes for that trip and stays closed, and a hike's button still opens it", async () => {
    const days = [hiked("d1", 0, LINK), hiked("d2", 1, OTHER)];
    const says = (w: ReturnType<typeof shown>["w"]) => w.findAll(".plan__day").map((d) => d.find(".linktip").exists());
    const { w } = shown({ days, shareCode: "TRIPONE" });
    await w.get(".linktip__close").trigger("click");
    expect(says(w)).toEqual([false, false]);
    const again = shown({ days, shareCode: "TRIPONE" }).w;
    expect(says(again)).toEqual([false, false]);
    expect(says(shown({ days, shareCode: "TRIPTWO" }).w)).toEqual([true, false]);
    await again.findAll(".routestart__btn")[1]!.trigger("click");
    expect(says(again)).toEqual([false, true]);
    await again.get(".linktip__close").trigger("click");
    expect(says(again)).toEqual([false, false]);
    localStorage.clear();
  });
});

it("keeps a file's notice once the route is in, with no way left to replace the route", async () => {
  const w = mount(RouteStart, { props: { offer: true, tip: true, day: 1, unit: "km", into: async () => {} } });
  const input = w.get<HTMLInputElement>("input[type=file]");
  Object.defineProperty(input.element, "files", { value: [new File(["no route in here"], "t.gpx")] });
  await input.trigger("change");
  await vi.waitFor(() => expect(w.find("[role=alert]").exists()).toBe(true));
  await w.setProps({ offer: false });
  expect(w.find("[role=alert]").exists()).toBe(true);
  expect(w.find("input[type=file]").exists()).toBe(false);
});
