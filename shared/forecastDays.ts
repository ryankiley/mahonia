import { degreeRange, WET_DAY_MM, type TypicalConditions, conditionsLine } from "./conditions";
import type { DisplayDistanceUnit } from "./trailDistance";

/**
 * THE FORECAST, IN THE APP, for a trip day close enough to have one: its low, its high and
 * what will fall, where the day ends, from MET Norway's point forecast (the data behind
 * yr.no), asked by our server (server/utils/metForecast.ts).
 *
 * A forecast is worth having the week before a trip and nothing after it, so it is never
 * kept: not on the list, not past the page's life. A day within FORECAST_DAYS of today asks
 * for one, and shows it in place of its typical conditions (shared/conditions.ts) once it
 * comes back; every other day, and any day whose forecast doesn't come, keeps its typical
 * line. The "See forecast" link (shared/forecast.ts) stays beside it for the hour by hour.
 */

/** how far ahead a day asks: the forecast runs about nine and a half days */
export const FORECAST_DAYS = 9;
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

export interface Forecast {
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

  const byDay = new Map<string, { low: number; high: number; wet: number; hours: number }>();
  const add = (at: number, hours: number, low: number | null, high: number | null, wet: number | null) => {
    const date = dayOf(at);
    const d = byDay.get(date) ?? { low: Infinity, high: -Infinity, wet: 0, hours: 0 };
    if (low != null) d.low = Math.min(d.low, low);
    if (high != null) d.high = Math.max(d.high, high);
    d.wet += wet ?? 0;
    d.hours += hours;
    byDay.set(date, d);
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

  const days: ForecastDay[] = [];
  for (const [date, d] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (d.hours < MIN_HOURS || !Number.isFinite(d.low) || !Number.isFinite(d.high)) continue;
    days.push({ date, lowC: Math.round(d.low * 10) / 10, highC: Math.round(d.high * 10) / 10, wetMm: Math.round(d.wet * 10) / 10 });
  }
  return { madeAt, days };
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

/** Whether a trip day's date is close enough to ask for a forecast: today to FORECAST_DAYS on. */
export function inForecastRange(date: string, today: string, plus: (iso: string, days: number) => string): boolean {
  return date >= today && date <= plus(today, FORECAST_DAYS);
}

// ---- in words ----

/** what falls, in the list's system: "dry" under a millimetre, else "6 mm of rain", "0.2 in of rain or snow" */
function wetAmount(d: ForecastDay, unit: DisplayDistanceUnit): string {
  if (d.wetMm < WET_DAY_MM) return "dry";
  const what = d.lowC <= 1 ? "rain or snow" : "rain";
  const amount = unit === "mi" ? `${Math.max(0.1, Math.round(d.wetMm / 2.54) / 10)} in` : `${Math.round(d.wetMm)} mm`;
  return `${amount} of ${what}`;
}

/** The day's line, in place of its typical one: "Forecast 5–14°C, 6 mm of rain". */
export function forecastLine(d: ForecastDay, unit: DisplayDistanceUnit): string {
  return `Forecast ${degreeRange(d.lowC, d.highC, unit)}, ${wetAmount(d, unit)}`;
}

const MADE_AT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const DATE_WORDS = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/**
 * Whose forecast, for which date, where, and when it was made (on the reader's own clock),
 * then what the date is usually like, so the comparison is one look away.
 */
export function forecastTip(
  d: ForecastDay,
  madeAt: string,
  unit: DisplayDistanceUnit,
  height: string | null,
  typical: TypicalConditions | null,
): string {
  const date = DATE_WORDS.format(new Date(`${d.date}T00:00:00Z`));
  const made = MADE_AT.format(new Date(madeAt));
  const usually = typical ? ` ${conditionsLine(typical, unit)} on this date.` : "";
  return `MET Norway’s forecast for ${date} where the day ends${height ? `, at ${height}` : ""}, made ${made}.${usually}`;
}
