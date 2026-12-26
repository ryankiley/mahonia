import { describe, expect, it } from "vitest";
import { normalizeDay, tidyStoredList } from "../shared/ops";
import { bedSaid, isRowKind, newRowSaid } from "../shared/tripRow";
import type { TripDay } from "../shared/types";

// A day lists its hikes, its stops, its rides and where you sleep. A row of any other kind is left
// out, the same from a read of what's stored and from a write or a JSON import.

describe("what a row is", () => {
  it("knows its own kinds and no other", () => {
    expect(["walk", "stop", "ride", "camp", "hut", "stay"].every(isRowKind)).toBe(true);
    expect(["train", "shop", "food", "flight", "castle", undefined].some(isRowKind)).toBe(false);
  });

  it.each([
    ["Train or shuttle", "ride"],
    ["Pickup", "ride"],
    ["Téléphérique du Brévent", "ride"],
    ["Hôtel de l'Arve", "stay"],
    ["Base Camp Lodge", "stay"],
    ["Camping Les Arolles", "camp"],
    // the word said first
    ["Bus back from Rifugio Bonatti", "ride"],
    ["Luggage transfer", "stop"],
    ["Shop for the hotel", "stop"],
    // a whole word, in any script: "inn" isn't in Innsbruck, nor "bar" in Barberine
    ["Innsbruck", undefined],
    ["Barberine", undefined],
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
  it("keeps its hike, stops, rides and beds as they were, and leaves out any other kind", () => {
    const kept = [
      row("t", "Taxi", { kind: "ride", time: "08:00", until: "08:20", note: "Cash" }),
      row("w", "Hike", { kind: "walk" }),
      row("h", "Check in", { kind: "stay", place: "Base Camp Lodge" }),
      row("s", "Sunset", { kind: "stop" }),
    ];
    const others = [row("f", "Flight", { kind: "flight" }), row("g", "Gondola", { kind: "lift" }), row("n", "Bus")];
    expect(tidy({ entries: [...others, ...kept] }).entries).toEqual(kept);
  });

  it("holds no rows when none of them stays", () => {
    expect(tidy({ entries: [row("f", "Dinner", { kind: "food" })] }).entries).toBeUndefined();
  });
});
