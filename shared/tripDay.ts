// What a day of a trip is CALLED.
//
// Extracted from the planning panel the moment a second view needed it: a shared list
// shows the itinerary too, and a day named "Tuesday, Day 2" in the editor that reads
// "Day 2" to whoever you sent the link to is the kind of drift nobody notices until it
// is everywhere.

import { DAY_MS, utcMidnight } from "./calendar";
import { placeKindOf } from "./places";
import { DAY_WALK, type DayEntry, type TripDay } from "./types";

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

// ---- A DAY IN THE ORDER IT HAPPENS ----
//
// A day's rows are its places and its walk, in the order they happen: breakfast and the
// taxi, the walk, the shuttle at 4:30, the hotel (Ryan, 2026-12-06: "hike is after
// breakfast or hotel", and Macs Adventure's itinerary, a dotted line down the day). The
// stored order IS that order; a time on a row only says where a row lands when it's given
// one. Kept here, beside the day's name, because the editor, the share page and the
// connector all read a day this way.

/** the day's walk among its rows (DAY_WALK) */
export const isWalk = (e: Pick<DayEntry, "kind">) => e.kind === DAY_WALK;

/** What the walk is called until it's renamed: a hike (Ryan, 2026-12-06: "walks are
 *  'hikes'"). */
export const WALK_LABEL = "Hike";

/** The id of a day's walk before it's stored: the same on every render and every view, so
 *  the row keeps its focus while the first edit stores it. */
export const walkIdOf = (dayId: string) => `${dayId}.walk`;

/**
 * Where the walk stands on a day nobody has placed it on: before the first row of the
 * evening (a time from noon on, or, untimed, a bed or a meal: the day ends at the hotel and
 * its dinner), else last. The morning's rows (the taxi, the 6:30 bag pickup) stay above it.
 */
export function defaultWalkIndex(entries: readonly DayEntry[]): number {
  const i = entries.findIndex((e) => (e.time ? e.time >= "12:00" : ["stay", "food"].includes(placeKindOf(e))));
  return i < 0 ? entries.length : i;
}

/**
 * A day's rows as they read, top to bottom: its places, and its walk on a day that walks,
 * where it was put or, never put, where defaultWalkIndex says. A day with no walking shows
 * no walk, but a stored one is kept, for the day its distance comes back.
 */
export function dayTimeline(entries: readonly DayEntry[] | undefined, dayId: string, walking: boolean): DayEntry[] {
  const list = entries ?? [];
  const stored = list.some(isWalk);
  if (!walking) return stored ? list.filter((e) => !isWalk(e)) : [...list];
  if (stored) return [...list];
  const at = defaultWalkIndex(list);
  return [...list.slice(0, at), { id: walkIdOf(dayId), label: WALK_LABEL, kind: DAY_WALK }, ...list.slice(at)];
}

/**
 * The rows with row `id` moved to where its time puts it: after every row timed at or
 * before it and before every row timed after. A row already somewhere its time allows
 * stays put, so a time only ever moves a row that it contradicts; untimed rows keep their
 * places around it.
 */
export function placeByTime(entries: readonly DayEntry[], id: string): DayEntry[] {
  const at = entries.findIndex((e) => e.id === id);
  const t = entries[at]?.time;
  if (!t) return [...entries];
  const fits = entries.every((e, j) => !e.time || j === at || (j < at ? e.time <= t : e.time >= t));
  if (fits) return [...entries];
  const rest = entries.filter((_, j) => j !== at);
  let to = 0;
  rest.forEach((e, j) => {
    if (e.time && e.time <= t) to = j + 1;
  });
  if (to === 0) to = rest.findIndex((e) => !!e.time && e.time > t);
  return [...rest.slice(0, to), entries[at]!, ...rest.slice(to)];
}

/**
 * What kind of night a day ends in: as picked, or, never picked, a hotel when the day has
 * a stay among its places, since a day that ends at the Hôtel de l'Arve doesn't end in a
 * tent (Ryan, 2026-12-06: "confused seeing hotel and campsites on this list"). Undefined
 * is a camp, as stored.
 */
export function nightKindOf(d: Pick<TripDay, "night" | "entries"> | null | undefined): TripDay["night"] {
  if (d?.night) return d.night;
  return dayStay(d) ? "hotel" : undefined;
}

/**
 * Where a day's night is spent, when its rows say: the first place to stay among them.
 * A day that has one doesn't also list a night row, which said where you sleep a second
 * time under it (Ryan, 2026-12-06: "why do some of these days have two sleep info
 * areas?"); the trail's end it read, its height and its air, go under the hike instead.
 * The finish isn't a night, so the last walking day keeps its flag.
 */
export function dayStay(d: Pick<TripDay, "entries"> | null | undefined): DayEntry | undefined {
  return d?.entries?.find((e) => !isWalk(e) && placeKindOf(e) === "stay");
}
