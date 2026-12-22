// A line split into more days than the trip has (shared/routeDays tripOps): the days it adds go
// into the list in their places, and come off again as the split is undone.
import { describe, expect, it } from "vitest";
import { applyOps } from "~~/shared/ops";
import { editTrip, tripOps, type EditDay } from "~~/shared/routeDaysEdit";
import type { TripDay } from "~~/shared/types";
import { snapshotFor } from "./helpers/list";

const day = (id: string, sortOrder: number, title?: string): TripDay => ({ id, sortOrder, ...(title ? { title } : {}) });
const titles = (days?: TripDay[]) => [...(days ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).map((d) => d.title ?? d.id);

describe("days a split added", () => {
  const stored = [day("a", 0, "Up"), day("b", 1, "Home")];
  const split: EditDay[] = [{ was: 0, m: null }, { id: "new", m: null }, { was: 1 }];

  it("go in where they fall, the trip a day longer, and come off again", () => {
    const list = snapshotFor({ days: stored, startDate: "2026-12-07", endDate: "2026-12-08" });
    const began = { stored, count: 2, startDate: "2026-12-07", endDate: "2026-12-08" };
    const on = tripOps(split, began, new Set(), list);
    expect(on.ids).toEqual(["a", "new", "b"]);
    const state = applyOps(list, on.ops);
    expect(titles(state.days)).toEqual(["Up", "new", "Home"]);
    expect(state.endDate).toBe("2026-12-09");
    // the same again changes nothing
    expect(tripOps(split, began, new Set(["new"]), state).ops).toEqual([]);
    const back = applyOps(state, tripOps(editTrip(2), began, new Set(["new"]), state).ops);
    expect(titles(back.days)).toEqual(["Up", "Home"]);
    expect(back.endDate).toBe("2026-12-08");
  });

  it("have the days the dates only showed put in before them", () => {
    const list = snapshotFor({ days: [], startDate: "2026-12-07", endDate: "2026-12-08" });
    const { ops } = tripOps([{ was: 0, m: null }, { was: 1, m: null }, { id: "new", m: null }], { stored: [], count: 2, startDate: "2026-12-07", endDate: "2026-12-08" }, new Set(), list);
    const state = applyOps(list, ops);
    expect(state.days).toHaveLength(3);
    expect(titles(state.days)[2]).toBe("new");
  });
});
