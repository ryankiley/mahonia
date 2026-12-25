import { describe, expect, it } from "vitest";
import { normalizeDay, tidyStoredList } from "../shared/ops";
import { bedSaid, kindSaid, newRowSaid, rowKind } from "../shared/tripRow";
import type { TripDay } from "../shared/types";

// A day lists its hikes, its stops, its rides and where you sleep. One saved while it held more reads
// without the rest, the same from a read of what's stored and from a write or a JSON import.

describe("what a saved row is now", () => {
  it.each([
    ["walk", "walk"],
    ["stay", "stay"],
    ["hut", "hut"],
    ["camp", "camp"],
    ["ride", "ride"],
    ["transport", "ride"],
    ["train", "ride"],
    ["lift", "ride"],
    ["car", "ride"],
    ["ferry", "ride"],
    ["place", "stop"],
    ["food", undefined],
    ["shop", "stop"],
    ["luggage", undefined],
    ["flight", undefined],
    ["departure", undefined],
    ["arrival", undefined],
    ["castle", undefined],
  ])("%s", (kind, now) => {
    // whatever it's called: the kind was picked
    expect(rowKind({ kind, label: "Hotel shuttle" })).toBe(now);
  });

  it.each([
    ["Train or shuttle", "ride"],
    ["Shuttle", "ride"],
    ["Bus", "ride"],
    ["Pickup", "ride"],
    ["Taxi", "ride"],
    ["Bus or train", "ride"],
    ["Téléphérique du Brévent", "ride"],
    ["Hôtel de l'Arve", "stay"],
    ["Base Camp Lodge", "stay"],
    ["Rifugio Bonatti", "hut"],
    ["Camping Les Arolles", "camp"],
    // the word said first
    ["Bus back from Rifugio Bonatti", "ride"],
    ["Drive home", "ride"],
    ["Skyline Drive viewpoint", "stop"],
    // a whole word, in any script: "inn" isn't in Innsbruck
    ["Innsbruck", "stop"],
    ["Luggage transfer", undefined],
    ["Dinner at the hotel", undefined],
    ["Flight home", undefined],
    ["Barberine", "stop"],
    ["Sunset", "stop"],
    ["Shop for the hotel", "stop"],
  ])("with no kind, its name says: %s", (label, now) => {
    expect(kindSaid(label) ?? undefined).toBe(now);
    expect(rowKind({ label })).toBe(now);
  });

  it.each([
    ["Hut for lunch", "stop"],
    ["Refuge du Lac Blanc for a quick coffee", "stop"],
    ["Dinner at the hotel", "stop"],
    ["Refuge du Lac Blanc", "hut"],
    ["Hotel with breakfast", "stay"],
    ["Bus to the hut", "ride"],
    ["Chamonix", undefined],
    ["", undefined],
  ])("being added, its name says: %s", (name, kind) => {
    expect(newRowSaid(name)).toBe(kind);
  });

  it.each([
    ["Ferry Landing Campground", "camp"],
    ["Bus Stop Hut", "hut"],
    ["Bar Harbor Inn", "stay"],
    ["Chamonix", undefined],
  ])("a bed's name says which kind it is, whatever else it says: %s", (name, kind) => {
    expect(bedSaid(name)).toBe(kind);
  });
});

const saved = (day: object) => ({ id: "d1", sortOrder: 0, ...day }) as unknown as TripDay;
const read = (day: object) => tidyStoredList({ folders: [], items: [], days: [saved(day)] }).days![0]!;
const wrote = (day: object) => normalizeDay(saved(day));
const row = (id: string, label: string, more: object = {}) => ({ id, label, ...more });

describe.each([["read", read], ["written", wrote]])("a saved day, %s", (_, tidy) => {
  it("keeps its hike, stops, rides and beds as they were, and loses the rest", () => {
    const day = tidy({
      entries: [
        row("f", "Flight", { kind: "flight", landTime: "13:48" }),
        row("b", "Breakfast", { kind: "food" }),
        row("t", "Taxi", { time: "08:00", until: "08:20", note: "Cash" }),
        row("w", "Hike", { kind: "walk" }),
        row("c", "Gondola", { kind: "lift", place: "Planpraz" }),
        row("h", "Check in", { kind: "stay", place: "Base Camp Lodge" }),
        row("m", "Shop", { kind: "shop", place: "Montbell" }),
        row("s", "Sunset"),
      ],
    });
    expect(day.entries).toEqual([
      row("t", "Taxi", { kind: "ride", time: "08:00", until: "08:20", note: "Cash" }),
      row("w", "Hike", { kind: "walk" }),
      row("c", "Gondola", { kind: "ride", place: "Planpraz" }),
      row("h", "Check in", { kind: "stay", place: "Base Camp Lodge" }),
      row("m", "Shop", { kind: "stop", place: "Montbell" }),
      row("s", "Sunset", { kind: "stop" }),
    ]);
  });

  it("holds no rows when none of them stays", () => {
    expect(tidy({ entries: [row("f", "Dinner", { kind: "food" })] }).entries).toBeUndefined();
  });

  it("leaves a night in transit empty, with its name, which was the flight's", () => {
    const day = tidy({ night: "transit", label: "Over the Pacific", note: "Seat 14A" });
    expect([day.night, day.label, day.note]).toEqual([undefined, undefined, "Seat 14A"]);
    expect(tidy({ night: "hut", label: "Bonatti" })).toMatchObject({ night: "hut", label: "Bonatti" });
  });
});
