import { isoDate, shiftIsoDate } from "~~/shared/calendar";
import { conditionsAsk, conditionsLine, conditionsQuery, conditionsTip, pointQuery, type TypicalConditions } from "~~/shared/conditions";
import { polarDay, sunClock, sunDay, type SunDay } from "~~/shared/daylight";
import { forecastLink } from "~~/shared/forecast";
import { alertLine, forecastLine, forecastLook, forecastReach, forecastShownLine, inForecastRange, type Forecast, type ForecastLook } from "~~/shared/forecastDays";
import { IconCloud, IconCloudSnow, IconCloudySun, IconRainy, IconSun, IconThermostat, IconThunder } from "~/icons/central";
import type { IconNode } from "~/utils/icon";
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
   * What each day's weather is, as its line, its words for a screen reader (`said`), its tip
   * (a typical line's only) and its glyph, on a dated list with a route:
   *
   * - "Usually 7–21°C, rain 1 day in 3", what the date is usually like there, for every day
   *   (/api/conditions).
   * - "5–14°C, 6 mm" in its place for a day close enough to have one (a week on in the US,
   *   nine days elsewhere), once the forecast there has come back (/api/forecast), leaving
   *   out what its glyph shows; `said` keeps it all ("Forecast 5–14°C, 6 mm rain"). Never
   *   kept past the page.
   *
   * The glyph is what the forecast says the day looks like (forecastLook): thunder, rain,
   * snow, or a dry day's sun or cloud, read from the forecaster's own sky (Ryan, 2026-12-20:
   * "Use central icons", then yes to reading the sky). A typical line, and a forecast that
   * doesn't say how cloudy or (past the end of a weather.gov office's rain forecast) what
   * falls, wear a thermometer: past years have no one sky, and a sun or cloud
   * the figures don't know would claim one (the forecast link's glyph was turned down for
   * that). A day still waiting, or whose answers failed, has null and shows nothing rather
   * than a guess; a forecast that fails leaves the typical line.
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
        ask,
        date,
        query: conditionsQuery(ask),
        forecastQuery: inForecastRange(date, today, shiftIsoDate, forecastReach(ask)) ? pointQuery(ask) : null,
      };
    });
  });
  if (import.meta.client)
    watch(
      weatherAsks,
      (asks) =>
        asks.forEach((a) => {
          if (!a) return;
          if (a.forecastQuery) askForecast(a.forecastQuery);
          askConditions(a.query);
        }),
      { immediate: true },
    );
  /**
   * A link to the forecast where each day ends (the camp, or the finish on the last day), on
   * somebody else's site (shared/forecast.ts), for the hour by hour, the wind and any warning,
   * which the day's line doesn't carry. Only on a day close enough to have a forecast (Ryan,
   * 2026-12-20): further out the page shows this week's, for dates that aren't the trip's.
   */
  const dayForecasts = computed(() => dayEndPoints.value.map((at, i) => (at && weatherAsks.value[i]?.forecastQuery ? forecastLink(at) : null)));

  const dayConditions = computed(() => {
    const unit = input.unit?.() ?? "mi";
    return weatherAsks.value.map((a) => {
      if (!a) return null;
      const typical = conditionsKnown.get(a.query) ?? null;
      const forecast = a.forecastQuery ? forecastKnown.get(a.forecastQuery) : null;
      const day = forecast?.days.find((d) => d.date === a.date);
      if (forecast && day) {
        const look = forecastLook(day);
        return {
          line: forecastShownLine(day, unit),
          said: forecastLine(day, unit),
          // no tip: the line is the link to the forecast, which says whose it is
          tip: null,
          icon: look ? LOOK_GLYPHS[look] : IconThermostat,
        };
      }
      if (!typical) return null;
      const line = conditionsLine(typical, unit);
      return { line, said: line, tip: conditionsTip(typical, unit), icon: IconThermostat };
    });
  });

  /**
   * The warnings in force where each day ends, in a few words ("Winter Storm Warning until
   * 4:00 PM"), from the same answer as its forecast: weather.gov's severe ones, inside the US
   * (shared/forecastDays.ts readNwsAlerts). Null on a day with none, and on every day the
   * forecast hasn't reached or that's outside the US.
   */
  const dayAlerts = computed(() =>
    weatherAsks.value.map((a) => {
      const alerts = a?.forecastQuery ? forecastKnown.get(a.forecastQuery)?.alerts : undefined;
      return alerts ? alertLine(alerts, a!.date) : null;
    }),
  );

  return { coordOf, dayEndPoints, dayForecasts, dayDaylight, daySunTimes, dayConditions, dayAlerts };
}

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

// Every view's answers, kept for the page's life: a question is asked once, however many
// times the Trip tab opens. A failure is forgotten, so the next change to the days asks again.
const conditionsAsked = new Set<string>();
const conditionsKnown = reactive(new Map<string, TypicalConditions | null>());
// ONE AT A TIME, in day order: each question the edge hasn't answered is ten to the
// archive, which refuses a burst (server/utils/conditions.ts), so a long trip's days fill
// in down the page rather than all failing together.
let conditionsTurn: Promise<unknown> = Promise.resolve();
function askConditions(query: string) {
  if (conditionsAsked.has(query)) return;
  conditionsAsked.add(query);
  conditionsTurn = conditionsTurn.then(() =>
    $fetch<{ conditions: TypicalConditions | null }>(`/api/conditions?${query}`)
      .then((r) => conditionsKnown.set(query, r.conditions))
      .catch(() => conditionsAsked.delete(query)),
  );
}

// The forecasts, the same way and in a turn of their own, so they don't wait behind the
// archive's.
const forecastAsked = new Set<string>();
const forecastKnown = reactive(new Map<string, Forecast | null>());
let forecastTurn: Promise<unknown> = Promise.resolve();
function askForecast(query: string) {
  if (forecastAsked.has(query)) return;
  forecastAsked.add(query);
  forecastTurn = forecastTurn.then(() =>
    $fetch<{ forecast: Forecast | null }>(`/api/forecast?${query}`)
      .then((r) => forecastKnown.set(query, r.forecast))
      .catch(() => forecastAsked.delete(query)),
  );
}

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
