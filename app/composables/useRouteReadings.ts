import { shiftIsoDate } from "~~/shared/calendar";
import { polarDay, sunClock, sunDay, type SunDay } from "~~/shared/daylight";
import { forecastLink } from "~~/shared/forecast";
import { cumulativeM, decodePolyline, formatLatLon, lineToTrail, pointAlong, type LatLon } from "~~/shared/polyline";

/**
 * What the route's line answers about a trip: where a point along it actually is, the
 * forecast where each day ends, and each day's daylight. The editor's Trip tab and the
 * share page's Trip view both read these, so they live once.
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
   * A forecast for where each day ends — the camp, or the finish on the last day: a LINK,
   * never a fetch (shared/forecast.ts), so nothing is asked of any weather service until
   * somebody opens it. A day that owns no ground has no end to forecast.
   */
  const dayForecasts = computed(() => dayEndPoints.value.map((at) => (at ? forecastLink(at) : null)));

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

  return { coordOf, dayEndPoints, dayForecasts, dayDaylight, daySunTimes };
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
