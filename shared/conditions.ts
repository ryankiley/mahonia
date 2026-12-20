import { isLatLon } from "./coord";
import type { LatLon } from "./polyline";
import type { DisplayDistanceUnit } from "./trailDistance";

/**
 * TYPICAL CONDITIONS where a trip day ends: what its date is usually like there, read from
 * past years' weather. Never a forecast, and never shown as one.
 *
 * A gear list is packed against conditions, and it's packed weeks or months out, when a
 * forecast says nothing. What a place usually does in that week of the year, at the
 * camp's height, is the figure a list is built against, and it doesn't go stale on a list
 * that outlives its trip. (The day's "See forecast" link is still the real thing for the
 * week before: shared/forecast.ts.)
 *
 * THE SOURCE is Open-Meteo's archive of past weather (ERA5 and ERA5-Land reanalysis),
 * asked by our server (server/utils/conditions.ts), never the browser. Its grid is about
 * ten kilometres, and a mountain camp is colder than its cell, so the camp's own height
 * goes with the question and the archive corrects the temperatures to it.
 *
 * THE FIGURES are the middle of the daily lows and highs over the two weeks around the
 * date in each of the last ten years (150 days), how often a millimetre or more fell, and
 * the low that one night in ten went under, for the cold end a sleeping bag is rated
 * against. Wind and snow level are left out: a reanalysis smooths a ridge's wind away and
 * puts the snow line wherever its own terrain does.
 */

/** whole years read, the last ten before this one */
export const CONDITIONS_YEARS = 10;
/** days read either side of the date in each year: fifteen days a year */
export const CONDITIONS_HALF_WINDOW = 7;
/**
 * A wet day: a millimetre or more, the climatologists' line. A reanalysis drizzles a tenth
 * of a millimetre on most days, which nobody packing a jacket would call rain.
 */
export const WET_DAY_MM = 1;

export interface TypicalConditions {
  /** the first and last year read */
  from: number;
  to: number;
  /** the middle daily low and high, °C, to a tenth */
  lowC: number;
  highC: number;
  /** the low one night in ten went under, °C */
  coldC: number;
  /** the share of days with WET_DAY_MM or more, 0 to 1, to a hundredth */
  wetShare: number;
}

/** Where a day ends, as it's sent: the point and its height, rounded (pointAsk). */
export interface PointAsk {
  lat: number;
  lon: number;
  /** the camp's height in metres, to ten; without it the service uses its own terrain's */
  heightM?: number;
}

/** What is asked of the past: where, at what height, and which day of the year. */
export interface ConditionsAsk extends PointAsk {
  /** "07-14": the date without its year, which is never sent */
  monthDay: string;
}

const MONTH_DAY = /^(\d\d)-(\d\d)$/;
// a common year's days in each month; February 29 is read as the 28th (dateInYear)
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** below the Dead Sea's shore and above Everest, a height is a mistake, not a camp */
const HEIGHT_MIN_M = -450;
const HEIGHT_MAX_M = 8_900;

const round = (n: number, places: number) => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

/**
 * Where a day ends, ROUNDED: the coordinate to two places (about a kilometre, still finer
 * than either weather service's grid) and the height to ten metres (a few hundredths of a
 * degree). Two lists camping in one place ask one question, which the edge answers once.
 */
export function pointAsk(at: LatLon, heightM?: number | null): PointAsk | null {
  if (!isLatLon(at.lat, at.lon)) return null;
  const ask: PointAsk = { lat: round(at.lat, 2), lon: round(at.lon, 2) };
  if (heightM != null && Number.isFinite(heightM) && heightM >= HEIGHT_MIN_M && heightM <= HEIGHT_MAX_M) {
    ask.heightM = Math.round(heightM / 10) * 10;
  }
  return ask;
}

/** The question for a day's past: its point, and the date to its month and day, so the trip's
 *  year never leaves the browser. */
export function conditionsAsk(at: LatLon, isoDate: string, heightM?: number | null): ConditionsAsk | null {
  const monthDay = isoDate.slice(5, 10);
  const point = pointAsk(at, heightM);
  return point && validMonthDay(monthDay) ? { ...point, monthDay } : null;
}

/** A point as a query, in one order, so one question is one URL at the edge. */
export function pointQuery(p: PointAsk): string {
  const q = `lat=${p.lat}&lon=${p.lon}`;
  return p.heightM == null ? q : `${q}&height=${p.heightM}`;
}

/** The ask as /api/conditions's query. */
export function conditionsQuery(ask: ConditionsAsk): string {
  const q = `lat=${ask.lat}&lon=${ask.lon}&date=${ask.monthDay}`;
  return ask.heightM == null ? q : `${q}&height=${ask.heightM}`;
}

const queryNum = (v: unknown) => (typeof v === "string" && v.trim() ? Number(v) : NaN);

/** A route's side of pointQuery: the point read back, rounded again, or null. */
export function readPointAsk(query: Record<string, unknown>): PointAsk | null {
  const height = queryNum(query.height);
  return pointAsk({ lat: queryNum(query.lat), lon: queryNum(query.lon) }, Number.isFinite(height) ? height : null);
}

/** The route's side of conditionsQuery: the query read back, rounded again, or null. */
export function readConditionsAsk(query: Record<string, unknown>): ConditionsAsk | null {
  const point = readPointAsk(query);
  const monthDay = typeof query.date === "string" ? query.date : "";
  return point && validMonthDay(monthDay) ? { ...point, monthDay } : null;
}

function validMonthDay(md: string): boolean {
  const m = MONTH_DAY.exec(md);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= MONTH_DAYS[month - 1]!;
}

/** The years read on a given day: the last CONDITIONS_YEARS whole years before it. */
export function conditionsYears(now: Date): { from: number; to: number } {
  const to = now.getUTCFullYear() - 1;
  return { from: to - CONDITIONS_YEARS + 1, to };
}

/** A month and day in one year, as a date; February 29 in a common year is the 28th. */
export function dateInYear(monthDay: string, year: number): string {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${monthDay === "02-29" && !leap ? "02-28" : monthDay}`;
}

/** The fifteen days read in one year, first and last, around the date. */
export function conditionsWindow(monthDay: string, year: number): { start: string; end: string } {
  const mid = Date.parse(`${dateInYear(monthDay, year)}T00:00:00Z`);
  const at = (days: number) => new Date(mid + days * 86_400_000).toISOString().slice(0, 10);
  return { start: at(-CONDITIONS_HALF_WINDOW), end: at(CONDITIONS_HALF_WINDOW) };
}

/** One day as the archive has it: its low and high in °C and what fell, in mm. */
export interface DaySample {
  lowC: number;
  highC: number;
  wetMm: number;
}

/** The value at quantile q of numbers already sorted, read between the two nearest. */
function quantile(sorted: readonly number[], q: number): number {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

/**
 * The days read down to the typical figures, or null when too few came back to say what's
 * typical (fewer than half of them: a point at sea, or an archive with a hole in it).
 */
export function summarizeConditions(
  days: readonly DaySample[],
  years: { from: number; to: number },
): TypicalConditions | null {
  const expected = (years.to - years.from + 1) * (CONDITIONS_HALF_WINDOW * 2 + 1);
  if (days.length < expected / 2) return null;
  const lows = days.map((d) => d.lowC).sort((a, b) => a - b);
  const highs = days.map((d) => d.highC).sort((a, b) => a - b);
  return {
    from: years.from,
    to: years.to,
    lowC: round(quantile(lows, 0.5), 1),
    highC: round(quantile(highs, 0.5), 1),
    coldC: round(quantile(lows, 0.1), 1),
    wetShare: round(days.filter((d) => d.wetMm >= WET_DAY_MM).length / days.length, 2),
  };
}

// ---- in words ----

/** a temperature in the list's system, whole degrees: °F on a miles list, °C on a km one */
export function degrees(c: number, unit: DisplayDistanceUnit): string {
  const n = Math.round(unit === "mi" ? (c * 9) / 5 + 32 : c);
  // the minus sign, not a hyphen: "−3°C"
  return `${n < 0 ? "\u2212" : ""}${Math.abs(n)}°${unit === "mi" ? "F" : "C"}`;
}

/** "7–21°C", or "−3 to 5°C" where a minus sign would sit against the dash */
export function degreeRange(lowC: number, highC: number, unit: DisplayDistanceUnit): string {
  const lo = degrees(lowC, unit);
  const hi = degrees(highC, unit);
  const [loN, loU] = [lo.slice(0, -2), lo.slice(-2)];
  const hiN = hi.slice(0, -2);
  if (loN === hiN) return lo;
  return loN.startsWith("\u2212") || hiN.startsWith("\u2212") ? `${loN} to ${hi}` : `${loN}–${hiN}${loU}`;
}

/**
 * How often it's wet, as a person says it: "rain 1 day in 3", "rain 2 days in 3", "rarely
 * rains". Where the middle low is about freezing, what falls may be snow, so it says
 * "rain or snow".
 */
export function wetWords(c: Pick<TypicalConditions, "wetShare" | "lowC">): string {
  const what = c.lowC <= 1 ? "rain or snow" : "rain";
  const p = c.wetShare;
  if (p < 0.05) return c.lowC <= 1 ? "rarely rains or snows" : "rarely rains";
  if (p > 0.85) return `${what} most days`;
  if (p <= 0.5) return `${what} 1 day in ${Math.round(1 / p)}`;
  // past half, the nearest of the fractions a person says
  const said: [number, number][] = [[1, 2], [2, 3], [3, 4], [4, 5]];
  const [k, n] = said.reduce((best, f) => (Math.abs(f[0] / f[1] - p) < Math.abs(best[0] / best[1] - p) ? f : best));
  return `${what} ${k} day${k === 1 ? "" : "s"} in ${n}`;
}

/** The day's line: "Usually 7–21°C, rain 1 day in 3". */
export function conditionsLine(c: TypicalConditions, unit: DisplayDistanceUnit): string {
  return `Usually ${degreeRange(c.lowC, c.highC, unit)}, ${wetWords(c)}`;
}

const MONTH_DAY_WORDS = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/**
 * What the line is, said once in full: which date, where and at what height, from which
 * years, the cold end, and that it's the past, not a forecast. `height` is the camp's,
 * as the page already states it ("1,560 m"), or null where the route has none.
 */
export function conditionsTip(c: TypicalConditions, monthDay: string, unit: DisplayDistanceUnit, height: string | null): string {
  const date = MONTH_DAY_WORDS.format(new Date(`${dateInYear(monthDay, 2000)}T00:00:00Z`));
  return (
    `What ${date} is usually like where the day ends${height ? `, at ${height}` : ""}: ` +
    `the middle low and high of the two weeks around it, from ${c.from} to ${c.to}. ` +
    `One night in ten went below ${degrees(c.coldC, unit)}. ` +
    "Past weather from Open-Meteo, not a forecast."
  );
}
