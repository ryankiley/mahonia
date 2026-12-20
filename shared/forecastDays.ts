import { degreeRange, WET_DAY_MM, type TypicalConditions } from "./conditions";
import { inNwsCoverage } from "./forecast";
import type { LatLon } from "./polyline";
import type { DisplayDistanceUnit } from "./trailDistance";

/**
 * THE FORECAST, IN THE APP, for a trip day close enough to have one: its low, its high, what
 * will fall, how cloudy its daytime is and whether thunder is forecast, where the day ends,
 * asked by our server from whoever forecasts that ground
 * best. Inside the United States that is the National Weather Service
 * (server/utils/nwsForecast.ts): its grid is fine enough that a camp's cell sits at about the
 * camp's own height, and it is the forecast the day's weather.gov link opens there, so the
 * line and the page agree. Everywhere else, and whenever weather.gov doesn't answer, it is
 * MET Norway's point forecast, the data behind yr.no (server/utils/metForecast.ts).
 *
 * A forecast is worth having the week before a trip and nothing after it, so it is never
 * kept: not on the list, not past the page's life. A day within its forecast's reach of
 * today asks for one, and shows it in place of its typical conditions (shared/conditions.ts)
 * once it comes back; every other day, and any day whose forecast doesn't come, keeps its
 * typical line. The link to the forecaster's site (shared/forecast.ts) stays beside a day close enough
 * to have a forecast, for the hour by hour, the wind and any warning.
 */

/** how far ahead a day asks: weather.gov's forecast runs a week, MET Norway's about nine and a half days */
const NWS_DAYS = 7;
const MET_DAYS = 9;
/** a local day the forecast covers fewer hours of than this is left out, not guessed */
const MIN_HOURS = 12;
/** the hours a day's sky is read over, local, from 8 AM to 6 PM: the hours walked */
const DAYTIME_FROM = 8;
const DAYTIME_TO = 18;
/** a day whose daytime the forecast covers fewer hours of has no sky, not a guessed one */
const MIN_SKY_HOURS = 5;
/** weather.gov's own words for its sky cover: sunny or mostly sunny to three eighths, partly sunny to five */
const SUNNY_BELOW = 37.5;
const PARTLY_BELOW = 62.5;
/** weather.gov's coverages for a thunderstorm that's more likely not to happen (a slight chance, isolated) */
const FAINT_COVERAGE = new Set(["slight_chance", "isolated", "few"]);

export interface ForecastDay {
  /** the local date where it's forecast, "2027-07-14" */
  date: string;
  lowC: number;
  highC: number;
  /** what falls that day, mm */
  wetMm: number;
  /** how much of the sky is cloud between 8 AM and 6 PM there, on average, percent; absent where the forecast doesn't say */
  cloudPct?: number;
  /** thunder is forecast some hour of the day; absent when it isn't */
  thunder?: true;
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
    instant?: { details?: { air_temperature?: unknown; cloud_area_fraction?: unknown } };
    next_1_hours?: { summary?: { symbol_code?: unknown }; details?: { precipitation_amount?: unknown } };
    next_6_hours?: {
      summary?: { symbol_code?: unknown };
      details?: { air_temperature_min?: unknown; air_temperature_max?: unknown; precipitation_amount?: unknown };
    };
  };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const HOUR_MS = 3_600_000;

/** A day being read: its lowest and highest temperature, what falls, how many of its hours were read, its daytime's cloud and its thunder. */
interface DayReading {
  low: number;
  high: number;
  wet: number;
  hours: number;
  cloud: number;
  cloudHours: number;
  thunder: boolean;
}

/** The days read, in date order; a local day covered by fewer than MIN_HOURS is left out, not guessed. */
function daysOf(byDay: Map<string, DayReading>): ForecastDay[] {
  const days: ForecastDay[] = [];
  for (const [date, d] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (d.hours < MIN_HOURS || !Number.isFinite(d.low) || !Number.isFinite(d.high)) continue;
    days.push({
      date,
      lowC: Math.round(d.low * 10) / 10,
      highC: Math.round(d.high * 10) / 10,
      wetMm: Math.round(d.wet * 10) / 10,
      ...(d.cloudHours >= MIN_SKY_HOURS ? { cloudPct: Math.round(d.cloud / d.cloudHours) } : {}),
      ...(d.thunder ? { thunder: true as const } : {}),
    });
  }
  return days;
}

/** the day for a date, started if it's new */
function dayIn(byDay: Map<string, DayReading>, date: string): DayReading {
  let d = byDay.get(date);
  if (!d) byDay.set(date, (d = { low: Infinity, high: -Infinity, wet: 0, hours: 0, cloud: 0, cloudHours: 0, thunder: false }));
  return d;
}

/**
 * The hours of a span, each on the local date and hour its middle falls on: how a reading
 * that holds over a few hours (a step's cloud, a period's thunderstorms) lands on the days.
 */
function eachHour(clock: (ms: number) => LocalHour, start: number, ms: number, visit: (at: LocalHour) => void) {
  const hours = Math.max(1, Math.round(ms / HOUR_MS));
  for (let h = 0; h < hours; h++) visit(clock(start + (h + 0.5) * HOUR_MS));
}

/** a cloud cover held over a span, counted toward each daytime hour it covers */
function addCloud(byDay: Map<string, DayReading>, clock: (ms: number) => LocalHour, start: number, ms: number, pct: number) {
  eachHour(clock, start, ms, ({ date, hour }) => {
    if (hour < DAYTIME_FROM || hour >= DAYTIME_TO) return;
    const d = dayIn(byDay, date);
    d.cloud += pct;
    d.cloudHours += 1;
  });
}

/** thunder forecast over a span, marked on each date it touches */
function addThunder(byDay: Map<string, DayReading>, clock: (ms: number) => LocalHour, start: number, ms: number) {
  eachHour(clock, start, ms, ({ date }) => (dayIn(byDay, date).thunder = true));
}

/**
 * MET Norway's answer read into local days. Its steps are hourly for the first two or three
 * days and six-hourly after, so an hourly step gives its instant temperature and its next
 * hour's rain, and a six-hourly step its six hours' low, high and rain, counted on the local
 * date the six hours mostly fall in. A step's cloud cover holds until the next step, and a
 * symbol with thunder in it ("rainshowersandthunder") marks the hours it's for. `zone` is the
 * IANA zone where the point is, so a day is the day as it's lived there.
 */
export function readMetForecast(json: unknown, zone: string): Forecast | null {
  const props = (json as { properties?: { meta?: { updated_at?: unknown }; timeseries?: unknown } } | null)?.properties;
  const steps = Array.isArray(props?.timeseries) ? (props.timeseries as MetStep[]) : [];
  const madeAt = typeof props?.meta?.updated_at === "string" ? props.meta.updated_at : null;
  if (!madeAt || !steps.length) return null;
  const clock = localClock(zone);
  const dayOf = (ms: number) => clock(ms).date;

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
    // the cloud at the step, held until the next; thunder in the symbol of the hour or six hours it starts
    const cloud = num(data?.instant?.details?.cloud_area_fraction);
    if (cloud != null) addCloud(byDay, clock, at, period, cloud);
    const symbol = (period === HOUR_MS ? data?.next_1_hours : data?.next_6_hours)?.summary?.symbol_code;
    if (typeof symbol === "string" && symbol.includes("thunder")) addThunder(byDay, clock, at, period === HOUR_MS ? HOUR_MS : 6 * HOUR_MS);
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

/** what weather.gov's `weather` series says of a span: a list of what may happen, each with how likely or widespread */
interface NwsWeather {
  coverage?: unknown;
  weather?: unknown;
}

/** a thunderstorm at least as likely to happen as not: a chance, likely, scattered and up, never a slight chance */
const isThunder = (w: NwsWeather | null | undefined) => w?.weather === "thunderstorms" && typeof w.coverage === "string" && !FAINT_COVERAGE.has(w.coverage);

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
 * over them by the hour, and those hours are what count toward MIN_HOURS. Its sky cover comes
 * by the hour or few hours, and thunderstorms in its weather series by the period, with how
 * likely they are. `zone` is the grid cell's own, from weather.gov.
 */
export function readNwsForecast(json: unknown, zone: string): Forecast | null {
  const props = (
    json as {
      properties?: {
        updateTime?: unknown;
        maxTemperature?: NwsSeries;
        minTemperature?: NwsSeries;
        quantitativePrecipitation?: NwsSeries;
        skyCover?: NwsSeries;
        weather?: NwsSeries;
      };
    } | null
  )?.properties;
  const madeAt = typeof props?.updateTime === "string" ? props.updateTime : null;
  const highs = seriesIn(props?.maxTemperature, "wmoUnit:degC");
  const lows = seriesIn(props?.minTemperature, "wmoUnit:degC");
  const wet = seriesIn(props?.quantitativePrecipitation, "wmoUnit:mm");
  if (!madeAt || !highs || !lows || !wet) return null;
  const clock = localClock(zone);
  const dayOf = (ms: number) => clock(ms).date;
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
  // the sky and the thunder say more of a day than its figures, but a forecast without them is still one
  for (const v of seriesIn(props?.skyCover, "wmoUnit:percent") ?? []) {
    const span = interval(v.validTime);
    const pct = num(v.value);
    if (span && pct != null) addCloud(byDay, clock, span[0], span[1], pct);
  }
  for (const v of Array.isArray(props?.weather?.values) ? props.weather.values : []) {
    const span = interval(v.validTime);
    if (span && Array.isArray(v.value) && (v.value as NwsWeather[]).some(isThunder)) addThunder(byDay, clock, span[0], span[1]);
  }
  return { source: "nws", madeAt, days: daysOf(byDay) };
}

/** an instant on a zone's clocks: its date, "2027-07-14", and its hour, 0 to 23 */
interface LocalHour {
  date: string;
  hour: number;
}
function localClock(zone: string): (ms: number) => LocalHour {
  const parts = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" } as const;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", { ...parts, timeZone: zone });
  } catch {
    fmt = new Intl.DateTimeFormat("en-CA", { ...parts, timeZone: "UTC" });
  }
  return (ms) => {
    const p: Record<string, string> = {};
    for (const { type, value } of fmt.formatToParts(ms)) p[type] = value;
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
  };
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

/** what the day's forecast says falls: nothing under a millimetre, snow when it stays below freezing, rain or snow when the low is near it */
export type Falls = "dry" | "rain" | "rain or snow" | "snow";
export function forecastFalls(d: ForecastDay): Falls {
  if (d.wetMm < WET_DAY_MM) return "dry";
  if (d.highC <= 0) return "snow";
  return d.lowC <= 1 ? "rain or snow" : "rain";
}

/**
 * What the day looks like, for its glyph: thunder first, wherever it's forecast, since it's
 * what sends a walker off a ridge; then what falls; then a dry day's sky, sunny, partly
 * cloudy or cloudy by how much of its daytime is cloud, in weather.gov's own bands. Null for a
 * dry day whose forecast doesn't say how cloudy, so its glyph claims no sky.
 */
export type ForecastLook = Exclude<Falls, "dry"> | "thunder" | "sunny" | "partly cloudy" | "cloudy";
export function forecastLook(d: ForecastDay): ForecastLook | null {
  if (d.thunder) return "thunder";
  const falls = forecastFalls(d);
  if (falls !== "dry") return falls;
  if (d.cloudPct == null) return null;
  return d.cloudPct < SUNNY_BELOW ? "sunny" : d.cloudPct < PARTLY_BELOW ? "partly cloudy" : "cloudy";
}

/** how much rain, in the list's system: "6 mm", "0.2 in" */
function rainAmount(d: ForecastDay, unit: DisplayDistanceUnit): string {
  return unit === "mi" ? `${Math.max(0.1, Math.round(d.wetMm / 2.54) / 10)} in` : `${Math.round(d.wetMm)} mm`;
}

/**
 * The day's whole forecast in words, for a screen reader, which doesn't see the glyph:
 * "Forecast 5–14°C, 6 mm rain", "Forecast 6–15°F, snow". Snow and rain or snow have no
 * amount, since a forecast's millimetres are of water and would read as the snow's depth.
 */
export function forecastLine(d: ForecastDay, unit: DisplayDistanceUnit): string {
  const falls = forecastFalls(d);
  return `Forecast ${degreeRange(d.lowC, d.highC, unit)}, ${falls === "rain" ? `${rainAmount(d, unit)} rain` : falls}`;
}

/**
 * The line as it's shown, beside a glyph that already says what the day looks like (Ryan,
 * 2026-12-20: "If we show an icon for the forecast, I don't think we need to also say what
 * it is"): "Forecast 5–14°C, 6 mm" beside the rain, "Forecast 6–15°F" beside snow, a sun or
 * a bolt. "dry" is said only beside a thermometer, which shows no sky.
 */
export function forecastShownLine(d: ForecastDay, unit: DisplayDistanceUnit): string {
  const range = `Forecast ${degreeRange(d.lowC, d.highC, unit)}`;
  const falls = forecastFalls(d);
  if (falls === "rain") return `${range}, ${rainAmount(d, unit)}`;
  return forecastLook(d) ? range : `${range}, ${falls}`;
}

/**
 * Whose forecast, then what the date is usually like, so the comparison is one look away:
 * "NWS forecast. Usually 21–33°F." (Ryan, 2026-12-20: "Language is still too wordy".) When
 * it was made is left out: it's never more than a few hours old.
 */
export function forecastTip(forecast: Pick<Forecast, "source">, unit: DisplayDistanceUnit, typical: TypicalConditions | null): string {
  const whose = forecast.source === "nws" ? "NWS" : "MET Norway";
  return `${whose} forecast.${typical ? ` Usually ${degreeRange(typical.lowC, typical.highC, unit)}.` : ""}`;
}
