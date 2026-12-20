import { degreeRange, WET_DAY_MM, type TypicalConditions } from "./conditions";
import { inNwsCoverage } from "./forecast";
import type { LatLon } from "./polyline";
import type { DisplayDistanceUnit } from "./trailDistance";

/**
 * THE FORECAST, IN THE APP, for a trip day close enough to have one: its low, its high and
 * what will fall, where the day ends, asked by our server from whoever forecasts that ground
 * best. Inside the United States that is the National Weather Service
 * (server/utils/nwsForecast.ts): its grid is fine enough that a camp's cell sits at about the
 * camp's own height, and it is the forecast the day's "See forecast" link opens there, so the
 * line and the page agree. Everywhere else, and whenever weather.gov doesn't answer, it is
 * MET Norway's point forecast, the data behind yr.no (server/utils/metForecast.ts).
 *
 * A forecast is worth having the week before a trip and nothing after it, so it is never
 * kept: not on the list, not past the page's life. A day within its forecast's reach of
 * today asks for one, and shows it in place of its typical conditions (shared/conditions.ts)
 * once it comes back; every other day, and any day whose forecast doesn't come, keeps its
 * typical line. The "See forecast" link (shared/forecast.ts) stays beside it for the hour by
 * hour.
 */

/** how far ahead a day asks: weather.gov's forecast runs a week, MET Norway's about nine and a half days */
const NWS_DAYS = 7;
const MET_DAYS = 9;
/** a local day the forecast covers fewer hours of than this is left out, not guessed */
const MIN_HOURS = 12;

export interface ForecastDay {
  /** the local date where it's forecast, "2027-07-14" */
  date: string;
  lowC: number;
  highC: number;
  /** what falls that day, mm */
  wetMm: number;
}

/** whose forecast: the National Weather Service's, or MET Norway's */
export type ForecastSource = "nws" | "met";

export interface Forecast {
  source: ForecastSource;
  /** when the forecast was made, ISO */
  madeAt: string;
  days: ForecastDay[];
}

/** One step of MET Norway's timeseries, as much of it as is read. */
interface MetStep {
  time?: unknown;
  data?: {
    instant?: { details?: { air_temperature?: unknown } };
    next_1_hours?: { details?: { precipitation_amount?: unknown } };
    next_6_hours?: { details?: { air_temperature_min?: unknown; air_temperature_max?: unknown; precipitation_amount?: unknown } };
  };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const HOUR_MS = 3_600_000;

/** A day being read: its lowest and highest temperature, what falls, and how many of its hours were read. */
interface DayReading {
  low: number;
  high: number;
  wet: number;
  hours: number;
}

/** The days read, in date order; a local day covered by fewer than MIN_HOURS is left out, not guessed. */
function daysOf(byDay: Map<string, DayReading>): ForecastDay[] {
  const days: ForecastDay[] = [];
  for (const [date, d] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (d.hours < MIN_HOURS || !Number.isFinite(d.low) || !Number.isFinite(d.high)) continue;
    days.push({ date, lowC: Math.round(d.low * 10) / 10, highC: Math.round(d.high * 10) / 10, wetMm: Math.round(d.wet * 10) / 10 });
  }
  return days;
}

/** the day for a date, started if it's new */
function dayIn(byDay: Map<string, DayReading>, date: string): DayReading {
  let d = byDay.get(date);
  if (!d) byDay.set(date, (d = { low: Infinity, high: -Infinity, wet: 0, hours: 0 }));
  return d;
}

/**
 * MET Norway's answer read into local days. Its steps are hourly for the first two or three
 * days and six-hourly after, so an hourly step gives its instant temperature and its next
 * hour's rain, and a six-hourly step its six hours' low, high and rain, counted on the local
 * date the six hours mostly fall in. `zone` is the IANA zone where the point is, so a day is
 * the day as it's lived there.
 */
export function readMetForecast(json: unknown, zone: string): Forecast | null {
  const props = (json as { properties?: { meta?: { updated_at?: unknown }; timeseries?: unknown } } | null)?.properties;
  const steps = Array.isArray(props?.timeseries) ? (props.timeseries as MetStep[]) : [];
  const madeAt = typeof props?.meta?.updated_at === "string" ? props.meta.updated_at : null;
  if (!madeAt || !steps.length) return null;
  const dayOf = localDate(zone);

  const byDay = new Map<string, DayReading>();
  const add = (at: number, hours: number, low: number | null, high: number | null, wet: number | null) => {
    const d = dayIn(byDay, dayOf(at));
    if (low != null) d.low = Math.min(d.low, low);
    if (high != null) d.high = Math.max(d.high, high);
    d.wet += wet ?? 0;
    d.hours += hours;
  };

  // a step's period is the time to the next; the last step's is the one before it
  let period = HOUR_MS;
  for (let i = 0; i < steps.length; i++) {
    const at = typeof steps[i]!.time === "string" ? Date.parse(steps[i]!.time as string) : NaN;
    if (Number.isNaN(at)) continue;
    const nextAt = typeof steps[i + 1]?.time === "string" ? Date.parse(steps[i + 1]!.time as string) : NaN;
    if (!Number.isNaN(nextAt)) period = nextAt - at;
    const data = steps[i]!.data;
    const instant = num(data?.instant?.details?.air_temperature);
    const six = data?.next_6_hours?.details;
    if (period === HOUR_MS) {
      add(at, 1, instant, instant, num(data?.next_1_hours?.details?.precipitation_amount));
    } else if (six) {
      // the six hours, on the date their middle falls on
      const low = num(six.air_temperature_min);
      const high = num(six.air_temperature_max);
      add(at + 3 * HOUR_MS, 6, low ?? instant, high ?? instant, num(six.precipitation_amount));
    }
  }

  return { source: "met", madeAt, days: daysOf(byDay) };
}

/** One of weather.gov's gridpoint series: values over ISO intervals, in its unit. */
interface NwsSeries {
  uom?: unknown;
  values?: { validTime?: unknown; value?: unknown }[];
}

/** an ISO 8601 interval, "2027-07-14T14:00:00+00:00/PT13H", as its start and length in ms; weather.gov writes days, hours and minutes */
function interval(text: unknown): [number, number] | null {
  if (typeof text !== "string") return null;
  const [start, length] = text.split("/");
  const at = Date.parse(start ?? "");
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(length ?? "");
  if (Number.isNaN(at) || !m) return null;
  const ms = ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 60_000;
  return ms > 0 ? [at, ms] : null;
}

/** a series' values, if it's in the unit expected; another unit is left unread, not guessed at */
function seriesIn(series: NwsSeries | undefined, uom: string) {
  return series?.uom === uom && Array.isArray(series.values) ? series.values : null;
}

/**
 * weather.gov's gridpoint data read into local days. Its highs and lows come as periods, a
 * daytime high and an overnight low, each counted on the local date its middle falls on, so
 * a night's low is the morning's it ends in. A period under six hours is a fragment at the
 * forecast's edge and is left out. What falls comes in periods of a few hours, shared out
 * over them by the hour, and those hours are what count toward MIN_HOURS. `zone` is the grid
 * cell's own, from weather.gov.
 */
export function readNwsForecast(json: unknown, zone: string): Forecast | null {
  const props = (
    json as {
      properties?: { updateTime?: unknown; maxTemperature?: NwsSeries; minTemperature?: NwsSeries; quantitativePrecipitation?: NwsSeries };
    } | null
  )?.properties;
  const madeAt = typeof props?.updateTime === "string" ? props.updateTime : null;
  const highs = seriesIn(props?.maxTemperature, "wmoUnit:degC");
  const lows = seriesIn(props?.minTemperature, "wmoUnit:degC");
  const wet = seriesIn(props?.quantitativePrecipitation, "wmoUnit:mm");
  if (!madeAt || !highs || !lows || !wet) return null;
  const dayOf = localDate(zone);
  const byDay = new Map<string, DayReading>();

  for (const [values, isHigh] of [
    [highs, true],
    [lows, false],
  ] as const) {
    for (const v of values) {
      const span = interval(v.validTime);
      const t = num(v.value);
      if (!span || t == null || span[1] < 6 * HOUR_MS) continue;
      const d = dayIn(byDay, dayOf(span[0] + span[1] / 2));
      if (isHigh) d.high = Math.max(d.high, t);
      else d.low = Math.min(d.low, t);
    }
  }
  for (const v of wet) {
    const span = interval(v.validTime);
    const mm = num(v.value);
    if (!span || mm == null) continue;
    const hours = Math.max(1, Math.round(span[1] / HOUR_MS));
    for (let h = 0; h < hours; h++) {
      // each hour on the date its middle falls on
      const d = dayIn(byDay, dayOf(span[0] + (h + 0.5) * HOUR_MS));
      d.wet += mm / hours;
      d.hours += 1;
    }
  }
  return { source: "nws", madeAt, days: daysOf(byDay) };
}

/** an instant's calendar date in a zone, "2027-07-14" (en-CA writes dates that way) */
function localDate(zone: string): (ms: number) => string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
  }
  return (ms) => fmt.format(ms);
}

/** How many days ahead the forecast for a point runs: a week where weather.gov forecasts it, nine days elsewhere. */
export function forecastReach(at: LatLon): number {
  return inNwsCoverage(at) ? NWS_DAYS : MET_DAYS;
}

/** Whether a trip day's date is close enough to ask for a forecast: today to `reach` days on. */
export function inForecastRange(date: string, today: string, plus: (iso: string, days: number) => string, reach: number): boolean {
  return date >= today && date <= plus(today, reach);
}

// ---- in words ----

/** what the day's forecast says falls: nothing under a millimetre, and rain or snow where the low is near freezing */
export type Falls = "dry" | "rain" | "rain or snow";
export function forecastFalls(d: ForecastDay): Falls {
  if (d.wetMm < WET_DAY_MM) return "dry";
  return d.lowC <= 1 ? "rain or snow" : "rain";
}

/** what falls, in the list's system: "dry" under a millimetre, else "6 mm of rain", "0.2 in of rain or snow" */
function wetAmount(d: ForecastDay, unit: DisplayDistanceUnit): string {
  const falls = forecastFalls(d);
  if (falls === "dry") return falls;
  const amount = unit === "mi" ? `${Math.max(0.1, Math.round(d.wetMm / 2.54) / 10)} in` : `${Math.round(d.wetMm)} mm`;
  return `${amount} of ${falls}`;
}

/** The day's line, in place of its typical one: "Forecast 5–14°C, 6 mm of rain". */
export function forecastLine(d: ForecastDay, unit: DisplayDistanceUnit): string {
  return `Forecast ${degreeRange(d.lowC, d.highC, unit)}, ${wetAmount(d, unit)}`;
}

const MADE_AT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Whose forecast and when it was made (on the reader's own clock), then what the date is
 * usually like, so the comparison is one look away: "Made by the National Weather Service,
 * Dec 19, 11:56 PM. Usually 21–33°F." Short, like the day's other tips; the day's heading
 * already says the date, and the line where.
 */
export function forecastTip(
  forecast: Pick<Forecast, "source" | "madeAt">,
  unit: DisplayDistanceUnit,
  typical: TypicalConditions | null,
): string {
  const whose = forecast.source === "nws" ? "the National Weather Service" : "MET Norway";
  const made = MADE_AT.format(new Date(forecast.madeAt));
  return `Made by ${whose}, ${made}.${typical ? ` Usually ${degreeRange(typical.lowC, typical.highC, unit)}.` : ""}`;
}
