import { describe, expect, it } from "vitest";
import { dayStay, dayTimeline, defaultWalkIndex, nightKindOf, placeByTime, WALK_LABEL, walkIdOf } from "../shared/tripDay";
import type { DayEntry } from "../shared/types";

// A trip day reads top to bottom in the order it happens: the taxi, the hike, the hotel
// (Ryan, 2026-12-06: "hike is after breakfast or hotel"). The editor, the share page and
// the connector all read a day through these, so they say one thing.

const row = (id: string, label: string, more: Partial<DayEntry> = {}): DayEntry => ({ id, label, ...more });
const labels = (rows: DayEntry[]) => rows.map((e) => e.label);

describe("a day's hike among its rows", () => {
  it("stands before the evening: a time from noon, or untimed, a bed or a meal", () => {
    expect(defaultWalkIndex([row("a", "Taxi to Trient"), row("b", "Hôtel de l'Arve")])).toBe(1);
    expect(defaultWalkIndex([row("a", "Luggage transfer", { time: "08:00" }), row("b", "Shuttle", { time: "16:30" })])).toBe(1);
    expect(defaultWalkIndex([row("a", "Bakery")])).toBe(0);
    // nothing of the evening: last
    expect(defaultWalkIndex([row("a", "Bus to Arnouva")])).toBe(1);
  });

  it("is added where it stands on a day that walks, until it's stored", () => {
    const rows = dayTimeline([row("a", "Taxi"), row("b", "Hotel du Glacier")], "d1", true);
    expect(labels(rows)).toEqual(["Taxi", WALK_LABEL, "Hotel du Glacier"]);
    expect(rows[1]!.id).toBe(walkIdOf("d1"));
    // stored, it keeps its own place
    const stored = [row("w", "Ladder route", { kind: "walk" }), row("a", "Taxi"), row("b", "Hotel du Glacier")];
    expect(labels(dayTimeline(stored, "d1", true))).toEqual(["Ladder route", "Taxi", "Hotel du Glacier"]);
  });

  it("isn't shown on a day with no walking, a stored one kept for the day it walks again", () => {
    const stored = [row("a", "Taxi"), row("w", "Hike", { kind: "walk" })];
    expect(labels(dayTimeline(stored, "d1", false))).toEqual(["Taxi"]);
    expect(labels(dayTimeline([row("a", "Taxi")], "d1", false))).toEqual(["Taxi"]);
  });
});

describe("a row given a time", () => {
  const day = [row("a", "Taxi", { time: "08:00" }), row("w", "Hike", { kind: "walk" }), row("b", "Hotel", { time: "15:00" }), row("c", "Bus")];

  it("stays where it is when its time already fits there", () => {
    const rows = day.map((e) => (e.id === "c" ? { ...e, time: "17:00" } : e));
    expect(labels(placeByTime(rows, "c"))).toEqual(["Taxi", "Hike", "Hotel", "Bus"]);
  });

  it("moves after every row timed at or before it, untimed rows keeping their places", () => {
    const rows = day.map((e) => (e.id === "c" ? { ...e, time: "07:30" } : e));
    expect(labels(placeByTime(rows, "c"))).toEqual(["Bus", "Taxi", "Hike", "Hotel"]);
    const later = day.map((e) => (e.id === "a" ? { ...e, time: "18:00" } : e));
    expect(labels(placeByTime(later, "a"))).toEqual(["Hike", "Hotel", "Taxi", "Bus"]);
  });

  it("leaves an untimed row where it is", () => {
    expect(labels(placeByTime(day, "c"))).toEqual(labels(day));
  });
});

describe("where a day's night is spent", () => {
  it("is the last place to stay among its rows, the hike and other kinds passed over", () => {
    const rows = [row("w", "Hike", { kind: "walk" }), row("a", "Refuge du Lac Blanc", { kind: "food" }), row("b", "Hôtel de l'Arve")];
    expect(dayStay({ entries: rows })?.id).toBe("b");
    expect(dayStay({ entries: [row("a", "Bus")] })).toBeUndefined();
    expect(dayStay(null)).toBeUndefined();
  });

  // the morning's check-out and a refuge stopped at for lunch come before the bed
  it("is where the day ends, not a stay passed on the way", () => {
    const rows = [row("o", "Check out", { kind: "stay", place: "Hôtel du Glacier" }), row("w", "Hike", { kind: "walk" }), row("r", "Rifugio Bonatti"), row("c", "Check in", { kind: "stay" })];
    expect(dayStay({ entries: rows })?.id).toBe("c");
    expect(nightKindOf({ entries: rows })).toBe("hotel");
  });

  it("is a hotel when a stay says so and no kind was picked, else as picked", () => {
    expect(nightKindOf({ entries: [row("a", "Hôtel de l'Arve")] })).toBe("hotel");
    expect(nightKindOf({ night: "hut", entries: [row("a", "Hôtel de l'Arve")] })).toBe("hut");
    // a camp is stored as nothing
    expect(nightKindOf({ entries: [row("a", "Bus")] })).toBeUndefined();
  });

  it("is the night a hut or a campsite makes, and either folds the night's row as a hotel does", () => {
    expect(nightKindOf({ entries: [row("a", "Rifugio Bonatti")] })).toBe("hut");
    expect(nightKindOf({ entries: [row("a", "Camping Les Arolles")] })).toBeUndefined();
    expect(dayStay({ entries: [row("a", "Bus"), row("b", "Camping Les Arolles")] })?.id).toBe("b");
    expect(nightKindOf({ entries: [row("a", "Check in", { kind: "camp" })] })).toBeUndefined();
    expect(nightKindOf({ entries: [row("a", "Check in", { kind: "stay" })] })).toBe("hotel");
  });
});
