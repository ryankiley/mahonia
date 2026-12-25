// The empty days between two that hold something: which they are, and what their line says.
import { describe, expect, it } from "vitest";
import { dayGaps, gapLabel, hasDayGaps } from "~~/shared/dayGaps";

/** "x" a day that holds something, "." an empty one */
const trip = (s: string) => [...s].map((c) => c === "x");
const runs = (s: string, folded?: (i: number) => boolean) => dayGaps(trip(s), folded).map((g) => [g.from, g.to, g.folded]);

describe("the empty days in the middle of a trip", () => {
  it("are those between two that hold something, a run at a time", () => {
    expect(runs("x...x")).toEqual([[1, 3, false]]);
    expect(runs("x.x..x")).toEqual([[1, 1, false], [3, 4, false]]);
  });

  it("aren't the ones at either end, nor any of a trip with nothing on it", () => {
    expect(runs("..xx.")).toEqual([]);
    expect(runs("..x..")).toEqual([]);
    expect(runs(".....")).toEqual([]);
  });

  it("stay folded when the day after them is cleared", () => {
    expect(runs("x....", (i) => i >= 1 && i <= 3)).toEqual([[1, 3, true]]);
  });

  it("never fold a day just cleared in with those already folded", () => {
    expect(runs("x...x", (i) => i !== 2)).toEqual([[1, 1, true], [2, 2, false], [3, 3, true]]);
  });

  it("only on a trip with dates", () => {
    expect(hasDayGaps({ startDate: "2026-07-06", endDate: "2026-07-10" })).toBe(true);
    expect(hasDayGaps({})).toBe(false);
  });
});

describe("what their line says", () => {
  // July 6, 2026 is a Monday
  const said = (from: number, to: number) => gapLabel({ from, to }, "2026-07-06");
  it("names the weekdays", () => {
    expect(said(1, 1)).toBe("Tuesday");
    expect(said(1, 2)).toBe("Tuesday and Wednesday");
    expect(said(1, 3)).toBe("Tuesday to Thursday");
    expect(said(1, 6)).toBe("Tuesday to Sunday");
  });
  it("gives the dates once a weekday would name two of them", () => {
    expect(said(1, 7)).toBe("July 7 to July 13");
  });
});
