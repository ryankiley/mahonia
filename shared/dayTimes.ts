import { isWalk } from "./tripDay";
import type { DayEntry } from "./types";

// A GUESS AT WHEN EACH ROW OF A TRIP DAY HAPPENS, for the rows nobody gave a time (Ryan,
// 2026-12-06: "make a proactive guess on time for all rows, if empty"). Shown in the
// row's empty time field, never stored: a typed time replaces it, and every row after it
// moves with it.
//
// The day hangs off a few anchors: the times typed, breakfast, lunch and dinner where a
// row says so, the trailhead at eight, and the trail end the walking time after the
// trailhead. A guess that would put a row before the one above it is dropped, so the
// guesses always run in the order the rows are listed. The rows between two anchors share
// the gap, half an hour apart where it allows; a row after the last anchor is half an hour
// after the one before, and one before the first half an hour before the one after.

/** A walking time's half-hour band, as the day's figures print it: 3.7 hours is 3.5 to 4. */
export function hourBand(h: number): [number, number] {
  const lo = Math.floor(h * 2) / 2;
  return [lo, lo + 0.5];
}

const STEP = 30;
const DAY = 24 * 60;
const TRAILHEAD_AT = 8 * 60;
/** a day with nothing to hang it off starts here */
const DAY_START = 9 * 60;

const word = (w: string) => new RegExp(`(?<!\\p{L})(?:${w})(?!\\p{L})`, "iu");
const MEALS: readonly [RegExp, number][] = [
  [word("breakfast"), 7 * 60],
  [word("brunch"), 10 * 60 + 30],
  [word("lunch"), 12 * 60 + 30],
  [word("dinner|supper"), 19 * 60],
];

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const round5 = (m: number) => Math.round(m / 5) * 5;

/** A row's guessed time, on the 24-hour clock as a row stores one; a span for the trail end. */
export interface TimeGuess {
  time: string;
  until?: string;
}

type Row = Pick<DayEntry, "id" | "label" | "kind" | "time" | "until">;
interface Slot {
  id: string;
  /** when it starts, typed or anchored or guessed */
  at?: number;
  /** when it's over, for what comes after it */
  end?: number;
  typed?: true;
  pref?: number;
}

/**
 * A guessed time for each row of a day without one, by id, in the order `rows` lists them
 * (dayTimeline's). The walk's row is its trailhead; its trail end, keyed `${walk.id}.to`,
 * is always worked out, from the trailhead's time typed or guessed, as the walking time's
 * band on from it, when `walkHours` is known.
 */
export function guessDayTimes(rows: readonly Row[], walkHours?: number | null): Map<string, TimeGuess> {
  const slots: Slot[] = [];
  let walk: Slot | undefined;
  let trailEnd: Slot | undefined;
  for (const e of rows) {
    const slot: Slot = e.time ? { id: e.id, at: minutes(e.time), end: e.until ? minutes(e.until) : undefined, typed: true } : { id: e.id };
    if (!slot.typed) slot.pref = isWalk(e) ? TRAILHEAD_AT : MEALS.find(([re]) => re.test(e.label))?.[1];
    slots.push(slot);
    if (isWalk(e)) {
      walk = slot;
      if (walkHours) slots.push((trailEnd = { id: `${e.id}.to` }));
    }
  }

  // the anchors, in order: a typed time stands; a meal's or the trailhead's only where it
  // falls after everything above it and before the next typed time
  let last = -Infinity;
  slots.forEach((s, k) => {
    if (s === trailEnd && walk?.at != null) {
      const [lo, hi] = hourBand(walkHours!);
      s.at = walk.at + lo * 60;
      s.end = walk.at + hi * 60;
    } else if (!s.typed && s.pref != null) {
      const next = slots.slice(k + 1).find((n) => n.typed)?.at ?? Infinity;
      // the walk anchors its trail end, so it starts half an hour after the row above
      // it when eight is too early
      const at = s === walk && s.pref <= last ? last + STEP : s.pref;
      if (at > last && at < next) s.at = at;
    }
    if (s.at != null) last = Math.max(last, s.end ?? s.at);
  });

  // the rest, between the anchors either side of them
  let k = 0;
  while (k < slots.length) {
    if (slots[k]!.at != null) {
      k++;
      continue;
    }
    let j = k;
    while (j < slots.length && slots[j]!.at == null) j++;
    const before = slots[k - 1];
    const after = slots[j];
    const n = j - k;
    const a = before ? (before.end ?? before.at!) : undefined;
    const b = after?.at;
    const step = a != null && b != null ? Math.min(STEP, (b - a) / (n + 1)) : STEP;
    if (step >= 5) {
      for (let m = 0; m < n; m++) {
        slots[k + m]!.at = round5(a != null ? a + step * (m + 1) : b != null ? b - step * (n - m) : DAY_START + step * m);
      }
    }
    k = j;
  }

  const out = new Map<string, TimeGuess>();
  for (const s of slots) {
    if (s.typed || s.at == null || s.at < 0 || (s.end ?? s.at) >= DAY) continue;
    out.set(s.id, s.end != null ? { time: clock(s.at), until: clock(s.end) } : { time: clock(s.at) });
  }
  return out;
}
