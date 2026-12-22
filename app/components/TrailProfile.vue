<script setup lang="ts">
import { counted } from "~~/shared/tidyText";
import { dayColorSequence } from "~~/shared/categories";
import {
  formatDistance,
  formatDistancePadded,
  heightUnitFor,
  heightValue,
  type DisplayDistanceUnit,
} from "~~/shared/trailDistance";
import { dayRanges } from "~~/shared/tripPlan";
// gradeBandFor is the function the SHADING bands by, not a second copy of its two
// thresholds — so the number under the cursor and the colour under the cursor can never
// disagree about what "steep" means. There used to be a STEEP_PCT in this file saying 10
// as well; two constants holding one idea is how a chart starts contradicting its tooltip.
import { elevationAt, type GradeBand, gradeBandFor, gradeRuns, gradeSeries, gradeSpread, pieceBreaks } from "~~/shared/profile";
import { cutAt, metreOn } from "~~/shared/polyline";

// The route's shape, cut into days.
//
// This is the app's FIRST inline SVG, and it is meant to stay the only one. `CategoryBar`
// covers everything that's a proportion of a whole; a profile isn't — it's a continuous
// surface sampled hundreds of times, whose meaning is in its slope. A flex track of
// column bars quantises slope away and costs hundreds of DOM nodes re-laid-out on every
// keystroke. So: one filled path per day, one ridge line per day, and nothing else.
//
// Two ceilings, so this doesn't become a charting layer:
//   1. The only elements inside are <title>, <desc>, <path>, <line> and <ellipse>. The
//      last two are the CURSOR — one interaction, not a chart primitive — and the list is
//      written down here precisely so widening it stays a decision rather than a drift.
//      (An <ellipse> rather than a <circle> because the box is stretched; see the dot.)
//   2. No <text>. preserveAspectRatio="none" stretches glyphs — every label lives in HTML.
//
// And one policy: M/L only, no bezier smoothing. A smoothed profile invents terrain
// between samples, which is the same refusal the burn-down makes by not drawing a line
// between two days.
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
  /** a one-day chart's ridge colour, the day's own from the route's (a hike row's chart of
   *  its stretch); the route's chart takes each day's from the palette */
  color?: string;
  /** where on the route a one-day chart starts, so its cursor says where on the route it
   *  is: the trace is the route's distance, not the chart's */
  fromM?: number;
  /**
   * The day picked under the map (DayKey), by index: its stretch keeps its colour and every
   * other day's steps back to the grey of ground nobody walks, as the map leaves them
   * (Ryan, 2026-12-07: "have the map only show that one day"). Null or absent: every day.
   */
  focusDay?: number | null;
  /**
   * Where you are on the route, in its metres, once the map's "Show my location" has put
   * you on it (app/composables/useHere): the chart marks the spot in the map dot's blue,
   * so the climb still ahead reads off the ridge past it. Null off the route or with the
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
// One thing is measured, the drawing's box: its width for the gap between days, which is in
// real pixels (see DAY_GAP_PX), and its shape for the round dots (aspect). Everything else
// scales with the box.
const VB_W = 1000;
const VB_H = 200;
// The cursor dot's radius, in viewBox units. Named because it appears twice — the X radius
// is counter-scaled off it — and the two must never drift apart into an oval.
const DOT_R = 10;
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
 * The drawing's width on screen, because the gaps are in pixels and everything else is in
 * viewBox units. Until it is measured (and on the server) a typical panel's, so the first
 * paint is already close.
 */
const widthPx = ref(640);

/**
 * THE SPACE BETWEEN TWO HIKES, in real pixels: where the route breaks, the next line stands
 * apart as a hike of its own on the one chart (Ryan, 2026-12-22: "don't make two stacked charts
 * just make it obviously two hikes side by side"). A day's hairline (DAY_GAP_PX) read as one
 * ridge with a nick in it. The ground gives up the width, evenly, so a mile is as wide on
 * every hike; past GAPS_MAX_F of the chart the gaps share that, so a trip of many hikes on a
 * phone is still mostly ground.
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
 * Elevation → y, with FLOOR ROOM under the lowest point.
 *
 * The curve used to fill 92% of the box with 4% padding at each end, which put the route's
 * low point 8 units off the baseline — and the fill hangs BELOW the ridge by RIDGE_GAP, so
 * at the lowest point there was about one unit of shading left to see. The grade band that
 * matters most on a climb out of a valley was the one you could not read.
 *
 * 80% of the box with 14% beneath leaves 28 units of floor at the low point, which is
 * enough for the fill to state its band. It costs a little vertical exaggeration — the
 * curve is slightly flatter — and this chart has never been a mark you read a gradient off
 * by eye anyway; that is what the scrubber and the shading are for.
 */
const y = (ele: number) => VB_H - ((ele - lo.value) / span.value) * VB_H * 0.8 - VB_H * 0.14;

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

/** Whether day `index`'s stretch steps back for the day picked under the map. Ground no day
 *  walks (-1) is grey already. */
const muted = (index: number) => props.focusDay != null && index !== -1 && index !== props.focusDay;

/** One colour per day, from the palette built so consecutive picks sit far apart. Shared
 *  with the route map, so a day is the same colour on both marks. */
const dayColors = computed(() => dayColorSequence(props.dayDistancesM.length));

/**
 * The gap between the day line and the difficulty beneath it, in viewBox units.
 *
 * The two encodings are separate claims — which day this is, and how hard it is — and they
 * were touching, which made the fill read as part of the line rather than as the ground
 * under it. A sliver of background between them is what says "these are two things".
 *
 * viewBox units, so it scales with the container the way everything else in this drawing
 * does; at the chart's usual height it lands around 2–3 real pixels.
 */
const RIDGE_GAP = 7;

/**
 * THE GAP BETWEEN TWO DAYS, in real pixels: the same hairline of background at any width.
 *
 * It used to be one omitted sample, which is a fraction of the ROUTE rather than of the
 * screen: 1000/239 viewBox units, so over four pixels across a desktop panel, wider than
 * the ridge it cut, and under one and a half on a phone, where the ridges' round caps
 * closed it altogether. A gap that says "a night falls here" has no reason to grow with
 * the window, so it is measured in the one unit that doesn't.
 */
const DAY_GAP_PX = 2;
/** Half the ridge's stroke (.tprofile__ridge): its round caps reach this far past the end
 *  of a run, so a ridge stops this much shorter for its visible gap to match the fill's. */
const RIDGE_CAP_PX = 1;
/** width/height of the drawing, so a dot (the cursor's, yours) can be counter-scaled back to
 *  a circle */
const aspect = ref(1);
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

/** The stretch `i` of daySpans, pulled in from each neighbour by `px`; the drawing's own
 *  two ends stay where they are, since nothing lies past them to be kept apart from. */
function inset(i: number, px: number): { xa: number; xb: number } {
  const s = daySpans.value[i]!;
  const d = (px * VB_W) / widthPx.value;
  return { xa: i > 0 ? s.xa + d : s.xa, xb: i < daySpans.value.length - 1 ? s.xb - d : s.xb };
}

/**
 * Every sample's drawn position, ONCE. The path builders below read from here rather than
 * re-projecting per run — the ridges and the fills each walk the whole profile, so this
 * used to be four projections per sample per render.
 */
const pts = computed(() => props.profile.map((ele, i) => ({ x: x(i), y: y(ele) })));

type Pt = { x: number; y: number };
/** The ground's height `xv` across the drawing, which its ridge, its cursor and the dot that
 *  marks you all read: where two hikes part, the one's `xv` is on. */
function heightOn(xv: number): number {
  const { m, piece } = groundAt(xv);
  return elevationAt(props.profile, props.totalDistanceM, m, props.jumpsM, m === cuts.value[piece - 1]);
}
/**
 * The profile between two x positions: the samples strictly inside, and the curve cut
 * exactly at each end, so a day's marks stop where its gap starts rather than at whichever
 * sample happens to fall nearest.
 */
function stretch(xa: number, xb: number): Pt[] {
  const perM = (props.profile.length - 1) / props.totalDistanceM;
  const at = (xv: number): Pt => ({ x: xv, y: y(heightOn(xv)) });
  const out = [at(xa)];
  for (let i = Math.floor(groundAt(xa).m * perM) + 1; i < groundAt(xb).m * perM; i++) out.push(pts.value[i]!);
  out.push(at(xb));
  return out;
}

const num = (v: number) => v.toFixed(1);
/** The polyline through a stretch. */
function ridgePath(p: readonly Pt[]): string {
  return `M${p.map((q) => `${num(q.x)},${num(q.y)}`).join("L")}`;
}

/** The same stretch closed down to the baseline. */
function fillPath(p: readonly Pt[]): string {
  // the fill starts BELOW the ridge, clamped so a low point can't push it past the floor
  const under = p.map((q) => `${num(q.x)},${num(Math.min(VB_H, q.y + RIDGE_GAP))}`);
  return `M${num(p[0]!.x)},${VB_H}L${under.join("L")}L${num(p[p.length - 1]!.x)},${VB_H}Z`;
}

/**
 * TWO encodings on one mark, on two different marks so they can't muddy each other.
 *
 * The RIDGE carries the day — the same palette the itinerary uses, at full opacity, so
 * "which day is this" is answered by a line you can actually see rather than by a 22%
 * wash. The FILL carries how hard the ground is. They're separate lists on purpose: a
 * day owns one contiguous stretch, while grade flips band many times inside it, so
 * intersecting them would produce a segment per crossing of two unrelated boundaries.
 */
const dayRuns = computed(() => {
  if (props.profile.length < 2 || !props.dayDistancesM.length) return [];
  return daySpans.value.flatMap((s, i) => {
    // Each day draws its own stretch and stops short of its neighbour: no run reaches back
    // into the day before to meet it, which once left a sliver of the neighbouring colour
    // showing through the gap.
    const { xa, xb } = inset(i, DAY_GAP_PX / 2 + RIDGE_CAP_PX);
    if (!(xb > xa)) return [];
    return [{
      ridge: ridgePath(stretch(xa, xb)),
      // unassigned ground is grey — a quiet surface, not a category colour, because it
      // is precisely the part of the route that has no day to belong to yet
      color: s.index === -1 ? "var(--foreground-tertiary)" : (props.color ?? dayColors.value[s.index] ?? "var(--category-other)"),
      index: s.index,
    }];
  });
});

/**
 * Runs of like difficulty, filled — easy ground takes no hue at all.
 *
 * BROKEN AT THE DAY BOUNDARIES TOO, and that break IS the gap between days.
 *
 * It used to be one unbroken set of fills with a paper-coloured line ruled over the top,
 * which is a drawing of a gap rather than a gap: the shading ran straight through the
 * boundary and a stroke the colour of the page hid that it had. That only holds while the
 * page is exactly the colour the stroke claims and while nothing is painted over it
 * afterwards — and the fill fades toward the baseline, so a solid rule stood in it heavier
 * than the hole it was standing in for.
 *
 * Now a fill stops where its day's gap starts, the way the ridge above it does, and what
 * separates two days is DAY_GAP_PX of untouched background on both marks at once.
 *
 * Grade runs still SHARE a sample where two bands meet (see gradeRuns), so a change of
 * difficulty inside a day stays joined. Only the day boundary opens.
 */
const gradeFills = computed(() => {
  if (props.profile.length < 2 || !(props.totalDistanceM > 0)) return [];
  const spans = daySpans.value.map((d, i) => ({ ...inset(i, DAY_GAP_PX / 2), day: d.index }));
  const out: { fill: string; band: GradeBand; key: number; day: number }[] = [];
  for (const r of gradeRuns(props.profile, props.totalDistanceM, breaks.value)) {
    const ra = x(r.from);
    const rb = x(r.to);
    for (const s of spans) {
      const xa = Math.max(ra, s.xa);
      const xb = Math.min(rb, s.xb);
      if (xb > xa) out.push({ fill: fillPath(stretch(xa, xb)), band: r.band, key: out.length, day: s.day });
    }
  }
  return out;
});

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
  // The shading is the only place difficulty is stated, and a profile has no legend and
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
 *    the moment it strays above the ridge.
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
 * The SAME grade series the shading bands, computed once and read by index.
 *
 * Not a second calculation that happens to agree — the same numbers. The readout used to
 * difference the raw profile and could report −19% over a stretch the shading had painted
 * as easy, because the shading reads a smoothed series. Two defensible answers to one
 * question is still a contradiction on screen.
 */
const grades = computed(() => gradeSeries(props.profile, props.totalDistanceM, breaks.value));

/**
 * Evenly spaced marks across the drawing, each the distance over it. CSS decides how many are shown; this just supplies
 * the full set.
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
  if (raw == null || !props.profile.length) return null;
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
  // the height on the ridge between the two samples either side, as the line is drawn
  const ele = heightOn(at);
  const grade = grades.value[Math.min(Math.round((m / props.totalDistanceM) * (props.profile.length - 1)), grades.value.length - 1)] ?? 0;
  return {
    extreme,
    x: at,
    distanceM: metreOn(piece, cuts.value, m),
    // what's read out: how far into this hike, as its scale counts
    walkedM: m - (cuts.value[piece - 1] ?? 0),
    ele,
    grade,
  };
});

/** Where you are, on the chart: the hereM prop's point on the ridge, or null when it's
 *  off this chart (a day's chart, and you on another day). */
const you = computed(() => {
  if (props.hereM == null || props.profile.length < 2 || !(props.totalDistanceM > 0)) return null;
  const along = props.hereM - (props.fromM ?? 0);
  if (along < 0 || along > props.totalDistanceM) return null;
  const xv = toX(along);
  return { x: xv, ele: heightOn(xv) };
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
      <!-- Difficulty first, underneath: the fills are the ground, the ridges are the
           itinerary drawn on top of it. -->
      <path
        v-for="g in gradeFills"
        :key="`g${g.key}`"
        :d="g.fill"
        class="tprofile__fill"
        :class="[`is-${g.band}`, { 'is-muted': muted(g.day) }]"
      />
      <!-- vector-effect is MANDATORY here: with preserveAspectRatio="none" the stroke
           scales anisotropically, giving a fat horizontal ridge and a hairline vertical
           one. This is the single easiest thing to get wrong in this file. -->
      <path
        v-for="(s, i) in dayRuns"
        :key="`r${i}`"
        :d="s.ridge"
        :stroke="s.color"
        class="tprofile__ridge"
        :class="{ 'is-muted': muted(s.index) }"
        fill="none"
        vector-effect="non-scaling-stroke"
      />
      <!-- Nothing is drawn AT the day boundary. There used to be a paper-coloured rule
           here, and a rule the colour of the page is a gap only for as long as nobody
           paints over it and the page never changes colour. Both marks now stop where the
           day stops (see dayRuns and gradeFills), so the boundary is a hole in the drawing
           rather than a stroke standing in for one. -->
      <!-- YOU, under the cursor's marks so a scrub still reads over it: a rule and a dot in
           the map dot's blue, the dot counter-scaled to a circle as the cursor's is. -->
      <line
        v-if="you"
        :x1="you.x"
        :x2="you.x"
        y1="0"
        :y2="VB_H"
        class="tprofile__you-line"
        vector-effect="non-scaling-stroke"
      />
      <ellipse
        v-if="you"
        :cx="you.x"
        :cy="y(you.ele)"
        :rx="DOT_R * (VB_W / VB_H) / aspect"
        :ry="DOT_R"
        class="tprofile__you"
      />
      <!-- THE DOT FIRST, THE LINE OVER IT. The dot wears a paper-coloured casing so it
           reads against the ridge it sits on, and painted last that casing rubbed out the
           length of dotted line it covered — the cursor appeared to stop dead a few pixels
           short of the route and pick up again below. Drawn underneath, the casing still
           separates the dot from the line it marks and the cursor stays one unbroken run.
           -->
      <!-- Where the cursor meets the route. Radii are in viewBox units on a box stretched
           by preserveAspectRatio="none", so a <circle> would render as an ellipse. The
           screen radii are rx·(W/VB_W) and ry·(H/VB_H); setting them equal gives
           rx = ry·(VB_W/VB_H)/(W/H) — hence the counter-scale below. Getting it inverted
           renders a dot four times wider than tall, which is how this was first written. -->
      <ellipse
        v-if="hover"
        :cx="hover.x"
        :cy="y(hover.ele)"
        :rx="DOT_R * (VB_W / VB_H) / aspect"
        :ry="DOT_R"
        class="tprofile__dot"
      />
      <!-- The cursor's own position on the route. A <line>, which is inside this file's
           stated ceiling of title/desc/path/line; non-scaling-stroke for the same reason
           the ridge needs it, or with preserveAspectRatio="none" a vertical rule renders
           as a hairline while a horizontal one renders fat. -->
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
      <!-- Banded on the ROUNDED grade, the one actually on screen. Banding the raw value
           printed "10%" in the moderate colour whenever the true grade was 9.6 — the
           number and its own colour disagreeing, which is worse than either being off. -->
      <span :class="`is-${gradeBandFor(Math.round(hover.grade))}`">{{ readGrade(hover.grade) }}</span>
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

   This USED to say the mark may never carry a slope-derived claim — no gradient shading,
   no "steepest kilometre" — and it now does carry one, so here is the reversal and its
   reasoning rather than a silently deleted rule.

   The original argument was that a container-dependent vertical scale makes slope
   unreadable off the silhouette. That is still true, and it is an argument against asking
   the EYE to judge steepness from the shape. It is not an argument against colouring a
   grade the code has computed from the data: the shading doesn't ask you to measure the
   picture, it states a figure the picture happens to sit under. What stays banned is any
   claim the geometry alone would have to support. */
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
  /* --foreground-secondary, not --foreground-tertiary. The cursor crosses two
     backgrounds: bare background above the ridge and the grade shading below it. At
     --foreground-tertiary the upper half read clearly and the lower half disappeared into
     the fill, so the line looked like it stopped dead at the route — the same complaint
     as a clipped line, from the opposite cause. One step darker carries it across both
     without turning a hairline guide into a rule. */
  stroke: var(--foreground-secondary);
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
/* The SAME hues the shading uses, so the number and the band under the cursor agree —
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
.tprofile__read .is-moderate {
  color: var(--grade-moderate-foreground);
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
/* Solid, not a gradient.
 *
 * A fade was the first instinct and the wrong one at this size: the chart is 56–96px tall,
 * so a gradient spends most of its range on pixels that aren't there and leaves the hue
 * too weak to band by. A flat wash reads as ground, which is what it is.
 *
 * It is also the cheap way to keep the element ceiling at the top of this file standing:
 * a flat fill is CSS on a path that already existed, where a fade wants either a <defs>
 * with a <linearGradient> per run or a mask — both of which were tried and dropped. */
/* EASY GROUND IS THE PAGE'S RAISED TONE, not a colour and not nothing.
   It was a 10% foreground wash, which read as a grey band competing with the amber and the
   red; then it was nothing, and nothing has a shape of its own here. Every stretch of easy
   ground became a white column between two fills, wider and far more frequent than the 2px
   cut between two days, so the eye read those columns as the breaks between days and the
   day spacing looked broken (Ryan, 2026-12-06, twice). --background-secondary is a
   surface, not a severity claim: under every day, one quiet block of ground, so the only
   holes in it are the nights. */
.tprofile__fill {
  fill: var(--background-secondary);
}
/* Orange for moderate, red for hard — adjacent hues, so the separation has to come from
   somewhere other than hue alone. It comes from WEIGHT: moderate sits noticeably lighter
   than hard, so the two read apart even for someone who can't tell the hues apart at all.
   Hue 62 rather than the palette's 50 for the same reason — every degree away from red's
   25 is a degree of separation bought cheaply. */
.tprofile__fill.is-moderate {
  fill: var(--grade-moderate-fill);
  opacity: 0.22;
}
/* Red for hard, and the SAME red the hover readout marks a steep grade with — one idea,
   one hue. Yellow for moderate rather than orange: --category-pack sits 28° from this in hue
   at a similar lightness, which is a classic red/green-deficient confusion pair, and a
   difficulty signal is exactly the wrong place to ask someone to tell those apart. */
.tprofile__fill.is-hard {
  fill: var(--grade-hard-fill);
  opacity: 0.34;
}
.tprofile__ridge {
  /* non-scaling-stroke means this is real pixels, so it holds at any container size */
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
  transition: stroke var(--spring-fade-dur) var(--spring-fade);
}
/* A DAY PICKED UNDER THE MAP (focusDay): every other day's ridge takes the grey of ground
   no day walks, the map's ground line in this chart's own token, and its shading fades,
   so the picked stretch is the one thing in colour. fill-opacity, not opacity: a band's
   own opacity is its severity, and this multiplies with it rather than replacing it. */
.tprofile__ridge.is-muted {
  stroke: var(--foreground-tertiary);
}
.tprofile__fill {
  transition: fill-opacity var(--spring-fade-dur) var(--spring-fade);
}
.tprofile__fill.is-muted {
  fill-opacity: 0.35;
}
</style>
