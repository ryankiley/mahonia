import { computed, ref, type ComputedRef, type Ref } from "vue";
import { decodePolyline, routePieces, sliceAlong } from "~~/shared/polyline";
import { parseProfile, profileToString } from "~~/shared/profile";
import type { LatLon } from "~~/shared/routeCodec";
import { carryPinsByPlace, carryPlan, reshape, RouteEditor, spliceHeights, typedAfter, type Reshaped, type SaveRoute } from "~~/shared/routeEdit";
import type { PieceDays } from "~~/shared/routeDays";
import { daysAsBegan, editTrip, tripOps, type EditDay } from "~~/shared/routeDaysEdit";
import type { Op } from "~~/shared/ops";
import { isRouteEnd } from "~~/shared/ops";
import { inDayOrder } from "~~/shared/routeSegments";
import { differsFromTyped, ownTrailM } from "~~/shared/trailDistance";
import { shownDayCount, type TripDayRange } from "~~/shared/tripDay";
import type { ListSnapshot, TripDay, Waypoint } from "~~/shared/types";
import { routeHeights } from "~/utils/routeHeights";
import { heightsOnMapTerrain } from "~/utils/trails";

interface RoutePatch {
  routeGeometry: string;
  /** a figure, or "" to clear it, here and below */
  trailDistanceM: number | "";
  trailProfile?: string;
  trailAscentM?: number | "";
  trailDescentM?: number | "";
}

/** The list as an edit found it: what each of its saves is worked out from. */
interface Before {
  /** the edit's own array for the line, the same for every save of one edit */
  oldLine: readonly LatLon[];
  snapshot: ListSnapshot;
  ranges: TripDayRange[];
  stored: TripDay[];
  waypoints: Waypoint[];
  /** the pins as the last save of this edit left them; null before the first */
  left: Set<string> | null;
  /** the days this edit's saves have put on the trip (a split's) */
  added: Set<string>;
}

interface RouteSaveInput {
  snapshot: Readonly<Ref<ListSnapshot>>;
  /** the days' stretches of the old line, and the days they belong to, index for index */
  ranges: Readonly<Ref<TripDayRange[]>>;
  stored: Readonly<ComputedRef<TripDay[]>>;
  /** the list's own pins on the old line */
  waypoints: Readonly<Ref<Waypoint[]>>;
  controller: {
    setMeta: (patch: RoutePatch) => void;
    reshapeRoute: (patch: RoutePatch, pins: readonly Waypoint[], days: readonly { id: string; distanceM: number | "" }[]) => void;
    updateDay: (id: string, patch: { distanceM: number | "" }) => void;
    /** each segment's days, in the order of the line the list now holds */
    sayPieces: (of: readonly PieceDays[]) => void;
    /** the trip's days added, taken off and put in order (tripOps) */
    changeDates: (change: { ops: Op[]; back: () => Op[] }) => void;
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
 * A DAY PUT ON A SEGMENT OF ITS OWN walks that segment, so a distance typed for where it was
 * goes. Carried like the rest, it was the end of the old line's: 5.3 mi on Aso came out as the
 * 0.1 mi of Kuju the day had been left. Nor is a distance typed past the route's end cut to
 * what the route had left for it.
 *
 * A LINE SPLIT INTO DAYS (RouteEditor.splitDays) says how far each of them walks, or that they
 * share it evenly, and that is what's kept of them; the days it added go in first (tripOps), and
 * come off again once it's undone.
 *
 * AN EDIT SAVES AFTER EVERY CHANGE, and each time from the list as it was when the edit began
 * (Before), not from the last save: pins and days are carried once however many strokes there
 * were, and undoing them all puts back exactly what was there. What the edit itself doesn't
 * touch is read as it stands, so a pin somebody else adds or takes out meanwhile stays so.
 *
 * A FIRST ROUTE, drawn on a list that had none, is a new route as an imported file is: set
 * alone, so the list seeds its two ends, and the days keep the distances typed into them but
 * for one put on a segment of its own, as above.
 * Its length takes the place of a distance typed before there was a route, and `replaced`
 * says so, as an imported file's does (useGpxImport): 25 mi became 8.5 without a word, and
 * the only way to notice was to remember the old number. With no Keep, since the list's
 * distance is also the drawn line's scale (shared/polyline lineToTrail).
 */
export function useRouteSave({ snapshot, ranges, stored, waypoints, controller }: RouteSaveInput) {
  const origin = useRuntimeConfig().public.mapElevationOrigin;
  const said = ref<{ wasM: number; nowM: number } | null>(null);
  /** a typed distance a first drawn route's length just took the place of: about the figure
   *  the drawing wrote, so said while the list's distance is that one; null to dismiss */
  const replaced = computed({
    get: () => (said.value && said.value.nowM === snapshot.value.trailDistanceM ? said.value : null),
    set: (v: { wasM: number; nowM: number } | null) => void (said.value = v),
  });

  let before: Before | null = null;
  function beforeEdit(oldLine: readonly LatLon[]): Before {
    if (before?.oldLine === oldLine) return before;
    const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    return (before = { oldLine, snapshot: copy(snapshot.value), ranges: copy(ranges.value), stored: copy(stored.value), waypoints: copy(waypoints.value), left: null, added: new Set() });
  }

  async function heightsFor({ oldLine, snapshot: s }: Before, r: Reshaped) {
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

  /** The list's route fields as they were, or, `none`, with no route: the trip's length stays, as
   *  it does when a trail's link is removed (CLEARS_WITH_LINK). */
  const fieldsOf = ({ snapshot: s }: Before, none = false): RoutePatch => ({
    routeGeometry: none ? "" : (s.routeGeometry ?? ""),
    trailDistanceM: s.trailDistanceM ?? "",
    trailProfile: none ? "" : (s.trailProfile ?? ""),
    trailAscentM: none ? "" : (s.trailAscentM ?? ""),
    trailDescentM: none ? "" : (s.trailDescentM ?? ""),
  });

  /** The line and its pins into the list, and each day's distance: `days` where the edit moved
   *  one, and what it was for the rest, which an earlier save of this edit may have changed. */
  function write(b: Before, patch: RoutePatch, pins: readonly Waypoint[], carried: readonly { id: string; distanceM: number | "" }[], of?: readonly PieceDays[], trip?: readonly EditDay[]) {
    const days = new Map(carried.map((d) => [d.id, d.distanceM]));
    if (trip || b.added.size) {
      const { startDate, endDate } = b.snapshot;
      const count = shownDayCount(b.snapshot, b.stored.length);
      const as = trip ?? editTrip(count);
      const { ops, ids } = tripOps(as, { stored: b.stored, count, startDate, endDate }, b.added, snapshot.value);
      if (ops.length) controller.changeDates({ ops, back: () => [] });
      // what the edit gave a day is what it walks, whatever was carried for it
      as.forEach((d, i) => {
        if (d.id) b.added.add(d.id);
        if (ids[i] && d.m !== undefined) days.set(ids[i], d.m ?? "");
      });
    }
    if (b.left) for (const d of b.stored) if (!days.has(d.id)) days.set(d.id, d.distanceM ?? "");
    const distances = [...days].map(([id, distanceM]) => ({ id, distanceM }));
    if (b.oldLine.length < 2) {
      controller.setMeta(patch);
      const has = new Map(stored.value.map((d) => [d.id, d.distanceM ?? ""]));
      for (const { id, distanceM } of distances) if (has.has(id) && has.get(id) !== distanceM) controller.updateDay(id, { distanceM });
    } else {
      const known = new Set(b.waypoints.map((w) => w.id));
      const now = waypoints.value;
      const kept = b.left ? pins.filter((p) => !b.left!.has(p.id) || now.some((w) => w.id === p.id)) : pins;
      // a pin put on meanwhile stays at its place, on the line it was put on
      const added = b.left ? now.filter((w) => !known.has(w.id) && !isRouteEnd(w)) : [];
      const onto = added.length && patch.routeGeometry ? carryPinsByPlace(decodePolyline(snapshot.value.routeGeometry ?? ""), decodePolyline(patch.routeGeometry), added) : [];
      controller.reshapeRoute(patch, [...kept, ...onto], distances);
    }
    // days said and then unsaid are the list's to work out again
    if (of) controller.sayPieces(of);
    else if (b.left) controller.sayPieces([]);
    b.left = new Set(pins.map((p) => p.id));
  }

  const saveRoute: SaveRoute = async (oldLine, r, of, trip) => {
    const b = beforeEdit(oldLine);
    const first = oldLine.length < 2;
    if (r === "before" || r === "none") {
      // nothing saved yet, so nothing to put back
      if (r === "before" && !b.left) return;
      said.value = null;
      return write(b, fieldsOf(b, r === "none"), r === "none" ? [] : b.waypoints, [], r === "none" ? undefined : of, trip);
    }
    const heights = await heightsFor(b, r);
    const patch = {
      routeGeometry: r.geometry,
      trailDistanceM: r.trailM,
      ...(heights
        ? { trailProfile: profileToString(heights.profile) ?? "", trailAscentM: heights.ascentM, trailDescentM: heights.descentM }
        : {}),
    };
    const typed = typedAfter(r, b.stored, first ? [] : b.ranges, of && trip ? daysAsBegan(of, trip) : of);
    const freed = b.stored.flatMap(({ id }, i) => (typed[i] === null ? [{ id, distanceM: "" as const }] : []));
    if (first) {
      // a distance with no route behind it is one somebody typed
      const typedM = b.snapshot.trailProfile ? undefined : ownTrailM(b.snapshot);
      const { route, days } = inDayOrder(patch, of ?? [], []);
      write(b, route, [], freed, of && days, trip);
      said.value = typedM && differsFromTyped(typedM, r.trailM) ? { wasM: typedM, nowM: r.trailM } : null;
      return;
    }
    const plan = carryPlan(r, b.waypoints, b.stored.flatMap(({ id }, i) => (typed[i] ? [{ id, ...typed[i] }] : [])));
    const sorted = inDayOrder(patch, of ?? [], plan.pins);
    write(b, sorted.route, sorted.pins, [...plan.days, ...freed], of && sorted.days, trip);
  };

  /** A line read from a file as day `i`'s own, beside the lines the other days walk (`of`) and
   *  joined to none of them: the map's edit with that line drawn in it, and saved as one is. */
  async function addForDay(line: readonly LatLon[], i: number, of: readonly PieceDays[]) {
    const old = decodePolyline(snapshot.value.routeGeometry ?? "");
    const ed = new RouteEditor(old, of);
    const had = ed.segments().length;
    for (const points of routePieces(line)) ed.addPiece([{ points, onTrail: true }]);
    ed.segments().forEach((_, k) => k >= had && ed.setDays(k, [i]));
    await saveRoute(old, reshape(old, ed.apart(), snapshot.value.trailDistanceM), ed.days());
  }

  return { saveRoute, addForDay, replaced };
}
