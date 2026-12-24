import { describe, expect, it } from "vitest";
import { dayFactsForRanges } from "../shared/dayFacts";
import { daySum, hikeReadings } from "../shared/hikeReadings";
import { distanceHeadline } from "../shared/trailDistance";
import { tripLengthM } from "../shared/tripLength";
import { dayRangesOf, hikeStretches, trailLines, typedOf, type TrailLine } from "../shared/hikes";
import { cumulativeM, encodePolyline, type LatLon } from "../shared/polyline";
import { dayClimbsForRanges, profileStretch } from "../shared/profile";
import { tripDayRanges, walkIdOf } from "../shared/tripDay";
import { estimateDay, estimateHikes, hikeHours, shownHeightM, sumHours, walkingHours } from "../shared/tripPlan";
import type { DayEntry, Route, TripDay } from "../shared/types";

// A trip's hikes, each walking a stretch of the trail it's on (shared/hikes), and what
// each is like (shared/hikeReadings).

// due east along a parallel, 40 steps of ~111 m: about 4.45 km of line
const line = (lat: number): LatLon[] => Array.from({ length: 41 }, (_, i) => ({ lat, lon: i * 0.001 }));
const at = (lat: number, lon: number, label = "Somewhere") => ({ label, lat: lat + 0.0003, lon });
/** a rising and falling profile of 240 samples, `amp` metres high */
const hills = (amp: number) => Array.from({ length: 240 }, (_, i) => Math.round(1500 + amp * Math.sin(i / 20)));

const walk = (id: string, over: Partial<DayEntry> = {}): DayEntry => ({ id, label: "Hike", kind: "walk", ...over });
const day = (id: string, over: Partial<TripDay> = {}): TripDay => ({ id, sortOrder: 0, ...over });

// ---- a list that follows one trail: nothing changes ----

describe("on a list that follows one trail", () => {
  const points = line(0);
  const trailM = 5_000;
  const profile = hills(80);
  const ascentM = 900;
  const main: TrailLine = { points, trailM, jumpsM: [], profile, ascentM };
  // a Tour du Mont Blanc in small: typed days, a day placed by its ends, a typed climb, a
  // day off, a day nobody has touched yet, and one walked past the trail's end
  const days: (TripDay | null)[] = [
    day("d1", { distanceM: 1_000 }),
    day("d2", { distanceM: 400, entries: [walk("w2", { from: at(0, 0.012, "Les Houches"), to: at(0, 0.03, "Refuge") })] }),
    day("d3", { distanceM: 800, ascentM: 120, entries: [{ id: "p", label: "Hotel", kind: "stay" }] }),
    day("d4", { rest: true }),
    null,
    day("d6", { distanceM: 1_900 }),
  ];

  // what the Trip tab read before a day could walk more than once: the stretches cut day
  // by day, and every figure read off them
  const ranges = tripDayRanges(days, points, trailM);
  const distances = ranges.map((r, i) => (r.placed ? r.toM - r.fromM : (days[i]?.distanceM ?? 0)));
  const climbs = dayClimbsForRanges(profile, ranges, trailM, ascentM);

  const stretches = hikeStretches(days, { main: points, trailM, routes: new Map() });
  const readings = hikeReadings(days, stretches, { main, routes: new Map() });

  it("cuts each day exactly as before", () => {
    expect(ranges.some((r) => r.placed)).toBe(true);
    expect(stretches).toHaveLength(days.length);
    expect(dayRangesOf(stretches, days.length)).toEqual(ranges);
  });

  it("names each day's hike as its rows do, stored or untouched", () => {
    expect(stretches.map((s) => s.walkId)).toEqual([walkIdOf("d1"), "w2", walkIdOf("d3"), walkIdOf("d4"), walkIdOf("4"), walkIdOf("d6")]);
    const ghost = hikeStretches(days, { main: points, trailM, routes: new Map() }, (d, i) => d?.id ?? `ghost-${i}`);
    expect(ghost[4]!.walkId).toBe(walkIdOf("ghost-4"));
  });

  it("reads each day's figures exactly as before", () => {
    expect(readings.map((r) => r.distanceM ?? 0)).toEqual(distances);
    expect(readings.map((r) => r.ascentM)).toEqual(days.map((d, i) => shownHeightM(d?.ascentM, distances[i] || undefined, climbs[i]?.ascentM)));
    expect(readings.map((r) => r.descentM)).toEqual(days.map((d, i) => shownHeightM(d?.descentM, distances[i] || undefined, climbs[i]?.descentM)));
    expect(readings.map((r) => r.facts)).toEqual(dayFactsForRanges(profile, trailM, ranges, ascentM));
    expect(readings.map((r) => r.profile)).toEqual(
      ranges.map((r) => {
        // each day's chart is its stretch of the trail's own profile, never the profile
        // stretched over days typed past the trail's end
        const stretch = profileStretch(profile, trailM, r.fromM, r.toM);
        return stretch.length ? { profile: stretch, fromM: r.fromM, lengthsM: [Math.min(r.toM, trailM) - r.fromM], jumpsM: [] } : null;
      }),
    );
    // the typed climb stands, and a day off or untouched claims none
    expect(readings[2]!.ascentM).toBe(120);
    expect(readings[3]!.ascentM).toBeUndefined();
    expect(readings[4]!.ascentM).toBeUndefined();
  });

  it("estimates a day of one hike exactly as before", () => {
    const body = { bodyKg: 75, loadKg: 9 };
    readings.forEach((r, i) => {
      const before = distances[i] ? estimateDay({ distanceM: distances[i]!, ascentM: r.ascentM ?? 0, descentM: r.descentM, ...body }) : null;
      expect(estimateHikes([r], body)).toEqual(before);
      expect(hikeHours([r], 9)).toEqual([distances[i] ? walkingHours({ distanceM: distances[i]!, ascentM: r.ascentM ?? 0, descentM: r.descentM, loadKg: 9 }) : null]);
    });
  });
});

// ---- days typed past the trail's end ----

describe("on a trail the days walk past the end of", () => {
  const points = line(0);
  const trailM = 5_000;
  const profile = hills(80);
  const main: TrailLine = { points, trailM, jumpsM: [], profile, ascentM: 900 };
  const read = (days: TripDay[]) => hikeReadings(days, hikeStretches(days, { main: points, trailM, routes: new Map() }), { main, routes: new Map() });
  // day 1 typed a little past the end, as a drawn route a little short of the plan leaves it
  const alone = read([day("d1", { distanceM: 5_500 })]);
  const before = read([day("d1", { distanceM: 5_500 }), day("d2", { distanceM: 4_000 })]);

  it("reads the day before the end off the whole trail, whatever comes after it", () => {
    expect(before[0]!.ascentM).toBe(alone[0]!.ascentM);
    expect(before[0]!.descentM).toBe(alone[0]!.descentM);
    expect(before[0]!.descentM).toBeGreaterThan(0);
    expect(before[0]!.profile).toEqual(alone[0]!.profile);
    expect(before[0]!.profile!.profile.at(-1)).toBe(profile.at(-1));
  });

  // nothing was measured there, so it says nothing: "—", not a flat "0 ft"
  it("gives a day wholly past the end no ground: no climb, no chart", () => {
    expect(before[1]!.distanceM).toBe(4_000);
    expect(before[1]!.ascentM).toBeUndefined();
    expect(before[1]!.descentM).toBeUndefined();
    expect(before[1]!.profile).toBeNull();
  });

  it("credits no climb past the trail's end however far the days are typed", () => {
    const climbs = dayClimbsForRanges(profile, [{ fromM: 0, toM: 5_500 }, { fromM: 5_500, toM: 9_500 }], trailM, 900);
    expect(climbs[0]).toEqual(dayClimbsForRanges(profile, [{ fromM: 0, toM: trailM }], trailM, 900)[0]);
    expect(climbs[1]).toEqual({ ascentM: 0, descentM: 0 });
  });
});

// ---- a trip of several trails ----

describe("on a trip of several trails", () => {
  const zion = line(0);
  const bryce = line(1);
  const loop = [...zion, ...zion.slice(0, -1).reverse()];
  const routes: Route[] = [
    { id: "zion", geometry: encodePolyline(zion), distanceM: 5_000, profile: hills(80).join(","), ascentM: 300 },
    { id: "bryce", geometry: encodePolyline(bryce), distanceM: 5_000, profile: hills(80).join(","), ascentM: 900 },
    { id: "loop", geometry: encodePolyline(loop), distanceM: 9_000 },
  ];
  const lines = trailLines(routes);
  const stretchesOf = (days: (TripDay | null)[]) => hikeStretches(days, { main: [], routes: lines }, undefined);
  const readingsOf = (days: (TripDay | null)[]) => hikeReadings(days, stretchesOf(days), { routes: lines });

  it("walks a trail only one hike walks whole", () => {
    const [s] = stretchesOf([day("d1", { entries: [walk("h1", { routeId: "zion" })] })]);
    expect(s).toMatchObject({ walkId: "h1", day: 0, routeId: "zion", fromM: 0, toM: 5_000 });
    expect(readingsOf([day("d1", { entries: [walk("h1", { routeId: "zion" })] })])[0]!.distanceM).toBe(5_000);
  });

  it("shows a typed distance without moving the ground: one way is not the walk", () => {
    const days = [day("d1", { entries: [walk("h1", { routeId: "zion", distanceM: 2_000 })] })];
    expect(stretchesOf(days)[0]).toMatchObject({ fromM: 0, toM: 5_000 });
    expect(readingsOf(days)[0]!.distanceM).toBe(2_000);
  });

  it("walks the part of it a hike's two ends pick", () => {
    const days = [day("d1", { entries: [walk("h1", { routeId: "zion", from: at(0, 0.01), to: at(0, 0.03) })] })];
    const [s] = stretchesOf(days);
    expect(s!.placed).toBe(true);
    // the line between its 10th and 30th points, in the trail's metres
    const cum = cumulativeM(zion);
    expect(s!.toM - s!.fromM).toBeCloseTo(((cum[30]! - cum[10]!) * 5_000) / cum.at(-1)!, -1);
  });

  it("keeps a loop begun and ended at its trailhead whole", () => {
    const home = at(0, 0, "Trailhead");
    const days = [day("d1", { entries: [walk("h1", { routeId: "loop", from: home, to: home })] })];
    expect(stretchesOf(days)[0]).toMatchObject({ fromM: 0, toM: 9_000 });
  });

  it("…and a trail picked against the file's direction", () => {
    const days = [day("d1", { entries: [walk("h1", { routeId: "zion", from: at(0, 0.04), to: at(0, 0) })] })];
    expect(stretchesOf(days)[0]).toMatchObject({ fromM: 0, toM: 5_000 });
  });

  it("cuts a trail several hikes share as a one-trail list's days are cut", () => {
    const days = [1, 2, 3].map((n) => day(`d${n}`, { entries: [walk(`h${n}`, { routeId: "bryce", distanceM: 1_500 })] }));
    expect(stretchesOf(days).map((s) => [s.fromM, s.toM])).toEqual([
      [0, 1_500],
      [1_500, 3_000],
      [3_000, 4_500],
    ]);
  });

  it("gives a hike with no trail, or one the list hasn't got, no ground: what was typed says it", () => {
    const days = [
      day("d1", { distanceM: 3_000, entries: [walk("h1")] }),
      day("d2", { entries: [walk("h2", { routeId: "gone", distanceM: 1_200, ascentM: 200 })] }),
    ];
    const stretches = stretchesOf(days);
    expect(stretches.map((s) => [s.routeId, s.fromM, s.toM])).toEqual([
      [undefined, 0, 0],
      [undefined, 0, 0],
    ]);
    expect(readingsOf(days).map((r) => [r.distanceM, r.ascentM, r.facts, r.profile])).toEqual([
      [3_000, undefined, null, null],
      [1_200, 200, null, null],
    ]);
  });

  it("reads two hikes on one day each off its own trail, and the day as both", () => {
    const days = [day("d1", { entries: [walk("delicate", { routeId: "zion" }), walk("garden", { routeId: "bryce" })] })];
    const stretches = stretchesOf(days);
    expect(stretches.map((s) => [s.walkId, s.day, s.routeId])).toEqual([
      ["delicate", 0, "zion"],
      ["garden", 0, "bryce"],
    ]);
    const [a, b] = readingsOf(days);
    // the same shape of ground, calibrated to each trail's own climb
    expect(a!.ascentM).toBeCloseTo(300, -1);
    expect(b!.ascentM).toBeCloseTo(900, -1);
    expect(a!.profile!.lengthsM).toEqual([5_000]);
    expect(a!.facts).not.toBeNull();
    expect(daySum([a!, b!], "distanceM")).toBe(10_000);
    expect(daySum([a!, b!], "ascentM")).toBe(a!.ascentM! + b!.ascentM!);
    expect(daySum([], "ascentM")).toBeUndefined();
  });

  it("sets the list's own trail aside", () => {
    const days = [day("d1", { distanceM: 900 })];
    const stretches = hikeStretches(days, { main: zion, trailM: 5_000, routes: lines });
    expect(stretches[0]).toMatchObject({ fromM: 0, toM: 0 });
    expect(readingsOf(days)[0]).toMatchObject({ distanceM: 900, facts: null, profile: null });
  });
});

describe("a hike's typed figures", () => {
  it("are the day's while it walks once, and its own after", () => {
    const one = day("d1", { distanceM: 8_000, entries: [walk("h1")] });
    expect(typedOf(one, one.entries![0], "distanceM")).toBe(8_000);
    expect(typedOf(one, undefined, "distanceM")).toBe(8_000);
    const two = day("d1", { distanceM: 8_000, entries: [walk("h1", { distanceM: 3_000 }), walk("h2")] });
    expect(typedOf(two, two.entries![0], "distanceM")).toBe(3_000);
    expect(typedOf(two, two.entries![1], "distanceM")).toBeUndefined();
  });
});

describe("a day of several hikes' estimate", () => {
  const body = { bodyKg: 75, loadKg: 6 };
  const a = { distanceM: 6_000, ascentM: 450 };
  const b = { distanceM: 9_000, ascentM: 150, descentM: 150 };

  it("adds the walking up and rests the day once", () => {
    const one = estimateDay({ ...a, ...body })!;
    const other = estimateDay({ ...b, ...body })!;
    const both = estimateHikes([a, b], body)!;
    expect(both.hours).toBeCloseTo(one.hours + other.hours, 9);
    expect(both.walkingKcal).toBeCloseTo(one.walkingKcal + other.walkingKcal, 9);
    // resting over the hours neither is walked: less than one day's, far less than two
    expect(both.restingKcal).toBeLessThan(one.restingKcal);
    expect(both.totalKcal).toBeLessThan(one.totalKcal + other.totalKcal - one.restingKcal / 2);
    const [first, second] = hikeHours([a, b], 6);
    expect(first).toBeCloseTo(one.hours, 9);
    expect(second).toBeCloseTo(other.hours, 9);
    expect(sumHours([first!, null, second!])).toBeCloseTo(both.hours, 9);
  });

  it("is nothing when no hike has a distance", () => {
    expect(estimateHikes([{}, { ascentM: 300 }], body)).toBeNull();
    expect(sumHours(hikeHours([{}], 6))).toBeNull();
  });
});

describe("the trip's headline distance", () => {
  const tripHeadline = (l: Parameters<typeof tripLengthM>[0] & { trailDistanceUnit?: "km" }) => distanceHeadline(tripLengthM(l), l.trailDistanceUnit);
  const trail = line(0);
  const km = cumulativeM(trail).at(-1)!;
  const list = (days: TripDay[], over = {}) => ({ routeGeometry: encodePolyline(trail), trailDistanceM: Math.round(km), trailDistanceUnit: "km" as const, days, ...over });

  it("adds a day placed on the route to one typed past it", () => {
    const placed = day("d1", { entries: [walk("w", { from: at(0, 0), to: at(0, 0.04) })] });
    const typed = day("d2", { sortOrder: 1, distanceM: 8500 });
    expect(Number(tripHeadline(list([placed, typed])).value)).toBeCloseTo((km + 8500) / 1000, 0);
  });

  it("is the route's own length while the days walk less, and theirs with no route", () => {
    expect(tripHeadline(list([day("d1", { distanceM: 1000 })])).value).toBe((Math.round(km) / 1000).toFixed(1));
    expect(tripHeadline({ trailDistanceUnit: "km", days: [day("d1", { distanceM: 1000 }), day("d2", { distanceM: 2500 })] })).toEqual({ value: "3.5", unit: "km" });
    expect(tripHeadline({ trailDistanceUnit: "km" }).value).toBe("0");
  });
});
