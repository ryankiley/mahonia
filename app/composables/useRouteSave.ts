import type { ComputedRef, Ref } from "vue";
import { decodePolyline, sliceAlong } from "~~/shared/polyline";
import { parseProfile, profileToString } from "~~/shared/profileCodec";
import type { LatLon } from "~~/shared/routeCodec";
import { carryPlan, spliceHeights, type Reshaped } from "~~/shared/routeEdit";
import type { TripDayRange } from "~~/shared/tripDay";
import { profileOf } from "~~/shared/trails/terrain";
import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import { heightsOnMapTerrain } from "~/utils/trails";

interface RouteSaveInput {
  snapshot: Readonly<Ref<ListSnapshot>>;
  /** the days' stretches of the old line, and the days they belong to, index for index */
  ranges: Readonly<Ref<TripDayRange[]>>;
  stored: Readonly<ComputedRef<TripDay[]>>;
  /** the list's own pins on the old line */
  waypoints: Readonly<Ref<Waypoint[]>>;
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
 * A FIRST ROUTE, drawn on a list that had none, is a new route as an imported file is: set
 * alone, so the list seeds its two ends, and the days keep the distances typed into them.
 */
export function useRouteSave({ snapshot, ranges, stored, waypoints, controller }: RouteSaveInput) {
  const origin = useRuntimeConfig().public.mapElevationOrigin;

  async function heightsFor(oldLine: readonly LatLon[], r: Reshaped) {
    const s = snapshot.value;
    const profile = parseProfile(s.trailProfile);
    const trailM = s.trailDistanceM;
    if (profile.length < 2 || !trailM) {
      try {
        const series = await heightsOnMapTerrain(origin, decodePolyline(r.geometry));
        const whole = profileOf(series, r.trailM);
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
            run.oldTo - run.oldFrom > 1 ? heightsOnMapTerrain(origin, sliceAlong(oldLine, run.oldFrom, run.oldTo)) : Promise.resolve([]),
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

  return async function saveRoute(oldLine: LatLon[], r: Reshaped): Promise<void> {
    const heights = await heightsFor(oldLine, r);
    const patch = {
      routeGeometry: r.geometry,
      trailDistanceM: r.trailM,
      ...(heights
        ? { trailProfile: profileToString(heights.profile) ?? "", trailAscentM: heights.ascentM, trailDescentM: heights.descentM }
        : {}),
    };
    if (oldLine.length < 2) return controller.setMeta(patch);
    // read after the heights arrive: a day typed meanwhile is the one carried
    const typed = ranges.value.flatMap((range, i) => {
      const day = stored.value[i];
      return day?.id && day.distanceM != null && !range.placed && range.toM > range.fromM
        ? [{ id: day.id, fromM: range.fromM, toM: range.toM }]
        : [];
    });
    const plan = carryPlan(r, waypoints.value, typed);
    controller.reshapeRoute(patch, plan.pins, plan.days);
  };
}
