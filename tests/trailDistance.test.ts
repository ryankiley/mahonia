import { describe, expect, it } from "vitest";
import {
  distanceFieldValue,
  formatDistance,
  heightStepFor,
  heightValue,
  normalizeDistanceUnit,
  normalizeTrailDistanceM,
  ownTrailM,
  parseDistanceM,
  resolveDistanceUnit,
} from "../shared/trailDistance";
import { tripLengthM } from "../shared/hikeReadings";
import type { TripDay } from "../shared/types";

describe("parseDistanceM", () => {
  it("reads a bare number in the fallback unit", () => {
    expect(parseDistanceM("12", "km")).toBe(12_000);
    expect(parseDistanceM("7.5", "mi")).toBe(12_070);
    expect(parseDistanceM("12", "mi")).toBe(19_312);
  });

  it("reads an explicit unit whatever the list's own is", () => {
    // the case that matters: an imperial number typed on a metric list
    expect(parseDistanceM("7.5 mi", "km")).toBe(12_070);
    expect(parseDistanceM("12km", "mi")).toBe(12_000);
    expect(parseDistanceM("800 m", "mi")).toBe(800);
  });

  it("accepts the spellings people actually type", () => {
    expect(parseDistanceM("7.5 miles", "km")).toBe(12_070);
    expect(parseDistanceM("12 KM", "mi")).toBe(12_000);
    expect(parseDistanceM("12,5 km", "km")).toBe(12_500); // comma decimal
    expect(parseDistanceM("12 kilometres", "mi")).toBe(12_000);
  });

  it("never guesses miles from a bare m — that would multiply a route by 1609", () => {
    expect(parseDistanceM("5000 m", "mi")).toBe(5000);
  });

  it("declines anything that isn't a positive distance", () => {
    expect(parseDistanceM("", "km")).toBeNull();
    expect(parseDistanceM("abc", "km")).toBeNull();
    expect(parseDistanceM("0", "km")).toBeNull();
    expect(parseDistanceM("-5", "km")).toBeNull();
    expect(parseDistanceM("-5 km", "km")).toBeNull();
  });

  it("declines a distance past the bound rather than storing it", () => {
    expect(parseDistanceM("99999 km", "km")).toBeNull();
    expect(parseDistanceM("10000 km", "km")).toBe(10_000_000); // exactly at the bound
  });
});

describe("parseDistanceM — pasted off the trail page", () => {
  it("reads a labelled value", () => {
    expect(parseDistanceM("Length: 7.5 mi", "km")).toBe(12_070);
    expect(parseDistanceM("Distance 12 km", "mi")).toBe(12_000);
  });

  it("takes the LENGTH, not the elevation gain, in either order", () => {
    // the shape AllTrails actually shows: a length in km/mi beside a gain in m/ft
    expect(parseDistanceM("7.5 mi • 3,159 ft • Out & back", "km")).toBe(12_070);
    expect(parseDistanceM("3,159 ft • 7.5 mi", "km")).toBe(12_070);
    expect(parseDistanceM("Length: 12 km  Elevation gain: 963 m", "mi")).toBe(12_000);
  });

  it("resolves the comma by shape — thousands vs a decimal comma", () => {
    // the trap: a blanket comma→dot read "3,159 ft" as 3.159 ft
    expect(parseDistanceM("3,159 ft", "km")).toBe(963); // 3159 ft
    expect(parseDistanceM("12,5 km", "mi")).toBe(12_500); // European decimal
    expect(parseDistanceM("1,234.5 km", "mi")).toBe(1_234_500);
    expect(parseDistanceM("1,200 m", "mi")).toBe(1200);
  });

  it("still declines a number qualified by something that isn't a unit", () => {
    // must not fall back to reading the bare number in the list's own unit
    expect(parseDistanceM("10 furlongs", "km")).toBeNull();
    expect(parseDistanceM("Out & back", "km")).toBeNull();
    expect(parseDistanceM("Hard", "km")).toBeNull();
  });

  it("groups thousands across a SPACE as well as a comma", () => {
    // taken as the end of the number, "12 000 m" parsed as a bare 12 — twelve MILES
    // on an imperial list — and "1 234 km" threw the leading 1 away
    expect(parseDistanceM("12 000 m", "mi")).toBe(12_000);
    expect(parseDistanceM("12 000 m", "km")).toBe(12_000);
    expect(parseDistanceM("1 234 km", "mi")).toBe(1_234_000);
  });

  it("joins only exact groups of three, so two numbers stay two", () => {
    expect(parseDistanceM("5 10", "km")).toBe(5000);
  });

  it("takes the value however it's spaced or cased", () => {
    expect(parseDistanceM("7.5mi", "km")).toBe(12_070);
    expect(parseDistanceM("7.5 MI", "km")).toBe(12_070);
    expect(parseDistanceM("  12  ", "km")).toBe(12_000);
    expect(parseDistanceM("7.5 mi round trip", "km")).toBe(12_070);
  });
});

describe("normalizeDistanceUnit", () => {
  it("keeps only the two pickable units", () => {
    expect(normalizeDistanceUnit("km")).toBe("km");
    expect(normalizeDistanceUnit("mi")).toBe("mi");
  });

  it("drops everything else, including units the PARSER accepts", () => {
    // "800 m" is typeable; a list that READS in metres is not a mode we offer
    expect(normalizeDistanceUnit("m")).toBeUndefined();
    expect(normalizeDistanceUnit("ft")).toBeUndefined();
    expect(normalizeDistanceUnit("")).toBeUndefined();
    expect(normalizeDistanceUnit("KM")).toBeUndefined();
    expect(normalizeDistanceUnit(undefined)).toBeUndefined();
    expect(normalizeDistanceUnit(7)).toBeUndefined();
  });
});

describe("resolveDistanceUnit", () => {
  it("prefers the owner's explicit pick", () => {
    expect(resolveDistanceUnit("mi")).toBe("mi");
    expect(resolveDistanceUnit("km")).toBe("km");
  });

  it("falls back to miles when nothing was picked", () => {
    // grams is the useful unit for GEAR; it says nothing about how someone measures a
    // trail, and most of this app's trail signs and pasted pages say miles — so the
    // default no longer follows the weight unit at all
    expect(resolveDistanceUnit(undefined)).toBe("mi");
  });

  it("falls back rather than trusting a junk value", () => {
    expect(resolveDistanceUnit("furlongs")).toBe("mi");
    expect(resolveDistanceUnit("")).toBe("mi");
  });
});

describe("formatDistance", () => {
  it("renders the unit the list reads in", () => {
    expect(formatDistance(12_070, "mi")).toBe("7.5 mi");
    expect(formatDistance(12_070, "km")).toBe("12.1 km");
  });

  it("drops to metres under a kilometre, the way a trailhead sign would", () => {
    expect(formatDistance(800, "km")).toBe("800 m");
    expect(formatDistance(1000, "km")).toBe("1 km");
  });

  it("trims a trailing zero rather than showing 12.0", () => {
    expect(formatDistance(12_000, "km")).toBe("12 km");
  });
});

describe("distanceFieldValue", () => {
  it("round-trips through the parser", () => {
    const stored = parseDistanceM("7.5 mi", "km")!;
    expect(distanceFieldValue(stored, "mi")).toBe("7.5");
    expect(parseDistanceM(distanceFieldValue(stored, "mi"), "mi")).toBe(stored);
  });

  it("is empty when there's nothing stored", () => {
    expect(distanceFieldValue(undefined, "km")).toBe("");
    expect(distanceFieldValue(0, "km")).toBe("");
  });

  // The day fields' column form: a decimal always, so "9.0" sits as wide as "9.8".
  it("pads a whole number to one decimal, and only a whole number", () => {
    expect(distanceFieldValue(9 * 1609.344, "mi", { pad: true })).toBe("9.0");
    expect(distanceFieldValue(9.8 * 1609.344, "mi", { pad: true })).toBe("9.8");
    // padded, not rounded — the second place survives, or it would drift on save
    expect(distanceFieldValue(9.85 * 1609.344, "mi", { pad: true })).toBe("9.85");
    expect(distanceFieldValue(12_000, "km", { pad: true })).toBe("12.0");
  });

  it("keeps a literal zero when padded, and nothing at all when not", () => {
    // the day key quotes a blank day's zero; a field for nothing stored stays blank
    expect(distanceFieldValue(0, "mi", { pad: true })).toBe("0.0");
    expect(distanceFieldValue(undefined, "mi", { pad: true })).toBe("");
  });
});

describe("heightStepFor", () => {
  it("rounds feet to ten and metres to one", () => {
    expect(heightStepFor("mi")).toBe(10);
    expect(heightStepFor("km")).toBe(1);
  });

  it("is the step a stated height is held to, a genuine zero included", () => {
    // 690 m is 2263.8 ft: to the nearest 10
    expect(heightValue(690, "mi", heightStepFor("mi"))).toBe("2,260");
    expect(heightValue(690.4, "km", heightStepFor("km"))).toBe("690");
    expect(heightValue(1234.5, "km", heightStepFor("km"))).toBe("1,235");
    expect(heightValue(0, "mi", heightStepFor("mi"))).toBe("0");
  });
});

describe("normalizeTrailDistanceM", () => {
  it("keeps a usable distance as a positive integer of metres", () => {
    expect(normalizeTrailDistanceM(12_070)).toBe(12_070);
    expect(normalizeTrailDistanceM(12_070.6)).toBe(12_071);
    expect(normalizeTrailDistanceM("12070")).toBe(12_070);
  });

  it("drops everything a hand-edited backup or hostile client might send", () => {
    expect(normalizeTrailDistanceM(undefined)).toBeUndefined();
    expect(normalizeTrailDistanceM(null)).toBeUndefined();
    expect(normalizeTrailDistanceM(0)).toBeUndefined();
    expect(normalizeTrailDistanceM(-1)).toBeUndefined();
    expect(normalizeTrailDistanceM("abc")).toBeUndefined();
    expect(normalizeTrailDistanceM(Number.NaN)).toBeUndefined();
    expect(normalizeTrailDistanceM(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(normalizeTrailDistanceM(1e12)).toBeUndefined();
  });
});

describe("how far a trip goes", () => {
  const hike = (id: string, distanceM?: number, over: Partial<TripDay> = {}): TripDay => ({
    id,
    sortOrder: 0,
    distanceM,
    entries: [{ id: `${id}-w`, label: "Hike", kind: "walk", trailUrl: `https://www.alltrails.com/trail/japan/${id}` }],
    ...over,
  });

  it("is its days together on a trip of several trails, whatever was typed for the lot", () => {
    const days = [hike("taisen", 16_000), hike("aso", 8_000)];
    expect(tripLengthM({ trailDistanceM: 50_000, days })).toBe(24_000);
    expect(ownTrailM({ trailDistanceM: 50_000, days })).toBeUndefined();
  });

  it("is what was typed until a day says how far it goes", () => {
    expect(tripLengthM({ trailDistanceM: 50_000, days: [hike("taisen"), hike("aso")] })).toBe(50_000);
  });

  it("keeps a route's own length, which its map and chart are drawn to", () => {
    const days = [hike("taisen", 16_000), hike("aso", 8_000)];
    expect(tripLengthM({ trailDistanceM: 50_000, routeGeometry: "abc", days })).toBe(50_000);
  });

  it("keeps the trail's length on a trip of one, with only some of its days filled in", () => {
    expect(tripLengthM({ trailDistanceM: 64_000, days: [hike("timberline", 16_000), { id: "d2", sortOrder: 1 }] })).toBe(64_000);
  });

  it("counts each hike of a day that walks twice", () => {
    const twice = hike("a", undefined, {
      entries: [
        { id: "w1", label: "Hike", kind: "walk", distanceM: 3_000 },
        { id: "w2", label: "Hike", kind: "walk", distanceM: 2_000 },
      ],
    });
    expect(tripLengthM({ days: [twice] })).toBe(5_000);
  });

  it("leaves out a day stored past the trip's end date, its distance and its trail", () => {
    const days = [hike("a", 10_000), { ...hike("b", 8_000), sortOrder: 1 }, { ...hike("c", 20_000), sortOrder: 2 }];
    const dates = { startDate: "2026-07-01", endDate: "2026-07-02" };
    expect(tripLengthM({ ...dates, days })).toBe(18_000);
    expect(ownTrailM({ startDate: "2026-07-01", endDate: "2026-07-01", trailDistanceM: 50_000, days })).toBe(50_000);
  });

  it("keeps the stored length where hikes walk routes of their own", () => {
    const routes = [{ id: "r", geometry: "abc", distanceM: 15_000, sortOrder: 0 }];
    expect(ownTrailM({ trailDistanceM: 40_000, routes, days: [hike("a"), hike("b", 5_000)] })).toBe(40_000);
  });
});
