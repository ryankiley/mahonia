// A TRIP'S HIKES, and the stretch of trail each one walks.
//
// A list is one of two kinds, read off its data and never stored. A list that follows one
// trail (the Tour du Mont Blanc) has its own route and no `routes`, and its days are cut
// along that one line, each on from the last (shared/tripDay tripDayRanges). A trip of
// several trails (a national-park trip: Angels Landing, the Navajo Loop, Delicate Arch)
// has `routes`, and each hike walks the trail it names; the list's own route is set aside,
// so a hike with no file of its own can't be drawn along whichever trail came first (Ryan,
// 2026-12-08: "a multiple national park trip where you do multiple hikes in multiple
// parks"). The two are never mixed.
//
// The hike is the unit, on either kind: a day may walk more than once (Delicate Arch at
// sunrise, Devils Garden after lunch), and each hike's figures are its own. On a list
// whose days walk once each, the hikes ARE the days, and every stretch comes out exactly
// as tripDayRanges cut it (tests/hikes.test.ts holds a Tour du Mont Blanc to that).

import { decodePolyline, jumpsOnTrailM, type LatLon } from "./polyline";
import { parseProfile } from "./profileCodec";
import { isWalk, tripDayRanges, walkIdOf, type TripDayRange } from "./tripDay";
import type { HikePins } from "./dayTimes";
import { isRouteEnd } from "./ops";
import { lastOwnedDayIndex } from "./tripPlan";
import type { DayEntry, ListData, ListMeta, Route, TripDay, Waypoint } from "./types";

type Day = Pick<TripDay, "id" | "distanceM" | "ascentM" | "descentM" | "entries" | "rest" | "pieces"> | null | undefined;

/** whether a list is a trip of several trails, each hike on its own (ListData.routes) */
export const isPerHike = (list: Pick<ListData, "routes"> | null | undefined) => !!list?.routes?.length;

/** the pins on a list's own route, in the order you pass them; none on a trip of several, whose
 *  hikes each keep theirs on their own trail (Waypoint.routeId) */
export const ownPins = (list: Pick<ListData, "routes" | "waypoints">): Waypoint[] =>
  isPerHike(list) ? [] : (list.waypoints ?? []).filter((w) => !w.routeId).sort((a, b) => a.alongM - b.alongM);

/** a day's stored walks, in the order they happen */
export const walksOf = (d: Pick<TripDay, "entries"> | null | undefined): DayEntry[] => d?.entries?.filter(isWalk) ?? [];

/** the figures a walk can have typed into it, as a day can */
export type HikeFigure = "distanceM" | "ascentM" | "descentM";

/**
 * A hike's typed figure: its own, or, while it's its day's only walk, the day's, where
 * every list before several hikes a day kept it. A day of two keeps none of its own (ops
 * foldDayFigures), so a figure is never read for two hikes at once.
 */
export function typedOf(day: Day, walk: DayEntry | undefined, k: HikeFigure): number | undefined {
  return walk?.[k] ?? (walksOf(day).length <= 1 ? (day?.[k] ?? undefined) : undefined);
}

/** One trail a hike can walk, decoded once for every reading off it. */
export interface TrailLine {
  points: LatLon[];
  /** the trail's own length, which the stored line measures short of (lineToTrail) */
  trailM?: number;
  /** where a line in pieces breaks, in the trail's metres (jumpsOnTrailM): nothing is read off
   *  the profile across one */
  jumpsM: readonly number[];
  profile: number[];
  ascentM?: number;
  descentM?: number;
}

function trailLine(r: Partial<Pick<Route, "geometry" | "distanceM" | "profile" | "ascentM" | "descentM">>): TrailLine {
  const points = decodePolyline(r.geometry ?? "");
  return { points, trailM: r.distanceM, jumpsM: jumpsOnTrailM(points, r.distanceM), profile: parseProfile(r.profile), ascentM: r.ascentM, descentM: r.descentM };
}

/** each of a trip's trails as a line to read off, by id */
export const trailLines = (routes: readonly Route[] | undefined): Map<string, TrailLine> => new Map((routes ?? []).map((r) => [r.id, trailLine(r)]));

/** the list's own trail as one, or none on a trip of several, which sets it aside */
export const mainLine = (
  list: Pick<ListData, "routes"> & Pick<ListMeta, "routeGeometry" | "trailDistanceM" | "trailProfile" | "trailAscentM" | "trailDescentM">,
): TrailLine | undefined =>
  isPerHike(list)
    ? undefined
    : trailLine({ geometry: list.routeGeometry, distanceM: list.trailDistanceM, profile: list.trailProfile, ascentM: list.trailAscentM, descentM: list.trailDescentM });

/** One hike of a trip: a day's walk, stored or the one a day has before it's touched. */
export interface Hike {
  /** the walk's id, as the day's rows give it (dayTimeline): its own once stored, else
   *  the day's untouched walk's (walkIdOf) */
  walkId: string;
  /** the day it's on, by index */
  day: number;
  /** the stored walk; absent for a day's untouched one */
  walk?: DayEntry;
  /** its trail, on a trip of several that has it */
  routeId?: string;
}

/** A hike and its stretch of its trail: of the list's own on a one-trail list, of its own
 *  route on a trip of several, and none (zero long) for a hike with no file there */
export type HikeStretch = Hike & TripDayRange;

/**
 * Every hike of the trip in order, a day's in the order its rows put them. A day with no
 * walk stored has its untouched one, so every day has at least one hike: on a one-trail
 * list, a day's stretch is cut whether or not it was ever touched. `keyOf` names a day's
 * untouched walk as the view does: by its row key in the editor, whose unstored days have
 * none of their own.
 */
export function tripHikes<D extends Day>(
  days: readonly D[],
  routes?: ReadonlyMap<string, unknown>,
  keyOf: (d: D, i: number) => string = (d, i) => d?.id ?? String(i),
): Hike[] {
  return days.flatMap((d, i): Hike[] => {
    const walks = walksOf(d);
    if (!walks.length) return [{ walkId: walkIdOf(keyOf(d, i)), day: i }];
    return walks.map((w) => ({ walkId: w.id, day: i, walk: w, ...(w.routeId && routes?.has(w.routeId) ? { routeId: w.routeId } : {}) }));
  });
}

/**
 * Where each hike walks.
 *
 * On a one-trail list, as the days always were: placed between a walk's two ends, else on
 * from the hike before for its typed distance (tripDayRanges), hike by hike.
 *
 * On a trip of several, each along its own trail:
 *  - a trail only one hike walks is walked whole, unless both its ends are picked and
 *    place it on a part of the trail. A typed distance changes the figure the hike shows,
 *    never the ground: a park's "2.5 mi one way" would otherwise halve an out-and-back,
 *    and a loop begun and ended at its trailhead places nothing and stays whole.
 *  - a trail several hikes walk (three days of backpacking inside a park trip) is cut
 *    among them as a one-trail list's days are.
 *  - a hike with no trail of its own walks no ground; its typed figures say what it is.
 */
export function hikeStretches<D extends Day>(
  days: readonly D[],
  lines: { main: readonly LatLon[]; trailM?: number; routes: ReadonlyMap<string, TrailLine> },
  keyOf?: (d: D, i: number) => string,
): HikeStretch[] {
  const hikes = tripHikes(days, lines.routes, keyOf);
  // each hike as tripDayRanges reads a day: its walk's ends, its typed distance, and whether
  // its day is a rest day
  const asDay = (h: Hike) => ({
    distanceM: typedOf(days[h.day], h.walk, "distanceM"),
    entries: h.walk ? [h.walk] : undefined,
    rest: days[h.day]?.rest,
  });
  if (!lines.routes.size) {
    // the segments a day names are the list's own route's: not one of several trails', below
    const ranges = tripDayRanges(hikes.map((h) => ({ ...asDay(h), pieces: days[h.day]?.pieces })), lines.main, lines.trailM);
    return hikes.map((h, k) => ({ ...h, ...ranges[k]! }));
  }
  const out: HikeStretch[] = hikes.map((h) => ({ ...h, fromM: 0, toM: 0 }));
  const onRoute = new Map<string, number[]>();
  hikes.forEach((h, k) => h.routeId && onRoute.set(h.routeId, [...(onRoute.get(h.routeId) ?? []), k]));
  for (const [id, ks] of onRoute) {
    const line = lines.routes.get(id)!;
    const ranges = tripDayRanges(ks.map((k) => asDay(hikes[k]!)), line.points, line.trailM);
    ks.forEach((k, j) => {
      const r = ranges[j]!;
      Object.assign(out[k]!, ks.length === 1 && !r.placed ? { fromM: 0, toM: line.trailM ?? 0 } : r);
    });
  }
  return out;
}

/**
 * Each day's stretch of a one-trail list's route, from its hikes': the first one's start
 * to the last one's end, placed when any of them was. A day that walks once is its hike's
 * stretch exactly.
 */
export function dayRangesOf(stretches: readonly HikeStretch[], days: number): TripDayRange[] {
  const out: TripDayRange[] = Array.from({ length: days }, () => ({ fromM: 0, toM: 0 }));
  const seen = new Set<number>();
  for (const s of stretches) {
    const d = out[s.day]!;
    if (!seen.has(s.day)) {
      seen.add(s.day);
      d.fromM = s.fromM;
    }
    d.toM = s.toM;
    if (s.placed) d.placed = true;
    if (s.piece) d.piece = true;
    if (s.assigned) d.assigned = true;
  }
  return out;
}

/**
 * The pins on each day's stretch of the list's own route, and those past the last day's end.
 * `onTrail` puts a pin's distance, the stored line's, in the days' metres (lineToTrail).
 */
export function pinsByDay(
  waypoints: readonly Waypoint[],
  ranges: readonly TripDayRange[],
  dayDistancesM: readonly number[],
  onTrail: (alongM: number) => number,
): { byDay: Waypoint[][]; rest: Waypoint[] } {
  const byDay: Waypoint[][] = ranges.map(() => []);
  const rest: Waypoint[] = [];
  const restFromM = ranges.at(-1)?.toM ?? 0;
  for (const w of waypoints) {
    const alongM = onTrail(w.alongM);
    // Half-open ranges put a boundary pin at the beginning of its following day.
    let i = ranges.findIndex((r) => r.toM > r.fromM && alongM >= r.fromM && alongM < r.toM);
    // The final endpoint has no following day, so it belongs to the final owned one.
    if (i < 0 && restFromM > 0 && Math.abs(alongM - restFromM) < 1) i = lastOwnedDayIndex(dayDistancesM);
    if (i >= 0) byDay[i]!.push(w);
    // past the last day's end; a pin on ground a bus skipped between two placed days
    // belongs to no day and to no tail either, and stays on the map
    else if (alongM >= restFromM) rest.push(w);
  }
  return { byDay, rest };
}

/** a day's hike and the pins on it, as its times are guessed (shared/dayTimes guessDayTimes). The
 *  route's own ends keep no time: the hike's Trailhead and Trail end rows are where one is typed */
export const hikePinsOf = (range: TripDayRange | undefined, pins: readonly Waypoint[], onTrail: (alongM: number) => number): HikePins => ({
  fromM: range?.fromM ?? 0,
  toM: range?.toM ?? 0,
  pins: pins.map((w) => ({ id: w.id, atM: onTrail(w.alongM), ...(isRouteEnd(w) ? {} : { time: w.time, until: w.until }) })),
});
