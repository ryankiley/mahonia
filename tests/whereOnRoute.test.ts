// Where a phone's position is against a trip's route: on it, near it or far from it, and on
// which day (Ryan, 2026-12-07: "What about for when I'm far away. Eg my TMB trip but I'm in
// portland"). The route here walks east out of Chamonix for 7 km; day 1 is its first 3 km
// and day 2 the rest.
import { describe, expect, it } from "vitest";
import { dayOfTrip, hereLine, whereOnRoute, type RouteFix } from "~/utils/whereOnRoute";
import { cumulativeM, haversineM, pointAlong, type LatLon } from "~~/shared/polyline";
import { M_PER_DEG } from "~~/shared/routeCodec";

const START = { lat: 45.92, lon: 6.87 };
/** 15 points about 500 m apart, due east */
const EAST: LatLon[] = Array.from({ length: 15 }, (_, i) => ({ lat: START.lat, lon: START.lon + i * 0.00645 }));
const TOTAL = cumulativeM(EAST).at(-1)!;
const RANGES = [
  { fromM: 0, toM: 3000 },
  { fromM: 3000, toM: TOTAL },
];

/** the point `alongM` along the route, then `northM` north of it */
const at = (route: LatLon[], alongM: number, northM = 0): LatLon => {
  const p = pointAlong(route, alongM)!;
  return { lat: p.lat + northM / M_PER_DEG, lon: p.lon };
};

describe("whereOnRoute", () => {
  it("puts a position beside the line on the route, on the day it's walking", () => {
    const fix = whereOnRoute(EAST, at(EAST, 1000, 60), { ranges: RANGES })!;
    expect(fix.kind).toBe("on");
    expect(fix.alongM).toBeCloseTo(1000, -1);
    expect(fix.offM).toBeCloseTo(60, -1);
    expect(fix.day).toBe(0);
  });

  it("is near the route a couple of km off it, and far from it past that", () => {
    expect(whereOnRoute(EAST, at(EAST, 4000, 1400), { ranges: RANGES })).toMatchObject({ kind: "near", day: 1 });
    expect(whereOnRoute(EAST, at(EAST, 4000, 9000), { ranges: RANGES })!.kind).toBe("far");
  });

  it("measures a route on another continent on the globe, not the flat map", () => {
    const portland = { lat: 45.52, lon: -122.68 };
    const fix = whereOnRoute(EAST, portland, { ranges: RANGES })!;
    expect(fix.kind).toBe("far");
    // great circle Portland to Chamonix is about 8,600 km; the flat projection said 10,000
    expect(fix.offM).toBeCloseTo(haversineM(portland, EAST[0]!), -4);
    expect(fix.offM / 1000).toBeGreaterThan(8400);
    expect(fix.offM / 1000).toBeLessThan(8800);
  });

  it("reads the route's metres as the trail's, which the days are counted in", () => {
    // the stored line is a simplified track and measures short of the trail
    const fix = whereOnRoute(EAST, at(EAST, 2000), { ranges: RANGES, scale: 1.1 })!;
    expect(fix.alongM).toBeCloseTo(2200, -1);
    expect(fix.lineM).toBeCloseTo(2000, -1);
  });

  it("at a night between two days, is on the day ahead", () => {
    expect(whereOnRoute(EAST, at(EAST, 3000), { ranges: RANGES })!.day).toBe(1);
    // unless the day just walked is the one picked, or today's
    expect(whereOnRoute(EAST, at(EAST, 3000), { ranges: RANGES, hint: 0 })!.day).toBe(0);
  });

  it("on an out-and-back, the day says which way you're walking", () => {
    // out 7 km and back the same way: the way back is day 2
    const there = [...EAST, ...[...EAST].reverse().slice(1)];
    const total = cumulativeM(there).at(-1)!;
    const ranges = [
      { fromM: 0, toM: total / 2 },
      { fromM: total / 2, toM: total },
    ];
    const mid = at(EAST, 2000, 20);
    expect(whereOnRoute(there, mid, { ranges })).toMatchObject({ kind: "on", day: 0 });
    const back = whereOnRoute(there, mid, { ranges, hint: 1 })!;
    expect(back.day).toBe(1);
    expect(back.alongM).toBeCloseTo(total - 2000, -1);
  });

  it("keeps to the nearer pass when the hinted day is nowhere near", () => {
    // day 2 picked, but you're standing on day 1's ground
    expect(whereOnRoute(EAST, at(EAST, 1000), { ranges: RANGES, hint: 1 })).toMatchObject({ kind: "on", day: 0 });
  });

  it("names no day for ground no day walks", () => {
    expect(whereOnRoute(EAST, at(EAST, 5000), { ranges: [{ fromM: 0, toM: 3000 }] })!.day).toBeNull();
  });

  it("has nothing to say about a route of one point", () => {
    expect(whereOnRoute([START], START)).toBeNull();
  });
});

describe("dayOfTrip", () => {
  it("counts today from the trip's first day", () => {
    expect(dayOfTrip("2027-07-10", "2027-07-10", 11)).toBe(0);
    expect(dayOfTrip("2027-07-10", "2027-07-12", 11)).toBe(2);
    expect(dayOfTrip("2027-07-10", "2027-07-20", 11)).toBe(10);
  });

  it("is no day before the trip, after it, or on a list with no dates", () => {
    expect(dayOfTrip("2027-07-10", "2027-07-09", 11)).toBeNull();
    expect(dayOfTrip("2027-07-10", "2027-07-21", 11)).toBeNull();
    expect(dayOfTrip(undefined, "2027-07-12", 11)).toBeNull();
    expect(dayOfTrip("someday", "2027-07-12", 11)).toBeNull();
  });

  it("crosses a month and a clock change as calendar days", () => {
    expect(dayOfTrip("2027-10-30", "2027-11-02", 5)).toBe(3);
  });
});

describe("hereLine", () => {
  const on = (alongM: number, day: number | null): RouteFix => ({ kind: "on", offM: 10, alongM, lineM: alongM, day });
  // day 1 the first 3 km, day 2 on to 6.3
  const ctx = {
    unit: "km" as const,
    ranges: [
      { fromM: 0, toM: 3000 },
      { fromM: 3000, toM: 6300 },
    ],
    endName: (d: number) => (d === 0 ? "Refuge Bonatti" : null),
    climb: () => 350,
  };

  it("on the route: the day, how far it's come, and how far and how high to its end", () => {
    expect(hereLine(on(1000, 0), ctx)).toBe("Day 1 · 1 km done · 2 km and 350 m up to Refuge Bonatti");
  });

  it("leaves the day out while its chip is the one picked, and only then", () => {
    expect(hereLine(on(1000, 0), { ...ctx, picked: 0 })).toBe("1 km done · 2 km and 350 m up to Refuge Bonatti");
    expect(hereLine(on(1000, 0), { ...ctx, picked: 1 })).toMatch(/^Day 1 · /);
    expect(hereLine(on(1000, 0), { ...ctx, picked: null })).toMatch(/^Day 1 · /);
  });

  it("says to go where the day names no end, and leaves out a climb not worth saying", () => {
    expect(hereLine(on(4000, 1), { ...ctx, climb: () => 4 })).toBe("Day 2 · 1 km done · 2.3 km to go");
  });

  it("leaves out what's done when the day has only just begun", () => {
    expect(hereLine(on(3040, 1), ctx)).toBe("Day 2 · 3.3 km and 350 m up to go");
  });

  it("says you're there at the end of the day", () => {
    expect(hereLine(on(2950, 0), ctx)).toBe("Day 1 · 3 km done · at Refuge Bonatti");
    expect(hereLine(on(6280, 1), ctx)).toMatch(/· at the day’s end$/);
  });

  it("speaks miles and feet on a miles list", () => {
    expect(hereLine(on(1609, 0), { ...ctx, unit: "mi", climb: () => 305 })).toBe(
      "Day 1 · 1 mi done · 0.9 mi and 1,000 ft up to Refuge Bonatti",
    );
  });

  it("on ground no day walks, says how far along the route", () => {
    expect(hereLine(on(5000, null), ctx)).toBe("On the route, 5 km from its start");
  });

  it("near the route: how far off, and the nearest day's point, never progress", () => {
    expect(hereLine({ kind: "near", offM: 1400, alongM: 4000, lineM: 4000, day: 1 }, ctx)).toBe(
      "1.4 km from the route, nearest Day 2 at 1 km in",
    );
    expect(hereLine({ kind: "near", offM: 800, alongM: 4000, lineM: 4000, day: null }, ctx)).toBe("800 m from the route");
  });

  it("far from it: one line, grouped", () => {
    const far: RouteFix = { kind: "far", offM: 8_612_400, alongM: 0, lineM: 0, day: 0 };
    expect(hereLine(far, ctx)).toBe("You’re 8,612 km from this route.");
    expect(hereLine(far, { ...ctx, unit: "mi" })).toBe("You’re 5,351 mi from this route.");
    expect(hereLine({ ...far, offM: 12_300 }, ctx)).toBe("You’re 12.3 km from this route.");
  });
});
