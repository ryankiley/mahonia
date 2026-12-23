// A flight on the Trip tab and the share page: added with both ends to fill in, its landing shown
// under it or at the top of the day you arrive, and the same on both pages.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ReadonlyTrip from "~/components/ReadonlyTrip.vue";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import { loadZones } from "~/composables/useZones";
import type { DayEntry, ListSnapshot } from "~~/shared/types";
import { blankList } from "./helpers/list";

const updateDay = vi.fn();
mockNuxtImport("useGearList", () => () => ({ updateDay, addDay: vi.fn() }));
enableAutoUnmount(afterEach);
beforeEach(async () => {
  updateDay.mockClear();
  await loadZones();
});

const out: DayEntry = {
  id: "f", label: "Flight", kind: "flight", time: "13:05", landTime: "16:20", landsOn: 1, flightNo: "JL 5", endNote: "Pocket Wi-Fi",
  from: { label: "PDX", lat: 45.5887, lon: -122.5969, city: "Portland" }, to: { label: "HND", lat: 35.5494, lon: 139.7798, city: "Tokyo" },
};
const trip = (entries: DayEntry[] = [out]): ListSnapshot =>
  blankList({ startDate: "2027-06-11", endDate: "2027-06-13", days: [{ id: "d1", sortOrder: 0, entries }, { id: "d2", sortOrder: 1 }, { id: "d3", sortOrder: 2 }] });
const editor = (list = trip()) => mount(TrailPlanPanel, { props: { snapshot: list, personFilter: null }, attachTo: document.body });
const page = (list = trip()) => mount(ReadonlyTrip, { props: { list, allItems: [], onScreen: true }, attachTo: document.body });
const written = () => {
  const [id, patch] = updateDay.mock.calls.at(-1)!;
  return [id, patch.entries] as [string, DayEntry[]];
};

it("puts a landing at the top of the day you arrive, once, and one the same day under its flight", () => {
  const p = page();
  const [one, two] = p.findAll(".trip__day").map((d) => d.text());
  expect(one).toMatch(/Portland to Tokyo\s*·?\s*Flight number JL 5/);
  expect(one).toContain("11 hr 15 min");
  expect(one).toContain("Overnight, lands day 2");
  expect(one).not.toContain("Landing");
  expect(two).toMatch(/Landing in Tokyo\s*JL 5/);
  expect(two).toContain("4:20 PM");
  expect(two).toContain("Pocket Wi-Fi");
  const landings = (w: ReturnType<typeof editor>) => w.findAll(".plan__day").map((d) => d.findAll('[aria-label="The landing"]').length);
  expect(landings(editor())).toEqual([0, 1, 0]);
  expect(landings(editor(trip([{ ...out, landsOn: 0 }])))).toEqual([1, 0, 0]);
});

it("keeps a landing under its flight while it's filled in, and stores an edit on the arrival day on the flight", async () => {
  const w = editor(trip([{ ...out, landsOn: undefined, landTime: undefined }]));
  const days = () => w.findAll(".plan__day").map((d) => d.findAll('[aria-label="The landing"]').length);
  await w.get('[aria-label="Where the flight on day 1 lands"]').trigger("focusin");
  await w.get('[aria-label="Time the flight on day 1 lands"]').setValue("4:20 PM");
  await w.setProps({ snapshot: trip(written()[1]) });
  expect(days()).toEqual([1, 0, 0]);
  await w.get('[aria-label="Time the flight on day 1 lands"]').trigger("focusout");
  expect(days()).toEqual([0, 1, 0]);
  await w.findAll(".plan__day")[1]!.get('[aria-label="Time the flight on day 1 lands"]').setValue("5:10 PM");
  expect(written()).toMatchObject(["d1", [{ id: "f", landTime: "17:10", landsOn: 1 }]]);
});

it("takes a landing day picked", async () => {
  const w = editor();
  await w.get('[aria-label="Lands +1 day, change the day"]').trigger("click");
  await w.findAll('[role="menuitem"]').find((m) => m.text() === "Same day")!.trigger("click");
  expect(written()[1][0]).toMatchObject({ landsOn: 0 });
});

it("tidies the number as it's typed", async () => {
  const w = editor();
  await w.get('[aria-label="Flight number on day 1"]').setValue("nh105");
  expect(written()[1][0]!.flightNo).toBe("NH 105");
  await w.get('[aria-label="Flight number on day 1"]').setValue("");
  expect(written()[1][0]!.flightNo).toBeUndefined();
});

it("asks for a number only while the flight is edited, until it has one", async () => {
  const w = editor(trip([{ ...out, flightNo: undefined }]));
  const asks = () => w.find('[aria-label="Flight number on day 1"]').exists();
  expect(asks()).toBe(false);
  const name = w.get('[aria-label="Name of the flight on day 1"]');
  await name.trigger("focusin");
  expect(asks()).toBe(true);
  await name.trigger("focusout");
  expect(asks()).toBe(false);
});

it("is added whole and taken off by one bin", async () => {
  const w = editor(trip([]));
  await w.get('[aria-label="Add something to day 2"]').trigger("click");
  await w.get("[data-draft] button[aria-label$='change kind']").trigger("click");
  await w.get('[data-draft] [role="dialog"] button[aria-label="Flight"]').trigger("click");
  expect(written()).toMatchObject(["d2", [{ kind: "flight", label: "Flight" }]]);
  const v = editor();
  expect(v.findAll('[aria-label="Remove the flight from day 1"]')).toHaveLength(1);
  await v.get('[aria-label="Remove the flight from day 1"]').trigger("click");
  expect(written()).toEqual(["d1", []]);
});

it("says the day it lands only where that's a later one, and offers it while the landing is edited", async () => {
  const w = editor(trip([{ ...out, landTime: "20:00", landsOn: 0 }]));
  expect(w.text()).not.toContain("Same day");
  await w.get('[aria-label="Time the flight on day 1 lands"]').trigger("focusin");
  expect(w.text()).toContain("Same day");
});

it("is called what's typed over its name, until that's emptied, and takes a number typed there", async () => {
  const w = editor();
  const name = () => w.get<HTMLTextAreaElement>('[aria-label="Name of the flight on day 1"]');
  expect(name().element.value).toBe("Portland to Tokyo");
  await name().setValue("Off to see Mum");
  expect(written()[1][0]).toMatchObject({ label: "Off to see Mum", flightNo: "JL 5" });
  await w.setProps({ snapshot: trip(written()[1]) });
  expect(name().element.value).toBe("Off to see Mum");
  await name().setValue("");
  expect(written()[1][0]!.label).toBe("Flight");
  expect(name().element.value).toBe("Portland to Tokyo");
  await name().setValue("dl167");
  expect(written()[1][0]).toMatchObject({ label: "Flight", flightNo: "DL 167" });
  expect(name().element.value).toBe("Portland to Tokyo");
});

it("turns the row being added into a flight when it's named one, with the time typed on it", async () => {
  const w = editor(trip([]));
  await w.get('[aria-label="Add something to day 1"]').trigger("click");
  await w.get('[aria-label="Time for the new place on day 1"]').setValue("9:40 AM");
  const name = w.get('[aria-label="What to add to day 1"]');
  await name.setValue("flight");
  await name.trigger("keydown", { key: "Enter" });
  expect(updateDay).toHaveBeenCalledTimes(1);
  expect(written()).toEqual(["d1", [{ id: expect.any(String), label: "Flight", kind: "flight", time: "09:40" }]]);
  expect(w.find("[data-draft]").exists()).toBe(false);
});
