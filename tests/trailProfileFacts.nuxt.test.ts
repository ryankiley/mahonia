// The elevation profile: when it draws, what its cursor reads, and what a picked day fades.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import DayProfile from "~/components/DayProfile.vue";
import TrailProfile from "~/components/TrailProfile.vue";

enableAutoUnmount(afterEach);

// a 5 km route that climbs and comes part of the way back down, one day long
const profile = Array.from({ length: 24 }, (_, i) => 1000 + (i < 16 ? i * 20 : (31 - i) * 20));

describe("a route with no shape to show", () => {
  const over = (up: number[]) =>
    mount(TrailProfile, { props: { profile: up, dayDistancesM: [5000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [] } });

  it("draws no chart where it's flat, or as good as", () => {
    expect(over([0, 0, 0, 0]).find("figure").exists()).toBe(false);
    expect(over([2, 5, 1, 4]).find("figure").exists()).toBe(false);
    expect(over([2, 5, 1, 12]).find(".tprofile").exists()).toBe(true);
  });

});

// (Ryan, 2026-12-06: "day trail profiles don't seem to have very granular hover states"):
// a day's chart holds a couple of dozen samples, and the cursor read only at them
describe("the cursor", () => {
  it("reads where the pointer is, between samples too", async () => {
    // two samples, 1 km apart: before, anything left of the middle read 0 m
    const w = mount(TrailProfile, {
      props: { profile: [1000, 1100], dayDistancesM: [1000], distanceUnit: "km", totalDistanceM: 1000, jumpsM: [] },
    });
    const svg = w.get("svg").element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 64, right: 1000, bottom: 64, x: 0, y: 0, toJSON: () => ({}) });
    await w.get("figure").trigger("pointermove", { clientX: 300, pointerType: "mouse" });
    expect(w.emitted("trace")!.at(-1)).toEqual([300]);
    expect(w.get(".tprofile__read").text()).toContain("1,030 m");
  });
});

// A route in two areas, 3 km at 1,000 m and 2 km at 500 m, with no walk between them: nothing on
// the chart, or read off it, is a height nobody walks at.
describe("a route in two areas", () => {
  const areas = Array.from({ length: 51 }, (_, i) => (i <= 30 ? 1000 : 500));
  const heightsOf = (path: string) => new Set([...path.matchAll(/,([\d.]+)/g)].map((m) => m[1]));

  it("draws a day that walks in both as two ridges, each at its own height", () => {
    const w = mount(DayProfile, { props: { stretch: { profile: areas, fromM: 700, lengthsM: [5000], jumpsM: [3000] }, distanceUnit: "km" } });
    const ridges = w.findAll(".tprofile__ridge").map((r) => r.attributes("d")!);
    expect(ridges).toHaveLength(2);
    expect(ridges.map((d) => heightsOf(d).size)).toEqual([1, 1]);
    // level ground on both: no slope from the one down to the other
    expect(new Set(w.findAll(".tprofile__fill").map((f) => f.classes().join(" "))).size).toBe(1);
  });

  it("puts the cursor and your place on one height or the other, never between", async () => {
    const w = mount(TrailProfile, {
      props: { profile: areas, dayDistancesM: [5000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [3040], hereM: 3035 },
    });
    const spot = () => Number(w.get(".tprofile__you").attributes("cy"));
    const before = spot();
    await w.setProps({ hereM: 2000 });
    expect(spot()).toBe(before);
    await w.setProps({ hereM: 3045 });
    const after = spot();
    await w.setProps({ hereM: 4000 });
    expect(spot()).toBe(after);
    expect(after).toBeGreaterThan(before);

    // and in the space between the two, on the nearer one's end
    const svg = w.get("svg").element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 64, right: 640, bottom: 64, x: 0, y: 0, toJSON: () => ({}) });
    const read = async (clientX: number) => {
      await w.get("figure").trigger("pointermove", { clientX, pointerType: "mouse" });
      return [w.emitted("trace")!.at(-1)![0], w.get(".tprofile__read").text()] as const;
    };
    // 616 px of ground: the first hike's 3,040 m end at 374.5, and the second's start at 398.5
    const [end, endText] = await read(380);
    const [start, startText] = await read(393);
    expect([end, start]).toEqual([3040, 3041]);
    expect(endText).toContain("1,000 m");
    expect(startText).toContain("500 m");
    expect((await read(0))[0]).toBe(0);
    expect((await read(640))[0]).toBe(5000);
  });

  it("counts each hike from 0, on its scale and under the cursor, and tells the map where on the route", async () => {
    const w = mount(TrailProfile, { props: { profile: areas, dayDistancesM: [3000, 2000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [3000] } });
    const scales = w.findAll(".tprofile__hike").map((h) => h.findAll("span").map((s) => s.text()));
    expect(scales).toEqual([["0 km", "1.5 km", "3 km"], ["0 km", "1 km", "2 km"]]);
    const svg = w.get("svg").element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 64, right: 640, bottom: 64, x: 0, y: 0, toJSON: () => ({}) });
    await w.get("figure").trigger("pointermove", { clientX: 640, pointerType: "mouse" });
    expect(w.emitted("trace")!.at(-1)).toEqual([5000]);
    expect(w.get(".tprofile__read").text()).toMatch(/^2\.0 km/);
    // walked straight through, the days share one scale
    await w.setProps({ jumpsM: [] });
    expect(w.find(".tprofile__hike").exists()).toBe(false);
    expect(w.findAll(".tprofile__scale span").at(-1)!.text()).toBe("5 km");
  });

  // (Ryan, 2026-12-22: "make it obviously two hikes side by side")
  it("stands hikes apart, and keeps a trip of many mostly ground", () => {
    const xs = (d: string) => [...d.matchAll(/[ML]([\d.]+),/g)].map((m) => Number(m[1]));
    const gaps = (jumpsM: number[]) => {
      const w = mount(TrailProfile, { props: { profile, dayDistancesM: [5000], distanceUnit: "km", totalDistanceM: 5000, jumpsM } });
      const runs = w.findAll(".tprofile__ridge").map((r) => xs(r.attributes("d")!));
      expect(runs).toHaveLength(jumpsM.length + 1);
      expect(runs[0]![0]).toBe(0);
      expect(runs.at(-1)!.at(-1)).toBe(1000);
      return runs.slice(1).map((r, i) => r[0]! - runs[i]!.at(-1)!);
    };
    const [two] = gaps([2500]);
    expect(two).toBeGreaterThan(30);
    const six = gaps([800, 1600, 2400, 3200, 4000]);
    expect(Math.min(...six)).toBeGreaterThan(20);
    const many = gaps(Array.from({ length: 19 }, (_, i) => (i + 1) * 250));
    expect(many.reduce((a, b) => a + b, 0)).toBeLessThan(400);
  });
});

// The day chips under the map pick a day for the profile too: its own stretch keeps its
// colour and the rest of the route steps back (Ryan, 2026-12-07).
describe("a day picked under the map, on the profile", () => {
  it("fades every stretch but the picked day's, and none while no day is picked", async () => {
    const w = mount(TrailProfile, {
      props: { profile, dayDistancesM: [2000, 3000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [], focusDay: 1 },
    });
    const ridges = w.findAll(".tprofile__ridge");
    expect(ridges.map((r) => r.classes().includes("is-muted"))).toEqual([true, false]);
    await w.setProps({ focusDay: null });
    expect(w.findAll(".tprofile__ridge.is-muted, .tprofile__fill.is-muted")).toHaveLength(0);
  });
});


// Days typed past the route's end (a drawn route short of the plan): the profile is the
// route's, so the first day owns all of it and a day wholly past the end draws nothing.
// Sizing the chart to the days' sum laid the route's profile under days it never reached.
describe("days typed past the route's end", () => {
  it("draw the route under the days that reach it, and nothing for the rest", () => {
    const w = mount(TrailProfile, {
      props: { profile, dayDistancesM: [5500, 4000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [] },
    });
    expect(w.findAll(".tprofile__ridge")).toHaveLength(1);
  });
});
