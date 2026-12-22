import { describe, expect, it } from "vitest";
import { guessDayTimes, hourBand, newRowIndex } from "../shared/dayTimes";
import { DAY_WALK, type DayEntry } from "../shared/types";

const row = (id: string, label: string, more: Partial<DayEntry> = {}): DayEntry => ({ id, label, ...more });
const walk = (more: Partial<DayEntry> = {}): DayEntry => ({ id: "d.walk", label: "Hike", kind: DAY_WALK, ...more });
const times = (m: Map<string, { time: string }>) => Object.fromEntries([...m].map(([id, g]) => [id, g.time]));

describe("a guessed time for each row of a day without one", () => {
  it("hangs a hiking day off its meals, the trailhead at eight and the walking time", () => {
    const rows = [row("b", "Breakfast"), row("l", "Luggage transfer"), walk(), row("h", "Hotel"), row("d", "Dinner")];
    expect(times(guessDayTimes(rows, 6.2))).toEqual({
      b: "07:00",
      l: "07:30",
      "d.walk": "08:00",
      "d.walk.to": "14:15",
      h: "15:00",
      d: "19:00",
    });
  });

  it("works the trail end from a typed trailhead, and guesses nothing for a typed row", () => {
    const g = guessDayTimes([row("b", "Breakfast", { time: "06:30" }), walk({ time: "07:15" })], 3.7);
    expect(times(g)).toEqual({ "d.walk.to": "11:00" });
  });

  it("ends the hike when its own typed span does, however long the walking comes to", () => {
    const rows = [walk({ time: "07:00", until: "16:30" }), row("x", "Bath")];
    expect(times(guessDayTimes(rows, 5))["d.walk.to"]).toBe("16:30");
    // and with no walking time to go by
    expect(times(guessDayTimes(rows))["d.walk.to"]).toBe("16:30");
  });

  it("keeps the guesses in the order the rows are listed", () => {
    // breakfast typed late: the trailhead goes half an hour after it, not at eight
    const g = times(guessDayTimes([row("b", "Breakfast", { time: "08:15" }), walk(), row("x", "Lunch")], 4));
    expect(g).toEqual({ "d.walk": "08:45", "d.walk.to": "13:00", x: "13:45" });
  });

  it("shares a short gap between the rows in it", () => {
    const rows = [row("t", "Taxi", { time: "07:00" }), row("a", "Bakery"), row("c", "Shop"), walk({ time: "07:30" })];
    expect(times(guessDayTimes(rows))).toEqual({ a: "07:10", c: "07:20" });
  });

  it("counts back from the first anchor, and starts a day with none at nine", () => {
    expect(times(guessDayTimes([row("t", "Train from Geneva"), walk()]))).toEqual({ t: "07:30", "d.walk": "08:00" });
    expect(times(guessDayTimes([row("b", "Bus in"), row("t", "Train to Chamonix")]))).toEqual({ b: "09:00", t: "09:30" });
    // an arrival day hangs off its hotel's three o'clock
    expect(times(guessDayTimes([row("b", "Bus in"), row("t", "Train"), row("h", "Hotel")]))).toEqual({ b: "14:00", t: "14:30", h: "15:00" });
  });

  // its time is on the ticket (Ryan, 2026-12-22)
  it("never guesses a flight's, by its name or its kind, nor counts from one with no time", () => {
    expect(times(guessDayTimes([row("f", "Flight in"), row("t", "Train"), row("h", "Hotel")]))).toEqual({ t: "14:30", h: "15:00" });
    expect(times(guessDayTimes([row("t", "Taxi"), row("f", "Seattle to Portland", { kind: "departure" }), row("s", "Supermarket")]))).toEqual({});
    // typed, the rest of the day hangs off it as off any row
    expect(times(guessDayTimes([row("t", "Taxi"), row("f", "Flight home", { time: "17:00" }), row("s", "Shop")]))).toEqual({ t: "16:30", s: "17:30" });
  });

  it("guesses nothing past midnight", () => {
    const g = guessDayTimes([row("d", "Dinner", { time: "23:30" }), row("x", "Bar")]);
    expect(g.size).toBe(0);
  });

  it("reads a meal only as a whole word", () => {
    expect(times(guessDayTimes([row("x", "Lunchbox Café", { time: "10:00" }), row("y", "Supermarket")]))).toEqual({ y: "10:30" });
  });

  it("counts nothing on from a hike whose walking time isn't known, but back from the next anchor", () => {
    const rows = [walk(), row("x", "Cable car"), row("h", "Hotel"), row("y", "Bags back")];
    // the cable car is half an hour before the hotel's three o'clock, not after eight
    expect(times(guessDayTimes(rows))).toEqual({ "d.walk": "08:00", x: "14:30", h: "15:00", y: "15:30" });
    expect(times(guessDayTimes([walk(), row("x", "Cable car")]))).toEqual({ "d.walk": "08:00" });
  });

  it("puts the bags out before setting off, and a bed from three", () => {
    const rows = [row("l", "Luggage transfer"), walk(), row("c", "Camping Les Arolles")];
    expect(times(guessDayTimes(rows, 4))).toEqual({ l: "07:30", "d.walk": "08:00", "d.walk.to": "12:15", c: "15:00" });
  });

  it("bands a walking time by the half hour", () => {
    expect(hourBand(3.7)).toEqual([3.5, 4]);
    expect(hourBand(4)).toEqual([4, 4.5]);
  });
});

// (Ryan, 2026-12-06: "stress test this UX to make sure it's easy to get a nice looking list")
describe("where a new row goes on its day", () => {
  const day = [row("b", "Breakfast"), walk(), row("h", "Hotel"), row("d", "Dinner")];
  const at = (label: string, rows = day, hours?: number) => newRowIndex(rows, { label }, hours);

  it("goes where its words put it: breakfast above the hike, the bags before setting off, a bed after", () => {
    expect(at("Breakfast", [walk()])).toBe(0);
    expect(at("Luggage transfer")).toBe(1);
    expect(at("Gîte Le Pontet", [walk(), row("d", "Dinner")], 5)).toBe(1);
    expect(at("Lunch", day, 3)).toBe(2);
    expect(at("Dinner", [walk(), row("h", "Hotel")])).toBe(2);
  });

  it("goes by the times typed, an alpine start's breakfast after the hike", () => {
    expect(at("Breakfast", [walk({ time: "05:30" }), row("h", "Hotel")])).toBe(1);
  });

  it("goes last when its words put it at no time", () => {
    expect(at("Bus to Courmayeur")).toBe(day.length);
    expect(at("Cable car")).toBe(day.length);
  });
});
