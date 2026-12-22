// What a day is like, read off the route's profile, and how its estimates explain
// themselves.
//
// The facts were two sentences under the day's figures, seven numbers in four wrapped
// lines on a phone. They are one fact a line now, each figure marked as one so the line
// can be scanned by its numbers. And each estimate had a (?) after it; the figure is the
// explanation's trigger instead, a button so a keyboard can reach it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import Tooltip from "~/components/Tooltip.vue";
import { useBodyWeight } from "~/composables/useBodyWeight";
import type { DayEntry, ListSnapshot } from "~~/shared/types";
import { blankList } from "./helpers/list";

// the panel only calls the controller from its handlers; none run here
mockNuxtImport("useGearList", () => () => ({}));

enableAutoUnmount(afterEach);
beforeEach(() => useBodyWeight().set(null));
afterEach(() => useBodyWeight().set(null));

// 12 km in one day: up from 1,000 m to a 2,500 m pass at two fifths of the way, then
// down to a camp at 600 m, 400 m under the trailhead
const profile = Array.from({ length: 121 }, (_, i) => {
  const t = i / 120;
  return Math.round(t < 0.4 ? 1000 + (t / 0.4) * 1500 : 2500 - ((t - 0.4) / 0.6) * 1900);
});
const plan = (): ListSnapshot =>
  blankList({
    trailDistanceUnit: "km",
    trailDistanceM: 12_000,
    trailProfile: profile.join(","),
    trailAscentM: 1500,
    trailDescentM: 1900,
    days: [{ id: "d1", sortOrder: 0, distanceM: 12_000 }],
  });
const mountPlan = () => mount(TrailPlanPanel, { props: { snapshot: plan(), personFilter: null } });

describe("a day's facts", () => {
  it("read the ground on one line, each fact behind its glyph and each figure marked", () => {
    const w = mountPlan();
    const lines = w.findAll(".plan__day .plan__hikefigs .plan__facts .plan__fact");
    expect(lines.map((l) => l.text())).toEqual(["High point 2,500 m", "Steepest 31% up"]);
    expect(lines.every((l) => l.find("svg").exists())).toBe(true);
    // the figures, and only the figures, stand forward of the words
    expect(lines.map((l) => l.findAll(".plan__fig").map((f) => f.text()))).toEqual([["2,500 m"], ["31%"]]);
  });

  it("put the hike's figures on the line above, with no longest climb or descent", () => {
    const hike = mountPlan().get(".plan__day .plan__hikefigs");
    const line = hike.get(".plan__hikeline");
    expect(line.get<HTMLInputElement>('input[aria-label^="Climb on day"]').element.value).toBe("1,500");
    expect(line.get(".plan__descent").text()).toMatch(/^Descent 1,9\d\d m$/);
    // each figure behind its glyph, the clock's hands set to the walking time
    expect(line.findAll(".plan__hikepart").every((p) => p.find("svg").exists())).toBe(true);
    expect(hike.text()).not.toMatch(/longest/i);
  });

  // the height alone: the air against the trip's trailhead was a guess about a place days
  // behind, under a forecast link that says the real thing
  // The night with no name of its own is the trail end's (Ryan, 2026-12-20: camp joins
  // trail end), so its height is on that row
  it("put the night's height on the trail end's row it's spent at, with no temperature", () => {
    const sub = mountPlan().get(".plan__day .plan__entry--trailend .wprow__sub");
    expect(sub.findAll(".plan__fig").map((f) => f.text())).toEqual(["600 m"]);
    expect(sub.text()).not.toMatch(/°/);
  });

  // a day whose hotel has a row of its own said where you sleep twice: the night row goes,
  // and what it read about the trail's end goes under the trail end's own row
  it("fold the night's reading into the trail end's row on a day whose hotel has one", () => {
    const two = (entries?: DayEntry[]): ListSnapshot => ({
      ...plan(),
      trailDistanceM: 24_000,
      days: [
        { id: "d1", sortOrder: 0, distanceM: 12_000, ...(entries ? { entries } : {}) },
        { id: "d2", sortOrder: 1, distanceM: 12_000 },
      ],
    });
    // a night named somewhere else, on its own row
    const night = mount(TrailPlanPanel, { props: { snapshot: { ...two(), days: two().days!.map((d, i) => (i ? d : { ...d, label: "Bivouac" })) }, personFilter: null } });
    const nightRow = night.get('input[aria-label="Name for the night at the end of day 1"]').element.closest("li")!;
    const read = nightRow.querySelector(".wprow__sub")!.textContent!.trim();
    expect(read).toMatch(/^[\d,]+ m$/);

    const w = mount(TrailPlanPanel, { props: { snapshot: two([{ id: "h", label: "Hôtel de l’Arve" }]), personFilter: null } });
    const day = w.findAll(".plan__day")[0]!;
    expect(day.find('input[aria-label^="Name for the night"]').exists()).toBe(false);
    expect(day.get(".plan__entry--trailend .wprow__sub .plan__fig").text()).toBe(read);
    // the finish isn't a night, so the last day keeps its flag, on its trail end's row
    expect(w.findAll(".plan__day")[1]!.get(".plan__entry--trailend").find('[aria-label="The finish"]').exists()).toBe(true);
  });

  it("say nothing for a day with no distance", () => {
    const snapshot = { ...plan(), days: [{ id: "d1", sortOrder: 0 }] };
    const w = mount(TrailPlanPanel, { props: { snapshot, personFilter: null } });
    expect(w.find(".plan__facts").exists()).toBe(false);
  });
});

describe("a day's estimates", () => {
  it("explain themselves from the figure, with no (?) beside it", () => {
    const w = mountPlan();
    const day = w.get(".plan__day");
    // each estimate is a button that says what it is, so a keyboard can reach its words:
    // the day's burn at its top, the hike's time under the hike's row
    expect(day.findAll("button.plan__est").map((b) => b.attributes("aria-label"))).toEqual([
      "About 3,100 kcal burned",
      "Walking time 6–6.5 hr",
    ]);
    expect(day.get(".plan__hikefigs button.plan__est").attributes("aria-label")).toBe("Walking time 6–6.5 hr");
    // the burn wears its unit as the distance and the climb do
    expect(day.findAll("button.plan__est")[0]!.text()).toBe("~3,100 kcal");
    // and the tooltip is hung on that button, not on a mark after it
    const tips = w.findAllComponents(Tooltip).filter((t) => t.find(".plan__est").exists());
    expect(tips.map((t) => String(t.props("text")).split(".")[0])).toEqual([
      "What walking and resting burn at 70 kg, a guess until you set your weight in the ⋯ menu",
      "Includes about 10 minutes of breaks an hour",
    ]);
    expect(day.find('[aria-label^="How the"]').exists()).toBe(false);
  });
});
