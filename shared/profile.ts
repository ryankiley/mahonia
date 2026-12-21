// A route's SHAPE, once it is a list of numbers.
//
// Split out of gpx.ts, and the split is a bundle decision rather than a tidiness one.
// Reading a map file — XML dialects, a zip decoder, GeoJSON — is several hundred lines
// that only run when somebody picks a file, yet it sat on the first load of every packing
// list because the reducer imports parseProfile from the same module. So the two halves
// are now two files: this one is arithmetic on a stored profile, for every component that
// draws one; gpx.ts is the file reading, loaded on demand. The reducer reads only the
// stored form, which is profileCodec.ts for the same reason, one level down.
//
// The dependency runs one way ONLY — gpx.ts imports from here, never the reverse. A single
// import back the other way silently drags the whole parser onto the first load again,
// which is exactly the state this split exists to leave.

import { cutAt, segmentAt } from "./polyline";
import { dayRanges } from "./tripPlan";

export { parseProfile, profileToString } from "./profileCodec";

/**
 * How many samples the stored profile keeps.
 *
 * Raised from 96: that was chosen to DRAW with, and it drew fine, but it flattened real
 * terrain — a 3,123 m loop measured only 1,608 m of climb off it, and hovering the chart
 * for a grade needs finer ground than a sample every 700 m. At 240 a 64 km route samples
 * every ~270 m, which is about where a hiker would say the gradient changed.
 *
 * The elevations stored here are RAW, never smoothed. Smoothing exists only inside the
 * ascent arithmetic, where summing noise is the failure; the drawn shape has no business
 * being tidied, and a smoothed profile would invent terrain between samples.
 */
export const PROFILE_SAMPLES = 240;

/**
 * Every point's altitude, in order — with a gap carried from the nearest earlier
 * reading, and a leading gap from the first later one. Empty when no point has one.
 *
 * A watch often has a fix a few seconds before its barometer has settled, and a TCX
 * or GPX writer leaves the tag out of those samples (a FIT writes the format's
 * INVALID value, which fitRoute reads the same way). Read strictly, a handful of such
 * seconds would drop the whole profile and the climb with it — and read as sea level,
 * which is what an absent tag once became, they invented a descent to the coast. The
 * carried reading is what the device's own screen showed in those seconds.
 */
export function filledElevations(points: readonly { ele?: number }[]): number[] {
  const first = points.find((p) => typeof p.ele === "number" && Number.isFinite(p.ele));
  if (!first) return [];
  let last = first.ele!;
  return points.map((p) => (typeof p.ele === "number" && Number.isFinite(p.ele) ? (last = p.ele) : last));
}

/**
 * Getting the ascent right is the whole difficulty of this file, and it takes TWO steps,
 * not one. This is the number people reach for first and it is not sufficient alone.
 *
 * Consumer GPS elevation is noisy to roughly ±5–10 m at 1 Hz. Summed naively, a FLAT
 * 20 km walk "climbs" several hundred metres of pure jitter — and that figure feeds
 * straight into the time and energy estimates, which are most sensitive to climb.
 *
 * A threshold alone does NOT fix it, which is the trap: noise of ±4 m produces 8 m
 * swings between consecutive points, so any threshold below 8 lets every one of them
 * through, and a threshold above 8 starts discarding real terrain. Raising it is a race
 * you lose in both directions.
 *
 * So the series is SMOOTHED first — a centred moving average, which cancels alternating
 * jitter while leaving a sustained climb almost untouched — and the threshold then only
 * has to reject what survives. Together they hold a flat noisy walk at zero and still
 * count a genuine climb in full; there are tests for both.
 *
 * CALIBRATED, not guessed. Swept against a real 64 km alpine loop (3,522 points, ~10,300
 * ft of published gain) the pairing below lands within 0.5%. For reference, from the same
 * track: an unfiltered sum reads +23%, and smoothing with a threshold of 10 reads −11%.
 *
 * A threshold of 8 with NO smoothing also matches that track exactly — and is rejected,
 * because that export's elevation is already clean. It would pass ±4 m of phone jitter
 * straight through, which is the case the filter exists for. The smoothing does the real
 * work; the threshold only sweeps up what survives.
 *
 * The result is a FILTERED ESTIMATE, not a measurement. Both numbers are choices. Say so
 * wherever the figure is shown.
 */
export const ASCENT_THRESHOLD_M = 2;
export const SMOOTH_WINDOW = 5;
/**
 * The spacing the two numbers above were calibrated at, in metres between samples.
 *
 * The window is counted in SAMPLES, so it only smooths the ground it was tuned on if
 * the samples are as far apart as they were then: the Timberline export, 3,522 points
 * over 64 km, one every 18 m. A watch writing every second puts a point every metre
 * or two, and at that density the same window covers a stride rather than a bend, so
 * GPS noise passes through it and the threshold reads it as climb, several times over
 * (a flat 22 km with 4 m of noise came to 4,190 m of ascent at 1.2 m spacing against
 * 267 m at 18 m). gpxStats resamples a denser track to this spacing before measuring,
 * so every source meets the filter in the regime it was tuned for.
 */
export const CLIMB_SAMPLE_M = 18;

/** Centred moving average, edge-clamped so the series keeps its length and its ends.
 *  Exported for shared/dayFacts, which reads the same smoothed ground; the constants
 *  above go with it so a second caller can't smooth by a different rule. */
export function smooth(values: readonly number[], window: number): number[] {
  if (values.length < window) return [...values];
  const half = Math.floor(window / 2);
  const width = half * 2 + 1;
  // Prefix sums keep the centred window linear in profile length. The arithmetic below
  // still repeats each edge value exactly as the former clamped index loop did.
  const sums = [0];
  for (const value of values) sums.push(sums[sums.length - 1]! + value);
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return values.map((_, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(values.length, i + half + 1);
    const inside = sums[to]! - sums[from]!;
    const before = Math.max(0, half - i);
    const after = Math.max(0, i + half - (values.length - 1));
    return (inside + before * first + after * last) / width;
  });
}

/**
 * A profile's height at a fractional sample index, on the straight line between the
 * samples either side, as the chart draws it, clamped to the ends: the one reading of a
 * height between samples, so the day's facts, its chart and the cursor agree.
 */
export function heightAt(profile: readonly number[], f: number): number {
  const n = profile.length - 1;
  if (n < 1) return profile[0] ?? 0;
  const at = Math.max(0, Math.min(n, f));
  const i = Math.min(n - 1, Math.floor(at));
  return profile[i]! + (profile[i + 1]! - profile[i]!) * (at - i);
}

/**
 * The height `alongM` into a profile sampled evenly over `routeM`.
 *
 * `jumpsM`: where a route in pieces breaks, in the same metres (routeCodec's PIECES). Between
 * the last sample of one piece and the first of the next there is no ground, so a height there
 * is one or the other, never on the line between them: read across, a day that ended at one
 * area's trailhead camped partway up to the next area's. At the jump itself it is the end of
 * the piece before, unless `after`, for a stretch that starts there.
 */
export function elevationAt(profile: readonly number[], routeM: number, alongM: number, jumpsM: readonly number[] = [], after = false): number {
  const n = profile.length - 1;
  const f = (alongM / routeM) * n;
  const i = Math.floor(f + AT_SAMPLE);
  // the jump between this sample and the next, where there is one
  const jump = jumpsM.map((m) => (m / routeM) * n).find((j) => i < n && Math.floor(j + AT_SAMPLE) === i);
  if (jump == null) return heightAt(profile, f);
  return profile[f > jump + (after ? -AT_SAMPLE : AT_SAMPLE) ? i + 1 : i]!;
}
/** how near a place is to a sample, in samples, to be at it: what scaling a distance rounds off */
const AT_SAMPLE = 1e-6;

/**
 * One stretch of a route's profile, for the chart on a day's hike row: the profile is
 * sampled evenly over `totalM`, and the stretch from `fromM` to `toM` is sampled again at
 * the same spacing (two samples at least), so its grade reads as the route's chart reads
 * it there. Empty where the stretch owns no ground. `jumpsM` as elevationAt takes them.
 */
export function profileStretch(profile: readonly number[], totalM: number, fromM: number, toM: number, jumpsM: readonly number[] = []): number[] {
  const n = profile.length - 1;
  const end = Math.min(toM, totalM);
  if (n < 1 || !(totalM > 0) || !(end > fromM)) return [];
  const count = Math.max(2, Math.ceil(((end - fromM) / totalM) * n) + 1);
  return Array.from({ length: count }, (_, k) => elevationAt(profile, totalM, fromM + ((end - fromM) * k) / (count - 1), jumpsM, k === 0));
}

/**
 * Ascent and descent over each stretch of a stored profile, given how the ground is
 * divided up — so a day's climb can be READ OFF the route rather than typed.
 *
 * `shares` are each stretch's distance and `routeM` is how long the whole route is. BOTH
 * are needed, and the second is the one it is tempting to leave out: normalising the
 * shares against their OWN sum silently stretches a half-written itinerary across the
 * entire profile. Enter 10 miles of a 40-mile route on day 1 and day 1's stretch ends at
 * the last sample, so it is credited with every metre of climb on the route — a day's
 * climb that happens to equal the trip's, which reads plausible and is nonsense.
 *
 * Ground no day has claimed stays UNCLAIMED. Nothing past the last day's end is
 * attributed to anybody, which is the same thing the chart says by drawing that tail grey.
 *
 * The same smoothing and threshold the whole-track figure uses, applied once across the
 * profile and then attributed to stretches — smoothing per stretch would treat every
 * boundary as an edge and lose a little climb at each one.
 */
export function segmentClimbs(
  profile: readonly number[],
  shares: readonly number[],
  routeM?: number,
): { ascentM: number; descentM: number }[] {
  return rangeClimbsInEasedProfile(smooth(profile, SMOOTH_WINDOW), dayRanges(shares), routeM);
}

/**
 * The pass itself, over each day's STRETCH rather than its share: a day whose walk's ends
 * place it (shared/tripDay tripDayRanges) starts partway along, where the bus left it,
 * and the ground before is nobody's. End to end, it is the pass it always was: one sweep,
 * each sample credited to the stretch it falls in, the reference carried across each
 * boundary so a climb that straddles one isn't lost at it. Where a stretch starts away
 * from where the last ended, the reference starts again with it.
 */
function rangeClimbsInEasedProfile(
  eased: readonly number[],
  ranges: readonly { fromM: number; toM: number }[],
  routeM?: number,
  breaks: ReadonlySet<number> = NO_BREAKS,
): { ascentM: number; descentM: number }[] {
  // The profile is the route's, sampled over the route's length: days typed past its end
  // don't stretch it, they run off it. Sizing it to the furthest day's end instead laid an
  // 8.5-mile profile under 17 miles of days, so typing day 2 halved day 1's descent. Only
  // with no length known are the days the measure.
  const total = routeM ?? ranges.reduce((m, r) => Math.max(m, r.toM), 0);
  const out = ranges.map(() => ({ ascentM: 0, descentM: 0 }));
  if (eased.length < 2 || !ranges.length || !(total > 0)) return out;
  // the sample index a distance along the route falls at, the last for anything past its end
  const at = (m: number) => Math.min(eased.length - 1, Math.round((m / total) * (eased.length - 1)));
  let reference = eased[0]!;
  let lastEnd = 0;
  ranges.forEach((r, k) => {
    const from = at(r.fromM);
    const to = at(r.toM);
    // a blank day owns no ground
    if (!(to > from)) return;
    if (from !== lastEnd) reference = eased[from]!;
    for (let i = from + 1; i <= to; i++) {
      // a route in pieces starts again at each piece: the step up or down to the next piece's
      // first height is nobody's climb (pieceBreaks)
      if (breaks.has(i)) reference = eased[i]!;
      const delta = eased[i]! - reference;
      if (delta >= ASCENT_THRESHOLD_M) {
        out[k]!.ascentM += delta;
        reference = eased[i]!;
      } else if (delta <= -ASCENT_THRESHOLD_M) {
        out[k]!.descentM += -delta;
        reference = eased[i]!;
      }
    }
    lastEnd = to;
  });
  return out.map((s) => ({ ascentM: Math.round(s.ascentM), descentM: Math.round(s.descentM) }));
}

/**
 * Ascent and descent over a whole series of elevations: the smoothing and the threshold
 * above, run end to end with nothing divided up.
 *
 * Shared with the file reader, which measures the same two numbers across a full track
 * rather than across a stored profile — it kept its own copy of this loop, which is two
 * places for the calibration above to be half-changed. The arithmetic is the same either
 * way; only the length of the series differs.
 */
export function totalClimb(elevations: readonly number[]): { ascentM: number; descentM: number } {
  return segmentClimbs(elevations, [1])[0] ?? { ascentM: 0, descentM: 0 };
}

/**
 * Resample elevations evenly along the DISTANCE walked, not along the point index: the
 * stored profile, PROFILE_SAMPLES heights, rounded.
 *
 * Point density is inversely proportional to speed — a recorder logging every second puts
 * far more points on a slow climb than on a fast descent. Sampling by index therefore
 * compresses the climbs and stretches the descents: it draws the wrong mountain.
 */
export function resampleByDistance(cumulative: readonly number[], elevations: readonly number[]): number[] {
  const total = cumulative[cumulative.length - 1] ?? 0;
  if (!(total > 0) || elevations.length < 2) return [];
  const out: number[] = [];
  let j = 0;
  for (let i = 0; i < PROFILE_SAMPLES; i++) {
    const { i: k, f } = segmentAt(cumulative, (total * i) / (PROFILE_SAMPLES - 1), j);
    j = k;
    out.push(Math.round(elevations[j]! + (elevations[j + 1]! - elevations[j]!) * f));
  }
  return out;
}

/**
 * A line's profile and climb from the ground's heights every CLIMB_SAMPLE_M along it (the
 * trails worker's Terrain.heightsAlong, shared/trails/terrain): the profile a file's would be,
 * and the climb measured over the whole series at the spacing its arithmetic is calibrated for.
 *
 * Each piece of the line (routeCodec's PIECES) has its heights and its length, in order: a line
 * of one piece is a list of one. One profile over them all, end to end, and a climb that is each
 * piece's own, summed: the step from one's last height to the next one's first is nobody's. No
 * heights for any one of them is no profile: the rest would be drawn over the wrong ground.
 */
export function profileOfPieces(
  series: readonly (readonly number[])[],
  lengthsM: readonly number[],
): { profile: number[]; ascentM: number; descentM: number } {
  const none = { profile: [], ascentM: 0, descentM: 0 };
  if (!series.length || series.some((s, k) => s.length < 2 || !(lengthsM[k]! > 0))) return none;
  const cum: number[] = [];
  let from = 0;
  let ascentM = 0;
  let descentM = 0;
  series.forEach((s, k) => {
    const lengthM = lengthsM[k]!;
    s.forEach((_, i) => cum.push(from + (i === s.length - 1 ? lengthM : Math.min(i * CLIMB_SAMPLE_M, lengthM))));
    from += lengthM;
    const climb = totalClimb(s);
    ascentM += climb.ascentM;
    descentM += climb.descentM;
  });
  return { profile: resampleByDistance(cum, series.flat()), ascentM, descentM };
}


/**
 * Each day's climb and drop, ready to show — segmentClimbs plus the magnitude correction,
 * in one place because TWO views need the identical number.
 *
 * SHAPE from the profile, MAGNITUDE from the full track. The stored profile is resampled,
 * which is plenty to draw with and too coarse to measure with: it smooths away some of the
 * real undulation, so proportions survive it and totals don't. `routeAscentM` is the climb
 * measured across the whole track, and the correction is scaled from the WHOLE profile —
 * not by forcing the days to sum to it, which would hand a part-written itinerary every
 * foot of the trip's ascent.
 *
 * Without a stored total (a profile from an older list) the shares stand as they are
 * rather than being invented.
 */
export function dayClimbs(
  profile: readonly number[],
  dayDistancesM: readonly number[],
  routeM: number | undefined,
  routeAscentM: number | undefined,
): { ascentM: number; descentM: number }[] {
  return dayClimbsForRanges(profile, dayRanges(dayDistancesM), routeM, routeAscentM);
}

/** dayClimbs, for days cut as stretches of the route (shared/tripDay tripDayRanges) rather
 *  than end to end from their distances: the editor's, the share page's and the
 *  connector's, so a day placed by its walk's ends climbs what it walks.
 *
 *  `jumpsM`: where a route in pieces breaks, in the profile's metres (routeCodec's PIECES).
 *  Each piece is smoothed and measured on its own, so neither the step between two pieces'
 *  heights nor the smoothing across it is anybody's climb. */
export function dayClimbsForRanges(
  profile: readonly number[],
  ranges: readonly { fromM: number; toM: number }[],
  routeM: number | undefined,
  routeAscentM: number | undefined,
  jumpsM: readonly number[] = [],
): { ascentM: number; descentM: number }[] {
  if (!profile.length) return [];
  const breaks = pieceBreaks(profile.length, jumpsM, routeM || ranges.reduce((m, r) => Math.max(m, r.toM), 0));
  // Both calls use the same filtered ground. Keeping the prepared series local avoids
  // smoothing an unchanged route twice whenever an itinerary cell changes.
  const eased = smoothPieces(profile, SMOOTH_WINDOW, breaks);
  const parts = rangeClimbsInEasedProfile(eased, ranges, routeM || undefined, breaks);
  const scale = climbScale(eased, routeAscentM, breaks);
  return parts.map((x) => ({
    ascentM: Math.round(x.ascentM * scale),
    descentM: Math.round(x.descentM * scale),
  }));
}

/**
 * The magnitude correction dayClimbs describes, as a factor: the climb measured across
 * the full track over the climb the smoothed profile shows end to end. 1 when there is
 * no stored total or the profile shows no climb, so the shares stand as they are.
 * Exported for shared/dayFacts, whose longest climb is scaled by the same factor as the
 * day total it sits beside.
 */
export function climbScale(eased: readonly number[], routeAscentM: number | undefined, breaks: ReadonlySet<number> = NO_BREAKS): number {
  const wholeProfileClimb = rangeClimbsInEasedProfile(eased, [{ fromM: 0, toM: 1 }], 1, breaks)[0]!.ascentM;
  return routeAscentM && wholeProfileClimb > 0 ? routeAscentM / wholeProfileClimb : 1;
}

const NO_BREAKS: ReadonlySet<number> = new Set();

/**
 * The samples of a profile that start a piece of a route in pieces: the first sample past
 * each jump (`jumpsM`, in the profile's metres over `totalM`). A sample exactly at a jump is
 * the earlier piece's last, as a distance there is its end (shared/polyline pointAlong).
 */
export function pieceBreaks(samples: number, jumpsM: readonly number[], totalM: number): Set<number> {
  return new Set(jumpsM.map((m) => Math.floor((m / totalM) * (samples - 1) + AT_SAMPLE) + 1).filter((k) => k > 0 && k < samples));
}

/** smooth, piece by piece of a route in pieces (pieceBreaks), so no piece is eased toward
 *  another's heights */
export function smoothPieces(values: readonly number[], window: number, breaks: ReadonlySet<number>): number[] {
  return cutAt(0, [...breaks], values.length).flatMap(([a, b]) => smooth(values.slice(a, b), window));
}


// ---- how hard the ground is ----

/**
 * Where a grade stops being a number and becomes a fact about the day.
 *
 * Published trail standards converge on these: moderate around 6–10%, hard above 10%
 * (Boulder's trail-grade standards, NPS Shenandoah, and the usual backpacking guides).
 * HARD is 10 deliberately — TrailProfile's hover readout already calls 10% steep, and one
 * definition beats two that drift apart.
 *
 * Those figures describe a trail's AVERAGE grade, though, and a profile samples the
 * instantaneous one, which is always steeper. That is why the series is smoothed first
 * (below) rather than banded raw: smoothing pulls a sample back toward the local average
 * the published numbers are actually about, and stops ±5–10 m of GPS noise painting a flat
 * walk as alternating red and grey confetti.
 */
export const GRADE_MODERATE_PCT = 6;
export const GRADE_HARD_PCT = 10;

/**
 * A WIDER window than the ascent arithmetic uses, and deliberately so.
 *
 * SMOOTH_WINDOW is tuned for one job: totalling climb to within half a percent of the
 * published figure. Banding wants something different — a stretch of trail long enough to
 * be worth calling steep. At 5 samples the real Timberline export bands into 51 runs over
 * 39.8 miles, one every three-quarters of a mile, which draws as a barcode rather than as
 * terrain and says nothing a walker could act on.
 *
 * 11 samples is ~2 km on a 40-mile route: about the length of a climb people talk about
 * ("the haul out of the canyon"), and much closer to the AVERAGE grade the published
 * difficulty bands are actually derived from.
 */
const GRADE_WINDOW = 11;

export type GradeBand = "easy" | "moderate" | "hard";

/**
 * Which band a grade falls in. Direction-agnostic: a 15% descent is hard on the knees the
 * way a 15% climb is on the lungs.
 *
 * Exported because the hover readout colours a single grade with it. That used to be a
 * second two-branch copy of the thresholds inside the chart, which is one edit away from a
 * tooltip that disagrees with the ground it is pointing at.
 */
export function gradeBandFor(gradePct: number): GradeBand {
  const g = Math.abs(gradePct);
  if (g >= GRADE_HARD_PCT) return "hard";
  if (g >= GRADE_MODERATE_PCT) return "moderate";
  return "easy";
}

/**
 * The grade at every sample, as a percentage — ONE series, so everything that talks about
 * steepness is talking about the same numbers.
 *
 * This exists because the shading and the hover readout disagreed on screen: the readout
 * differenced the RAW profile and reported −19% at a point the shading had banded as easy,
 * because the shading was reading a smoothed series. Both were defensible and the pair was
 * incoherent. A reader pointing at a stretch and being told two different things about it
 * is worse than either answer being slightly off.
 *
 * Central difference over the smoothed series: steadier on noisy ground than looking one
 * sample ahead, and it doesn't lurch at the ends, where it falls back to the one neighbour
 * that exists.
 *
 * A route in pieces (`breaks`, pieceBreaks) is graded a piece at a time, each piece's ends as
 * the series' own: the step between two pieces' heights is no slope anyone walks.
 */
export function gradeSeries(profile: readonly number[], totalDistanceM: number, breaks: ReadonlySet<number> = NO_BREAKS): number[] {
  if (profile.length < 2 || !(totalDistanceM > 0)) return [];
  const runM = totalDistanceM / (profile.length - 1);
  if (!(runM > 0)) return [];
  const eased = smoothPieces(profile, GRADE_WINDOW, breaks);
  return eased.map((_, i) => {
    const lo = breaks.has(i) ? i : Math.max(0, i - 1);
    const hi = breaks.has(i + 1) ? i : Math.min(eased.length - 1, i + 1);
    const run = runM * (hi - lo);
    return run > 0 ? ((eased[hi]! - eased[lo]!) / run) * 100 : 0;
  });
}

/**
 * The profile cut into runs of like difficulty — `[from, to]` sample indices, inclusive,
 * each meeting the next so a renderer can draw them without a hairline of background between.
 *
 * Lives here rather than in the component because it is arithmetic on the same smoothed
 * series everything else here reads, and both the shading and anything else that wants to
 * say "how much of this route is steep" must agree on one answer.
 */
export function gradeRuns(
  profile: readonly number[],
  totalDistanceM: number,
  breaks: ReadonlySet<number> = NO_BREAKS,
): { from: number; to: number; band: GradeBand }[] {
  const grades = gradeSeries(profile, totalDistanceM, breaks);
  if (!grades.length) return [];
  // Banded on the ROUNDED grade, because that is the number a reader can see. The readout
  // prints "10%" for a true 9.6, and if the fill banded the raw value the label and the
  // ground beneath it would disagree at every threshold — the same incoherence one level
  // down from the one gradeSeries exists to fix.
  const bandAt = (i: number): GradeBand => gradeBandFor(Math.round(grades[i]!));

  const out: { from: number; to: number; band: GradeBand }[] = [];
  let start = 0;
  let current = bandAt(0);
  for (let i = 1; i < profile.length; i++) {
    const b = bandAt(i);
    if (b === current) continue;
    out.push({ from: start, to: i, band: current }); // `to: i`, so runs share a sample
    start = i;
    current = b;
  }
  out.push({ from: start, to: profile.length - 1, band: current });
  return out;
}

/** How much of the route falls in each band, in metres — for the spoken description. */
export function gradeSpread(
  profile: readonly number[],
  totalDistanceM: number,
  breaks: ReadonlySet<number> = NO_BREAKS,
): Record<GradeBand, number> {
  const spread: Record<GradeBand, number> = { easy: 0, moderate: 0, hard: 0 };
  const per = totalDistanceM / (profile.length - 1);
  for (const r of gradeRuns(profile, totalDistanceM, breaks)) spread[r.band] += (r.to - r.from) * per;
  return spread;
}
