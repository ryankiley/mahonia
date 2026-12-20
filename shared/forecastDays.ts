import { shiftIsoDate } from "./calendar";
import { degreeRange, whatFalls, WET_DAY_MM, type Precip } from "./conditions";
import { formatClock } from "./daylight";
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
 * typical line. On a day close enough to have one, the line is the link to the forecaster's
 * own page (shared/forecast.ts), for the hour by hour, the wind and any warning.
 *
 * Inside the United States the answer also carries the warnings in force there
 * (readNwsAlerts): weather.gov's severe and extreme ones, the winter storms, floods, high
 * winds and fires a day should be changed for (Ryan, 2026-12-20: "can we pull in significant
 * weather events?"), each named on the trip days it touches. Elsewhere there is no one source
 * as good, so a day says nothing rather than half of it.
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
  /**
   * what falls that day, mm; null on a day past the end of what its forecaster says falls
   * (some weather.gov offices forecast it three days out and their temperatures seven), so
   * the day says its temperatures and claims neither rain nor a dry day
   */
  wetMm: number | null;
  /** how much of the sky is cloud between 8 AM and 6 PM there, on average, percent; absent where the forecast doesn't say */
  cloudPct?: number;
  /** thunder is forecast some hour of the day; absent when it isn't */
  thunder?: true;
}

export interface Forecast {
  /** whose forecast: the National Weather Service's, or MET Norway's */
  source: "nws" | "met";
  /** when the forecast was made, ISO */
  madeAt: string;
  days: ForecastDay[];
  /** the warnings in force there, weather.gov's only; absent where there are none or none were read */
  alerts?: ForecastAlert[];
}

/** A warning in force where a day ends, on the local dates it touches. */
export interface ForecastAlert {
  /** weather.gov's name for it, "Winter Storm Warning" */
  event: string;
  /** the first and last local dates it's in force on, "2026-12-21" */
  from: string;
  to: string;
  /** when it ends, ms, where that's partway through its last date; null when it runs to that date's end or its end isn't known */
  until: number | null;
  /** the IANA zone its dates and end are on */
  zone: string;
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

/**
 * A day being read: its lowest and highest temperature, what falls and how many of its hours
 * that covers (wetHours), how many hours its sky covers (all day, weather.gov's only: what tells a day
 * past the end of its rain forecast from a fragment), its daytime's cloud and its thunder.
 */
interface DayReading {
  low: number;
  high: number;
  wet: number;
  wetHours: number;
  skyHours: number;
  cloud: number;
  cloudHours: number;
  thunder: boolean;
}

/**
 * The days read, in date order. A local day covered by fewer than MIN_HOURS is left out, not
 * guessed; one whose sky is covered but what falls isn't (past the end of a weather.gov
 * office's rain forecast) keeps its temperatures with what falls unknown.
 */
function daysOf(byDay: Map<string, DayReading>): ForecastDay[] {
  const days: ForecastDay[] = [];
  for (const [date, d] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    if (Math.max(d.wetHours, d.skyHours) < MIN_HOURS || !Number.isFinite(d.low) || !Number.isFinite(d.high)) continue;
    days.push({
      date,
      lowC: Math.round(d.low * 10) / 10,
      highC: Math.round(d.high * 10) / 10,
      wetMm: d.wetHours >= MIN_HOURS ? Math.round(d.wet * 10) / 10 : null,
      ...(d.cloudHours >= MIN_SKY_HOURS ? { cloudPct: Math.round(d.cloud / d.cloudHours) } : {}),
      ...(d.thunder ? { thunder: true as const } : {}),
    });
  }
  return days;
}

/** the day for a date, started if it's new */
function dayIn(byDay: Map<string, DayReading>, date: string): DayReading {
  let d = byDay.get(date);
  if (!d) byDay.set(date, (d = { low: Infinity, high: -Infinity, wet: 0, wetHours: 0, skyHours: 0, cloud: 0, cloudHours: 0, thunder: false }));
  return d;
}

/**
 * The hours of a span, each on the local date and hour its middle falls on, with how many
 * there are: how a reading that holds over a few hours (a step's cloud, a period's rain or
 * thunderstorms) lands on the days.
 */
function eachHour(clock: (ms: number) => LocalHour, start: number, ms: number, visit: (at: LocalHour, hours: number) => void) {
  const hours = Math.max(1, Math.round(ms / HOUR_MS));
  for (let h = 0; h < hours; h++) visit(clock(start + (h + 0.5) * HOUR_MS), hours);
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
    d.wetHours += hours;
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
    eachHour(clock, span[0], span[1], ({ date }, hours) => {
      const d = dayIn(byDay, date);
      d.wet += mm / hours;
      d.wetHours += 1;
    });
  }
  // the sky and the thunder say more of a day than its figures, but a forecast without them is
  // still one. The sky runs the whole week where what falls may stop after three days (as at
  // Gray and Caribou in Maine and Marquette in Michigan, 2026-12-20), so its hours are what
  // keep a day past that end, with its temperatures and what falls unknown.
  for (const v of seriesIn(props?.skyCover, "wmoUnit:percent") ?? []) {
    const span = interval(v.validTime);
    const pct = num(v.value);
    if (!span || pct == null) continue;
    addCloud(byDay, clock, span[0], span[1], pct);
    eachHour(clock, span[0], span[1], ({ date }) => (dayIn(byDay, date).skyHours += 1));
  }
  for (const v of Array.isArray(props?.weather?.values) ? props.weather.values : []) {
    const span = interval(v.validTime);
    if (span && Array.isArray(v.value) && (v.value as NwsWeather[]).some(isThunder)) addThunder(byDay, clock, span[0], span[1]);
  }
  return { source: "nws", madeAt, days: daysOf(byDay) };
}

/**
 * Open-Meteo's archive of what the weather was, hour by hour, read into local days the way a
 * forecast is, for a trip day that's over (shared/pastWeather.ts): the day's lowest and
 * highest hour, what fell, and its daytime's cloud. Asked with `timezone=auto`, the archive
 * writes each hour on the place's own clock, "2026-12-19T08:00", so its date and hour are
 * read straight off it. No thunder: the archive doesn't say.
 */
export function readArchiveDays(json: unknown): ForecastDay[] {
  const hourly = (json as { hourly?: Record<string, unknown> } | null)?.hourly;
  const col = (k: string) => (Array.isArray(hourly?.[k]) ? (hourly[k] as unknown[]) : []);
  const [temps, wet, cover] = [col("temperature_2m"), col("precipitation"), col("cloud_cover")];
  const byDay = new Map<string, DayReading>();
  col("time").forEach((time, i) => {
    if (typeof time !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:/.test(time)) return;
    const d = dayIn(byDay, time.slice(0, 10));
    const t = num(temps[i]);
    if (t != null) {
      d.low = Math.min(d.low, t);
      d.high = Math.max(d.high, t);
    }
    const mm = num(wet[i]);
    if (mm != null) {
      d.wet += mm;
      d.wetHours += 1;
    }
    const hour = Number(time.slice(11, 13));
    const pct = num(cover[i]);
    if (pct != null && hour >= DAYTIME_FROM && hour < DAYTIME_TO) {
      d.cloud += pct;
      d.cloudHours += 1;
    }
  });
  return daysOf(byDay);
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

/** the alerts worth a trip day's room: weather.gov's two highest severities, of weather or fire, actually issued */
const ALERT_SEVERITIES = new Set(["Severe", "Extreme"]);
const ALERT_CATEGORIES = new Set(["Met", "Fire"]);

/** One of weather.gov's active alerts, as much of it as is read. */
interface NwsAlert {
  status?: unknown;
  messageType?: unknown;
  category?: unknown;
  severity?: unknown;
  event?: unknown;
  onset?: unknown;
  effective?: unknown;
  ends?: unknown;
  expires?: unknown;
}

/**
 * weather.gov's alerts in force at a point (/alerts/active?point=) read into the local dates
 * each touches. Only the severe and extreme ones of weather or fire that were actually issued:
 * an advisory or a special statement is most days somewhere, and a day that always says
 * something says nothing (a Winter Weather Advisory is left out, a Winter Storm Warning kept;
 * an AMBER alert, relayed by the same feed, is no category of ours). An alert runs from its
 * onset to its end; with no end given it is shown to when its message expires, without an
 * "until", since the hazard may outlast it. Two alerts of one name (the same warning for two
 * zones the point sits on) are one, over both spans. `zone` is the grid cell's own.
 */
export function readNwsAlerts(json: unknown, zone: string): ForecastAlert[] {
  const features = (json as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const spans = new Map<string, { start: number; end: number; known: boolean }>();
  for (const f of features as { properties?: NwsAlert }[]) {
    const p = f?.properties;
    if (!p || p.status !== "Actual" || p.messageType === "Cancel" || typeof p.event !== "string") continue;
    if (!ALERT_SEVERITIES.has(p.severity as string) || !ALERT_CATEGORIES.has(p.category as string)) continue;
    const time = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);
    const start = Number.isNaN(time(p.onset)) ? time(p.effective) : time(p.onset);
    const known = !Number.isNaN(time(p.ends));
    const end = known ? time(p.ends) : time(p.expires);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) continue;
    const had = spans.get(p.event);
    spans.set(p.event, had ? { start: Math.min(had.start, start), end: Math.max(had.end, end), known: had.known && known } : { start, end, known });
  }
  const clock = localClock(zone);
  return [...spans]
    .map(([event, { start, end, known }]) => {
      const last = clock(end - 1).date;
      // an end on the stroke of midnight runs to the end of the date before it
      const partway = clock(end).date === last;
      return { event, from: clock(start).date, to: last, until: known && partway ? end : null, zone };
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.event.localeCompare(b.event));
}

/**
 * The warnings on a trip day, in a few words: "Winter Storm Warning", and on the day it ends
 * "Winter Storm Warning until 4:00 PM", on the place's clocks read the reader's way (as the
 * day's sunrise is); two at once, both, with a comma. Null on a day with none.
 */
export function alertLine(alerts: readonly ForecastAlert[], date: string, locale?: string): string | null {
  const on = alerts.filter((a) => a.from <= date && date <= a.to);
  if (!on.length) return null;
  return on.map((a) => (a.until != null && a.to === date ? `${a.event} until ${formatClock(a.until, a.zone, locale)}` : a.event)).join(", ");
}

/** How many days ahead the forecast for a point runs: a week where weather.gov forecasts it, nine days elsewhere. */
export function forecastReach(at: LatLon): number {
  return inNwsCoverage(at) ? NWS_DAYS : MET_DAYS;
}

/** Whether a trip day's date is close enough to ask for a forecast: today to `reach` days on. */
export function inForecastRange(date: string, today: string, reach: number): boolean {
  return date >= today && date <= shiftIsoDate(today, reach);
}

// ---- in words ----

/**
 * what the day's forecast says falls: nothing under a millimetre, else what its low and high
 * make it, as the typical line says it (whatFalls); null on a day it doesn't yet say
 */
export type Falls = "dry" | Precip;
export function forecastFalls(d: ForecastDay): Falls | null {
  if (d.wetMm == null) return null;
  return d.wetMm < WET_DAY_MM ? "dry" : whatFalls(d.lowC, d.highC);
}

/**
 * What the day looks like, for its glyph: thunder first, wherever it's forecast, since it's
 * what sends a walker off a ridge; then what falls; then a dry day's sky, sunny, partly
 * cloudy or cloudy by how much of its daytime is cloud, in weather.gov's own bands. Null on a
 * day whose forecast doesn't yet say what falls, or doesn't say how cloudy a dry day is: a sun
 * or a cloud would claim what it doesn't know, so its glyph is a thermometer.
 */
export type ForecastLook = Precip | "thunder" | "sunny" | "partly cloudy" | "cloudy";
const skyOf = (cloudPct: number | undefined): ForecastLook | null =>
  cloudPct == null ? null : cloudPct < SUNNY_BELOW ? "sunny" : cloudPct < PARTLY_BELOW ? "partly cloudy" : "cloudy";

/** how much rain, in the list's system: "6 mm", "0.2 in" */
function rainAmount(wetMm: number, unit: DisplayDistanceUnit): string {
  return unit === "mi" ? `${Math.max(0.1, Math.round(wetMm / 2.54) / 10)} in` : `${Math.round(wetMm)} mm`;
}

/**
 * A forecast day in words, or a day that's over (readArchiveDays), with its glyph's look, all
 * read from one reading of what falls.
 *
 * `said` is the whole of it, for a screen reader, which doesn't see the glyph, put after
 * "Forecast" or "Was": "5–14°C, 6 mm rain", "6–15°F, snow", and "8–20°F" on a day it doesn't
 * yet say what falls. Snow and rain or snow have no amount, since a forecast's millimetres are
 * of water and would read as the snow's depth.
 *
 * `shown` is what the glyph doesn't already say (Ryan, 2026-12-20: "If we show an icon for
 * the forecast, I don't think we need to also say what it is"): "5–14°C, 6 mm" beside the
 * rain, "6–15°F" beside snow, a sun or a bolt, and "dry" only beside a thermometer, which
 * shows no sky. Not "Forecast" either (Ryan, the same day: "do we need the word
 * "forecast"?"): a typical line says "Usually", and this one is underlined as the link to the
 * forecast, so bare figures can only be it.
 */
export function forecastWords(d: ForecastDay, unit: DisplayDistanceUnit): { look: ForecastLook | null; shown: string; said: string } {
  const range = degreeRange(d.lowC, d.highC, unit);
  const falls = forecastFalls(d);
  const look = d.thunder ? "thunder" : falls !== "dry" ? falls : skyOf(d.cloudPct);
  const rain = falls === "rain" ? rainAmount(d.wetMm!, unit) : null;
  const said = rain ? `${rain} rain` : falls;
  const shown = rain ?? (look ? null : falls);
  return {
    look,
    shown: shown ? `${range}, ${shown}` : range,
    said: said ? `${range}, ${said}` : range,
  };
}
