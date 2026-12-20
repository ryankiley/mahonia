import { isoDate, shiftIsoDate } from "~~/shared/calendar";
import { conditionsAsk, conditionsLine, conditionsQuery, conditionsTip, pointQuery, type TypicalConditions } from "~~/shared/conditions";
import { polarDay, sunClock, sunDay, type SunDay } from "~~/shared/daylight";
import { forecastLink } from "~~/shared/forecast";
import { alertLine, forecastReach, forecastWords, inForecastRange, type Forecast, type ForecastDay, type ForecastLook } from "~~/shared/forecastDays";
import { IconCloud, IconCloudSnow, IconCloudySun, IconRainy, IconSun, IconThermostat, IconThunder } from "~/icons/central";
import type { IconNode } from "~/utils/icon";
import { pastQuery } from "~~/shared/pastWeather";
import { cumulativeM, decodePolyline, formatLatLon, lineToTrail, pointAlong, type LatLon } from "~~/shared/polyline";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";

/**
 * What the route's line answers about a trip: where a point along it actually is, the
 * forecast where each day ends, and each day's daylight. The editor's Trip tab and the
 * share page's Trip view both read these, so they live once.
 *
 * And what it ASKS for, of our own server, once per day: what each day's date is usually
 * like where it ends, from past years' weather (shared/conditions.ts), and, for a day close
 * enough to have one, the forecast there (shared/forecastDays.ts).
 *
 * WHERE a point is gets worked out rather than looked up. A waypoint stores a DISTANCE and
 * no coordinate: the array on its own says "camp at 6.2 miles", and only the route
 * resolves it. Showing a coordinate costs nothing; storing one would put a second copy of
 * the geometry into `data` for every edit to keep in step.
 */
export function useRouteReadings(input: {
  geometry: () => string | undefined;
  /** each day's stretch, from dayRanges */
  ranges: () => readonly { fromM: number; toM: number }[];
  startDate: () => string | undefined;
  /** the trail's own length, the days' metres; the line measures short of it */
  trailM?: () => number | undefined;
  /** the height in metres where each day ends, from the profile; null where it has none */
  dayHeights?: () => readonly (number | null | undefined)[];
  /** the list's system, for the conditions' degrees and the camp's height */
  unit?: () => DisplayDistanceUnit;
}) {
  const points = computed(() => {
    const g = input.geometry();
    return g ? decodePolyline(g) : [];
  });
  // the route's spine, summed once per geometry rather than once per row per render —
  // see the note on the walkers in shared/polyline.ts
  const cum = computed(() => cumulativeM(points.value));
  const pointAt = (alongM: number) => (points.value.length ? pointAlong(points.value, alongM, cum.value) : null);
  /** where a distance in the days' metres is, put on the line first (lineToTrail) */
  const scale = computed(() => lineToTrail(cum.value.at(-1) ?? 0, input.trailM?.()));
  const dayPointAt = (trailAt: number) => pointAt(trailAt / scale.value);
  const coordOf = (alongM: number) => {
    const at = pointAt(alongM);
    return at ? formatLatLon(at) : "";
  };

  /** where each day ends on the earth, or null for a day that owns no ground */
  const dayEndPoints = computed(() => input.ranges().map((r) => (r.toM > r.fromM ? dayPointAt(r.toM) : null)));

  /**
   * Each day's Sun: sunrise to sunset at the middle of the day's stretch, on the day's date
   * (shared/daylight). Arithmetic on two things the list already holds, so nothing is
   * fetched and nothing is stored. A dateless list, or a day with no distance, gets null
   * rather than a guess. The midpoint is the honest one place to ask: a day walks a
   * stretch, and even a long one moves the Sun's answer by well under a minute end to end.
   */
  const daySky = computed<({ sun: SunDay; at: LatLon } | null)[]>(() => {
    const start = input.startDate();
    const ranges = input.ranges();
    if (!start || !points.value.length) return ranges.map(() => null);
    return ranges.map((r, i) => {
      if (!(r.toM > r.fromM)) return null;
      const at = dayPointAt((r.fromM + r.toM) / 2);
      const sun = at ? sunDay(at, shiftIsoDate(start, i)) : null;
      return at && sun ? { sun, at } : null;
    });
  });
  /** how many hours of it, for the walk that might outrun it (lightIsShort) */
  const dayDaylight = computed(() => daySky.value.map((s) => s?.sun.hours ?? null));

  // The zone a day's clocks keep, which a coordinate doesn't say: looked up in a table of
  // the world's zones (~23 KB), loaded the first time a day has a Sun to read.
  if (import.meta.client)
    watch(daySky, (sky) => {
      if (sky.some(Boolean)) void loadZones();
    }, { immediate: true });
  /**
   * Each day's sunrise and sunset on the clocks where it's walked, in the reader's own 12-
   * or 24-hour clock: { rise: "5:58 AM", set: "9:24 PM" }, or a polar day's words. Null
   * until the zones have loaded, and for a day with no Sun to read.
   */
  const daySunTimes = computed(() =>
    daySky.value.map((s) => {
      if (!s) return null;
      const zone = zoneAt(s.at);
      if (!zone) return null;
      const clock = sunClock(s.sun, zone);
      return clock ? { ...clock, text: `${clock.rise} – ${clock.set}` } : { rise: "", set: "", text: polarDay(s.sun) };
    }),
  );

  /**
   * Each day's weather, all its cell needs, on a dated list with a route:
   *
   * - `line`: "Usually 7–21°C, rain 1 day in 3", what the date is usually like there, for
   *   every day (/api/conditions), with its `tip`, the years read and the cold night. In its
   *   place, on a day close enough to have one (a week on in the US, nine days elsewhere),
   *   "5–14°C, 6 mm", the forecast there once it has come back (/api/forecast), leaving out
   *   what its glyph shows (forecastWords). Never kept past the page.
   * - `link`: on that same day, the line is the link to the whole forecast on somebody
   *   else's site (shared/forecast.ts), for the hour by hour, the wind and any warning, and
   *   has no tip. Its label is the line in full for a screen reader, with whose it is
   *   ("Forecast 5–14°C, 6 mm rain, on weather.gov"). Only on such a day (Ryan,
   *   2026-12-20): further out the page shows this week's, for dates that aren't the trip's.
   *   Until a line comes back, the link is the word "Forecast".
   * - `alert`: the warnings in force where the day ends, in a few words ("Winter Storm
   *   Warning until 4:00 PM"), from the same answer as its forecast: weather.gov's severe
   *   ones, inside the US (shared/forecastDays.ts readNwsAlerts). Null on a day with none.
   * - Once a day is over, what it had there in place of the rest (/api/past-weather,
   *   shared/pastWeather.ts), in the forecast's own figures and glyph and with no link or
   *   tip, so a list kept after the trip still says what the walk was like. It doesn't ask
   *   what the date is usually like: the archive answers from the morning after.
   * - `label`: the line in full for a screen reader, which doesn't see the glyph: "Was
   *   −3 to 4°C, snow".
   *
   * The glyph is what the forecast says the day looks like: thunder, rain, snow, or a dry
   * day's sun or cloud, read from the forecaster's own sky (Ryan, 2026-12-20: "Use central
   * icons", then yes to reading the sky). A typical line, and a forecast that doesn't say how
   * cloudy or (past the end of a weather.gov office's rain forecast) what falls, wear a
   * thermometer: past years have no one sky, and a sun or cloud the figures don't know would
   * claim one (the forecast link's glyph was turned down for that). A day with nothing to say
   * yet, or whose answers failed, is null and shows nothing rather than a guess; a forecast
   * that fails leaves the typical line.
   */
  // today on the reader's calendar, once: a page left open overnight asks on its next load
  const today = isoDate(new Date());
  const weatherAsks = computed(() => {
    const start = input.startDate();
    const heights = input.dayHeights?.() ?? [];
    return dayEndPoints.value.map((at, i) => {
      if (!start || !at) return null;
      const date = shiftIsoDate(start, i);
      const ask = conditionsAsk(at, date, heights[i]);
      if (!ask) return null;
      return {
        at,
        date,
        query: conditionsQuery(ask),
        forecastQuery: inForecastRange(date, today, forecastReach(ask)) ? pointQuery(ask) : null,
        pastQuery: date < today ? pastQuery({ ...ask, date }) : null,
      };
    });
  });
  if (import.meta.client)
    watch(
      weatherAsks,
      (asks) =>
        asks.forEach((a) => {
          if (!a) return;
          if (a.pastQuery) {
            pasts.ask(a.pastQuery);
            return;
          }
          if (a.forecastQuery) forecasts.ask(a.forecastQuery);
          conditions.ask(a.query);
        }),
      { immediate: true },
    );
  const dayWeather = computed(() => {
    const unit = input.unit?.() ?? "mi";
    return weatherAsks.value.map((a): DayWeather | null => {
      if (!a) return null;
      if (a.pastQuery) {
        const was = pasts.known.get(a.pastQuery);
        if (!was) return null;
        const told = forecastWords(was, unit);
        return { line: told.shown, label: `Was ${told.said}`, icon: glyphOf(told.look), tip: null, href: null, alert: null };
      }
      const typical = conditions.known.get(a.query);
      if (!a.forecastQuery) {
        if (!typical) return null;
        const line = conditionsLine(typical, unit);
        return { line, label: line, icon: IconThermostat, tip: conditionsTip(typical, unit), href: null, alert: null };
      }
      const forecast = forecasts.known.get(a.forecastQuery);
      const day = forecast?.days.find((d) => d.date === a.date);
      const told = day ? forecastWords(day, unit) : null;
      const usual = typical ? conditionsLine(typical, unit) : null;
      const { href, site } = forecastLink(a.at);
      return {
        line: told?.shown ?? usual ?? "Forecast",
        label: `${told ? `Forecast ${told.said}` : (usual ?? "Forecast")}, on ${site}`,
        icon: told ? glyphOf(told.look) : usual ? IconThermostat : null,
        tip: null,
        href,
        alert: forecast?.alerts ? alertLine(forecast.alerts, a.date) : null,
      };
    });
  });

  return { coordOf, dayEndPoints, dayDaylight, daySunTimes, dayWeather };
}

/** a day's glyph by its look, and a thermometer where it has none (forecastWords) */
const glyphOf = (look: ForecastLook | null) => (look ? LOOK_GLYPHS[look] : IconThermostat);

/** each look's glyph, from central icons: a bolt for thunder, which has no cloud of its own there */
const LOOK_GLYPHS: Record<ForecastLook, IconNode> = {
  thunder: IconThunder,
  rain: IconRainy,
  "rain or snow": IconCloudSnow,
  snow: IconCloudSnow,
  sunny: IconSun,
  "partly cloudy": IconCloudySun,
  cloudy: IconCloud,
};

/** A trip day's weather cell, as useRouteReadings's dayWeather says it. */
export interface DayWeather {
  line: string;
  /** the line in full, for a screen reader */
  label: string;
  /** null until a line comes back */
  icon: IconNode | null;
  /** a typical line's years and cold night; no other line has one */
  tip: string | null;
  /** the whole forecast, on a day close enough to have one */
  href: string | null;
  alert: string | null;
}

/**
 * Answers from one of our own routes, kept for the page's life and shared by every view: a
 * question is asked once, however many times the Trip tab opens, and a failure is forgotten,
 * so the next change to the days asks again. Given a line, each question waits in it for the
 * answer before it.
 */
function answerBook<T>(path: string, key: string, line?: { last: Promise<unknown> }) {
  const asked = new Set<string>();
  // an answer is replaced, never changed inside, so only the map itself is watched
  const known = shallowReactive(new Map<string, T | null>());
  const ask = (query: string) => {
    if (asked.has(query)) return;
    asked.add(query);
    const go = () =>
      $fetch<Record<string, T | null>>(`${path}?${query}`)
        .then((r) => known.set(query, r[key] ?? null))
        .catch(() => asked.delete(query));
    if (line) line.last = line.last.then(go);
    else void go();
  };
  return { known, ask };
}

// ONE AT A TIME, in day order, in one line: each question about the usual the edge hasn't
// answered is ten to Open-Meteo's archive, and each about a day that's over one more, and the
// archive refuses a burst (server/utils/conditions.ts), so a long trip's days fill in down
// the page rather than all failing together.
const archiveLine = { last: Promise.resolve() as Promise<unknown> };
const conditions = answerBook<TypicalConditions>("/api/conditions", "conditions", archiveLine);
const pasts = answerBook<ForecastDay>("/api/past-weather", "day", archiveLine);
// ALL AT ONCE: a trip asks for ten at most, each one to three calls upstream on a miss,
// well inside MET Norway's twenty a second and the route's sixty a minute, so a week's
// forecasts are back as soon as the slowest rather than one after another.
const forecasts = answerBook<Forecast>("/api/forecast", "forecast");

// One table for every view, loaded once.
const zoneOf = shallowRef<((lat: number, lon: number) => string) | null>(null);
let zonesLoading: Promise<void> | null = null;
function loadZones() {
  zonesLoading ??= import("@photostructure/tz-lookup").then((m) => {
    zoneOf.value = (m.default ?? m) as (lat: number, lon: number) => string;
  });
  return zonesLoading;
}
/** the IANA zone at a point, or null before the table has loaded */
function zoneAt(at: LatLon): string | null {
  try {
    return zoneOf.value?.(at.lat, at.lon) ?? null;
  } catch {
    return null;
  }
}
