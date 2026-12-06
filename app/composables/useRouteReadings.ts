import { shiftIsoDate } from "~~/shared/calendar";
import { daylightHours } from "~~/shared/daylight";
import { forecastLink } from "~~/shared/forecast";
import { cumulativeM, decodePolyline, formatLatLon, pointAlong } from "~~/shared/polyline";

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
}) {
  const points = computed(() => {
    const g = input.geometry();
    return g ? decodePolyline(g) : [];
  });
  // the route's spine, summed once per geometry rather than once per row per render —
  // see the note on the walkers in shared/polyline.ts
  const cum = computed(() => cumulativeM(points.value));
  const pointAt = (alongM: number) => (points.value.length ? pointAlong(points.value, alongM, cum.value) : null);
  const coordOf = (alongM: number) => {
    const at = pointAt(alongM);
    return at ? formatLatLon(at) : "";
  };

  /** where each day ends on the earth, or null for a day that owns no ground */
  const dayEndPoints = computed(() => input.ranges().map((r) => (r.toM > r.fromM ? pointAt(r.toM) : null)));

  /**
   * A forecast for where each day ends — the camp, or the finish on the last day: a LINK,
   * never a fetch (shared/forecast.ts), so nothing is asked of any weather service until
   * somebody opens it. A day that owns no ground has no end to forecast.
   */
  const dayForecasts = computed(() => dayEndPoints.value.map((at) => (at ? forecastLink(at) : null)));

  /**
   * How much daylight each day has: sunrise to sunset at the middle of the day's stretch,
   * on the day's date (shared/daylight). Arithmetic on two things the list already holds,
   * so nothing is fetched and nothing is stored. A dateless list, or a day with no
   * distance, gets null rather than a guess. The midpoint is the honest one place to ask:
   * a day walks a stretch, and even a long one moves the Sun's answer by well under a
   * minute end to end.
   */
  const dayDaylight = computed<(number | null)[]>(() => {
    const start = input.startDate();
    const ranges = input.ranges();
    if (!start || !points.value.length) return ranges.map(() => null);
    return ranges.map((r, i) => {
      if (!(r.toM > r.fromM)) return null;
      const at = pointAt((r.fromM + r.toM) / 2);
      return at ? daylightHours(at, shiftIsoDate(start, i)) : null;
    });
  });

  return { coordOf, dayEndPoints, dayForecasts, dayDaylight };
}
