// What a day of a trip is CALLED.
//
// Extracted from the planning panel the moment a second view needed it: a shared list
// shows the itinerary too, and a day named "Tuesday, Day 2" in the editor that reads
// "Day 2" to whoever you sent the link to is the kind of drift nobody notices until it
// is everywhere.

import { DAY_MS, utcMidnight } from "./calendar";

/**
 * "Monday, Day 2" once the trip has dates, "Day 2" before that.
 *
 * The weekday is the thing people actually plan against ("the big climb is Tuesday"),
 * and the app already knows it: the day count comes from the dates, so day `i` IS
 * start + i.
 *
 * Anchored at UTC midnight and read back in UTC, matching how the dates are stored. A
 * local-midnight Date would name the wrong weekday for anyone west of UTC — the same
 * reason the dates are TEXT columns rather than timestamps (see shared/calendar.ts).
 */
export function dayLabel(index: number, startDate: string | undefined): string {
  const n = `Day ${index + 1}`;
  const at = dayInstant(index, startDate);
  return at == null ? n : `${WEEKDAY.format(at)}, ${n}`;
}

/**
 * A day's date, "Monday, July 6", or null on a list with no dates. The heading is the
 * day's number and the owner's title for it ("Day 2 · Over the Col de Voza"), so the
 * weekday the label above leads with moves under it, with the date it was standing in
 * for. Read in UTC, as dayLabel reads it.
 */
export function dayDate(index: number, startDate: string | undefined): string | null {
  const at = dayInstant(index, startDate);
  return at == null ? null : DATE.format(at);
}

/** day `index`'s UTC midnight, or null on a list with no (readable) start date */
function dayInstant(index: number, startDate: string | undefined): number | null {
  if (!startDate) return null;
  const ms = utcMidnight(startDate);
  return Number.isNaN(ms) ? null : ms + index * DAY_MS;
}

// Built once: a toLocaleDateString call builds a formatter of its own every time, and a
// trip reads one per day per render.
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const DATE = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
