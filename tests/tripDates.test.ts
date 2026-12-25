// A changed start date, read from the dates (shared/tripDates): the start alone adds or takes
// days off at the front, both ends move the trip, and the undo puts back what was there.
import { describe, expect, it } from "vitest";
import { applyOps, MAX_DAYS } from "~~/shared/ops";
import { datesChange, dayHolds } from "~~/shared/tripDates";
import { encodePolyline } from "~~/shared/routeCodec";
import { tripDayRanges, walkIdOf } from "~~/shared/tripDay";
import { mainLine } from "~~/shared/hikes";
import { bySortOrder } from "~~/shared/weights";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { blankList } from "./helpers/list";

const WAS = { startDate: "2027-04-10", endDate: "2027-04-13" };
const trip = (days: TripDay[], more: Partial<ListSnapshot> = {}) => blankList({ ...WAS, days, ...more });
const three = (): TripDay[] => [
  { id: "a", sortOrder: 0, title: "Arrive" },
  { id: "b", sortOrder: 1, distanceM: 5000 },
  { id: "c", sortOrder: 2, note: "Onsen" },
];
const days = (l: ListSnapshot) => [...(l.days ?? [])].sort(bySortOrder);
const ids = (l: ListSnapshot) => days(l).map((d) => d.id);
const said = (c: ReturnType<typeof datesChange>) => c.said && `${c.said.verb} ${c.said.label}${c.said.tail}`;

/** change the dates, then take it back */
function change(list: ListSnapshot, startDate: string, endDate: string) {
  const c = datesChange(list, WAS, { startDate, endDate });
  applyOps(list, structuredClone(c.ops));
  return { c, undo: () => applyOps(list, structuredClone(c.back(list))) };
}

describe("the start moved alone", () => {
  it("earlier, adds blank days at the front and keeps the rest on their dates", () => {
    const list = trip(three());
    const { c, undo } = change(list, "2027-04-08", WAS.endDate);
    expect(ids(list).slice(2)).toEqual(["a", "b", "c"]);
    expect(days(list).slice(0, 2).some(dayHolds)).toBe(false);
    expect(days(list).map((d) => d.sortOrder)).toEqual([0, 1, 2, 3, 4]);
    expect(list.startDate).toBe("2027-04-08");
    expect(said(c)).toBe("Added 2 days at the start");
    undo();
    expect(days(list)).toEqual(three());
    expect(list).toMatchObject(WAS);
  });

  it("later, takes days off the front, naming the ones with plans", () => {
    const list = trip(three());
    const { c, undo } = change(list, "2027-04-11", WAS.endDate);
    expect(ids(list)).toEqual(["b", "c"]);
    expect(days(list).map((d) => d.sortOrder)).toEqual([0, 1]);
    expect(c).toMatchObject({ removed: 1, loses: [1] });
    expect(said(c)).toBe("Removed a day at the start");
    undo();
    expect(days(list)).toEqual(three());
    expect(list).toMatchObject(WAS);
  });

  it("asks nothing about a day with nothing in it", () => {
    const list = trip([{ id: "x", sortOrder: 0, rest: true }, ...three().map((d) => ({ ...d, sortOrder: d.sortOrder + 1 }))]);
    expect(change(list, "2027-04-11", WAS.endDate).c.loses).toEqual([]);
    expect(ids(list)).toEqual(["a", "b", "c"]);
  });

  it("keeps a day added since, when taken back", () => {
    const list = trip(three());
    const { undo } = change(list, "2027-04-09", WAS.endDate);
    applyOps(list, [{ t: "addDay", day: { id: "d", sortOrder: 4 } }]);
    undo();
    expect(ids(list)).toEqual(["a", "b", "c", "d"]);
    expect(days(list).map((d) => d.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it("only moves the dates where the trip would hold too many days", () => {
    const list = trip(three());
    const { c } = change(list, "2026-04-10", WAS.endDate);
    expect(MAX_DAYS).toBeLessThan(365);
    expect(ids(list)).toEqual(["a", "b", "c"]);
    expect(c.said).toBeUndefined();
  });

  it("leaves each day its piece of a route no day has claimed", () => {
    const routeGeometry = encodePolyline([
      { lat: 33, lon: 131 },
      { lat: 33.02, lon: 131 },
      { lat: 32.8, lon: 131, jump: true },
      { lat: 32.82, lon: 131 },
    ]);
    const list = trip([{ id: "a", sortOrder: 0, title: "Kuju" }, { id: "b", sortOrder: 1, title: "Aso" }], { routeGeometry });
    change(list, "2027-04-09", WAS.endDate);
    const line = mainLine(list)!;
    const walks = tripDayRanges(days(list), line.points).map((r) => r.toM > r.fromM);
    expect(walks).toEqual([false, true, true]);
  });
});

describe("the trip moved, or only its end", () => {
  it("moves every day with it, and says so", () => {
    const list = trip(three());
    const { c, undo } = change(list, "2027-04-09", "2027-04-12");
    expect(days(list)).toEqual(three());
    expect(said(c)).toBe("Moved the trip 1 day earlier");
    undo();
    expect(list).toMatchObject(WAS);
  });

  it("says nothing of a new end, or of days with nothing in them", () => {
    expect(change(trip(three()), WAS.startDate, "2027-04-20").c.said).toBeUndefined();
    expect(change(trip([{ id: "a", sortOrder: 0 }]), "2027-04-09", WAS.endDate).c.said).toBeUndefined();
  });
});

describe("a day with something in it", () => {
  it("isn't the hike it was given unasked, until that says something", () => {
    const walk = { id: walkIdOf("a"), label: "Hike", kind: "walk" as const };
    expect(dayHolds({ id: "a", sortOrder: 0, entries: [walk] })).toBe(false);
    expect(dayHolds({ id: "a", sortOrder: 0, entries: [{ ...walk, time: "08:00" }] })).toBe(true);
    expect(dayHolds({ id: "a", sortOrder: 0, entries: [{ id: "l", label: "Bus", kind: "ride" }] })).toBe(true);
  });
});
