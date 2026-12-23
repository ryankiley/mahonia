import { shiftIsoDate } from "./calendar";
import { clockMinutes } from "./clockTime";
import { DAY_FLIGHT, LANDS_ON, type DayEntry, type HikeEnd } from "./types";

// A FLIGHT, as a trip day has it: one row with two ends, like the hike, the airport it leaves
// from and the one it lands at, each with its own time and note. Where a hike ends the day it
// starts, a flight can land days later. Then its landing opens the day you arrive, and only that one
// (Ryan, 2026-12-23: "split it, with the departure on day 1 and the landing at the top of day 2"),
// where one that lands the day it leaves stands under it. It's stored on the flight either way.
//
// Each time is its own airport's clock, and its time zone is worked out from where the airport
// is. How long the flight takes comes of the two (Ryan, 2026-12-23: "travel time worked out for
// you"), so it's said only where both are known. The zones themselves aren't said: a ticket gives
// local times and leaves it at that, and what they're wanted for is the length, which is there.

export const isFlightRow = (e: Pick<DayEntry, "kind">) => e.kind === DAY_FLIGHT;
/** What a flight is called where neither end is said, and what its landing is */
export const FLIGHT_LABEL = "Flight";
export const LANDING_LABEL = "Landing";
/** where an airport is, as a flight is named by it: its city, or its own name without the "Airport" */
const cityOf = (p: HikeEnd | undefined) => p?.city ?? p?.label.replace(/\s+(international\s+|intl\.?\s+)?airport$/i, "");
/** What a flight is called: the name it was given, else where it goes (Ryan, 2026-12-23: "Portland
 *  to Albuquerque"), its number after it. What it is, over where and when it leaves, as a gear row's
 *  product is over its type. */
export function flightName(f: Partial<Pick<DayEntry, "label" | "from" | "to">>): string {
  if (f.label && f.label !== FLIGHT_LABEL) return f.label;
  const [from, to] = [cityOf(f.from), cityOf(f.to)];
  if (from && to) return `${from} to ${to}`;
  return from ? `Flight from ${from}` : to ? `Flight to ${to}` : FLIGHT_LABEL;
}
/** What its landing is called on its row: where it lands, as the flight says where it goes */
export const landingName = (f: Partial<Pick<DayEntry, "to">>) => (cityOf(f.to) ? `${LANDING_LABEL} in ${cityOf(f.to)}` : LANDING_LABEL);
/** The id the landing goes by where it stands as a row: stored on the flight, it has none of
 *  its own. A hike's trail end goes by the same (places' trailEndIdOf) */
export const landingIdOf = (flightId: string) => `${flightId}.to`;

/** how many days after the one it leaves on a flight lands */
export const landsLater = (e: Pick<DayEntry, "kind" | "landsOn">) => (isFlightRow(e) ? (e.landsOn ?? 0) : 0);
/** the day a flight's landing is on, by index: the one it leaves on, too, where it lands after the
 *  trip's last day and has nowhere else to be */
export const landingDay = (f: DayEntry, from: number, dayCount: number) => (from + landsLater(f) < dayCount ? from + landsLater(f) : from);
/** whether that's a later day, whose rows it opens, and not under the flight */
export const landsApart = (f: DayEntry, from: number, dayCount: number) => landingDay(f, from, dayCount) !== from;

/** a flight's landing as a row of a day, for what reads rows: its time and no guess at one */
export const landingRow = (f: DayEntry): Pick<DayEntry, "id" | "label" | "kind" | "time"> => ({
  id: landingIdOf(f.id),
  label: LANDING_LABEL,
  kind: "arrival",
  ...(f.landTime ? { time: f.landTime } : {}),
});

export interface Landing {
  flight: DayEntry;
  /** the day it left on, by index */
  from: number;
}
/**
 * The flights that land on each day having left on an earlier one, first to land first: the rows
 * a day opens with, since nothing else happens on it until you're down. One that lands after the
 * trip's last day is on none.
 */
export function landingsByDay(days: readonly ({ entries?: DayEntry[] } | null | undefined)[]): Landing[][] {
  const out: Landing[][] = days.map(() => []);
  days.forEach((d, from) => {
    for (const flight of d?.entries ?? []) if (landsApart(flight, from, days.length)) out[landingDay(flight, from, days.length)]!.push({ flight, from });
  });
  for (const day of out) day.sort((a, b) => (a.flight.landTime ?? "").localeCompare(b.flight.landTime ?? ""));
  return out;
}
/** what a flight says of that landing on the day it leaves (Ryan, 2026-12-23: "Overnight, lands day 2") */
export const landsWords = (f: DayEntry, from: number) => `Overnight, lands day ${from + landsLater(f) + 1}`;
/** …as rows, for what guesses at a day's times: it reads these before the day's own */
export const landedRows = (days: Parameters<typeof landingsByDay>[0]) => landingsByDay(days).map((day) => day.map((l) => landingRow(l.flight)));

// ---- ACROSS TIME ZONES ----

/** a place's time zone, as @photostructure/tz-lookup answers: its caller loads that, when a
 *  trip has a flight to ask about */
export type ZoneOf = (lat: number, lon: number) => string;
/** what a flight's times are read with: the day it leaves, "2026-07-01", and the lookup */
export interface FlightClock {
  date?: string;
  zoneOf?: ZoneOf | null;
}
/** …on day `i` of a trip that starts on `startDate`, where it has dates */
export const flightClockOn = (startDate: string | undefined, i: number, zoneOf: ZoneOf | null | undefined): FlightClock => ({
  date: startDate ? shiftIsoDate(startDate, i) : undefined,
  zoneOf,
});
const DAY_MIN = 24 * 60;
/** longer than any flight flown nonstop, and with a day's error either way out of reach */
const LONGEST_MIN = 20 * 60;

/** the zone at a point, or null before the lookup has loaded */
export function zoneAt(p: { lat?: number; lon?: number } | undefined, zoneOf: ZoneOf | null | undefined): string | null {
  if (!zoneOf || p?.lat == null || p.lon == null) return null;
  try {
    return zoneOf(p.lat, p.lon);
  } catch {
    return null;
  }
}
const readers = new Map<string, Intl.DateTimeFormat>();
/** minutes a zone's clocks are ahead of UTC at an instant */
function aheadMin(ms: number, zone: string): number {
  let f = readers.get(zone);
  if (!f) readers.set(zone, (f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })));
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute) - ms) / 60_000);
}
/** the instant a clock in `zone` reads `hhmm`, `days` after `date` */
function instantOf(date: string, days: number, hhmm: string, zone: string): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + (days * DAY_MIN + clockMinutes(hhmm)) * 60_000;
  const once = wall - aheadMin(wall, zone) * 60_000;
  // asked again at the answer, which a clock change may stand between
  return wall - aheadMin(once, zone) * 60_000;
}
function minutesOn(f: Omit<DayEntry, "id">, landsOn: number, date: string, zoneOf: ZoneOf | null | undefined): number | null {
  const from = zoneAt(f.from, zoneOf);
  const to = zoneAt(f.to, zoneOf);
  if (!from || !to || !f.time || !f.landTime) return null;
  return Math.round((instantOf(date, landsOn, f.landTime, to) - instantOf(date, 0, f.time, from)) / 60_000);
}
/**
 * How long a flight takes, in minutes, from its two local times and where its airports are; null
 * without all four, or where they make no flight. On a trip with no dates, only where winter's
 * clocks and summer's agree, since they can be an hour apart.
 */
export function flightMinutes(f: DayEntry, { date, zoneOf }: FlightClock): number | null {
  const on = date ? [date] : ["2026-01-15", "2026-07-15"];
  const [m, other] = on.map((d) => minutesOn(f, f.landsOn ?? 0, d, zoneOf));
  if (m == null || (other !== undefined && other !== m)) return null;
  return m > 0 && m <= LONGEST_MIN ? m : null;
}
/** "10 hr 15 min", "55 min" */
export function formatFlightMinutes(m: number): string {
  const [h, min] = [Math.floor(m / 60), m % 60];
  return [h && `${h} hr`, min && `${min} min`].filter(Boolean).join(" ");
}

/**
 * A flight with the day it lands on worked out from its times. With both airports' zones only one
 * day makes a flight anybody flies, so that's the day: Portland at 1:05 PM to Tokyo at 4:20 is the
 * next one, and Tokyo at 5 PM to Portland at 10 AM the same. Without them, a landing earlier by the
 * clock is the next day's, until somebody says.
 */
export function withLandingDay<T extends Omit<DayEntry, "id">>(f: T, { date = "2026-01-15", zoneOf }: FlightClock = {}): T {
  if (!f.time || !f.landTime) return f;
  if (zoneAt(f.from, zoneOf) && zoneAt(f.to, zoneOf)) {
    const day = LANDS_ON.findIndex((_, n) => {
      const m = minutesOn(f, n, date, zoneOf)!;
      return m > 0 && m <= LONGEST_MIN;
    });
    return day < 0 ? f : { ...f, landsOn: day };
  }
  return f.landsOn == null && clockMinutes(f.landTime) < clockMinutes(f.time) ? { ...f, landsOn: 1 } : f;
}

/** What typing over a flight's name says of it (Ryan, 2026-12-23: "letting someone override the name
 *  or auto enter the DL 167"): its number, where it's one, and else what to call it. Emptied, or
 *  left as where it goes, it's called that again. By its airline's two letters only: three are as
 *  likely a word, "Leg 2". */
export function flightNamed(typed: string, f: Pick<DayEntry, "from" | "to"> = {}): Pick<DayEntry, "label" | "flightNo"> {
  const name = typed.trim();
  if (/^([a-z]{2}|[a-z]\d|\d[a-z])[\s-]*\d{1,4}[a-z]?$/i.test(name)) return { label: FLIGHT_LABEL, flightNo: tidyFlightNo(name) };
  return { label: !name || /^flight$/i.test(name) || name === flightName({ from: f.from, to: f.to }) ? FLIGHT_LABEL : name };
}
/** "nh105" as an airline writes it, "NH 105"; anything else as typed */
export function tidyFlightNo(raw: string): string {
  const [, airline, number] = /^([a-z]{2,3}|[a-z]\d|\d[a-z])[\s-]*(\d{1,4}[a-z]?)$/i.exec(raw.trim()) ?? [];
  return airline ? `${airline} ${number}`.toUpperCase() : raw.trim();
}
