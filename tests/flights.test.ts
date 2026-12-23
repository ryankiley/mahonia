// A flight: one row of a trip day with two ends, whose landing may be days later and on another
// clock (shared/flights), and what reads a day's rows around it.
import tzLookup from "@photostructure/tz-lookup";
import { describe, expect, it } from "vitest";
import { guessDayTimes } from "../shared/dayTimes";
import { flightMinutes, flightName, flightNamed, formatFlightMinutes, landingRow, landingsByDay, landsApart, tidyFlightNo, withLandingDay } from "../shared/flights";
import { normalizeDay } from "../shared/ops";
import { locatedPlaces } from "../shared/places";
import { dayStay, fliesOff, nightIsFlight, placeByTime } from "../shared/tripDay";
import type { DayEntry, TripDay } from "../shared/types";

const PDX = { label: "Portland International Airport", lat: 45.5887, lon: -122.5969 };
const HND = { label: "Haneda Airport", lat: 35.5494, lon: 139.7798 };
const LAX = { label: "Los Angeles", lat: 33.9425, lon: -118.408 };
const SYD = { label: "Sydney Airport", lat: -33.9461, lon: 151.1772 };
const JFK = { label: "JFK", lat: 40.6398, lon: -73.7789 };
const LHR = { label: "Heathrow", lat: 51.4775, lon: -0.4614 };
const flight = (more: Partial<DayEntry> = {}): DayEntry => ({ id: "f", label: "Flight", kind: "flight", ...more });
const on = (date?: string) => ({ date, zoneOf: tzLookup });

const stored = (e: Record<string, unknown>) => normalizeDay({ id: "d", sortOrder: 0, entries: [e as unknown as DayEntry] }).entries![0];

describe("the day a flight lands", () => {
  const lands = (from: DayEntry["from"], time: string, to: DayEntry["to"], landTime: string, date = "2027-06-11") =>
    withLandingDay(flight({ from, to, time, landTime }), on(date)).landsOn;

  it("is worked out from both airports' clocks, whichever reads later", () => {
    expect(lands(PDX, "13:05", HND, "16:20")).toBe(1);
    expect(lands(HND, "17:55", PDX, "11:10")).toBe(0); // over the date line, down before it left
    expect(lands(LAX, "22:30", SYD, "06:30")).toBe(2);
    expect(lands(JFK, "19:00", LHR, "07:00")).toBe(1);
  });

  it("follows a time changed after it was worked out", () => {
    const f = withLandingDay(flight({ from: PDX, to: LAX, time: "20:00", landTime: "22:30" }), on("2027-06-11"));
    expect(f.landsOn).toBe(0);
    expect(withLandingDay({ ...f, time: "23:00", landTime: "01:30" }, on("2027-06-11")).landsOn).toBe(1);
  });

  it("is the next one for an earlier clock where the airports aren't placed, until somebody picks", () => {
    expect(withLandingDay(flight({ time: "22:00", landTime: "06:00" })).landsOn).toBe(1);
    expect(withLandingDay(flight({ time: "09:00", landTime: "11:00" })).landsOn).toBeUndefined();
    expect(withLandingDay(flight({ time: "17:00", landTime: "10:00", landsOn: 0 })).landsOn).toBe(0);
    expect(withLandingDay(flight({ time: "22:00" })).landsOn).toBeUndefined();
  });
});

describe("how long a flight takes", () => {
  const took = (f: Partial<DayEntry>, date?: string) => flightMinutes(flight(f), on(date));

  it("counts across the zones, by the clocks on its date", () => {
    expect(took({ from: PDX, to: HND, time: "13:05", landTime: "16:20", landsOn: 1 }, "2027-06-11")).toBe(675);
    // the same times in winter, an hour shorter: Portland's clocks have gone back
    expect(took({ from: PDX, to: HND, time: "13:05", landTime: "16:20", landsOn: 1 }, "2027-01-11")).toBe(615);
    expect(formatFlightMinutes(615)).toBe("10 hr 15 min");
    expect(formatFlightMinutes(120)).toBe("2 hr");
    expect(formatFlightMinutes(55)).toBe("55 min");
  });

  it("counts through the night the clocks change", () => {
    // 2027-03-14, 2 AM in the US: 11 PM to 5:30 AM eastern is 3 hours of zones and one of clocks
    expect(took({ from: LAX, to: JFK, time: "23:00", landTime: "08:15", landsOn: 1 }, "2027-03-13")).toBe(315);
  });

  it("isn't said without a time, a place, or a flight those make", () => {
    expect(took({ from: PDX, to: HND, time: "13:05" }, "2027-06-11")).toBeNull();
    expect(took({ from: PDX, to: { label: "Tokyo" }, time: "13:05", landTime: "16:20", landsOn: 1 }, "2027-06-11")).toBeNull();
    expect(took({ from: PDX, to: HND, time: "13:05", landTime: "16:20" }, "2027-06-11")).toBeNull();
    expect(flightMinutes(flight({ from: PDX, to: HND, time: "13:05", landTime: "16:20", landsOn: 1 }), { date: "2027-06-11" })).toBeNull();
  });

  it("with no dates, is said only where summer and winter agree", () => {
    expect(took({ from: PDX, to: LAX, time: "09:00", landTime: "11:30" })).toBe(150);
    expect(took({ from: PDX, to: HND, time: "13:05", landTime: "16:20", landsOn: 1 })).toBeNull();
  });
});

describe("a flight as stored", () => {
  it("keeps its two ends and details, and none of a place's fields", () => {
    const f = flight({ from: PDX, to: HND, time: "13:05", landTime: "11:00", landsOn: 1, flightNo: "JL 5", note: "a", endNote: "b" });
    expect(stored({ ...f, place: "x", lat: 1, lon: 1, until: "14:00", distanceM: 5 })).toEqual(f);
  });

  it("drops what isn't a time, a day it can land on, or on a flight", () => {
    expect(stored(flight({ landTime: "25:00", landsOn: 9, flightNo: " " }) as never)).toEqual(flight());
    expect(stored({ id: "b", label: "Bus", flightNo: "JL 5", landsOn: 1, landTime: "10:00" })).toEqual({ id: "b", label: "Bus" });
    expect(stored(flight({ flightNo: "x".repeat(99) }) as never)!.flightNo).toHaveLength(24);
  });

  it("writes a number as a ticket does, and leaves the rest as typed", () => {
    expect(["nh105", "JL 5", "ba-2490", "u2 8001", "Delta 167", "105"].map(tidyFlightNo)).toEqual(["NH 105", "JL 5", "BA 2490", "U2 8001", "Delta 167", "105"]);
  });
});

describe("what a flight is called", () => {
  it("is its airports' cities, or their names without the Airport, or the one that's known", () => {
    expect(flightName({ from: { ...PDX, city: "Portland" }, to: { ...HND, city: "Tokyo" } })).toBe("Portland to Tokyo");
    expect(flightName({ from: PDX, to: HND })).toBe("Portland to Haneda");
    expect(flightName({ from: PDX })).toBe("Flight from Portland");
    expect(flightName({ to: { ...HND, city: "Tokyo" } })).toBe("Flight to Tokyo");
    expect(flightName({})).toBe("Flight");
    expect(flightName({ label: "Home", from: PDX, to: HND })).toBe("Home");
  });

  it("reads what's typed over its name as a name or a number", () => {
    expect(flightNamed("Seattle to Tokyo")).toEqual({ label: "Seattle to Tokyo" });
    expect(flightNamed("Portland to Haneda", { from: PDX, to: HND })).toEqual({ label: "Flight" });
    expect(flightNamed("dl 167")).toEqual({ label: "Flight", flightNo: "DL 167" });
    expect(flightNamed("Leg 2")).toEqual({ label: "Leg 2" });
  });

  it("keeps an airport's city as stored, and nothing that isn't one", () => {
    expect(stored(flight({ from: { ...PDX, city: "Portland" }, to: { ...HND, city: " " } }) as never)).toEqual(flight({ from: { ...PDX, city: "Portland" }, to: HND }));
  });
});

describe("the days around a flight", () => {
  const out = flight({ from: PDX, to: HND, time: "13:05", landTime: "16:20", landsOn: 1 });
  const days: TripDay[] = [
    { id: "a", sortOrder: 0, entries: [out] },
    { id: "b", sortOrder: 1, entries: [{ id: "t", label: "Train" }, { id: "h", label: "Hotel" }] },
  ];

  it("land it on the day it arrives, and on none past the trip's last", () => {
    expect(landingsByDay(days)).toEqual([[], [{ flight: out, from: 0 }]]);
    expect(landingsByDay(days.slice(0, 1))).toEqual([[]]);
    expect([landsApart(out, 0, 2), landsApart(out, 0, 1), landsApart(flight(), 0, 2)]).toEqual([true, false, false]);
  });

  it("spend the night on one that lands tomorrow, and at the hotel after one that's down today", () => {
    expect([fliesOff(days[0]), nightIsFlight(days[0])]).toEqual([true, true]);
    const today = { entries: [{ ...out, landsOn: 0 }] };
    expect([fliesOff(today), nightIsFlight(today)]).toEqual([false, false]);
    expect(dayStay({ entries: [...today.entries, { id: "h", label: "Hotel" }] })?.id).toBe("h");
  });

  it("guess the rest of the day on from the landing, by the clock there", () => {
    const times = (rows: DayEntry[], first: ReturnType<typeof landingRow>[] = []) => Object.fromEntries([...guessDayTimes([...first, ...rows])].map(([id, g]) => [id, g.time]));
    expect(times(days[1]!.entries!, [landingRow(out)])).toEqual({ t: "16:50", h: "17:20" });
    // down at 11:10 having left at 17:55, so lunch is still to come
    expect(times([flight({ time: "17:55", landTime: "11:10", landsOn: 0 }), { id: "l", label: "Lunch" }])).toEqual({ l: "12:30" });
    // and nothing counts from a landing nobody has timed
    expect(times([flight({ time: "09:00" }), { id: "b", label: "Bus" }])).toEqual({});
  });

  it("keep a row given a time after an earlier-by-the-clock landing where it is", () => {
    const home = flight({ time: "17:55", landTime: "11:10", landsOn: 0 });
    const ids = (rows: DayEntry[], id: string) => placeByTime(rows, id).map((e) => e.id);
    expect(ids([home, { id: "l", label: "Lunch", time: "12:30" }], "l")).toEqual(["f", "l"]);
    expect(ids([home, { id: "l", label: "Lunch", time: "12:30" }], "f")).toEqual(["f", "l"]);
    expect(ids([home, { id: "b", label: "Breakfast", time: "08:00" }], "b")).toEqual(["b", "f"]);
  });

  it("put both airports on the map, each on its own day", () => {
    expect(locatedPlaces(days).map((p) => [p.label, p.kind, p.day])).toEqual([[PDX.label, "departure", 1], [HND.label, "arrival", 2]]);
  });
});
