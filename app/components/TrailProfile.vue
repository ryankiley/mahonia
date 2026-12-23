<script setup lang="ts">
import { counted } from "~~/shared/tidyText";
import {
  formatDistance,
  formatDistancePadded,
  heightUnitFor,
  heightValue,
  type DisplayDistanceUnit,
} from "~~/shared/trailDistance";
import { dayRanges } from "~~/shared/tripPlan";
// gradeBandFor is the function the BARS band by, not a second copy of its two
// thresholds — so the number under the cursor and the colour under the cursor can never
// disagree about what "steep" means. There used to be a STEEP_PCT in this file saying 10
// as well; two constants holding one idea is how a chart starts contradicting its tooltip.
import { elevationAt, gradeBandFor, gradeSeries, gradeSpread, pieceBreaks } from "~~/shared/profile";
import { cutAt, metreOn } from "~~/shared/polyline";

// The route's shape.
//
// BARS, each as tall as its ground, grey but for the steep ones (Ryan, 2026-12-22). It was
// a line in the day's colour over a faint wash of difficulty, and the wash had to stay
// faint for the line to read; the bars turn that round, so where it gets hard is the one
// thing the chart says. Moderate ground had an orange of its own and lost it: it came and
// went a bar or two at a time and made the chart busy. The days aren't drawn either, since
// each has a chart of its own below and its colour on the map; they are here for the one
// picked under the map, which the rest of the route fades around.
//
// The bars are not elements: one path holds a day's steep bars and one the rest, so a
// long route costs a dozen nodes rather than a node a bar.
//
// Two ceilings, so this doesn't become a charting layer:
//   1. The only elements inside are <title>, <desc>, <path>, <line> and <ellipse>. The
//      last two are the CURSOR and where you are, and the list is written down here so
//      widening it stays a decision rather than a drift.
//      (An <ellipse> rather than a <circle> because the box is stretched; see the dot.)
//   2. No <text>. preserveAspectRatio="none" stretches glyphs — every label lives in HTML.
const props = defineProps<{
  /** elevations in metres, evenly spaced BY DISTANCE (see shared/gpx.ts) */
  profile: number[];
  /** each day's distance in metres, in order — the cuts along the x axis */
  dayDistancesM: number[];
  /** each day's stretch, where the days don't run end to end: a day placed by its walk's
   *  ends starts where its bus left it (shared/tripDay tripDayRanges) */
  ranges?: { fromM: number; toM: number }[];
  distanceUnit: DisplayDistanceUnit;
  /** the length the profile is sampled over: the route's, never the days' sum past it */
  totalDistanceM: number;
  /** where a route in pieces breaks, in the same metres (shared/polyline jumpsOnTrailM): the
   *  drawing stops there and starts again across HIKE_GAP_PX, with no slope from one hike's
   *  height to the next's */
  jumpsM: readonly number[];
  /** the route's climb and drop, at FULL track resolution — see ListMeta.trailAscentM */
  ascentM?: number;
  descentM?: number;
  /** where on the route a one-day chart starts, so its cursor says where on the route it
   *  is: the trace is the route's distance, not the chart's */
  fromM?: number;
  /**
   * The day picked under the map (DayKey), by index: its stretch keeps its strength and the
   * rest of the route fades (Ryan, 2026-12-07: "have the map only show that one day"). Null or
   * absent: every day.
   */
  focusDay?: number | null;
  /**
   * Where you are on the route, in its metres, once the map's "Show my location" has put
   * you on it (app/composables/useHere): the chart marks the spot in the map dot's blue,
   * so the climb still ahead reads off the bars past it. Null off the route or with the
   * button off.
   */
  hereM?: number | null;
}>();

/**
 * WHERE ON THE ROUTE THE CURSOR IS, for anything drawing that same route alongside.
 *
 * A DISTANCE, not a coordinate — which is the only thing this chart actually knows. It has
 * no geography at all: it holds elevations sampled evenly by distance and has never seen a
 * latitude. The map has the geography and no readout. So each says the half it is sure of
 * and they meet on chainage, which is the same currency a waypoint is stored in.
 *
 * Null when nothing is being traced, so a listener can clear rather than having to guess
 * from a stale value.
 */
const emit = defineEmits<{ trace: [alongM: number | null] }>();

// A unitless drawing space. X is 0–1000, Y is 0–200, and CSS decides the physical size.
// One thing is measured, the drawing's box, because the bars, the gaps and the dots are
// in real pixels (see barPx).
const VB_W = 1000;
const VB_H = 200;
// A dot's radius (the cursor's, yours), in real pixels: in the drawing's own units it shrank
// with the chart, to nearly nothing on a phone.
const DOT_PX = 4.5;
/** How near an end the cursor has to be before the readout hangs from that edge instead of
 *  centring. A fraction of the track, so it costs no measurement — see .tprofile__read. */
const EDGE_F = 0.15;
/** How near the summit or the low point, in pixels, the cursor comes before it snaps to it */
const SNAP_PX = 6;

const lo = computed(() => Math.min(...props.profile));
const hi = computed(() => Math.max(...props.profile));
// WHERE the extremes are, not just what they are — the scrubber names them in place.
// First occurrence: a plateau at the summit has one summit as far as a label is concerned.
const hiIdx = computed(() => props.profile.indexOf(hi.value));
const loIdx = computed(() => props.profile.indexOf(lo.value));
/** Less between the lowest point and the highest than a GPS is out by standing still. The box is
 *  filled whatever the range, so that much drew a beach as a mountain, and none at all as a bare
 *  rule across an empty box (Ryan, 2026-12-21: "these no elevation change profiles look funny").
 *  There is no shape to show, so none is drawn. */
const FLAT_M = 10;
const flat = computed(() => hi.value - lo.value < FLAT_M);
const span = computed(() => Math.max(1, hi.value - lo.value));

/**
 * The drawing's box on screen. Until it is measured (and on the server) a typical panel's, so
 * the first paint is already close.
 */
const widthPx = ref(640);
/** width/height of the drawing, which turns pixels across into pixels down (pxH) */
const aspect = ref(640 / 92);
/** pixels → viewBox units, across and down */
const pxW = (px: number) => (px * VB_W) / widthPx.value;
const pxH = (px: number) => (px * VB_H * aspect.value) / widthPx.value;

/**
 * THE SPACE BETWEEN TWO HIKES, in real pixels: where the route breaks, the next one stands
 * apart as a hike of its own on the one chart (Ryan, 2026-12-22: "don't make two stacked charts
 * just make it obviously two hikes side by side"). The ground gives up the width, evenly, so a
 * mile is as wide on every hike; past GAPS_MAX_F of the chart the gaps share that, so a trip of
 * many hikes on a phone is still mostly ground.
 */
const HIKE_GAP_PX = 24;
const GAPS_MAX_F = 0.2;
/** where the hikes part, in metres; none at the chart's own ends */
const cuts = computed(() => props.jumpsM.filter((m) => m > 0 && m < props.totalDistanceM));
/** one gap, in viewBox units */
const gapW = computed(() => (cuts.value.length ? Math.min(HIKE_GAP_PX / widthPx.value, GAPS_MAX_F / cuts.value.length) * VB_W : 0));
/** the ground's width, less the gaps */
const groundW = computed(() => VB_W - gapW.value * cuts.value.length);
/** A distance → x. Where two hikes part, the end of the one before, or, `after`, the start of
 *  the next. */
const toX = (m: number, after = false) =>
  (m / props.totalDistanceM) * groundW.value + gapW.value * cuts.value.filter((c) => (after ? m >= c : m > c)).length;
/** x → the ground there, and which hike's: in a gap, the nearer hike's end. */
function groundAt(xv: number): { m: number; piece: number } {
  const piece = cuts.value.filter((c) => xv > toX(c) + gapW.value / 2).length;
  const from = cuts.value[piece - 1] ?? 0;
  const to = cuts.value[piece] ?? props.totalDistanceM;
  const m = ((xv - gapW.value * piece) / groundW.value) * props.totalDistanceM;
  return { m: Math.min(to, Math.max(from, m)), piece };
}

/** a sample's distance along */
const sampleM = (i: number) => (i / (props.profile.length - 1)) * props.totalDistanceM;
const x = (i: number) => toX(sampleM(i));
/**
 * Elevation → y, with FLOOR ROOM under the lowest point: 80% of the height, with 14% beneath,
 * so the bar at the route's low point is still tall enough to be one.
 */
const y = (ele: number) => VB_H * (0.86 - ((ele - lo.value) / span.value) * 0.8);

/**
 * Each day's stretch of the drawing, in viewBox x, by cumulative distance — so a long day
 * owns more of the picture than a short one, which is the whole point of cutting it this
 * way. The ground no day has reached yet is the last stretch, as day -1.
 */
const daySpans = computed(() => {
  // The ROUTE's length is the denominator, not the sum of the days — so a day covering 4
  // miles of a 20-mile route owns a fifth of the picture, and the sixteen miles nobody has
  // claimed yet stay visibly unclaimed. Sizing to the sum instead would stretch that one
  // day across the whole chart and quietly assert a plan that doesn't exist. Nor the
  // larger of the two: days typed past the route's end have no profile to draw, and sizing
  // to them laid an 8.5-mile profile under 17 miles of days.
  const total = props.totalDistanceM;
  if (!(total > 0)) return [];
  // the same cut the map's legs and the panel's pins use (shared/tripDay tripDayRanges)
  const ranges = props.ranges ?? dayRanges(props.dayDistancesM);
  const spans: { index: number; fromM: number; toM: number }[] = [];
  let claimed = 0;
  ranges.forEach((r, k) => {
    // a blank day owns no ground, so it has no stretch to draw, and nor does a day wholly
    // past the route's end
    if (!(r.toM > r.fromM) || r.fromM >= total) return;
    // ground between two days that nobody walks (the bus between them) is unclaimed, grey
    // as the tail is
    if (r.fromM > claimed + 1) spans.push({ index: -1, fromM: claimed, toM: r.fromM });
    spans.push({ index: k, fromM: r.fromM, toM: Math.min(r.toM, total) });
    claimed = Math.max(claimed, r.toM);
  });
  if (claimed < total) spans.push({ index: -1, fromM: claimed, toM: total });
  // a stretch across a break in the route is drawn as the pieces it is
  return spans.flatMap((s) =>
    cutAt(s.fromM, cuts.value.filter((c) => c > s.fromM && c < s.toM), s.toM).map(([a, b]) => ({ index: s.index, xa: toX(a, true), xb: toX(b) })),
  );
});
/** the samples that start a piece of a route in pieces */
const breaks = computed(() => pieceBreaks(props.profile.length, props.jumpsM, props.totalDistanceM));

/** Whether a stretch steps back for the day picked under the map: every other day's, and the
 *  ground no day walks (-1). */
const muted = (index: number) => props.focusDay != null && index !== props.focusDay;

/**
 * A bar, and the space after it, in real pixels, so a narrow chart draws fewer bars rather than
 * ever thinner ones. Narrow on purpose: the floor is the route's low point and not sea level,
 * and wide bars read as amounts to compare from zero where narrow ones read as ground.
 *
 * One step slimmer on a phone: at 4px a 40-mile route had a bar a mile there, and a short steep
 * climb averaged away into its neighbours.
 */
const BAR_PX = 4;
const BAR_SLIM_PX = 3;
/** The chart's width, not the window's, under which its bars are the slim ones. */
const SLIM_UNDER_PX = 480;
const barPx = computed(() => (widthPx.value < SLIM_UNDER_PX ? BAR_SLIM_PX : BAR_PX));

const svgRef = useTemplateRef<SVGSVGElement>("svgRef");
let sizer: ResizeObserver | undefined;
watch(
  svgRef,
  (el) => {
    sizer?.disconnect();
    if (!el || typeof ResizeObserver === "undefined") return;
    sizer = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0;
      const h = entry?.contentRect.height ?? 0;
      if (w > 0) widthPx.value = w;
      if (w > 0 && h > 0) aspect.value = w / h;
    });
    sizer.observe(el);
  },
  { immediate: true },
);
onBeforeUnmount(() => sizer?.disconnect());

/** The ground's height `xv` across the drawing, which its bars, its cursor and the dot that
 *  marks you all read: where two hikes part, the one's `xv` is on. */
function heightOn(xv: number): number {
  const { m, piece } = groundAt(xv);
  return elevationAt(props.profile, props.totalDistanceM, m, props.jumpsM, m === cuts.value[piece - 1]);
}
/**
 * The grade at every sample: ONE series, which the bars and the readout both take from, so the
 * number under the cursor can't contradict the colour under it.
 */
const grades = computed(() => gradeSeries(props.profile, props.totalDistanceM, breaks.value));
const gradeOn = (xv: number) =>
  grades.value[Math.round((groundAt(xv).m / props.totalDistanceM) * (props.profile.length - 1))] ?? 0;

/** Judged on the ROUNDED grade, the one the readout prints, so a bar and its number agree. */
const isSteep = (grade: number) => gradeBandFor(Math.round(grade)) === "hard";

/** How many places across a bar its height and grade are averaged from: one alone would drop
 *  whatever the samples either side of it say. */
const BAR_READS = 6;
interface Bar { xa: number; xb: number; top: number; grade: number; steep: boolean }

/** Each hike as its bars: as many as fit at barPx with as much space between, then eased to
 *  fill it exactly. Spaced over the hike and not the day, so they run on across a night as one
 *  walk (Ryan, 2026-12-22) and are all one width however short the days. */
const hikeBars = computed(() => {
  if (props.profile.length < 2 || !(props.totalDistanceM > 0)) return [];
  return cutAt(0, cuts.value, props.totalDistanceM).map(([a, b]) => {
    const xa = toX(a, true);
    const xb = toX(b);
    const gap = pxW(barPx.value);
    const count = Math.max(1, Math.round((xb - xa + gap) / (gap * 2)));
    // where a hike is too short for a bar and its space, the bar is all of it
    const step = (xb - xa + gap) / count;
    const w = step - gap;
    return Array.from({ length: count }, (_, k): Bar => {
      const from = xa + k * step;
      let ele = 0;
      let grade = 0;
      for (let r = 0; r < BAR_READS; r++) {
        const at = from + ((r + 0.5) / BAR_READS) * w;
        ele += heightOn(at) / BAR_READS;
        grade += gradeOn(at) / BAR_READS;
      }
      return { xa: from, xb: from + w, top: y(ele), grade, steep: isSteep(grade) };
    });
  });
});

/** Whose ground a bar is, by its middle: where two days walk the same ground, the picked one's,
 *  else the later's. */
function dayOf(b: Bar): number {
  const mid = (b.xa + b.xb) / 2;
  const over = daySpans.value.filter((s) => mid >= s.xa && mid <= s.xb);
  return (over.find((s) => s.index === props.focusDay) ?? over.at(-1))?.index ?? -1;
}

/** The bars a day at a time, broken where a hike is, so a picked day's can stay as the rest fade. */
const dayRuns = computed(() => {
  if (!props.dayDistancesM.length) return [];
  return hikeBars.value.flatMap((bars) => {
    const runs: { index: number; bars: Bar[] }[] = [];
    for (const b of bars) {
      const index = dayOf(b);
      const last = runs.at(-1);
      if (last?.index === index) last.bars.push(b);
      else runs.push({ index, bars: [b] });
    }
    return runs;
  });
});

const num = (v: number) => v.toFixed(1);
/** One bar, a pill: round at both ends, the radius counted each way since the box is stretched. */
function barPath(b: Bar): string {
  const rx = (b.xb - b.xa) / 2;
  const ry = Math.min((rx * aspect.value * VB_H) / VB_W, (VB_H - b.top) / 2);
  const arc = `A${num(rx)},${num(ry)} 0 0 1 `;
  const head = num(b.top + ry);
  const foot = num(VB_H - ry);
  return `M${num(b.xa)},${foot}V${head}${arc}${num(b.xb)},${head}V${foot}${arc}${num(b.xa)},${foot}Z`;
}

/** The bar at `xv`, or the nearest to it from a gap. Null before there are any. */
function barAt(xv: number): Bar | null {
  const off = (b: Bar) => Math.max(b.xa - xv, xv - b.xb, 0);
  let best: Bar | null = null;
  for (const run of dayRuns.value) for (const b of run.bars) if (!best || off(b) < off(best)) best = b;
  return best;
}
/** Where a mark on bar `b` is drawn: down its middle, its dot in the bar's round head. Between
 *  two bars a dot cut a corner off each. What the mark SAYS stays as fine as the pointer. */
function markOn(b: Bar): { x: number; y: number } {
  const rx = (b.xb - b.xa) / 2;
  return { x: b.xa + rx, y: b.top + (rx * aspect.value * VB_H) / VB_W };
}

/** The bars as they're drawn: on each stretch, a path for the steep ones and one for the rest. */
const barFills = computed(() =>
  dayRuns.value.flatMap((run, i) =>
    [false, true].flatMap((steep) => {
      const d = run.bars.filter((b) => b.steep === steep).map(barPath).join("");
      return d ? [{ key: `${i}-${steep}`, d, steep, day: run.index }] : [];
    }),
  ),
);

// The spoken version carries the facts the shape encodes — a profile has no legend, so
// this has to be stronger than CategoryBar's bare "Weight by folder". Built from the same
// formatter the figures above use, so the two can't drift.
const description = computed(() => {
  // the SAME formatter the visible row uses — the spoken description and the printed
  // figures must not disagree about which unit the route is in
  const range = `from ${asHeight(lo.value)} to ${asHeight(hi.value)} ${heightUnit.value}`;
  const len = formatDistance(props.totalDistanceM, props.distanceUnit);
  const n = props.dayDistancesM.length;
  const climb = props.ascentM ? ` ${asHeight(props.ascentM)} ${heightUnit.value} of climb and ${asHeight(props.descentM ?? 0)} ${heightUnit.value} of descent.` : "";
  // The bars' colour is the only place difficulty is stated, and a profile has no legend and
  // no <text> — so the spoken version has to carry it in figures. Proportions, not colour
  // names: "6.2 mi of it steep" is the fact; "red" is how it happens to be drawn.
  const spread = gradeSpread(props.profile, props.totalDistanceM, breaks.value);
  const hard = spread.hard > 0 ? `${formatDistance(Math.round(spread.hard), props.distanceUnit)} of it steep going` : "";
  const mod = spread.moderate > 0 ? `${formatDistance(Math.round(spread.moderate), props.distanceUnit)} moderate` : "";
  const going = [hard, mod].filter(Boolean).join(" and ");
  return `Elevation profile: ${len}, ${range}, across ${counted(n, "day")}.${climb}${going ? ` ${going}.` : ""}`;
});

/**
 * Heights read in feet on a miles list and metres on a kilometres one — the rule lives in
 * shared/trailDistance.ts, because the plan's chips and the shared view's itinerary print
 * the same figures and must reach the same answer.
 *
 * The high and low come from the PROFILE rather than being stored, unlike the climb: a
 * peak is a sampled elevation, and resampling keeps those. It's the cumulative gain that
 * a coarse profile destroys, because that sums every wiggle.
 */
const heightUnit = computed(() => heightUnitFor(props.distanceUnit));
const asHeight = (m: number) => heightValue(m, props.distanceUnit);

/**
 * The same three figures, formatted to be READ WHILE MOVING.
 *
 * Scrubbing is a continuous gesture and the readout was rewriting itself faster than
 * anyone can take a number off it. Three separate causes, and only one of them was
 * decimals:
 *
 * 1. The strings changed WIDTH. formatDistance strips a trailing zero, so "9.9 mi"
 *    became "10 mi" — one character narrower — and the whole label, which is centred on
 *    the cursor, jumped sideways at the moment you crossed 10. Fixed decimals keep the
 *    width constant so only the digits move.
 * 2. Elevation was quoted TO THE FOOT. Consumer GPS elevation is noisy to ±5–10 m, and
 *    the day rows already round feet to the nearest 10 for exactly this reason — the
 *    hover readout was the one place still claiming a precision nothing has, and it
 *    flickered through four digits a sample to do it.
 * 3. Grade at one decimal is mostly noise. It is a difference between two neighbouring
 *    samples, so its last digit is the least stable number on screen and the one the eye
 *    is drawn to. Whole percent says the same thing and holds still.
 *
 * Nothing here changes what is measured — only how many of its digits are asserted.
 */
// formatDistancePadded IS the fixed-decimal reading — the same one the waypoint rows
// use for their column, and for the same width-holding reason
const readDistance = (m: number) => formatDistancePadded(m, props.distanceUnit);
// its OWN metric step (5 m), coarser than the day rows' heightStepFor: a figure
// rewritten under a moving cursor has to hold still, where a stated one can be exact
const readHeight = (m: number) =>
  heightValue(m, props.distanceUnit, props.distanceUnit === "mi" ? 10 : 5);
const readGrade = (pct: number) => {
  // Sign from the ROUNDED value, not the raw one: taking it from the raw grade printed
  // "−0%" for anything between −0.5 and 0, which asserts a direction and then denies it.
  const v = Math.round(pct);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}%`;
};

/**
 * Reading a point off the chart.
 *
 * The shape can't be measured — the vertical exaggeration is whatever the container is —
 * so hovering is how a grade or a height becomes readable at all, rather than guessed at
 * from the silhouette. That's also why this is a POINTER readout and not axis labels: it
 * answers "what is it here", which the picture genuinely knows, instead of implying the
 * whole shape can be measured, which it can't.
 */
const hoverX = ref<number | null>(null);

/**
 * Touch needs THREE things a mouse doesn't, and the chart read as broken without them —
 * it only tracked when the finger happened to be right on the line.
 *
 * 1. The gesture has to be ours. `touch-action` defaults to `auto`, so the browser treats
 *    a drag as a possible page scroll, waits, and then fires `pointercancel` — the readout
 *    dies mid-scrub. The CSS claims horizontal movement and leaves `pan-y` alone, so a
 *    vertical swipe still scrolls the page: you can read the route without trapping the
 *    reader on a 56px-tall element.
 * 2. First contact has to read. There is no hover on touch, so `pointermove` alone means
 *    the first thing a tap does is nothing.
 * 3. The scrub has to survive leaving the box. The chart is short and a finger wanders;
 *    capturing the pointer keeps the reading alive until release instead of dropping out
 *    the moment it strays above the bars.
 */
function onDown(e: PointerEvent) {
  if (e.pointerType !== "mouse") {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  onMove(e);
}
// A mouse never presses to read, so a release must not clear what hovering is still showing.
function onRelease(e: PointerEvent) {
  if (e.pointerType !== "mouse") hoverX.value = null;
}

function onMove(e: PointerEvent) {
  const el = svgRef.value;
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!(r.width > 0)) return;
  const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  // where the pointer is, between samples too: a day's chart holds a couple of dozen, and
  // read only at them the cursor jumped half a mile at a time (Ryan, 2026-12-06: "not very
  // granular hover states. very spaced apart")
  hoverX.value = f * VB_W;
}
const onLeave = () => (hoverX.value = null);

/**
 * Evenly spaced marks across the drawing, each the distance over it. CSS decides how many are
 * shown; this just supplies the full set.
 *
 * TWENTY-FIVE, and the number is doing work. Every count shown has to contain the start,
 * the midpoint and the end, and each has to be a subset of the next so no mark ever
 * appears at one width and vanishes at another — which means the counts must all divide
 * the same span. 24 divides by 12, 6 and 4, so 3, 5 and 7 marks all fall out of one array
 * and all include index 0, 12 and 24.
 *
 * Rendering 9 instead (the first thing I tried) only offered 3, 5 and 9, because 8 has no
 * factor giving seven. That forced a jump from 5 straight to 9, which was too dense for
 * the column — and the column is the real constraint: it caps at ~85rem, so the chart is
 * 1333px wide on a 2560px monitor and exactly as wide on a 3440px one. There is no width
 * to grow into, so the top rung has to be chosen to look right at that one size.
 */
const scaleTicks = computed(() =>
  Array.from({ length: 25 }, (_, i) => Math.round(groundAt((VB_W * i) / 24).m)),
);
/** Where the route breaks, each hike under a scale of its own, from 0 to its own length: a sum
 *  running on across a drive is a distance nobody walks (Ryan, 2026-12-22: "not sure I agree
 *  with showing it as cumulative mileage vs new mileage per hike"). A route walked straight
 *  through keeps the one scale above, over all its days. */
const hikeScales = computed(() =>
  cutAt(0, cuts.value, props.totalDistanceM).map(([from, to]) => ({
    lengthM: to - from,
    left: `${(toX(from, true) / VB_W) * 100}%`,
    width: `${((toX(to) - toX(from, true)) / VB_W) * 100}%`,
  })),
);

const hover = computed(() => {
  const raw = hoverX.value;
  if (raw == null || !dayRuns.value.length) return null;
  // SNAPS to the summit and the low point when you come within SNAP_PX of them.
  //
  // A tolerance was needed either way — at 240 samples across the column a single index is
  // a ~5px target, and a label nobody can land on is decoration. But tolerating without
  // snapping meant the readout said "highest" while showing a NEIGHBOUR's elevation:
  // 7,290 ft on a 7,316 ft summit, the label contradicting its own number. Snapping fixes
  // that and buys the nicer behaviour anyway — the two points worth finding on a profile
  // are slightly magnetic.
  // the magnet is in pixels, so a day's chart, its samples far apart, pulls no harder
  const near = (idx: number) => Math.abs(raw - x(idx)) * (widthPx.value / VB_W) <= SNAP_PX;
  const extreme = near(hiIdx.value) ? "highest" : near(loIdx.value) ? "lowest" : null;
  const { m, piece } = groundAt(extreme ? x(extreme === "highest" ? hiIdx.value : loIdx.value) : raw);
  const at = toX(m, m === cuts.value[piece - 1]);
  // the height between the two samples either side, finer than the bar it's over
  const ele = heightOn(at);
  const bar = barAt(at);
  if (!bar) return null;
  return {
    extreme,
    ...markOn(bar),
    distanceM: metreOn(piece, cuts.value, m),
    // what's read out: how far into this hike, as its scale counts
    walkedM: m - (cuts.value[piece - 1] ?? 0),
    ele,
    // the bar's own grade, so the number is the one its colour was picked from
    grade: bar.grade,
  };
});

/** Where you are, on the chart: the hereM prop's bar, or null when it's
 *  off this chart (a day's chart, and you on another day). */
const you = computed(() => {
  if (props.hereM == null || props.profile.length < 2 || !(props.totalDistanceM > 0)) return null;
  const along = props.hereM - (props.fromM ?? 0);
  if (along < 0 || along > props.totalDistanceM) return null;
  const bar = barAt(toX(along));
  return bar && markOn(bar);
});

// Fired from a WATCHER, not written into the readout above: the parent is being told the
// pointer moved, which is an event, and `hover` is a computed that must stay free of side
// effects or it fires again for every reader that touches it. Watching the distance alone
// also means the snap to a summit (see `hover`) reaches the map for free — the chart and
// the ground agree about which point is being read, including when it magnetises.
watch(
  () => hover.value?.distanceM ?? null,
  (alongM) => emit("trace", alongM == null ? null : (props.fromM ?? 0) + alongM),
);

const id = useId();
</script>

<template>
  <figure
    v-if="dayRuns.length && !flat"
    class="tprofile-wrap"
    @pointermove="onMove"
    @pointerleave="onLeave"
    @pointerdown="onDown"
    @pointerup="onRelease"
    @pointercancel="onRelease"
  >
    <svg
      ref="svgRef"
      class="tprofile"
      :viewBox="`0 0 ${VB_W} ${VB_H}`"
      preserveAspectRatio="none"
      role="img"
      :aria-labelledby="`${id}-t ${id}-d`"
    >
      <title :id="`${id}-t`">Elevation profile</title>
      <desc :id="`${id}-d`">{{ description }}</desc>
      <path
        v-for="b in barFills"
        :key="b.key"
        :d="b.d"
        class="tprofile__bars"
        :class="{ 'is-hard': b.steep, 'is-muted': muted(b.day) }"
      />
      <!-- YOU, under the cursor's marks so a scrub still reads over it: a rule down to a dot in
           the map dot's blue, the dot round as the cursor's is. -->
      <line
        v-if="you"
        :x1="you.x"
        :x2="you.x"
        y1="0"
        :y2="you.y"
        class="tprofile__you-line"
        vector-effect="non-scaling-stroke"
      />
      <ellipse
        v-if="you"
        :cx="you.x"
        :cy="you.y"
        :rx="pxW(DOT_PX)"
        :ry="pxH(DOT_PX)"
        class="tprofile__you"
      />
      <!-- THE DOT FIRST, THE LINE OVER IT. The dot wears a paper-coloured casing so it
           reads against the bars it sits on, and painted last that casing rubbed out the
           length of dotted line it covered — the cursor appeared to stop dead a few pixels
           short of the route and pick up again below. Drawn underneath, the casing still
           separates the dot from the line it marks and the cursor stays one unbroken run.
           -->
      <!-- Where the cursor meets the route. The box is stretched, so a <circle> would render as
           an ellipse; the radius is counted each way to come out round. -->
      <ellipse
        v-if="hover"
        :cx="hover.x"
        :cy="hover.y"
        :rx="pxW(DOT_PX)"
        :ry="pxH(DOT_PX)"
        class="tprofile__dot"
      />
      <!-- The cursor's own position on the route. A <line>, which is inside this file's
           stated ceiling of title/desc/path/line; non-scaling-stroke because the box is
           stretched, or a vertical rule renders as a hairline and a horizontal one fat. -->
      <line
        v-if="hover"
        :x1="hover.x"
        :x2="hover.x"
        y1="0"
        :y2="VB_H"
        class="tprofile__cursor"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <!-- The scale, in HTML rather than <text> inside the SVG: preserveAspectRatio="none"
         stretches glyphs horizontally, so any label drawn in there would distort with the
         container. A handful of marks only — three on a phone, seven at full width (see
         the CSS). A profile is a silhouette for recognition, and a full axis would invite
         reading distances off the shape, which the vertical exaggeration makes untrue. -->
    <!-- The readout FOLLOWS the pointer rather than rewriting the scale below. Swapping
         those figures meant the numbers you were reading changed under you while the ones
         you wanted appeared somewhere else entirely; a label at the cursor is read where
         you're already looking, and the scale stays a fixed frame of reference. -->
    <div
      v-if="hover"
      class="tprofile__read"
      :class="{ 'is-start': hover.x / VB_W < EDGE_F, 'is-end': hover.x / VB_W > 1 - EDGE_F }"
      :style="{ '--at': `${(hover.x / VB_W) * 100}%` }"
      aria-hidden="true"
    >
      <span>{{ readDistance(hover.walkedM) }}</span>
      <span>
        <!-- Rounded while scrubbing, EXACT at a named extreme. The rounding exists to stop
             the last digit flickering as the cursor moves; at the summit the precise
             figure is the entire reason the label is there, and "7,290 ft highest" on a
             7,316 ft summit is the label contradicting itself. -->
        {{ hover.extreme ? asHeight(hover.ele) : readHeight(hover.ele) }} {{ heightUnit }}
        <!-- The high and low points are named WHERE THEY ARE rather than as a standing
             figure beside the chart. "3,284–7,316 ft" told you the range and not one thing
             about the route; scrubbing onto the summit and being told it's the summit
             attaches the number to the ground it describes. The range is still spoken in
             full by <desc>, so nothing is lost to a reader who can't scrub. -->
        <span v-if="hover.extreme" class="tprofile__extreme">{{ hover.extreme }}</span>
      </span>
      <!-- ONE colour, and only when the grade is worth noticing. Up and down were two
           different hues, which quietly claimed that direction is the thing to read; it
           isn't. Steep is steep — a 15% descent is hard on the knees the way a 15% climb
           is hard on the lungs — so both take the same mark, and everything gentler is
           just a number. -->
      <span :class="{ 'is-hard': isSteep(hover.grade) }">{{ readGrade(hover.grade) }}</span>
    </div>

    <!-- All twenty-five ticks are always rendered and CSS chooses how many to show, so
         there is no resize listener and no layout read — the count is a question about
         available width, which is the one question CSS is better at than we are. -->
    <figcaption v-if="cuts.length" class="tprofile__hikes" aria-hidden="true">
      <span v-for="(h, i) in hikeScales" :key="i" class="tprofile__hike" :style="{ left: h.left, width: h.width }">
        <span>0 {{ distanceUnit }}</span>
        <span>{{ formatDistance(h.lengthM / 2, distanceUnit) }}</span>
        <span>{{ formatDistance(h.lengthM, distanceUnit) }}</span>
      </span>
    </figcaption>
    <figcaption v-else class="tprofile__scale" aria-hidden="true">
      <span v-for="(m, i) in scaleTicks" :key="i">{{ i === 0 ? `0 ${distanceUnit}` : formatDistance(m, distanceUnit) }}</span>
    </figcaption>
  </figure>
</template>

<style scoped lang="scss">
/* Stretches to its container and takes its height from CSS — the viewBox does the rest.
   Vertical exaggeration is therefore whatever the container is.

   So the EYE can't judge steepness from the shape, and the chart doesn't ask it to: the red
   states a grade worked out from the data. What stays banned is any claim the geometry alone
   would have to support. */
.tprofile {
  display: block;
  width: 100%;
  /* a hike row's chart of its day sets a shorter one */
  height: var(--tprofile-h, clamp(56px, 9vw, calc(96 * var(--px))));
  /* An SVG root clips to its viewBox by default, and a stroke is centred on its path — so
     at x=0 and at the far right, half of every dot of the cursor (.tprofile__cursor,
     below) fell outside the box and was cut away. The line looked like it came apart
     exactly at the two ends you can scrub to. Nothing here is drawn beyond the box on
     purpose, so letting strokes finish is all this does. */
  overflow: visible;
}
/* the ends sit hard against the mark's own edges, so each figure lines up with the
   point of the route it names rather than floating near it */
.tprofile__scale {
  display: flex;
  justify-content: space-between;
  margin-top: var(--space-1);
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
}
/* one scale a hike, each under its own ground. How many marks fit is a question of that
   ground's width, not the page's: the middle one goes first, then the 0, and under a hike too
   short for its own length nothing is written, and the cursor tells it. */
.tprofile__hikes {
  position: relative;
  height: 1lh;
  margin-top: var(--space-1);
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.tprofile__hike {
  position: absolute;
  top: 0;
  display: flex;
  justify-content: space-between;
  container-type: inline-size;
}
@container (max-width: 16rem) {
  .tprofile__hike span:nth-child(2) {
    display: none;
  }
}
@container (max-width: 7rem) {
  .tprofile__hike span:first-child {
    display: none;
  }
  .tprofile__hike span:last-child {
    margin-left: auto;
  }
}
@container (max-width: 2.75rem) {
  .tprofile__hike span {
    display: none;
  }
}
/* Three on a phone, five from the stacking breakpoint, seven on a full-width column.
   Each rule RESETS before selecting, because the subsets aren't cumulative — every fourth
   of 25 doesn't contain every sixth — so letting the narrower rule survive would union the
   two into a set that isn't evenly spaced.

   Seven and not nine: the shown marks are evenly spaced by INDEX, which is what lets
   space-between keep them evenly spaced by DISTANCE, and at the column's capped 1333px
   nine sits ~148px apart where seven sits ~190px. Nine fits and reads as clutter — a scale
   is a frame of reference, and one you have to scan has stopped being one. */
.tprofile__scale span {
  display: none;
}
.tprofile__scale span:nth-child(12n + 1) {
  display: block;
}
/* `:nth-child(n)` and not a bare `span` for the reset: it matches everything just the
   same, but at the SAME specificity as the selection rules it has to clear. A plain
   element selector loses to them, so the breakpoints unioned instead of replacing and the
   marks came out unevenly spaced — 0, 6.6, 10, 13.3 — which is worse than too many. */
@media (min-width: $bp-stack) {
  .tprofile__scale span:nth-child(n) {
    display: none;
  }
  .tprofile__scale span:nth-child(6n + 1) {
    display: block;
  }
}
@media (min-width: $bp-full) {
  .tprofile__scale span:nth-child(n) {
    display: none;
  }
  .tprofile__scale span:nth-child(4n + 1) {
    display: block;
  }
}
/* Actual dots, not dashes. A zero-length dash with a ROUND cap renders as a circle whose
   diameter is the stroke width — `2 3` drew stubby rectangles instead, which read as a
   broken line rather than a dotted one. non-scaling-stroke on the element is what keeps
   them circular: without it preserveAspectRatio="none" would squash them into ovals. */
.tprofile__cursor {
  /* the dot's own tone: it runs down the middle of a grey or a red bar, and anything
     quieter was lost on the red */
  stroke: var(--foreground-primary);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-dasharray: 0 5;
}
.tprofile-wrap {
  position: relative;
  cursor: crosshair;
  /* HEADROOM, and it is hover area as well as space.
     The reading is drawn above the chart's top edge, so it needs room up there — but the
     peak of a route touches that edge, and a margin would put the gap OUTSIDE the element
     that listens for the pointer. Hovering just above the highest point then did nothing,
     which is the part of the chart you most want to interrogate. Padding is inside the
     box, so the same space reserves the room and answers the pointer.
     The readout reads this back (below), so the two can't drift apart. */
  --tprofile-head: calc(24 * var(--px));
  padding-top: var(--tprofile-head);
  /* Horizontal movement belongs to the chart, vertical still scrolls the page. Without
     this the browser holds every touch-drag open as a possible scroll and then cancels the
     pointer stream, which is what made scrubbing feel like it only worked over the line. */
  touch-action: pan-y;
}
/* Tracks the cursor along the chart, centred on it, and clamped by the translate so the
   ends stay inside the figure instead of hanging off the column. pointer-events:none or
   it would sit under the pointer and fight the very move that positions it. */
.tprofile__read {
  position: absolute;
  /* the chart's own top edge, which the padding above moved down from the box's */
  top: var(--tprofile-head);
  /* Centred on the cursor, and clamped so the label never hangs off the column. 6.5rem is
     half the label at its widest ("39.7 mi 5,906 ft -12.9%"); 5.5 wasn't enough and it
     overhung the right edge by 8px. Measuring it properly would mean a layout read on
     every pointer move to fix an inset nobody can perceive.
     Near the ENDS the clamp stops being an inset and becomes a disconnection — see below. */
  left: clamp(6.5rem, var(--at), calc(100% - 6.5rem));
  transform: translate(-50%, calc(-100% - var(--space-1)));
  display: flex;
  gap: var(--space-2);
  padding: var(--space-half) var(--space-2);
  border-radius: var(--radius-2);
  background: var(--background-secondary);
  color: var(--foreground-secondary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* AT THE ENDS, THE LABEL CHANGES WHICH EDGE IT HANGS FROM rather than sliding away.
 *
 * The cursor is never clamped — the line and the dot track the pointer all the way to both
 * edges — so at x=0 a centred label was pinned 6.5rem inward while its own line stood at
 * the far left. Reading and line stopped looking like one object, which is the whole job
 * of a scrubber: the label had drifted off the thing it describes.
 *
 * Centred in the middle, LEFT-aligned to the cursor at the start and RIGHT-aligned at the
 * finish. The box stays on the page and always touches the line it belongs to. Switched on
 * a fraction of the track rather than a measured width, so there is still no layout read. */
.tprofile__read.is-start {
  left: 0;
  transform: translate(0, calc(-100% - var(--space-1)));
}
.tprofile__read.is-end {
  left: 100%;
  transform: translate(-100%, calc(-100% - var(--space-1)));
}
/* The SAME hues the bars use, so the number and the bar under the cursor agree —
   but not the same tokens, and that is deliberate rather than sloppy.
   
   --category-* are validated as FILLS at ~3:1, and as text on --background-secondary in light
   mode the red measures 4.21:1 against AA's 4.5. So light mode drops the lightness at the
   same hue angle: the correlation a reader perceives is the HUE (it's the red one, it's
   the orange one), and lightness is free to move to clear the contrast floor. Dark mode
   already passes, so it stays near the fill values. */
/* the label steps back from the figure it qualifies — it's an annotation, not a reading */
.tprofile__extreme {
  margin-left: var(--space-1);
  color: var(--foreground-tertiary);
}
.tprofile__read .is-hard {
  color: var(--grade-hard-foreground);
}
.tprofile__dot {
  fill: var(--foreground-primary);
  stroke: var(--background-primary);
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
/* you: the map dot's blue, so the two marks read as one place */
.tprofile__you {
  fill: var(--map-here);
  stroke: var(--background-primary);
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.tprofile__you-line {
  stroke: var(--map-here);
  stroke-width: 1.5;
}
/* EVERY BAR IS THE GROUND, AND RED IS WHERE IT'S STEEP. The rest has a tone of its own and
   not the page's, because a bar has to be seen to have a height. */
.tprofile__bars {
  fill: var(--grade-easy-fill);
  transition: fill-opacity var(--spring-fade-dur) var(--spring-fade);
}
.tprofile__bars.is-hard {
  fill: var(--grade-hard-fill);
}
/* A DAY PICKED UNDER THE MAP (focusDay): the rest of the route fades, so the picked stretch is
   the one at full strength. */
.tprofile__bars.is-muted {
  fill-opacity: 0.3;
}
</style>
