// Calendar dates — `YYYY-MM-DD`, no time, no timezone — and the two honest ways to do
// arithmetic on one.
//
// A trip's dates are stored as TEXT (see ListMeta.startDate), because "August 4" is a
// day, not an instant: it has no offset, and it has to read as August 4 in Portland and
// in Tokyo alike. JavaScript has no calendar-date type, so every use has to pick a Date
// to stand in for it, and the choice is where the bugs were. `new Date("2026-08-04")`
// parses a bare ISO date as UTC MIDNIGHT — which toLocaleDateString then renders as the
// DAY BEFORE anywhere west of UTC. Five files had each worked this out and each kept
// its own copy of the answer; this is the one copy.
//
//  • For DISPLAY — a weekday, "September 6, 2026", a month grid — build a LOCAL Date
//    from the parts (parseIsoDate) and read local parts back (isoDate). The Date is a
//    vehicle for the calendar, never an instant.
//  • For ARITHMETIC — how many days a range covers, the day after an end date — anchor
//    every date at `T00:00:00Z` (utcMidnight) and work in whole days from there. UTC
//    has no DST, so two dates anchored that way are always an exact multiple of a day
//    apart; local midnights are not, and a range across a DST change would lose or
//    gain a day. Weekday names taken on the UTC side (shared/tripDay.ts) are read back
//    with `timeZone: "UTC"` for the same reason.
//
// Mixing the two is the failure mode: a UTC instant formatted in local time is the
// original bug again.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

type CalendarParts = { year: number; month: number; day: number; utcMs: number };

/**
 * Read a strict calendar date once for both the local-display and UTC-arithmetic
 * sides. The shape check alone is not enough: JavaScript silently turns
 * `2026-02-31` into March 3, which makes an invalid stored value look like a
 * different, legitimate trip day.
 */
function calendarParts(iso: string | undefined): CalendarParts | null {
  const m = iso ? ISO_DATE.exec(iso) : null;
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  // Date.parse rather than Date.UTC, which reads a year under 100 as 19xx. The day
  // exists if the parts come back out unchanged — read as numbers, not rebuilt as a
  // string and compared: this runs once per day label on the trip tab.
  const utcMs = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(utcMs)) return null;
  const d = new Date(utcMs);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() + 1 !== month || d.getUTCDate() !== day) return null;
  return { year, month, day, utcMs };
}

/**
 * True only for a real, canonical `YYYY-MM-DD` calendar date. Accepts unknown
 * input so importers and command-line tools can validate untyped data before
 * passing it into the date helpers below.
 */
export function isCalendarDate(raw: unknown): raw is string {
  return typeof raw === "string" && calendarParts(raw) !== null;
}

/** A local Date without Date's special 1900 offset for years 0–99. */
function localDate({ year, month, day }: CalendarParts): Date {
  const d = new Date(0);
  d.setFullYear(year, month - 1, day);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** One calendar day, in milliseconds — the unit the UTC side counts in. */
export const DAY_MS = 86_400_000;

/**
 * A `YYYY-MM-DD` string → a LOCAL Date on that calendar day, for display. Null for
 * anything that isn't one (including undefined, so an unset date needs no guard).
 */
export function parseIsoDate(iso: string | undefined): Date | null {
  const parts = calendarParts(iso);
  return parts ? localDate(parts) : null;
}

/** A local Date's calendar day as `YYYY-MM-DD` — the inverse of parseIsoDate. */
export function isoDate(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The instant a calendar day begins in UTC, for arithmetic — NaN when the string isn't
 * a date, so a caller can refuse rather than compute on garbage.
 */
export function utcMidnight(iso: string): number {
  return calendarParts(iso)?.utcMs ?? Number.NaN;
}

/**
 * A calendar day some whole number of days later (or earlier, negative), staying on
 * the calendar: "2026-08-31" + 1 is "2026-09-01". Counted on the UTC side so a DST
 * change can't turn one day into 23 or 25 hours. An unparseable date comes back as it
 * went in — there is no day after a non-date.
 */
export function shiftIsoDate(iso: string, days: number): string {
  const ms = utcMidnight(iso);
  if (Number.isNaN(ms) || !Number.isSafeInteger(days)) return iso;
  const shifted = new Date(ms + days * DAY_MS);
  if (Number.isNaN(shifted.getTime())) return iso;
  const next = shifted.toISOString().slice(0, 10);
  return ISO_DATE.test(next) ? next : iso;
}

/**
 * Calendar days a trip covers, INCLUSIVE of both ends — 4th to 6th is three days,
 * which is how many days you eat on. Null unless both dates are present and the end
 * doesn't precede the start.
 *
 * Anchored at UTC midnight purely to subtract them (the note at the top says why: the
 * stored values are calendar dates with no timezone, and a local-midnight Date would
 * put the two ends in different offsets across a DST boundary and lose or gain a day).
 */
export function tripDays(
  startDate: string | undefined,
  endDate: string | undefined,
): number | null {
  if (!startDate || !endDate) return null;
  const start = utcMidnight(startDate);
  const end = utcMidnight(endDate);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / DAY_MS) + 1;
}

/** The days a trip shows, in order: no more than its dates cover. One stored past the end date
 *  stays stored, and comes back with the date, but is no part of the trip meanwhile. (A list
 *  never holds more than the reducer's ceiling, so that needs no counting here; the rows a
 *  trip draws, stored or not, are shared/tripDay shownDayCount.) */
export const shownDays = <D extends { sortOrder: number }>(list: { startDate?: string; endDate?: string; days?: readonly D[] }): D[] =>
  [...(list.days ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).slice(0, tripDays(list.startDate, list.endDate) ?? undefined);
