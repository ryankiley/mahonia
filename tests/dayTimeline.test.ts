import { describe, expect, it } from "vitest";
import { dayStay, dayTimeline, defaultWalkIndex, moveDayRow, nightKindOf, placeByTime, placeNewRow, WALK_LABEL, walkIdOf } from "../shared/tripDay";
import type { DayEntry } from "../shared/types";

// A trip day reads top to bottom in the order it happens: the taxi, the hike, the hotel
// (Ryan, 2026-12-06: "hike is after breakfast or hotel"). The editor, the share page and
// the connector all read a day through these, so they say one thing.

const row = (id: string, label: string, more: Partial<DayEntry> = {}): DayEntry => ({ id, label, kind: "ride", ...more });
const bed = (id: string, label: string, more: Partial<DayEntry> = {}) => row(id, label, { kind: "stay", ...more });
const labels = (rows: DayEntry[]) => rows.map((e) => e.label);

describe("a day's hike among its rows", () => {
  it("stands before the evening: a time from noon, or untimed, a bed", () => {
    expect(defaultWalkIndex([row("a", "Taxi to Trient"), bed("b", "Hôtel de l'Arve")])).toBe(1);
    expect(defaultWalkIndex([row("a", "Lift", { time: "08:00" }), row("b", "Shuttle", { time: "16:30" })])).toBe(1);
    expect(defaultWalkIndex([bed("a", "Hotel")])).toBe(0);
    // nothing of the evening: last
    expect(defaultWalkIndex([row("a", "Bus to Arnouva")])).toBe(1);
  });

  it("is added where it stands on a day that walks, until it's stored", () => {
    const rows = dayTimeline([row("a", "Taxi"), bed("b", "Hotel du Glacier")], "d1", true);
    expect(labels(rows)).toEqual(["Taxi", WALK_LABEL, "Hotel du Glacier"]);
    expect(rows[1]!.id).toBe(walkIdOf("d1"));
    // stored, it keeps its own place
    const stored = [row("w", "Ladder route", { kind: "walk" }), row("a", "Taxi"), bed("b", "Hotel du Glacier")];
    expect(labels(dayTimeline(stored, "d1", true))).toEqual(["Ladder route", "Taxi", "Hotel du Glacier"]);
  });

  it("isn't shown on a day with no walking, a stored one kept for the day it walks again", () => {
    const stored = [row("a", "Taxi"), row("w", "Hike", { kind: "walk" })];
    expect(labels(dayTimeline(stored, "d1", false))).toEqual(["Taxi"]);
    expect(labels(dayTimeline([row("a", "Taxi")], "d1", false))).toEqual(["Taxi"]);
  });
});

describe("a row given a time", () => {
  const day = [row("a", "Taxi", { time: "08:00" }), row("w", "Hike", { kind: "walk" }), bed("b", "Hotel", { time: "15:00" }), row("c", "Bus")];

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

// A row dragged to a new place among the day's rows, or to another day (Ryan, 2026-12-07:
// "in trip view I think I should be able to reorder items easily. same way as gear packing
// view"). The walk can be dragged past but never off its own day.
describe("a row moved by hand", () => {
  const day = [row("a", "Taxi", { time: "08:00" }), row("w", "Hike", { kind: "walk" }), bed("b", "Hotel"), row("c", "Ferry")];

  it("goes before the row it's dropped on, or last", () => {
    expect(labels(moveDayRow(day, "c", "a")!.from)).toEqual(["Ferry", "Taxi", "Hike", "Hotel"]);
    expect(labels(moveDayRow(day, "a", null)!.from)).toEqual(["Hike", "Hotel", "Ferry", "Taxi"]);
    // past the hike, which stays where it stood
    expect(labels(moveDayRow(day, "b", "w")!.from)).toEqual(["Taxi", "Hotel", "Hike", "Ferry"]);
  });

  it("keeps its time, which says when, not where", () => {
    const moved = moveDayRow(day, "a", null)!.from;
    expect(moved.at(-1)).toEqual(day[0]);
  });

  it("changes nothing dropped where it already stands", () => {
    expect(moveDayRow(day, "b", "c")).toBeNull();
    expect(moveDayRow(day, "b", "b")).toBeNull();
    expect(moveDayRow(day, "c", null)).toBeNull();
    expect(moveDayRow(day, "zz", "a")).toBeNull();
  });

  it("leaves one day for another, dropped among its rows or last", () => {
    const next = [row("x", "Bus"), row("v", "Hike", { kind: "walk" })];
    const moved = moveDayRow(day, "b", "v", next)!;
    expect(labels(moved.from)).toEqual(["Taxi", "Hike", "Ferry"]);
    expect(labels(moved.into!)).toEqual(["Bus", "Hotel", "Hike"]);
    expect(labels(moveDayRow(day, "c", null, next)!.into!)).toEqual(["Bus", "Hike", "Ferry"]);
    // onto an empty day
    expect(labels(moveDayRow(day, "c", null, [])!.into!)).toEqual(["Ferry"]);
  });

  it("never takes a day's walk to another day", () => {
    expect(moveDayRow(day, "w", null, [row("x", "Bus")])).toBeNull();
  });
});

describe("a new row", () => {
  const day = [row("w", "Hike", { kind: "walk" }), bed("b", "Hotel")];
  const added = (e: DayEntry, rows = day) => labels(placeNewRow(rows, e));

  it("goes last, and a ride above the bed the day ends in", () => {
    expect(added(row("c", "Shuttle"))).toEqual(["Hike", "Shuttle", "Hotel"]);
    expect(added(row("c", "Shuttle"), [day[0]!])).toEqual(["Hike", "Shuttle"]);
    expect(added(bed("c", "Refuge"), [day[0]!, row("s", "Shuttle")])).toEqual(["Hike", "Shuttle", "Refuge"]);
  });

  it("goes where its time says, when it has one", () => {
    const timed = [row("a", "Taxi", { time: "08:00" }), ...day];
    expect(added(row("c", "Bus", { time: "07:00" }), timed)).toEqual(["Bus", "Taxi", "Hike", "Hotel"]);
  });
});

describe("where a day's night is spent", () => {
  it("is the last bed among its rows, the hike and rides passed over", () => {
    const rows = [row("w", "Hike", { kind: "walk" }), bed("b", "Hôtel de l'Arve"), row("a", "Bus")];
    expect(dayStay({ entries: rows })?.id).toBe("b");
    expect(dayStay({ entries: [row("a", "Bus")] })).toBeUndefined();
    expect(dayStay(null)).toBeUndefined();
  });

  // the morning's check-out comes before the bed
  it("is where the day ends, not a bed left that morning", () => {
    const rows = [bed("o", "Check out", { place: "Hôtel du Glacier" }), row("w", "Hike", { kind: "walk" }), row("r", "Rifugio Bonatti", { kind: "hut" }), bed("c", "Check in")];
    expect(dayStay({ entries: rows })?.id).toBe("c");
    expect(nightKindOf({ entries: rows })).toBe("hotel");
  });

  it("is of its bed's kind, unless the day says another", () => {
    expect(nightKindOf({ entries: [bed("a", "Check in")] })).toBe("hotel");
    expect(nightKindOf({ entries: [bed("a", "Check in", { kind: "hut" })] })).toBe("hut");
    expect(nightKindOf({ night: "hut", entries: [bed("a", "Check in")] })).toBe("hut");
    // a camp is stored as nothing
    expect(nightKindOf({ entries: [bed("a", "Check in", { kind: "camp" })] })).toBeUndefined();
    expect(nightKindOf({ entries: [row("a", "Bus")] })).toBeUndefined();
  });
});
