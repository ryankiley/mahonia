import { dayColorSequence } from "~~/shared/categories";
import { cumulativeM, decodePolyline, jumpsOnTrailM, lineToTrail, sliceAlong, type LatLon } from "~~/shared/polyline";
import { dayRanges, nextOwnedDay } from "~~/shared/tripPlan";
import type { TripDayRange } from "~~/shared/tripDay";
import type { Ref } from "vue";

interface RouteMapGeometryInput {
  geometry: Readonly<Ref<string>>;
  dayDistancesM: Readonly<Ref<number[]>>;
  /** each day's stretch, where the days don't run end to end (shared/tripDay
   *  tripDayRanges); a placed day's boundaries are its walk's ends and don't drag */
  ranges?: Readonly<Ref<TripDayRange[] | undefined>>;
  /** the trail's own length, which the days are measured in; the line is simplified and
   *  measures short of it (shared/polyline lineToTrail) */
  trailM?: Readonly<Ref<number | undefined>>;
}

/**
 * Pure route geometry for the interactive map.
 *
 * The map should only consume already-derived lines and draggable boundaries. This
 * composable owns the route's length, colour allocation, and day-boundary constraints;
 * it does not know about map instances, markers, DOM, or pointer gestures.
 */
export function useRouteMapGeometry({ geometry, dayDistancesM, ranges: placedRanges, trailM }: RouteMapGeometryInput) {
  const points = computed<LatLon[]>(() => decodePolyline(geometry.value));
  const cum = computed(() => cumulativeM(points.value));
  const routeLengthM = computed(() => cum.value.at(-1) ?? 0);
  /** trail metres per metre of line: a day's metres, put on the line to draw, divide by
   *  it; a boundary dragged on the line multiplies back by it */
  const scale = computed(() => lineToTrail(routeLengthM.value, trailM?.value));
  const onLine = (trailAt: number) => trailAt / scale.value;
  const onTrail = (lineAt: number) => lineAt * scale.value;
  // by the count alone, which is all the colours are read from: a new distance on a day keeps
  // every colour, and the legs below needn't be cut again for the colours' sake
  const dayCount = computed(() => dayDistancesM.value.length);
  const colors = computed(() => dayColorSequence(dayCount.value));
  const ranges = computed<TripDayRange[]>(() => placedRanges?.value ?? dayRanges(dayDistancesM.value));

  const dayLegs = computed(() => {
    const legs: { points: LatLon[]; color: string; day: number; fromM: number; toM: number }[] = [];
    ranges.value.forEach(({ fromM, toM }, index) => {
      const pointsForDay = sliceAlong(points.value, onLine(fromM), onLine(toM), cum.value);
      if (pointsForDay.length >= 2) {
        legs.push({
          points: pointsForDay,
          color: colors.value[index] ?? "var(--category-other)",
          day: index + 1,
          fromM,
          toM,
        });
      }
    });
    return legs;
  });

  /** where a route in pieces breaks, in the days' metres */
  const jumpsM = computed(() => jumpsOnTrailM(points.value, trailM?.value, cum.value));

  // A boundary cannot erase a day. It trades ground with the next owned day, or
  // with the unclaimed tail after the final planned day. Worked out in the days' metres,
  // and handed to the map on the line's.
  const boundaries = computed(() => {
    const distances = dayDistancesM.value;
    const total = onTrail(routeLengthM.value);
    const jumps = jumpsM.value;
    const out: { index: number; alongM: number; minM: number; maxM: number }[] = [];
    ranges.value.forEach(({ fromM, toM, placed, assigned }, index) => {
      if (!(distances[index]! > 0)) return;
      const nextIndex = nextOwnedDay(distances, index);
      // a day its walk's ends place ends where they say; dragging would only be undone
      if (placed || (nextIndex >= 0 && ranges.value[nextIndex]?.placed)) return;
      // days that say which segments they walk trade ground only inside one they share: past
      // its end is another day's segment
      const next = ranges.value[nextIndex];
      if (assigned && (!next || Math.abs(next.fromM - toM) > 1 || jumps.some((j) => Math.abs(j - toM) <= 1))) return;
      const minM = fromM + 200;
      if (nextIndex < 0) {
        if (toM < total - 200 && minM < total)
          out.push({ index, alongM: onLine(toM), minM: onLine(minM), maxM: onLine(total) });
        return;
      }
      const maxM = toM + distances[nextIndex]! - 200;
      if (minM < maxM) out.push({ index, alongM: onLine(toM), minM: onLine(minM), maxM: onLine(maxM) });
    });
    return out;
  });

  return { boundaries, cum, dayLegs, jumpsM, onLine, onTrail, points, ranges, routeLengthM };
}
