import { describe, expect, it } from "vitest";
import { formatClockSpan, formatClockTime, isClock, parseClockEnd, parseClockSpan } from "../shared/clockTime";

// A time on a trip day's row, kept as the wall clock of the place it happens in ("16:30")
// and read back on the reader's own clock. Intl may put a narrow no-break space before the
// AM or PM, so what's compared reads it as a space.
const plain = (s: string) => s.replace(/ /g, " ");

describe("a time typed into a row", () => {
  it("reads one time, on either clock", () => {
    expect(parseClockSpan("4:30 pm")).toEqual({ time: "16:30" });
    expect(parseClockSpan("16:30")).toEqual({ time: "16:30" });
    expect(parseClockSpan("8")).toEqual({ time: "08:00" });
    expect(parseClockSpan("8h30")).toEqual({ time: "08:30" });
    expect(parseClockSpan("noon")).toEqual({ time: "12:00" });
    expect(parseClockSpan("12am")).toEqual({ time: "00:00" });
  });

  it("reads a span, the start taking the end's AM or PM unless that puts it after the end", () => {
    expect(parseClockSpan("8:00 to 8:20 AM")).toEqual({ time: "08:00", until: "08:20" });
    expect(parseClockSpan("8-8:20am")).toEqual({ time: "08:00", until: "08:20" });
    expect(parseClockSpan("3 to 7 pm")).toEqual({ time: "15:00", until: "19:00" });
    expect(parseClockSpan("11 to 1 pm")).toEqual({ time: "11:00", until: "13:00" });
    // an end before its start isn't a span
    expect(parseClockSpan("9 to 8")).toEqual({ time: "09:00" });
  });

  it("clears on nothing, and refuses what isn't a time rather than guess", () => {
    expect(parseClockSpan("  ")).toBe("");
    expect(parseClockSpan("soon")).toBeNull();
    expect(parseClockSpan("25:00")).toBeNull();
    expect(parseClockSpan("13 pm")).toBeNull();
    expect(parseClockSpan("8 to 9 to 10")).toBeNull();
  });

  it("is stored only as a 24-hour clock time", () => {
    expect(isClock("08:05")).toBe(true);
    expect(isClock("8:05")).toBe(false);
    expect(isClock("24:00")).toBe(false);
    expect(isClock(805)).toBe(false);
  });
});

describe("a row's time as it reads", () => {
  it("is on the reader's clock", () => {
    expect(plain(formatClockTime("16:30", "en-US"))).toBe("4:30 PM");
    expect(formatClockTime("16:30", "en-GB")).toBe("16:30");
  });

  it("says a span's AM or PM once when both ends share it, in words", () => {
    expect(plain(formatClockSpan("08:00", "08:20", "en-US"))).toBe("8:00 to 8:20 AM");
    expect(plain(formatClockSpan("11:30", "13:00", "en-US"))).toBe("11:30 AM to 1:00 PM");
    expect(formatClockSpan("15:00", "19:00", "en-GB")).toBe("15:00 to 19:00");
  });
});

describe("a hike's end time, typed", () => {
  it("reads a bare hour as the one after the start, and refuses an end before it", () => {
    expect(parseClockEnd("4 pm", "06:00")).toBe("16:00");
    expect(parseClockEnd("4", "06:00")).toBe("16:00");
    expect(parseClockEnd("9:30", "06:00")).toBe("09:30");
    // a span typed there is over when it ends
    expect(parseClockEnd("6 to 4 pm", "06:00")).toBe("16:00");
    expect(parseClockEnd("5 am", "06:00")).toBeNull();
    expect(parseClockEnd("4", "17:00")).toBeNull();
    expect(parseClockEnd("late", "06:00")).toBeNull();
    expect(parseClockEnd(" ", "06:00")).toBe("");
  });
});
