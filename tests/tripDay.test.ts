import { describe, expect, it } from "vitest";
import { dayDate, dayLabel, tripDayRanges } from "../shared/tripDay";
import { profileStretch } from "../shared/profile";
import { dayRanges } from "../shared/tripPlan";
import { cumulativeM } from "../shared/polyline";
import type { TripDay } from "../shared/types";
import { normalizeCalendarDate } from "../shared/ops";
import { inZones } from "./helpers/tz";

// Naming a day was extracted out of the planning panel when a second view needed it: a
// shared list shows the itinerary, and a day called "Tuesday, Day 2" in the editor that
// reads "Day 2" to whoever you sent the link to is drift nobody notices until it's
// everywhere. One implementation, so there is one answer.

describe("what a day of a trip is called", () => {
  it("is just its number before the trip has dates", () => {
    expect(dayLabel(0, undefined)).toBe("Day 1");
    expect(dayLabel(3, undefined)).toBe("Day 4");
  });

  it("takes the weekday from the start date once there is one", () => {
    // 2026-08-10 is a Monday
    expect(dayLabel(0, "2026-08-10")).toBe("Monday, Day 1");
    expect(dayLabel(1, "2026-08-10")).toBe("Tuesday, Day 2");
    expect(dayLabel(6, "2026-08-10")).toBe("Sunday, Day 7");
  });

  it("rolls past the end of a week", () => {
    expect(dayLabel(7, "2026-08-10")).toBe("Monday, Day 8");
  });

  it("names the same weekday regardless of the reader's timezone", () => {
    // The whole reason the date is parsed at T00:00:00Z and read back in UTC. A
    // local-midnight Date would step back a day for anyone west of UTC, so a trip
    // starting Monday would greet a reader in Los Angeles with "Sunday, Day 1".
    inZones(() => expect(dayLabel(0, "2026-08-10")).toBe("Monday, Day 1"));
  });

  it("falls back to the bare number rather than inventing a weekday", () => {
    // a hand-edited backup can carry anything in that column
    expect(dayLabel(0, "not-a-date")).toBe("Day 1");
    expect(dayLabel(2, "")).toBe("Day 3");
  });

  it("never sees a date that exists only by rollover, because the reducer rejects it", () => {
    // Date.parse("2026-02-31T00:00:00Z") does NOT fail — V8 rolls it into March, so this
    // function alone would happily name a weekday for a day that doesn't exist. It never
    // gets the chance: normalizeCalendarDate round-trips the value back through
    // toISOString and drops anything that didn't survive, on every write path. Pinned
    // here so that guard can't be relaxed without this failing.
    expect(normalizeCalendarDate("2026-02-31")).toBeUndefined();
    expect(normalizeCalendarDate("2026-08-10")).toBe("2026-08-10");
  });
});

// The heading is the day's number and its title, so the date reads under it
describe("a day's date, under its heading", () => {
  it("is the weekday and the date, in any timezone", () => {
    // 2026-08-10 is a Monday
    expect(dayDate(0, "2026-08-10")).toBe("Monday, August 10");
    inZones(() => expect(dayDate(6, "2026-08-10")).toBe("Sunday, August 16"));
  });

  it("is nothing on a list without dates, rather than a guess", () => {
    expect(dayDate(0, undefined)).toBeNull();
    expect(dayDate(0, "not-a-date")).toBeNull();
  });
});

// A day whose hike has both its ends picked walks the stretch between them; every other
// day walks on from where the one before it stopped, for its typed distance, as every day
// did before ends could be picked.
describe("each day's stretch of the route", () => {
  // due east along the equator, 40 steps of ~111 m: about 4.45 km
  const route = Array.from({ length: 41 }, (_, i) => ({ lat: 0, lon: i * 0.001 }));
  const total = cumulativeM(route).at(-1)!;
  const at = (lon: number, label = "Somewhere") => ({ label, lat: 0.0003, lon });
  const hike = (from: ReturnType<typeof at>, to: ReturnType<typeof at>): Pick<TripDay, "entries"> => ({
    entries: [{ id: "w", label: "Hike", kind: "walk", from, to }],
  });

  it("is cut by the typed distances where no day has its ends picked", () => {
    const days = [{ distanceM: 1000 }, { distanceM: 2000 }, {}];
    expect(tripDayRanges(days, route)).toEqual(dayRanges([1000, 2000, 0]));
    // and without a line to place anything on
    expect(tripDayRanges([hike(at(0), at(0.02))], [])).toEqual(dayRanges([0]));
  });

  it("gives the last walking day a very short leftover, and leaves a longer one", () => {
    const end = (distances: number[]) => tripDayRanges([...distances.map((distanceM) => ({ distanceM })), {}], route).map((r) => r.toM);
    expect(end([1000, total - 1000 - 150])).toEqual([1000, total, total]);
    expect(end([1000, total - 1000 - 250])[1]).toBeCloseTo(total - 250, 6);
    // a day typed past the end keeps what was typed
    expect(end([total + 500])[0]).toBeCloseTo(total + 500, 6);
  });

  it("runs a day between its ends, and the next day on from where it stopped", () => {
    // a bus skips the first kilometre: day 1 starts at it, wherever its typed distance said
    const got = tripDayRanges([{ distanceM: 500, ...hike(at(0.009), at(0.027)) }, { distanceM: 1000 }], route);
    expect(got[0]!.placed).toBe(true);
    expect(got[0]!.fromM).toBeGreaterThan(990);
    expect(got[0]!.toM - got[0]!.fromM).toBeGreaterThan(1990);
    expect(got[0]!.toM - got[0]!.fromM).toBeLessThan(2010);
    expect(got[1]).toEqual({ fromM: got[0]!.toM, toM: got[0]!.toM + 1000 });
  });

  it("keeps a day on its typed distance when an end is too far off the route, or walks backwards", () => {
    const far = { label: "Elsewhere", lat: 0.05, lon: 0.02 };
    expect(tripDayRanges([{ distanceM: 700, ...hike(at(0), far) }], route)).toEqual([{ fromM: 0, toM: 700 }]);
    expect(tripDayRanges([{ distanceM: 700, ...hike(at(0.035), at(0.005)) }], route)).toEqual([{ fromM: 0, toM: 700 }]);
  });

  it("keeps a typed end with no position out of it", () => {
    const named = { entries: [{ id: "w", label: "Hike", kind: "walk" as const, from: { label: "Les Houches" }, to: at(0.02) }] };
    expect(tripDayRanges([{ distanceM: 700, ...named }], route)).toEqual([{ fromM: 0, toM: 700 }]);
  });

  it("finishes a loop at its finish, not back at its start", () => {
    const loop = [...route, ...route.slice(0, -1).reverse()];
    const home = at(0, "Les Houches");
    const turn = at(0.04, "The far end");
    const got = tripDayRanges([hike(home, turn), hike(turn, home)], loop);
    expect(got[0]!.fromM).toBeLessThan(40);
    expect(got[1]!.toM).toBeGreaterThan(2 * total - 40);
  });

  // The days are cut again on every edit, against the same decoded line, and where an end
  // meets it is kept from the cut before. Ends moved about on the one line have to cut the
  // days exactly as the same ends do on a line seen for the first time.
  it("cuts the days the same on a line it has cut before as on a new one", () => {
    const loop = [...route, ...route.slice(0, -1).reverse()];
    const plans = [
      [hike(at(0), at(0.04)), hike(at(0.04), at(0))],
      [hike(at(0.01), at(0.03)), { distanceM: 900 }, hike(at(0.03), at(0.001))],
      [hike(at(0), at(0.04)), hike(at(0.04), at(0))],
      [{ distanceM: 1200 }, hike(at(0.02), at(0.035)), hike(at(0.035), at(0.02))],
    ];
    for (const days of plans) expect(tripDayRanges(days, loop)).toEqual(tripDayRanges(days, loop.map((p) => ({ ...p }))));
    // and the same plan twice on the one line is the same answer
    expect(tripDayRanges(plans[1]!, loop)).toEqual(tripDayRanges(plans[1]!, loop));
  });
});

// the chart on a day's hike row: its stretch of the route's profile, at the route's spacing
describe("profileStretch", () => {
  // five samples over 400 m, one every 100 m, rising 100 m each
  const profile = [0, 100, 200, 300, 400];
  it("samples a stretch at the profile's own spacing, ends included", () => {
    expect(profileStretch(profile, 400, 100, 300)).toEqual([100, 200, 300]);
  });
  it("reads between samples, with two at least", () => {
    expect(profileStretch(profile, 400, 150, 250)).toEqual([150, 250]);
  });
  it("stops at the route's end, and owns nothing past it", () => {
    expect(profileStretch(profile, 400, 300, 500)).toEqual([300, 400]);
    expect(profileStretch(profile, 400, 500, 600)).toEqual([]);
  });
});
