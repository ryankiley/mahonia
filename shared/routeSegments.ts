/**
 * A ROUTE'S SEGMENTS, each measured on its own: the pieces of a route in pieces
 * (shared/routeCodec's PIECES) as the connector gives them and takes them back. A route of one
 * line is one segment.
 *
 * The list stores one line, one length, one profile and one climb for the lot. A segment's own
 * are read out of those, and a route is made again from segments, in the order given: some the
 * route already had, some out of a file.
 */
import { cutAt, decodePolyline, encodePolyline, joinPieces, jumpsAlongM, keptForGeometry, metreOn, normalizeRouteGeometry, pieceAt, routePieces } from "./polyline";
import { mainLine, type TrailLine } from "./hikes";
import { dayClimbsForRanges, profileOfPieces, profileStretch, profileToString, resampleByDistance } from "./profile";
import { cumulativeM, type LatLon } from "./routeCodec";
import { daysOrder, type PieceDays } from "./routeDays";
import { seedRouteEnds } from "./ops";
import type { ListMeta, Waypoint } from "./types";

type RouteFields = Pick<ListMeta, "routeGeometry" | "trailDistanceM" | "trailProfile" | "trailAscentM" | "trailDescentM">;

export interface RouteSegment {
  points: LatLon[];
  /** where it runs from and to, in the trail's metres (ListMeta.trailDistanceM) */
  fromM: number;
  toM: number;
  /** heights evenly spaced along it; empty where the route has none */
  profile: number[];
  ascentM?: number;
  descentM?: number;
  /** which of the segments of the line being edited it is, by index; absent on a new one. One
   *  kept is stored point for point while the whole fits (keptForGeometry) */
  kept?: number;
}

/** The segments of a list's own trail (shared/hikes mainLine), in order; none without one. */
export function routeSegments(line: TrailLine | undefined): RouteSegment[] {
  if (!line || line.points.length < 2) return [];
  const { points, jumpsM, profile } = line;
  const trailM = line.trailM || Math.round(cumulativeM(points).at(-1)!);
  const ranges = cutAt(0, jumpsM, trailM).map(([fromM, toM]) => ({ fromM, toM }));
  // a route of one line climbs what the list says it does, to the metre
  const climbs = ranges.length > 1 ? dayClimbsForRanges(profile, ranges, trailM, line.ascentM, jumpsM) : [line];
  return routePieces(points).map((piece, k) => ({
    points: piece,
    ...ranges[k]!,
    profile: profileStretch(profile, trailM, ranges[k]!.fromM, ranges[k]!.toM, jumpsM),
    ascentM: climbs[k]?.ascentM,
    descentM: climbs[k]?.descentM,
  }));
}

/** The list's fields for a route of these segments, in order. A segment with no heights leaves
 *  the route without a profile, rather than drawing the others' over its ground. */
export function routeFromSegments(segments: readonly RouteSegment[]): Required<RouteFields> | null {
  const line = joinPieces(segments.map((s) => s.points));
  const fixed = Uint8Array.from(segments.flatMap((s) => s.points.map(() => (s.kept == null ? 0 : 1))));
  const geometry = normalizeRouteGeometry(encodePolyline(keptForGeometry(line, fixed).map((i) => line[i]!)));
  if (!geometry) return null;
  const heights = segments.every((s) => s.profile.length > 1);
  let from = 0;
  const cum = segments.flatMap((s) => {
    const start = from;
    const length = s.toM - s.fromM;
    from += length;
    return s.profile.map((_, i) => start + (length * i) / (s.profile.length - 1));
  });
  const sum = (k: "ascentM" | "descentM") => Math.round(segments.reduce((m, s) => m + (s[k] ?? 0), 0));
  return {
    routeGeometry: geometry,
    trailDistanceM: Math.round(from),
    trailProfile: (heights && profileToString(resampleByDistance(cum, segments.flatMap((s) => s.profile)))) || "",
    trailAscentM: sum("ascentM"),
    trailDescentM: sum("descentM"),
  };
}

/** A line and the ground's heights every CLIMB_SAMPLE_M along it (shared/trails/terrain
 *  heightsAlong) as a segment of its own. */
export function segmentOf(points: LatLon[], heights: readonly number[]): RouteSegment {
  const toM = cumulativeM(points).at(-1) ?? 0;
  return { points, fromM: 0, toM, ...profileOfPieces([heights], [toM]) };
}

/**
 * A route put in the order its days walk it (shared/routeDays daysOrder), its pins with it, and
 * each segment's days in that order. The route itself where it already is.
 */
export function inDayOrder<R extends RouteFields>(route: R, days: readonly PieceDays[], pins: readonly Waypoint[]): { route: R; days: PieceDays[]; pins: readonly Waypoint[] } {
  const order = daysOrder(days);
  const as = { route, days: [...days], pins };
  if (order.every((k, i) => k === i)) return as;
  const segments = routeSegments(mainLine(route));
  if (segments.length !== order.length) return as;
  const sorted = routeFromSegments(order.map((k) => ({ ...segments[k]!, kept: k })));
  if (!sorted) return as;
  // a route with no heights is sent without any, as it came
  const { routeGeometry, trailDistanceM } = sorted;
  const carried = pinsOnKept(route.routeGeometry!, routeGeometry, order, pins);
  // a trailhead or finish whose segment is no longer first or last gives way to the new end's own
  const ends = seedRouteEnds(routeGeometry).filter((w) => pins.some((p) => p.kind === w.kind) && !carried.some((p) => p.kind === w.kind));
  return {
    route: { ...route, ...(route.trailProfile ? sorted : { routeGeometry, trailDistanceM }) },
    days: order.map((k) => days[k]!),
    pins: [...carried, ...ends],
  };
}

/**
 * The pins of the segments a new route kept, where they now are on it. `kept[k]` is which of
 * the old line's segments the new line's k-th is (RouteSegment.kept), absent for a new one; a
 * pin on a segment that went goes with it. The route's trailhead and finish are the new line's
 * own (seedRouteEnds), unless the segment they were on is still its first, or its last.
 */
export function pinsOnKept(oldGeometry: string, newGeometry: string, kept: readonly (number | undefined)[], pins: readonly Waypoint[]): Waypoint[] {
  const spine = (geometry: string) => {
    const points = decodePolyline(geometry);
    const cum = cumulativeM(points);
    const jumps = jumpsAlongM(points, cum);
    return { jumps, spans: cutAt(0, jumps, cum.at(-1) ?? 0) };
  };
  const was = spine(oldGeometry);
  const now = spine(newGeometry);
  return pins.flatMap((pin) => {
    const on = pieceAt(was.jumps, pin.alongM);
    const k = kept.indexOf(on);
    if (k < 0) return [];
    if (pin.kind === "trailhead" && kept[0] !== 0) return [];
    if (pin.kind === "end" && kept.at(-1) !== was.spans.length - 1) return [];
    const [wasFrom, wasTo] = was.spans[on]!;
    const [from, to] = now.spans[k]!;
    const f = Math.min(1, (pin.alongM - wasFrom) / (wasTo - wasFrom));
    return [{ ...pin, alongM: metreOn(k, now.jumps, from + (to - from) * f) }];
  });
}
