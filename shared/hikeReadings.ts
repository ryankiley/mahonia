// WHAT EACH HIKE IS LIKE: how far it walks, what it climbs and drops, the facts of its
// ground and its stretch of the elevation chart, each read off the trail it walks
// (shared/hikes). A day's figures are its hikes' together.
//
// The editor's Trip tab, the share page's Trip view and the connector all read a hike from
// here, so the three can't say different things about one walk.

import { dayFactsForRanges, type DayFacts } from "./dayFacts";
import type { HikeStretch, TrailLine } from "./hikes";
import { typedOf } from "./hikes";
import { dayClimbsForRanges, profileStretch } from "./profile";
import { shownHeightM } from "./tripPlan";
import type { TripDay } from "./types";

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
  const distances = stretches.map((s) =>
    lines.main
      ? s.placed || s.piece
        ? s.toM - s.fromM
        : typed(s, "distanceM")
      : (typed(s, "distanceM") ?? (s.routeId ? s.toM - s.fromM : undefined)),
  );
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
