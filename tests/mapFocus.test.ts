// Which day a mark on the route map belongs to, for the day chips under the map (Ryan,
// 2026-12-07: "making these clickable chips, like the people chips, and have the map only
// show that one day"). A pin stores only how far along the route it is, so its day is the
// stretch that distance falls in; the ranges are the itinerary's (shared/tripDay).
import { describe, expect, it } from "vitest";
import { daysAlong, inFocus } from "~/utils/mapFocus";

// three days: 0–5 km, 5–9 km, then a bus to 12 km and a walk on to 15
const RANGES = [
  { fromM: 0, toM: 5000 },
  { fromM: 5000, toM: 9000 },
  { fromM: 12_000, toM: 15_000 },
];

describe("daysAlong", () => {
  it("names the day whose stretch a distance falls in", () => {
    expect(daysAlong(RANGES, 2000)).toEqual([0]);
    expect(daysAlong(RANGES, 13_000)).toEqual([2]);
  });

  it("gives a point where one day hands over to the next to both of them", () => {
    expect(daysAlong(RANGES, 5000)).toEqual([0, 1]);
  });

  it("gives ground no day walks, the bus between two days or the tail past the last, to none", () => {
    expect(daysAlong(RANGES, 10_500)).toEqual([]);
    expect(daysAlong(RANGES, 16_000)).toEqual([]);
  });

  it("gives a day with no ground of its own nothing, not the point it sits on", () => {
    expect(daysAlong([{ fromM: 0, toM: 5000 }, { fromM: 5000, toM: 5000 }], 5000)).toEqual([0]);
  });
});

describe("inFocus", () => {
  it("shows everything while no day is picked, and only the picked day's marks once one is", () => {
    expect(inFocus([1], null)).toBe(true);
    expect(inFocus([], null)).toBe(true);
    expect(inFocus([0, 1], 1)).toBe(true);
    expect(inFocus([0], 1)).toBe(false);
    expect(inFocus([], 1)).toBe(false);
  });
});
