// What a day FEELS like, read off the route's stored profile.
//
// Distance, climb and descent are the right inputs for a day and they do not say what the
// day is like: 900 m of climb spread over 20 km is a long gentle morning, and the same 900
// m in 3 km is the haul everyone remembers. The profile knows the difference, and so does
// the elevation at the day's end, which is where you sleep. A per-day terrain INPUT was
// considered and rejected (issue #320): nobody can honestly rate a whole day "rough", and
// a guessed number is the kind of input this app avoids. Everything here is derived,
// marked derived where it is shown, and silent on a day with no distance.
//
// Its own file rather than more of profile.ts on purpose: profile.ts rides the first load
// (the reducer parses a stored profile), and this is read by the Trip tab alone.

import { cutAt } from "./polyline";
import { ASCENT_THRESHOLD_M, SMOOTH_WINDOW, climbScale, elevationAt, gradeSeries, pieceBreaks, smoothPieces } from "./profile";
import type { DayRange } from "./tripPlan";

/** A sustained climb: how far it runs and what it gains. */
export interface Climb {
  lengthM: number;
  gainM: number;
}

export interface DayFacts {
  /** the elevation at the day's end, where you sleep (or where the walk ends) */
  campM: number;
  /** the day's high point */
  highM: number;
  /** the longest sustained climb by gain, when the day has one worth naming */
  climb?: Climb;
  /** its mirror: the longest sustained descent by what it loses (in `gainM`) */
  descent?: Climb;
  /** the steepest stretch, signed (a descent reads negative), and where it is */
  steepest?: { gradePct: number; atM: number };
}

/** Profile-wide work shared by every day cut from the same route. */
interface DayFactsTerrain {
  eased: number[];
  /** the same ground upside down, where a descent is a climb */
  sunk: number[];
  climbScale: number;
  grades: number[];
  /** the samples that start a piece of a route in pieces (pieceBreaks) */
  breaks: ReadonlySet<number>;
}

/** a climb shorter than this is a bump, not a climb worth naming */
const MIN_CLIMB_GAIN_M = 30;

function terrainFor(
  profile: readonly number[],
  routeM: number,
  routeAscentM: number | undefined,
  jumpsM: readonly number[] = [],
): DayFactsTerrain {
  const breaks = pieceBreaks(profile.length, jumpsM, routeM);
  const eased = smoothPieces(profile, SMOOTH_WINDOW, breaks);
  return {
    eased,
    sunk: eased.map((e) => -e),
    climbScale: climbScale(eased, routeAscentM, breaks),
    grades: gradeSeries(profile, routeM, breaks),
    breaks,
  };
}

/**
 * The longest sustained climb between two samples of a smoothed series: the series walked
 * with the ascent hysteresis, a run extending while the ground keeps rising past the
 * threshold and ending when it drops by as much. Run over the series upside down, it is
 * the longest descent, walked in the direction you walk it.
 */
function longestRun(eased: readonly number[], first: number, last: number, stepM: number, scale: number): Climb | undefined {
  let best: Climb | undefined;
  let runStart = first;
  let runLow = eased[first]!;
  let runHigh = eased[first]!;
  let highAt = first;
  const close = () => {
    const gain = (runHigh - runLow) * scale;
    if (gain < MIN_CLIMB_GAIN_M || (best && gain <= best.gainM)) return;
    // Where the climb STARTS and TOPS OUT is read off the series against the threshold,
    // not off where the run happened to open and peak. runStart is wherever the ground
    // last touched a new low, and on a flat approach with any noise at all that is the
    // deepest wobble: kilometres before the climb on a jittery track, at the trailhead
    // under the ±4 m the ascent filter is calibrated against. The foot is the last
    // sample still within the threshold of the run's low, which is where the ground
    // stops being flat; the top is its mirror, the first sample within the threshold of
    // the high, rather than the highest wobble somewhere along a summit plateau.
    let foot = runStart;
    for (let j = runStart; j <= highAt; j++) if (eased[j]! <= runLow + ASCENT_THRESHOLD_M) foot = j;
    let top = highAt;
    for (let j = foot; j <= highAt; j++) {
      if (eased[j]! >= runHigh - ASCENT_THRESHOLD_M) { top = j; break; }
    }
    best = { lengthM: (top - foot) * stepM, gainM: Math.round(gain) };
  };
  for (let i = first + 1; i <= last; i++) {
    const e = eased[i]!;
    if (e > runHigh) {
      runHigh = e;
      highAt = i;
    } else if (runHigh - e >= ASCENT_THRESHOLD_M) {
      // the climb is over: bank it and start looking for the next from here
      close();
      runStart = i;
      runLow = e;
      runHigh = e;
      highAt = i;
    }
    if (e <= runLow && runHigh - runLow < ASCENT_THRESHOLD_M) {
      // still on the way down to, or along the flat before, the foot of the next
      // climb: the climb starts where the ground last stopped falling
      runStart = i;
      runLow = e;
      runHigh = e;
      highAt = i;
    }
  }
  close();
  return best;
}

/**
 * The facts for one day. Null when there is nothing to read: no profile, no route
 * length, or a day that owns no ground.
 *
 * Heights come off the RAW profile (a camp is where the samples say it is; smoothing
 * would move a summit). The climb and the grade come off the SMOOTHED series, the same
 * one the day's climb total and the chart's shading use, so a day's "longest climb"
 * can't claim a gain its own climb figure doesn't. The gain is scaled by the route's
 * full-resolution ascent the way dayClimbs scales, since the stored profile smooths
 * away some real undulation and under-reads a climb by the same share.
 *
 * On a route in pieces (`jumpsM`, as elevationAt takes them), nothing is read across a jump.
 */
export function dayFacts(
  profile: readonly number[],
  routeM: number | undefined,
  range: DayRange,
  routeAscentM?: number,
  prepared?: DayFactsTerrain,
  jumpsM: readonly number[] = [],
): DayFacts | null {
  if (profile.length < 2 || !routeM || !(routeM > 0) || !(range.toM > range.fromM)) return null;
  const n = profile.length;
  const stepM = routeM / (n - 1);
  const fromM = Math.max(0, range.fromM);
  const toM = Math.min(routeM, range.toM);
  if (!(toM > fromM)) return null;
  // a day that starts where a piece does starts at that piece's first sample, not on the last
  // of the one before, which can stand at the same distance
  const [start] = jumpsM.includes(fromM) ? pieceBreaks(n, [fromM], routeM) : [];
  const first = start ?? Math.ceil(fromM / stepM);
  const last = Math.floor(toM / stepM);

  const campM = elevationAt(profile, routeM, toM, jumpsM);
  let highM = Math.max(elevationAt(profile, routeM, fromM, jumpsM, true), campM);
  for (let i = first; i <= last; i++) highM = Math.max(highM, profile[i]!);

  const out: DayFacts = {
    campM,
    highM,
  };

  // the longest climb, and the longest descent: the same walk over the ground upside
  // down. Scaled alike, as the day's climb and drop figures are (dayClimbs).
  if (last > first) {
    const terrain = prepared ?? terrainFor(profile, routeM, routeAscentM, jumpsM);
    const { eased, sunk, climbScale: scale, grades, breaks } = terrain;
    // each piece the day walks on its own, and the longest of theirs
    const walked = cutAt(first, [...breaks].filter((b) => b > first && b <= last), last + 1);
    const longest = (ground: readonly number[]) =>
      walked
        .flatMap(([from, end]) => longestRun(ground, from, end - 1, stepM, scale) ?? [])
        .reduce<Climb | undefined>((best, c) => (best && best.gainM >= c.gainM ? best : c), undefined);
    const climb = longest(eased);
    if (climb) out.climb = climb;
    const descent = longest(sunk);
    if (descent) out.descent = descent;

    // the steepest stretch, off the one grade series the chart shades by
    let steepest: { gradePct: number; atM: number } | undefined;
    for (let i = first; i <= last; i++) {
      const g = grades[i]!;
      if (!steepest || Math.abs(g) > Math.abs(steepest.gradePct)) steepest = { gradePct: g, atM: i * stepM };
    }
    if (steepest && Math.abs(steepest.gradePct) >= 1) out.steepest = { gradePct: Math.round(steepest.gradePct), atM: steepest.atM };
  }
  return out;
}

/**
 * Facts for a whole itinerary. The profile's smoothing, climb calibration and grades
 * are route-wide, so calculate them once rather than once for every day on the Trip tab.
 */
export function dayFactsForRanges(
  profile: readonly number[],
  routeM: number | undefined,
  ranges: readonly DayRange[],
  routeAscentM?: number,
  jumpsM: readonly number[] = [],
): (DayFacts | null)[] {
  const ownsGround = ranges.some((range) => range.toM > range.fromM);
  const prepared = profile.length >= 2 && routeM && routeM > 0 && ownsGround
    ? terrainFor(profile, routeM, routeAscentM, jumpsM)
    : undefined;
  return ranges.map((range) => dayFacts(profile, routeM, range, routeAscentM, prepared, jumpsM));
}
