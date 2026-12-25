// ONE TRIP, THE SAME TIMES ON BOTH PAGES (Ryan, 2026-12-22: "take a closer look to make sure no
// drift"). The editor and the share page each lay a day out themselves, so this mounts both on
// one list and reads every row's time off each: typed, guessed, a trail end's and a pin's.
import { afterEach, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ReadonlyTrip from "~/components/ReadonlyTrip.vue";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import type { ListSnapshot } from "~~/shared/types";
import { cumulativeM, encodePolyline } from "~~/shared/polyline";
import { blankList, item } from "./helpers/list";
import { fake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
fake.kitFails = true;
enableAutoUnmount(afterEach);
mockNuxtImport("useGearList", () => () => ({ snapshot: { value: undefined }, addWaypoint: vi.fn(), updateWaypoint: vi.fn(), addDay: vi.fn(), updateDay: vi.fn() }));

const line = [{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }, { lat: 46, lon: 6.95 }];
const lineM = Math.round(cumulativeM(line).at(-1)!);
const list: ListSnapshot = blankList({
  startDate: "2026-07-01",
  endDate: "2026-07-03",
  trailDistanceM: 30_000,
  trailAscentM: 1200,
  routeGeometry: encodePolyline(line),
  items: [item({ id: "i1", unitWeightMg: 9_000_000 })],
  waypoints: [
    { id: "w1", kind: "water", alongM: Math.round(lineM * 0.1) },
    { id: "w2", kind: "landmark", alongM: Math.round(lineM * 0.2), label: "Col", time: "11:30", until: "12:30" },
    { id: "w3", kind: "water", alongM: Math.round(lineM * 0.3), label: "Spring" },
    { id: "w4", kind: "water", alongM: Math.round(lineM * 0.6), label: "Creek" },
  ],
  days: [
    { id: "d1", sortOrder: 0, distanceM: 12_000, entries: [{ id: "b", label: "Taxi", kind: "ride" }, { id: "h1", label: "Hike", kind: "walk", time: "07:30" }, { id: "x", label: "Shuttle", kind: "ride", time: "18:00", until: "19:30" }] },
    { id: "d2", sortOrder: 1, distanceM: 10_000, entries: [{ id: "h2", label: "Hike", kind: "walk", time: "06:00", until: "13:45" }, { id: "bus", label: "Bus", kind: "ride" }] },
    // two hikes in one day, the first typed with its end
    { id: "d3", sortOrder: 2, distanceM: 8000, entries: [{ id: "h3", label: "Hike", kind: "walk", time: "05:00", until: "07:10" }, { id: "h4", label: "Hike", kind: "walk", time: "09:00" }] },
  ],
});

/** every row's time as each page says it, the editor's then the share page's */
function timesOn(list: ListSnapshot) {
  const editor = mount(TrailPlanPanel, { props: { snapshot: list, personFilter: null }, attachTo: document.body });
  const edited = editor
    .findAll<HTMLInputElement>(".wprow__time")
    .filter((f) => /^Time /.test(f.attributes("aria-label") ?? ""))
    .map((f) => f.element.value || f.element.placeholder)
    .filter((t) => t !== "Time");
  const page = mount(ReadonlyTrip, { props: { list, allItems: list.items, onScreen: true }, attachTo: document.body });
  const shared = page.findAll(".trip__when").map((p) => p.text().replace(/^(About|Reached about|Reached at) ?/, ""));
  return { editor, page, edited, shared };
}

it("says the same time for every row of every day", () => {
  const { editor, page, edited, shared } = timesOn(list);
  expect(shared).toEqual(edited);
  // how long each longest carry is, in distance and hours
  const carries = (w: { text(): string }) => w.text().match(/Longest carry .*? from/g);
  expect(carries(page)).toEqual(carries(editor));
  expect(carries(page)!.join()).toContain("hr");
  // and all kinds were there to compare
  expect(shared).toEqual(expect.arrayContaining(["7:30 AM", "11:30 AM to 12:30 PM", "1:45 PM", "7:10 AM"]));
  expect(shared.filter((t) => t.startsWith("~")).length).toBeGreaterThan(4);
});

it("starts a second hike nobody timed after the first, the same on both pages", () => {
  const hike = (id: string, more = {}) => ({ id, label: "Hike", kind: "walk" as const, distanceM: 4000, ...more });
  const { edited, shared } = timesOn({ ...list, days: [{ id: "d1", sortOrder: 0, entries: [hike("h1", { time: "08:00", until: "11:00" }), hike("h2")] }] });
  expect(shared).toEqual(edited);
  expect(shared).toEqual(expect.arrayContaining(["8:00 AM", "11:00 AM", "~11:30 AM"]));
});

// (Ryan, 2026-12-22, on a stream at 24.4 mi under a day's chart that ends at 11.3: "are these
// numbers right for the waypoint and water")
it("says how far into its own day each pin and night is, the same on both pages", () => {
  const editor = mount(TrailPlanPanel, { props: { snapshot: list, personFilter: null }, attachTo: document.body });
  const page = mount(ReadonlyTrip, { props: { list, allItems: list.items, onScreen: true }, attachTo: document.body });
  const said = (rows: { text(): string }[]) => rows.map((p) => p.text()).filter((t) => /^[\d.]+ (mi|km|m)$/.test(t));
  const shared = said(page.findAll(".trip__sub .tripday__fig"));
  expect(said(editor.findAll(".wprow__sub.tripday__parts > .tripday__fig"))).toEqual(shared);
  // each counts from its own day's start: none is past the longest day, 12 km
  const far = shared.map((t) => Number.parseFloat(t) * (t.endsWith("km") ? 1 : 1.609344));
  expect(far.length).toBeGreaterThan(4);
  expect(Math.max(...far)).toBeLessThanOrEqual(12.1);
});

it("says a longest carry that began the day before by its day, not by a distance", () => {
  const overnight = { ...list, waypoints: list.waypoints!.filter((w) => w.label !== "Creek") };
  const page = mount(ReadonlyTrip, { props: { list: overnight, allItems: list.items, onScreen: true }, attachTo: document.body });
  const from = page.findAll(".tripday__hikepart").map((p) => /Longest carry .* from (.*)$/.exec(p.text())?.[1]).filter(Boolean);
  expect(from).toEqual(["Spring at 5.6 mi", "Spring on day 1"]);
});
