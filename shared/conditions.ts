import { isCalendarDate, shiftIsoDate } from "./calendar";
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
 * that outlives its trip. In the week or so before a day, its forecast takes the line's
 * place (shared/forecastDays.ts).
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
const CONDITIONS_YEARS = 10;
/** days read either side of the date in each year: fifteen days a year */
const CONDITIONS_HALF_WINDOW = 7;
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
  return `${pointQuery(ask)}&date=${ask.monthDay}`;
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

/** a month and day that some year has, February 29 included: a leap year's calendar says */
const validMonthDay = (md: string) => /^\d\d-\d\d$/.test(md) && isCalendarDate(`2000-${md}`);

/** The years read on a given day: the last CONDITIONS_YEARS whole years before it. */
export function conditionsYears(now: Date): { from: number; to: number } {
  const to = now.getUTCFullYear() - 1;
  return { from: to - CONDITIONS_YEARS + 1, to };
}

/** A month and day in one year, as a date; February 29 in a common year is the 28th. */
export function dateInYear(monthDay: string, year: number): string {
  const date = `${year}-${monthDay}`;
  return monthDay === "02-29" && !isCalendarDate(date) ? `${year}-02-28` : date;
}

/** The fifteen days read in one year, first and last, around the date. */
export function conditionsWindow(monthDay: string, year: number): { start: string; end: string } {
  const mid = dateInYear(monthDay, year);
  return { start: shiftIsoDate(mid, -CONDITIONS_HALF_WINDOW), end: shiftIsoDate(mid, CONDITIONS_HALF_WINDOW) };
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
 * What falls on a wet day, by its low and high in °C: snow where the high stays below
 * freezing, rain or snow where the low is about it, rain otherwise. The typical line and the
 * forecast's both say it this way (shared/forecastDays.ts).
 */
export type Precip = "rain" | "rain or snow" | "snow";
export function whatFalls(lowC: number, highC: number): Precip {
  return highC <= 0 ? "snow" : lowC <= 1 ? "rain or snow" : "rain";
}

/**
 * How likely a wet day is, in a forecast's words: "rain unlikely" under a fifth of the days,
 * "chance of rain" to half, "rain likely" from half, "rain very likely" from four in five.
 * weather.gov's own scale says likely from 60%; here it starts at half (Ryan, 2026-12-20:
 * "rain 1 day in 2" read oddly, and half the days wet is a day to expect rain). Where the
 * middle low is about freezing, what falls may be snow, so it says "rain or snow"; where the
 * middle high is below it too, "snow".
 */
export function wetWords(c: Pick<TypicalConditions, "wetShare" | "lowC" | "highC">): string {
  const what = whatFalls(c.lowC, c.highC);
  const p = c.wetShare;
  if (p < 0.2) return `${what} unlikely`;
  if (p < 0.5) return `chance of ${what}`;
  if (p < 0.8) return `${what} likely`;
  return `${what} very likely`;
}

/** The day's line: "Usually 7–21°C, chance of rain". */
export function conditionsLine(c: TypicalConditions, unit: DisplayDistanceUnit): string {
  return `Usually ${degreeRange(c.lowC, c.highC, unit)}, ${wetWords(c)}`;
}

/**
 * What the line is drawn from, in one sentence a person would say: which years, how often it
 * was wet, and the cold end, "From 2016 to 2025, it rained about half the days around this
 * date, and one night in ten dropped below 33°F." (Ryan, 2026-12-20: "sound more human".)
 * The line says only how likely rain is (wetWords), so the tip carries how often. The years
 * are written out with "to", since a dash could break across the tip's lines; the method
 * (the middle of two weeks around the date, at the camp's height) is the help page's to say.
 */
export function conditionsTip(c: TypicalConditions, unit: DisplayDistanceUnit): string {
  return `From ${c.from} to ${c.to}, ${wetOften(c)} around this date, and one night in ten dropped below ${degrees(c.coldC, unit)}.`;
}

/** how often it was wet, in a sentence: "it rained about one day in three", "it hardly ever snowed" */
function wetOften(c: Pick<TypicalConditions, "wetShare" | "lowC" | "highC">): string {
  const p = c.wetShare;
  const [did, never] = WET_VERBS[whatFalls(c.lowC, c.highC)];
  if (p < 0.05) return never;
  if (p >= 0.95) return `${did} almost every day`;
  const [, said] = OFTEN.reduce((best, f) => (Math.abs(f[0] - p) < Math.abs(best[0] - p) ? f : best));
  return `${did} about ${said}`;
}

const WET_VERBS: Record<Precip, [string, string]> = {
  rain: ["it rained", "it hardly ever rained"],
  snow: ["it snowed", "it hardly ever snowed"],
  "rain or snow": ["rain or snow fell", "rain or snow hardly ever fell"],
};

/** the shares a person says out loud, and how; half is "half the days", never "one in two" */
const OFTEN: [number, string][] = [
  [0.1, "one day in ten"],
  [0.2, "one day in five"],
  [0.25, "one day in four"],
  [1 / 3, "one day in three"],
  [0.5, "half the days"],
  [2 / 3, "two days in three"],
  [0.75, "three days in four"],
  [0.9, "nine days in ten"],
];
