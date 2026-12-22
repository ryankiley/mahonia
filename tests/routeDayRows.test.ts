// The map's edit lists the trip's days beside their lines (shared/routeDaysEdit): what each row is.
import { describe, expect, it } from "vitest";
import { pieceOps } from "~~/shared/routeDays";
import { dayRows, daysName, editDays } from "~~/shared/routeDaysEdit";

const LINE = [{ fromM: 0, toM: 10_000 }];
const blank = (n: number) => Array.from({ length: n }, () => null);
const nowhere = (n: number) => Array.from({ length: n }, () => ({ fromM: 0, toM: 0 }));

describe("the days as an edit takes them", () => {
  it("takes one line for every walking day's until the days' distances reach its end", () => {
    expect(editDays(blank(3), LINE, nowhere(3))).toMatchObject({ of: [[0, 1, 2]], said: false, cut: [] });
    const cut = [{ fromM: 0, toM: 4000 }, { fromM: 4000, toM: 4000 }, { fromM: 4000, toM: 4000 }];
    expect(editDays([null, { rest: true }, null], LINE, cut)).toMatchObject({ of: [[0, 2]], cut: [0] });
    const whole = [{ fromM: 0, toM: 4000 }, { fromM: 4000, toM: 10_000 }, { fromM: 10_000, toM: 10_000 }];
    const days = editDays(blank(3), LINE, whole);
    expect(days.of).toEqual([[0, 1]]);
    expect(days.cut).toBeUndefined();
  });

  it("goes by what the days say, where they do", () => {
    expect(editDays([null, { pieces: [0] }], LINE, nowhere(2))).toMatchObject({ of: [[1]], said: true });
  });
});

describe("a day marked as not walking", () => {
  const list = { days: [{ id: "a", sortOrder: 0, pieces: [0] }, { id: "b", sortOrder: 1, rest: true as const }] };
  it("walks once a line is drawn for it, and is left marked by one drawn for another", () => {
    expect(pieceOps([[0], [1]], list)).toEqual([{ t: "updateDay", id: "b", patch: { pieces: [1], rest: false } }]);
    expect(pieceOps([[0]], list)).toEqual([]);
  });
  it("isn't given back the line it had before it was marked", () => {
    expect(editDays([{ pieces: [0] }, { pieces: [0], rest: true }], LINE, nowhere(2)).of).toEqual([[0]]);
  });
});

describe("the list's rows", () => {
  it("has each day in order beside its line, a day with none among them, and a line of no day last", () => {
    expect(dayRows([[3], [], [0, 1]], 5)).toEqual([
      { lines: [2], days: [0, 1] },
      { lines: [], days: [2] },
      { lines: [0], days: [3] },
      { lines: [], days: [4] },
      { lines: [1], days: [] },
    ]);
  });

  it("has a day once, however many lines it walks, and each line of no day on its own", () => {
    expect(dayRows([[0], [1], [1, 2], [1], [], []], 3)).toEqual([
      { lines: [0], days: [0] },
      { lines: [1, 3], days: [1] },
      { lines: [2], days: [1, 2] },
      { lines: [4], days: [] },
      { lines: [5], days: [] },
    ]);
  });

  it("names days as they'd be said", () => {
    expect([[1], [0, 1, 2, 3], [0, 1, 3], [0, 2]].map(daysName)).toEqual(["Day 2", "Days 1–4", "Days 1–2, 4", "Days 1, 3"]);
  });
});
