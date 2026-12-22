// THE ROUTE'S CLIMB AND DROP, UNDER THE CHART. TrailProfile prints them itself unless the
// composing page says it carries them among its own figures (`facts`): the editor's
// planning view does, the shared view has no such row. The prop was declared optional
// with no default, and Vue casts an absent Boolean prop to false — so the shared view,
// which passes nothing, asked for the figures and never got them.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import DayProfile from "~/components/DayProfile.vue";
import TrailProfile from "~/components/TrailProfile.vue";

enableAutoUnmount(afterEach);

// a 5 km route that climbs and comes part of the way back down, one day long
const profile = Array.from({ length: 24 }, (_, i) => 1000 + (i < 16 ? i * 20 : (31 - i) * 20));
const mountProfile = (over: { facts?: boolean } = {}) =>
  mount(TrailProfile, {
    props: {
      profile,
      dayDistancesM: [5000],
      distanceUnit: "km",
      totalDistanceM: 5000,
      jumpsM: [],
      ascentM: 300,
      descentM: 140,
      ...over,
    },
  });

describe("a route with no shape to show", () => {
  const over = (up: number[], more: { facts?: boolean; ascentM?: number; descentM?: number } = {}) =>
    mount(TrailProfile, { props: { profile: up, dayDistancesM: [5000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [], ...more } });

  it("draws no chart where it's flat, or as good as", () => {
    expect(over([0, 0, 0, 0]).find("figure").exists()).toBe(false);
    expect(over([2, 5, 1, 4]).find("figure").exists()).toBe(false);
    expect(over([2, 5, 1, 12]).find(".tprofile").exists()).toBe(true);
  });

  it("still says its climb, where the page leaves that to it", () => {
    const w = over([2, 5, 1, 4], { ascentM: 20, descentM: 20 });
    expect(w.find(".tprofile").exists()).toBe(false);
    expect(w.find(".tprofile__facts").text()).toContain("Route climb");
  });
});

describe("the profile's own climb and drop figures", () => {
  it("are printed when the page doesn't say otherwise (the shared view)", () => {
    const w = mountProfile();
    expect(w.find(".tprofile").exists()).toBe(true);
    const facts = w.find(".tprofile__facts");
    expect(facts.exists()).toBe(true);
    expect(facts.text()).toContain("Route climb");
    expect(facts.text()).toContain("Route descent");
  });

  it("stand down where the page carries them itself (the planning view)", () => {
    const w = mountProfile({ facts: false });
    expect(w.find(".tprofile").exists()).toBe(true);
    expect(w.find(".tprofile__facts").exists()).toBe(false);
  });
});

// (Ryan, 2026-12-06: "day trail profiles don't seem to have very granular hover states"):
// a day's chart holds a couple of dozen samples, and the cursor read only at them
describe("the cursor", () => {
  it("reads where the pointer is, between samples too", async () => {
    // two samples, 1 km apart: before, anything left of the middle read 0 m
    const w = mount(TrailProfile, {
      props: { profile: [1000, 1100], dayDistancesM: [1000], distanceUnit: "km", totalDistanceM: 1000, jumpsM: [], facts: false },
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
      props: { profile: areas, dayDistancesM: [5000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [3040], hereM: 3035, facts: false },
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

    const svg = w.get("svg").element;
    svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 5000, height: 64, right: 5000, bottom: 64, x: 0, y: 0, toJSON: () => ({}) });
    for (const [clientX, height] of [[3035, "1,000 m"], [3045, "500 m"]] as const) {
      await w.get("figure").trigger("pointermove", { clientX, pointerType: "mouse" });
      expect(w.get(".tprofile__read").text()).toContain(height);
    }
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
      props: { profile, dayDistancesM: [5500, 4000], distanceUnit: "km", totalDistanceM: 5000, jumpsM: [], facts: false },
    });
    expect(w.findAll(".tprofile__ridge")).toHaveLength(1);
  });
});
