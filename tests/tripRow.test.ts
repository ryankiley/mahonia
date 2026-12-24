import { describe, expect, it } from "vitest";
import { normalizeDay, tidyStoredList } from "../shared/ops";
import type { TripDay } from "../shared/types";

// A day saved while it still held flights reads without them, the same from a read of what's
// stored and from a write or a JSON import.
const saved = (day: object) => ({ id: "d1", sortOrder: 0, ...day }) as unknown as TripDay;
const read = (day: object) => tidyStoredList({ folders: [], items: [], days: [saved(day)] }).days![0]!;
const wrote = (day: object) => normalizeDay(saved(day));
const row = (id: string, label: string, more: object = {}) => ({ id, label, ...more });

describe.each([["read", read], ["written", wrote]])("a saved day, %s", (_, tidy) => {
  it("loses its flights and airports, and keeps every other row as it was", () => {
    const kept = [row("b", "Shuttle to the airport", { kind: "transport", time: "09:00" }), row("w", "Hike", { kind: "walk" }), row("h", "Hotel", { kind: "stay" })];
    const flight = row("f", "Flight", { kind: "flight", landTime: "13:48", landsOn: 1, flightNo: "NH 5" });
    const day = tidy({ entries: [flight, ...kept, row("d", "Departure", { kind: "departure" }), row("a", "Landing", { kind: "arrival" })] });
    expect(day.entries).toEqual(kept);
  });

  it("holds no rows when flights were all it had", () => {
    expect(tidy({ entries: [row("f", "Flight", { kind: "flight" })] }).entries).toBeUndefined();
  });

  it("leaves a night in transit empty, with its name, which was the flight's", () => {
    const day = tidy({ night: "transit", label: "Over the Pacific", note: "Seat 14A" });
    expect([day.night, day.label, day.note]).toEqual([undefined, undefined, "Seat 14A"]);
    expect(tidy({ night: "hut", label: "Bonatti" })).toMatchObject({ night: "hut", label: "Bonatti" });
  });
});
