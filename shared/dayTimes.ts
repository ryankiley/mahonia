import { clockMinutes, formatClockSpan, formatClockTime, minutesClock } from "./clockTime";
import { isFlight, mealOf, placeKindOf, trailEndIdOf, type Meal } from "./places";
import { isFlightRow, landingRow, landsLater } from "./flights";
import { DAY_WALK, SLEEP_KINDS, type DayEntry } from "./types";

// WHEN EACH ROW OF A TRIP DAY HAPPENS, for the rows nobody gave a time (Ryan, 2026-12-06:
// "make a proactive guess on time for all rows, if empty"). Shown in the row's empty time
// field, never stored: a typed time replaces it, and every row after it moves with it. The
// same reading puts a new row where its day has it (newRowIndex): breakfast above the
// hike, the hotel after it.
//
// The day hangs off a few anchors: the times typed, and where a row's own words put it
// (naturalTime): a meal by its name, the bags out before setting off, a bed from three,
// the trailhead at eight; and the trail end the walking time after the trailhead. A guess
// that would put a row before the one above it is dropped, so the guesses always run in
// the order the rows are listed. The rows between two anchors share the gap, half an hour
// apart where it allows; a row after the last anchor is half an hour after the one before,
// one before the first half an hour before the one after. Past a hike whose walking time
// isn't known, nothing is guessed until the next anchor says when.
//
// A FLIGHT IS NEVER GUESSED (Ryan, 2026-12-22): its time is on the ticket, so "~6:15 PM" was
// wrong rather than loose. Until it's typed the flight is a gap, and nothing is counted on
// from it or back from it.

/** A walking time's half-hour band, as the day's figures print it: 3.7 hours is 3.5 to 4. */
export function hourBand(h: number): [number, number] {
  const lo = Math.floor(h * 2) / 2;
  return [lo, lo + 0.5];
}

/**
 * "4–4.5 hr" — a BAND, because that is what the model actually knows.
 *
 * It used to say "4 h 11". Those minutes were arithmetic, not information: the estimate is
 * good to about ±20%, so quoting one claimed a precision nothing behind it has, and a
 * figure that precise gets quoted back as a fact. The calories beside it have always
 * rounded to the nearest hundred for exactly this reason; the clock was the holdout.
 *
 * A half-hour band containing the estimate, which is also the unit people plan in — you
 * leave at eight and expect to be in camp by one, not by 12:11.
 *
 * Under an hour it reads in minutes, because "0–0.5 hr" is not how anyone says twenty
 * minutes.
 */
export function formatHours(h: number): string {
  const [lo, hi] = hourBand(h);
  if (hi <= 1) return `${lo * 60}–${hi * 60} min`;
  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return `${n(lo)}–${n(hi)} hr`;
}

const STEP = 30;
const DAY = 24 * 60;
/** a day with nothing to hang it off starts here */
const DAY_START = 9 * 60;
const MEAL_AT: Record<Meal, number> = { breakfast: 7 * 60, brunch: 10 * 60 + 30, lunch: 12 * 60 + 30, dinner: 19 * 60 };

/**
 * When a row's own words or kind put it in the day, in minutes after midnight, with no
 * time typed: the trailhead at eight, a meal by its name, the bags out before setting off
 * at half past seven, a bed (a hotel, a hut, a camp) from three. Undefined for the rest,
 * the bus and the cable car, which could be any time.
 */
export function naturalTime(e: Pick<DayEntry, "label" | "kind">): number | undefined {
  if (e.kind === DAY_WALK) return 8 * 60;
  const meal = mealOf(e.label);
  if (meal) return MEAL_AT[meal];
  const kind = placeKindOf(e);
  if (kind === "luggage") return 7 * 60 + 30;
  return kind in SLEEP_KINDS ? 15 * 60 : undefined;
}

/** A row's guessed time, on the 24-hour clock as a row stores one. */
export interface TimeGuess {
  time: string;
}

type Row = Pick<DayEntry, "id" | "label" | "kind" | "time" | "until" | "landTime" | "landsOn">;
interface Slot {
  id: string;
  /** when it starts, typed or anchored or guessed */
  at?: number;
  /** when it's over, for what comes after it */
  end?: number;
  typed?: boolean;
  pref?: number;
  /** a flight nobody has timed, or the trail end of a hike whose walking time isn't known:
   *  nothing is counted on from it */
  unknown?: boolean;
  /** a landing: the day goes on by the clock there, whatever it said where the flight left */
  lands?: boolean;
}

// ---- A ROW'S TIME AS IT READS ----
// The editor's fields and the share page's lines both take their words here, so a row says the
// same time on both (Ryan, 2026-12-22: "make sure no drift").

/** A row's typed time, a pin's too: "4:30 PM", "8:00 to 8:20 AM", or "" with none. A hike's is
 *  its start alone, and its end is its trail end's (Ryan, 2026-12-22: "time start in the trail
 *  head and time end in the trail end, no spans"). */
export const typedTime = (e: { kind?: string; time?: string; until?: string }): string =>
  e.time ? formatClockSpan(e.time, e.kind === DAY_WALK ? undefined : e.until) : "";
/** when a flight lands, typed */
export const typedLanding = (f: Pick<DayEntry, "landTime">): string => (f.landTime ? formatClockTime(f.landTime) : "");
/** when a hike was typed to end, "" where that's only worked out */
export const typedEnd = (walk: { time?: string; until?: string }): string => (walk.time && walk.until ? formatClockTime(walk.until) : "");
/** a row's guessed time, without the "~" it wears, or "" where it has none */
export function guessedTime(guesses: ReadonlyMap<string, TimeGuess> | undefined, id: string): string {
  const g = guesses?.get(id);
  return g ? formatClockTime(g.time) : "";
}

/** a pin on a day's hike, as its time is read: how far along, on the same measure as the hike */
type PinRow = { id: string; atM: number; time?: string; until?: string };
/** the ground a day's hike covers, and the pins on it in the order it passes them (shared/hikes ownPins) */
export type HikePins = { fromM: number; toM: number; pins: readonly PinRow[] };

/** how long each of a day's hikes walks, in the order its rows put them; none where one can't say */
export type HikeHours = readonly (number | null | undefined)[];

/**
 * A guessed time for each row of a day without one, by id, in the order `rows` lists them
 * (dayTimeline's). A walk's row is its trailhead; its trail end (trailEndIdOf) is always
 * worked out: the end typed for the hike, else the middle of its walking time's band on from
 * the trailhead's time, typed or guessed, when its hours are known. `walkHours` holds each
 * hike's own, in the order the rows put them (tripLoad hikeHoursByDay): a second hike sets off
 * after the first is over, and ends by its own length and not the day's. One time and not the
 * band's two (Ryan, 2026-12-22: "no spans?"); the hours beside it say how loose it is, and
 * what comes after the hike is counted on from the band's end.
 *
 * A flight that's down the same day is two rows here, itself and its landing. One that landed
 * on this day having left before it is the caller's to put first (flights landingRow).
 *
 * With `hike`, the ground it covers and the pins on it, each pin without a time gets one too
 * (Ryan, 2026-12-22: "what about time estimations on those too"): as far through the walk's
 * hours as it is through its distance. A pin with a time of its own is counted on from, by the
 * pins past it and by the trail end, so a long lunch at the top moves the rest of the day, and
 * back from, by a trailhead nobody timed: a sunrise at the top is an early start. A pin timed
 * before the hike sets off is left out of the count. On a day of two hikes no pin gets a guess,
 * since nothing says which hike passes it.
 */
export function guessDayTimes(rows: readonly Row[], walkHours?: HikeHours, hike?: HikePins): Map<string, TimeGuess> {
  const slots: Slot[] = [];
  /** each hike's trail end, and what it's worked out from */
  const hikes = new Map<Slot, { walk: Slot; hours?: number | null }>();
  if (rows.filter((e) => e.kind === DAY_WALK).length > 1) hike = undefined;
  const listed = rows.flatMap((e): Row[] => (isFlightRow(e) && !landsLater(e) ? [e, landingRow(e)] : [e]));
  for (const e of listed) {
    const hours = e.kind === DAY_WALK ? walkHours?.[hikes.size] : undefined;
    const slot: Slot = e.time
      ? { id: e.id, at: clockMinutes(e.time), end: e.until ? clockMinutes(e.until) : undefined, typed: true, lands: e.kind === "arrival" }
      : { id: e.id, pref: e.kind === DAY_WALK ? setsOff(e, hours, hike) : naturalTime(e), unknown: isFlight(e) };
    slots.push(slot);
    if (e.kind === DAY_WALK) {
      const end: Slot = { id: trailEndIdOf(e.id) };
      hikes.set(end, { walk: slot, hours });
      slots.push(end);
    }
  }

  // the anchors, in order: a typed time stands; a row's natural time only where it falls
  // after everything above it and before the next typed time
  let last = -Infinity;
  // past a hike of unknown length, until a row says when: no next hike is put after it
  let adrift = false;
  const walks = new Set([...hikes.values()].map((h) => h.walk));
  slots.forEach((s, k) => {
    const done = hikes.get(s);
    if (done) {
      const { walk, hours } = done;
      // a hike typed with its end ("7:00 AM to 4:30 PM") is over then, however long it walks
      if (walk.typed && walk.end != null && walk.end > walk.at!) s.at = walk.end;
      else if (hours && walk.at != null) {
        const [lo, hi] = hourBand(hours);
        const [from, left] = lastTimedPin(hike, walk.at);
        [s.at, s.end] = [from + lo * 60 * left, from + hi * 60 * left];
      } else s.unknown = true;
      adrift = s.at == null;
    } else if (!s.typed && s.pref != null && !(adrift && walks.has(s))) {
      const next = slots.slice(k + 1).find((n) => n.typed)?.at ?? Infinity;
      // the walk anchors its trail end, so it starts half an hour after the row above it
      // when eight is too early
      const at = walks.has(s) && s.pref <= last ? last + STEP : s.pref;
      if (at > last && at < next) s.at = at;
    }
    if (s.at == null) return;
    last = s.lands ? s.at : Math.max(last, s.end ?? s.at);
    adrift = false;
  });

  // the rest, between the anchors either side of them
  const open = (s: Slot | undefined) => !!s && s.at == null && !s.unknown;
  for (let k = 0; k < slots.length; ) {
    if (!open(slots[k])) {
      k++;
      continue;
    }
    let j = k;
    while (open(slots[j])) j++;
    const before = slots[k - 1];
    const after = slots[j];
    const n = j - k;
    const a = before?.unknown ? undefined : (before?.end ?? before?.at);
    const b = after?.at;
    const step = a != null && b != null ? Math.min(STEP, (b - a) / (n + 1)) : STEP;
    // nothing to count from: beside a flight with no time or after a hike of unknown length,
    // or a day too full to share
    const from = (m: number) =>
      a != null ? a + step * (m + 1) : b != null ? b - step * (n - m) : before || after ? undefined : DAY_START + step * m;
    if (step >= 5) for (let m = 0; m < n; m++) slots[k + m]!.at = from(m) == null ? undefined : Math.round(from(m)! / 5) * 5;
    k = j;
  }

  const out = new Map<string, TimeGuess>();
  for (const s of slots) {
    if (s.typed || s.at == null || s.at < 0) continue;
    const at = midOf(s.at, s.end);
    if (Math.max(at, s.end ?? 0) < DAY) out.set(s.id, { time: minutesClock(at) });
  }
  // a hike that ends after midnight still passes its pins before it
  for (const [end, { walk }] of hikes) if (hike && walk.at != null && end.at != null) guessPins(out, hike, walk.at, midOf(end.at, end.end));
  return out;
}

/** the middle of a guess that's a band, to five minutes; a single time as it is */
const midOf = (at: number, end?: number) => (end == null ? at : Math.round((at + end) / 10) * 5);

/** when a hike nobody timed sets off: its usual eight, or earlier where that's what it takes to
 *  reach its first timed pin when it says */
function setsOff(walk: Row, walkHours?: number | null, hike?: HikePins): number | undefined {
  const usual = naturalTime(walk);
  const p = hike?.pins.find((x) => x.time);
  if (usual == null || !walkHours || !p || !(hike!.toM > hike!.fromM)) return usual;
  const [lo, hi] = hourBand(walkHours);
  const share = Math.min(1, Math.max(0, (p.atM - hike!.fromM) / (hike!.toM - hike!.fromM)));
  const by = Math.floor((clockMinutes(p.time!) - (lo + hi) * 30 * share) / 5) * 5;
  return by >= 0 && by < usual ? by : usual;
}

/** the hike's pins with a time that count: one timed before it sets off says nothing of it */
const timedPins = (hike: HikePins, start: number) => hike.pins.filter((p) => p.time && clockMinutes(p.time) >= start);

/** when the last of a hike's pins with a time is left, and how much of the walk is still ahead
 *  there; the start and all of it where none has one, or none after the start */
function lastTimedPin(hike: HikePins | undefined, start: number): [number, number] {
  const p = hike && timedPins(hike, start).at(-1);
  if (!p || !(hike.toM > hike.fromM)) return [start, 1];
  return [clockMinutes(p.until ?? p.time!), Math.min(1, Math.max(0, (hike.toM - p.atM) / (hike.toM - hike.fromM)))];
}

/** the pins nobody timed, each between the times either side of it: a pin's typed one, else the
 *  hike's start or end. None where two of them leave no room. */
function guessPins(out: Map<string, TimeGuess>, hike: HikePins, start: number, end: number) {
  const timed = timedPins(hike, start);
  hike.pins.forEach((pin) => {
    if (pin.time) return;
    const before = timed.findLast((p) => p.atM <= pin.atM);
    const after = timed.find((p) => p.atM > pin.atM);
    const [a, aM] = before ? [clockMinutes(before.until ?? before.time!), before.atM] : [start, hike.fromM];
    const [b, bM] = after ? [clockMinutes(after.time!), after.atM] : [end, hike.toM];
    if (b < a) return;
    const at = bM > aM ? a + ((b - a) * (pin.atM - aM)) / (bM - aM) : a;
    const read = Math.min(b, Math.max(a, Math.round(at / 5) * 5));
    if (read < DAY) out.set(pin.id, { time: minutesClock(read) });
  });
}

/**
 * Where a new row goes among a day's rows (dayTimeline's): before the first that happens
 * after the time its own words put it at (naturalTime), by the times typed and guessed, so
 * "Breakfast" goes above the hike and "Hotel" after it (Ryan, 2026-12-06: "stress test this
 * UX to make sure it's easy to get a nice looking list"). At the end when its words put it
 * at no time, as a list's new row goes; a time typed moves it (tripDay placeByTime).
 */
export function newRowIndex(rows: readonly Row[], row: Pick<DayEntry, "label" | "kind">, walkHours?: HikeHours, hike?: HikePins): number {
  const t = naturalTime(row);
  if (t == null) return rows.length;
  const guesses = guessDayTimes(rows, walkHours, hike);
  const k = rows.findIndex((e) => {
    const at = e.time ?? guesses.get(e.id)?.time;
    return at != null && clockMinutes(at) > t;
  });
  return k < 0 ? rows.length : k;
}
