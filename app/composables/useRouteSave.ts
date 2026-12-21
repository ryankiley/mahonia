import { computed, ref, type ComputedRef, type Ref } from "vue";
import { decodePolyline, routePieces, sliceAlong } from "~~/shared/polyline";
import { parseProfile, profileToString } from "~~/shared/profile";
import type { LatLon } from "~~/shared/routeCodec";
import { carryPlan, spliceHeights, type Reshaped } from "~~/shared/routeEdit";
import { piecesOfDays, type PieceDays } from "~~/shared/routeDays";
import { inDayOrder } from "~~/shared/routeSegments";
import { differsFromTyped } from "~~/shared/trailDistance";
import type { TripDayRange } from "~~/shared/tripDay";

import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import { routeHeights } from "~/utils/routeHeights";
import { heightsOnMapTerrain } from "~/utils/trails";

interface RouteSaveInput {
  snapshot: Readonly<Ref<ListSnapshot>>;
  /** the days' stretches of the old line, and the days they belong to, index for index */
  ranges: Readonly<Ref<TripDayRange[]>>;
  stored: Readonly<ComputedRef<TripDay[]>>;
  /** the list's own pins on the old line */
  waypoints: Readonly<Ref<Waypoint[]>>;
  /** the segments day `i` walks, by index in the new line's order; none for a day that says none */
  assign: (i: number, pieces: number[]) => void;
  /** how many days the trip shows */
  dayCount: () => number;
  controller: {
    setMeta: (patch: { routeGeometry: string; trailDistanceM: number; trailProfile?: string; trailAscentM?: number; trailDescentM?: number }) => void;
    reshapeRoute: (
      patch: { routeGeometry: string; trailDistanceM: number; trailProfile?: string; trailAscentM?: number; trailDescentM?: number },
      pins: readonly Waypoint[],
      days: readonly { id: string; distanceM: number }[],
    ) => void;
  };
}

/**
 * A route reshaped on the map (useRouteMapEdit), into the list: the new line and its length,
 * every pin where it was (shared/routeEdit carryPlan), each day cut by its typed distance
 * re-measured where its stretch was redrawn, and the heights.
 *
 * THE HEIGHTS are the old profile's wherever the line is the old one, and the ground's
 * (shared/trails/terrain, in the worker) along what's new, so a GPX's own heights stand for
 * everything the edit didn't touch. A route with no heights of its own takes them from the
 * ground whole. With the ground out of reach, a redrawn stretch's heights run straight between
 * its two ends and the climb stays as it was: the line is still saved, which is the edit.
 *
 * THE SEGMENTS' DAYS (shared/routeDays), where the list says them or the edit did: the line goes
 * in with its segments in the order they're walked, so one drawn last and walked first is first,
 * and then each day is told which are its own.
 *
 * A FIRST ROUTE, drawn on a list that had none, is a new route as an imported file is: set
 * alone, so the list seeds its two ends, and the days keep the distances typed into them.
 * Its length takes the place of a distance typed before there was a route, and `replaced`
 * says so, as an imported file's does (useGpxImport): 25 mi became 8.5 without a word, and
 * the only way to notice was to remember the old number. With no Keep, since the list's
 * distance is also the drawn line's scale (shared/polyline lineToTrail).
 */
export function useRouteSave({ snapshot, ranges, stored, waypoints, assign, dayCount, controller }: RouteSaveInput) {
  const origin = useRuntimeConfig().public.mapElevationOrigin;
  const said = ref<{ wasM: number; nowM: number } | null>(null);
  /** a typed distance a first drawn route's length just took the place of: about the figure
   *  the drawing wrote, so said while the list's distance is that one; null to dismiss */
  const replaced = computed({
    get: () => (said.value && said.value.nowM === snapshot.value.trailDistanceM ? said.value : null),
    set: (v: { wasM: number; nowM: number } | null) => void (said.value = v),
  });

  async function heightsFor(oldLine: readonly LatLon[], r: Reshaped) {
    const s = snapshot.value;
    const profile = parseProfile(s.trailProfile);
    const trailM = s.trailDistanceM;
    if (profile.length < 2 || !trailM) {
      try {
        const whole = await routeHeights(origin, decodePolyline(r.geometry), r.trailM);
        return whole.profile.length ? whole : null;
      } catch {
        return null;
      }
    }
    const old = { profile, trailM, ascentM: s.trailAscentM ?? 0, descentM: s.trailDescentM ?? 0 };
    try {
      const [runHeights, oldHeights] = await Promise.all([
        // a stretch rubbed off an end has no new ground to read, only the old to take away
        Promise.all(r.runs.map((run) => (run.points.length < 2 ? Promise.resolve([]) : heightsOnMapTerrain(origin, run.points)))),
        Promise.all(
          r.runs.map((run) =>
            run.oldTo - run.oldFrom > 1
              ? Promise.all(routePieces(sliceAlong(oldLine, run.oldFrom, run.oldTo)).filter((p) => p.length > 1).map((p) => heightsOnMapTerrain(origin, p)))
              : Promise.resolve([]),
          ),
        ),
      ]);
      if (runHeights.some((h, i) => !h.length && r.runs[i]!.points.length >= 2)) throw new Error("no heights");
      return spliceHeights(r, old, runHeights, oldHeights);
    } catch {
      return spliceHeights(
        r,
        old,
        r.runs.map(() => [0, 0]),
        r.runs.map(() => []),
      );
    }
  }

  async function saveRoute(oldLine: LatLon[], r: Reshaped, of?: readonly PieceDays[]): Promise<void> {
    const heights = await heightsFor(oldLine, r);
    const patch = {
      routeGeometry: r.geometry,
      trailDistanceM: r.trailM,
      ...(heights
        ? { trailProfile: profileToString(heights.profile) ?? "", trailAscentM: heights.ascentM, trailDescentM: heights.descentM }
        : {}),
    };
    // after the line is in: a new one takes the days' segments with it (setMeta)
    const tellDays = (days: readonly PieceDays[]) => {
      if (of) piecesOfDays(days, dayCount()).forEach((pieces, i) => assign(i, pieces));
    };
    if (oldLine.length < 2) {
      // read before the write: a distance with no route behind it is one somebody typed
      const before = snapshot.value;
      const typedM = before.trailProfile ? undefined : before.trailDistanceM;
      const first = inDayOrder(patch, of ?? [], []);
      controller.setMeta(first.route);
      tellDays(first.days);
      said.value = typedM && differsFromTyped(typedM, r.trailM) ? { wasM: typedM, nowM: r.trailM } : null;
      return;
    }
    // read after the heights arrive: a day typed meanwhile is the one carried
    const typed = ranges.value.flatMap((range, i) => {
      const day = stored.value[i];
      return day?.id && day.distanceM != null && !range.placed && range.toM > range.fromM
        ? [{ id: day.id, fromM: range.fromM, toM: range.toM }]
        : [];
    });
    const plan = carryPlan(r, waypoints.value, typed);
    const sorted = inDayOrder(patch, of ?? [], plan.pins);
    controller.reshapeRoute(sorted.route, sorted.pins, plan.days);
    tellDays(sorted.days);
  }

  return { saveRoute, replaced };
}
