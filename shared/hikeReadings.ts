// WHAT EACH HIKE IS LIKE: how far it walks, what it climbs and drops, the facts of its
// ground and its stretch of the elevation chart, each read off the trail it walks
// (shared/hikes). A day's figures are its hikes' together.
//
// The editor's Trip tab, the share page's Trip view and the connector all read a hike from
// here, so the three can't say different things about one walk.

import { shownDays } from "./calendar";
import { dayFactsForRanges, type DayFacts } from "./dayFacts";
import { hikeStretches, mainLine, trailLines, typedOf, type HikeStretch, type TrailLine } from "./hikes";
import { dayClimbsForRanges, profileStretch } from "./profile";
import { shownHeightM } from "./tripPlan";
import { M_PER_UNIT, ownTrailM, resolveDistanceUnit, routeLengthM, type DisplayDistanceUnit } from "./trailDistance";
import type { ListMeta, TripDay } from "./types";

/** a hike's stretch of its trail's profile, for the chart on its row (DayProfile): the
 *  heights, where along the trail it starts, its length, as the one cut the chart takes, and
 *  where it breaks, from its own start (TrailLine.jumpsM) */
export interface DayProfileStretch {
  profile: number[];
  fromM: number;
  lengthsM: [number];
  jumpsM: number[];
}

export interface HikeReading {
  /** how far it walks: its stretch's length or the figure typed (hikeReadings says which
   *  wins where); absent when nothing says */
  distanceM?: number;
  /** its climb and descent: typed, or read off its trail over its stretch */
  ascentM?: number;
  descentM?: number;
  /** the camp's altitude, the high point, the longest climb and the steepest stretch
   *  (shared/dayFacts); null on a hike with no ground under it */
  facts: DayFacts | null;
  profile: DayProfileStretch | null;
}

type Day = Pick<TripDay, "id" | "distanceM" | "ascentM" | "descentM" | "entries"> | null | undefined;

/** how far each hike walks, as hikeReadings says */
function hikeDistances(days: readonly Day[], stretches: readonly HikeStretch[], oneTrail: boolean): (number | undefined)[] {
  return stretches.map((s) => {
    const typed = typedOf(days[s.day], s.walk, "distanceM");
    if (oneTrail) return s.placed || s.piece ? s.toM - s.fromM : typed;
    return typed ?? (s.routeId ? s.toM - s.fromM : undefined);
  });
}

/**
 * Each hike's reading, in the order of `stretches`.
 *
 * On a one-trail list (`main` given), exactly as the Trip tab has always read a day: a
 * walk placed by its ends walks its stretch, as does one walking on to the end of a piece of
 * a route in pieces (shared/tripDay), any other its typed distance, and the climb,
 * the facts and the chart come off the list's own route. On a trip of several, a hike
 * on a trail of its own walks its stretch of that trail unless a distance was typed: there
 * the figure the owner gave wins, as a typed climb always has, and the stretch stays
 * where it is (shared/hikes says why). A hike with no trail reads only what was typed.
 */
export function hikeReadings(
  days: readonly Day[],
  stretches: readonly HikeStretch[],
  lines: { main?: TrailLine; routes: ReadonlyMap<string, TrailLine> },
): HikeReading[] {
  const typed = (s: HikeStretch, k: "distanceM" | "ascentM" | "descentM") => typedOf(days[s.day], s.walk, k);
  const distances = hikeDistances(days, stretches, !!lines.main);
  // the hikes on each line, read together: a profile is smoothed and calibrated once
  const groups = new Map<string, number[]>();
  stretches.forEach((s, k) => {
    const key = lines.main ? "" : s.routeId;
    if (key != null) groups.set(key, [...(groups.get(key) ?? []), k]);
  });

  const out: HikeReading[] = stretches.map((s, k) => ({ distanceM: distances[k] ?? undefined, ascentM: typed(s, "ascentM"), descentM: typed(s, "descentM"), facts: null, profile: null }));
  for (const [key, ks] of groups) {
    const line = key === "" ? lines.main! : lines.routes.get(key)!;
    const ranges = ks.map((k) => stretches[k]!);
    // the chart's length: the trail's, which its profile is sampled over. A one-trail list's
    // days can walk past the trail's end, and that ground has no profile to chart, so a day
    // there gets none rather than a stretched piece of the trail's. Only a trail with no
    // length known sizes it by the days.
    const chartM = line.trailM || (key === "" ? distances.reduce<number>((sum, d) => sum + (d ?? 0), 0) : 0);
    const climbs = dayClimbsForRanges(line.profile, ranges, line.trailM, line.ascentM, line.jumpsM);
    const facts = dayFactsForRanges(line.profile, line.trailM, ranges, line.ascentM, line.jumpsM);
    ks.forEach((k, j) => {
      const r = ranges[j]!;
      const h = out[k]!;
      const walked = distances[k] || undefined;
      // a hike wholly past the trail's end walks ground nothing measured: no climb, "—",
      // rather than a flat 0. One that runs past it keeps what it walks before.
      const measured = !(line.trailM && r.fromM >= line.trailM);
      h.ascentM = shownHeightM(typed(r, "ascentM"), walked, measured ? climbs[j]?.ascentM : undefined);
      h.descentM = shownHeightM(typed(r, "descentM"), walked, measured ? climbs[j]?.descentM : undefined);
      h.facts = facts[j] ?? null;
      const toM = Math.min(r.toM, chartM);
      const stretch = profileStretch(line.profile, chartM, r.fromM, toM, line.jumpsM);
      const jumpsM = line.jumpsM.filter((m) => m > r.fromM && m < toM).map((m) => m - r.fromM);
      h.profile = stretch.length ? { profile: stretch, fromM: r.fromM, lengthsM: [toM - r.fromM], jumpsM } : null;
    });
  }
  return out;
}

/**
 * Whether two readings of a hike say the same thing, figure for figure and down to every
 * height of its chart. The readings are worked out again whenever a day's rows change, and a
 * row's name or note moves no ground: a reader holding the old reading keeps it, so the
 * day's chart and everything else drawn from it don't redraw for an edit that changed none
 * of it.
 */
export function sameReading(a: HikeReading, b: HikeReading): boolean {
  return sameData(a, b);
}

/** plain data compared by what it holds: numbers and strings, and arrays and objects of them */
function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => k in b && sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** a day's figure, its hikes' together; absent when none of them says */
export function daySum(readings: readonly HikeReading[], k: "distanceM" | "ascentM" | "descentM"): number | undefined {
  let sum: number | undefined;
  for (const r of readings) if (r[k] != null) sum = (sum ?? 0) + r[k]!;
  return sum;
}

type Trip = Parameters<typeof ownTrailM>[0];

/**
 * How far the trip goes, in metres; 0 where nothing says. The one trail's length (ownTrailM),
 * or the days' together when they walk further than it: an itinerary can add up to more than
 * its route (a side trip, an out-and-back to water), and a figure somebody typed is never
 * quietly dropped for one read off a file. The days' are what their rows say, a day placed on
 * the route included: counting only the typed ones left a day drawn on the map out of its own
 * trip's total.
 */
export function tripLengthM(list: Trip): number {
  const days = shownDays(list);
  const main = mainLine(list);
  const trailM = ownTrailM(list);
  const stretches = hikeStretches(days, { main: main?.points ?? [], trailM, routes: trailLines(list.routes) });
  return routeLengthM(trailM, hikeDistances(days, stretches, !!main));
}

/** The trip's headline distance and the unit it reads in: the figure planning mode puts at the
 *  top of the page, and the share page over its trip. */
export function tripHeadline(list: Trip & Pick<Partial<ListMeta>, "trailDistanceUnit">): { value: string; unit: DisplayDistanceUnit } {
  const unit = resolveDistanceUnit(list.trailDistanceUnit);
  // Bare number to one decimal, never a unit switch: formatDistance drops below a
  // kilometre to metres, which is right in prose and wrong beside the headline's
  // own unit control still saying "km".
  return { value: String(Number((tripLengthM(list) / M_PER_UNIT[unit]).toFixed(1))), unit };
}
