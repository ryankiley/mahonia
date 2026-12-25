import type { TripDay } from "./types";

// WHAT A SAVED TRIP DAY STILL HOLDS. A day is about the trail and where you sleep: a flight, its
// airports and a night on board aren't on it any more (Ryan, 2026-12-23: "it seems like we agree
// on flights"), so a day saved with them reads without them. Every write and every read goes
// through here (ops cleanEntries, tidyStoredList); nothing is said in their place. Apart from
// ./places, whose kind words the first load has no use for.

const GONE = new Set<unknown>(["flight", "departure", "arrival"]);

/** whether a saved row is of a kind a day still lists */
export const keepsRow = (e: { kind?: unknown } | null | undefined): boolean => !GONE.has(e?.kind);

/** whether a saved night was spent on board, whose name was the flight's and goes with it */
export const wasOnBoard = (d: { night?: unknown }): boolean => d.night === "transit";

/** A stored day without what it no longer holds, for a read. */
export function tidyDay(d: TripDay): void {
  if (wasOnBoard(d)) {
    delete d.night;
    delete d.label;
  }
  if (!d.entries?.every(keepsRow)) {
    const kept = d.entries?.filter(keepsRow);
    if (kept?.length) d.entries = kept;
    else delete d.entries;
  }
}
