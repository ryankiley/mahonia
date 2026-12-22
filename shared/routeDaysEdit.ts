/**
 * THE DAYS WHILE THE MAP IS BEING EDITED: which a line is drawn for, one split into several, and
 * how they're listed and saved. Apart from routeDays, which every visit to the editor loads; this
 * comes with the trip.
 */
import { shiftIsoDate } from "./calendar";
import { uid } from "./id";
import type { Op } from "./ops";
import { inOrder, pieceDays, renumbered, saysPieces, type PieceDays } from "./routeDays";
import type { TripDayRange } from "./tripDay";
import type { ListState, TripDay } from "./types";

/** What the map's edit is told of the trip's days as it begins. */
export interface EditDays {
  /** each line's days, in the route's order */
  of: readonly PieceDays[];
  /** whether the list says so itself, or they fall out of its days */
  said: boolean;
  /** how many days the trip shows; none said, or one, and there is nothing to pick between */
  count?: number;
  /** the days marked as not walking, which no line is taken for unless it's drawn for them */
  rest?: readonly number[];
  /** the days themselves, null where the dates show one nothing is said of */
  days?: readonly (Partial<TripDay> | null | undefined)[];
  /** each day's stretch of the route, in the trail's metres */
  ranges?: readonly TripDayRange[];
  /** Where one line is taken for every day's: the days that have distances along it so far. The
   *  line is theirs, or the first day's, once another is drawn. */
  cut?: PieceDays;
}

/**
 * The days as an edit takes them. ONE LINE NOBODY HAS SPLIT UP IS EVERY DAY'S: a long trail is
 * drawn once and its camps are dragged along it after, so until the days' distances reach its end
 * the days with none yet are still on it, not days with no line to draw.
 */
export function editDays(
  days: readonly (Partial<TripDay> | null | undefined)[],
  spans: readonly { fromM: number; toM: number }[],
  ranges: readonly TripDayRange[],
): EditDays {
  const said = saysPieces(days);
  const of = pieceDays(days, spans, ranges);
  const count = days.length;
  const rest = days.flatMap((d, i) => (d?.rest ? [i] : []));
  const all = { count, rest, days, ranges };
  if (said || spans.length !== 1) return { of, said, ...all };
  const reached = Math.max(0, ...ranges.map((r) => r.toM));
  if (of[0]!.length && reached >= spans[0]!.toM - 1) return { of, said, ...all };
  return { of: [walkingDays(count, rest)], said, ...all, cut: of[0]! };
}

export const walkingDays = (count: number, rest: readonly number[] = []): number[] => Array.from({ length: count }, (_, i) => i).filter((i) => !rest.includes(i));

// ---- a line split into days ----

/**
 * One of the trip's days while the map is being edited: one it had, by its index as the edit
 * began, or one a split added, by the id it goes into the list with. `m`: the metres this edit
 * gave it, null for an even share of its line, absent for what the list says.
 */
export type EditDay = { m?: number | null } & ({ was: number; id?: undefined } | { id: string; was?: undefined });

export const editTrip = (count = 0): EditDay[] => Array.from({ length: count }, (_, was) => ({ was }));
/** each line's days by their places as the edit began, -1 for one it added */
export const daysAsBegan = (of: readonly PieceDays[], trip: readonly EditDay[]): PieceDays[] => of.map((days) => days.map((i) => trip[i]?.was ?? -1));
/** whether an edit has done anything to the trip's days themselves */
export const tripEdited = (trip: readonly EditDay[]): boolean => trip.some((d) => d.id || d.m !== undefined);

/**
 * The trip's days as an edit left them, into the list: those a split added are made, in their
 * places, the ones after them move down, and a trip with dates ends as many days later. Worked out
 * from the trip as the edit began (`began`), like everything an edit saves, so undoing a split
 * takes its days off again. `ids`: every day's, as far as the list has or needs one.
 */
export function tripOps(
  trip: readonly EditDay[],
  began: { stored: readonly TripDay[]; count: number; startDate?: string; endDate?: string },
  /** the ids of the days earlier saves of this edit added */
  added: ReadonlySet<string>,
  now: Pick<ListState, "days"> & { endDate?: string },
): { ops: Op[]; ids: (string | undefined)[] } {
  const list = inOrder(now);
  const has = new Set(list.map((d) => d.id));
  const mine = new Set([...began.stored.map((d) => d.id), ...added, ...trip.flatMap((d) => d.id ?? [])]);
  // days the dates only showed as the edit began, and that have been filled in since, in order
  const since = list.filter((d) => !mine.has(d.id));
  // every day before one that was added or given a distance has to be in the list, to have a place in it
  const last = trip.findLastIndex((d) => d.id || d.m != null);
  const ops: Op[] = [];
  const ids = trip.map((d, i) => {
    const had = d.id ?? began.stored[d.was!]?.id ?? since[d.was! - began.stored.length]?.id;
    if (had && has.has(had)) return had;
    // one somebody else has taken out meanwhile stays out
    if (i > last || (had && !d.id)) return undefined;
    const id = had ?? uid();
    ops.push({ t: "addDay", day: { id, sortOrder: i } });
    return id;
  });
  const gone = [...added].filter((id) => has.has(id) && !ids.includes(id));
  for (const id of gone) ops.push({ t: "removeDay", id });
  const placed = ids.filter((id) => id != null);
  const order = [...placed, ...list.map((d) => d.id).filter((id) => !placed.includes(id) && !gone.includes(id))];
  const at = new Map([...list, ...ops.flatMap((o) => (o.t === "addDay" ? [o.day] : []))].map((d) => [d.id, d.sortOrder]));
  if (ops.length) ops.push(...renumbered(order.map((id) => ({ id, sortOrder: at.get(id)! }))));
  if (began.startDate && began.endDate && (trip.length !== began.count || gone.length)) {
    const endDate = shiftIsoDate(began.endDate, trip.length - began.count);
    if (endDate !== now.endDate) ops.push({ t: "setMeta", patch: { endDate } });
  }
  return { ops, ids };
}

/** A row of the edit's list: the days, and the lines that are theirs, none where they've one to draw. */
export interface DayRow {
  days: PieceDays;
  lines: readonly number[];
}

/**
 * The trip's days in order, each beside its line. Lines walked by the same days are one row: a
 * day whose line has a gap in it is still one day (Ryan, 2026-12-21: "Combine them"). A line no
 * day walks yet comes last, on its own. A day with no hike is listed too: drawing it gives it one.
 */
export function dayRows(of: readonly PieceDays[], count: number): DayRow[] {
  const drawn = new Set(of.flat());
  const rows: { days: PieceDays; lines: number[] }[] = [];
  of.forEach((days, line) => {
    const same = days.length ? rows.find((r) => `${r.days}` === `${days}`) : undefined;
    if (same) same.lines.push(line);
    else rows.push({ days, lines: [line] });
  });
  for (const i of walkingDays(count)) if (!drawn.has(i)) rows.push({ days: [i], lines: [] });
  const first = (r: DayRow) => r.days[0] ?? Infinity;
  return rows.sort((a, b) => (first(a) === first(b) ? 0 : first(a) - first(b)));
}

/** "Day 2", "Days 1–4", "Days 1–2, 4" */
export function daysName(days: PieceDays): string {
  const runs: [number, number][] = [];
  for (const d of days) {
    const last = runs.at(-1);
    if (last && last[1] === d - 1) last[1] = d;
    else runs.push([d, d]);
  }
  return `${days.length === 1 ? "Day" : "Days"} ${runs.map(([a, b]) => (a === b ? `${a + 1}` : `${a + 1}–${b + 1}`)).join(", ")}`;
}
