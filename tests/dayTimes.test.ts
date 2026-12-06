import { describe, expect, it } from "vitest";
import { guessDayTimes, hourBand } from "../shared/dayTimes";
import { DAY_WALK, type DayEntry } from "../shared/types";

const row = (id: string, label: string, more: Partial<DayEntry> = {}): DayEntry => ({ id, label, ...more });
const walk = (more: Partial<DayEntry> = {}): DayEntry => ({ id: "d.walk", label: "Hike", kind: DAY_WALK, ...more });
const times = (m: Map<string, { time: string; until?: string }>) =>
  Object.fromEntries([...m].map(([id, g]) => [id, g.until ? `${g.time}-${g.until}` : g.time]));

describe("a guessed time for each row of a day without one", () => {
  it("hangs a hiking day off its meals, the trailhead at eight and the walking time", () => {
    const rows = [row("b", "Breakfast"), row("l", "Luggage transfer"), walk(), row("h", "Hotel"), row("d", "Dinner")];
    expect(times(guessDayTimes(rows, 6.2))).toEqual({
      b: "07:00",
      l: "07:30",
      "d.walk": "08:00",
      "d.walk.to": "14:00-14:30",
      h: "15:00",
      d: "19:00",
    });
  });

  it("works the trail end from a typed trailhead, and guesses nothing for a typed row", () => {
    const g = guessDayTimes([row("b", "Breakfast", { time: "06:30" }), walk({ time: "07:15" })], 3.7);
    expect(times(g)).toEqual({ "d.walk.to": "10:45-11:15" });
  });

  it("keeps the guesses in the order the rows are listed", () => {
    // breakfast typed late: the trailhead goes half an hour after it, not at eight
    const g = times(guessDayTimes([row("b", "Breakfast", { time: "08:15" }), walk(), row("x", "Lunch")], 4));
    expect(g).toEqual({ "d.walk": "08:45", "d.walk.to": "12:45-13:15", x: "13:45" });
  });

  it("shares a short gap between the rows in it", () => {
    const rows = [row("t", "Taxi", { time: "07:00" }), row("a", "Bakery"), row("c", "Shop"), walk({ time: "07:30" })];
    expect(times(guessDayTimes(rows))).toEqual({ a: "07:10", c: "07:20" });
  });

  it("counts back from the first anchor, and starts a day with none at nine", () => {
    expect(times(guessDayTimes([row("t", "Train from Geneva"), walk()]))).toEqual({ t: "07:30", "d.walk": "08:00" });
    expect(times(guessDayTimes([row("f", "Flight in"), row("h", "Hotel")]))).toEqual({ f: "09:00", h: "09:30" });
  });

  it("guesses nothing past midnight", () => {
    const g = guessDayTimes([row("d", "Dinner", { time: "23:30" }), row("x", "Bar")]);
    expect(g.size).toBe(0);
  });

  it("reads a meal only as a whole word", () => {
    expect(times(guessDayTimes([row("x", "Lunchbox Café", { time: "10:00" }), row("y", "Supermarket")]))).toEqual({ y: "10:30" });
  });

  it("bands a walking time by the half hour", () => {
    expect(hourBand(3.7)).toEqual([3.5, 4]);
    expect(hourBand(4)).toEqual([4, 4.5]);
  });
});
