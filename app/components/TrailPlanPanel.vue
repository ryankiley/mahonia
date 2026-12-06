<script setup lang="ts">
import { IconArrowUpRight, IconChevronDownMedium, IconDrop, IconFire2, IconFootsteps, IconFormSquare, IconRacingFlag, IconSquareCheck, IconSun, IconTrashCan } from "~/icons/central";
import { MountainGlyph, StairsGlyph } from "~/icons/mahonia";
import { nightKindMeta } from "~/utils/nightKinds";
import { SvgIcon, type IconChild, type IconNode } from "~/utils/icon";
import type { Directive } from "vue";
import type { ListSnapshot, NightKind, TripDay } from "~~/shared/types";
import type { PersonSelection } from "~~/shared/people";
import { estimateDay, heightIsDerived, shownHeightM } from "~~/shared/tripPlan";
import { coolerByC, dayFactsForRanges, type DayFacts } from "~~/shared/dayFacts";
import { carryHours, dryCarries, longestCarryForDay, type DryCarry } from "~~/shared/dryCarry";
import { dayClimbs, parseProfile } from "~~/shared/profile";
import { MAX_DAYS, MAX_LABEL_LEN, MAX_NOTE_LEN } from "~~/shared/ops";
import { shiftIsoDate } from "~~/shared/calendar";
import { cumulativeM, decodePolyline, formatLatLon, pointAlong } from "~~/shared/polyline";
import { dayLabel } from "~~/shared/tripDay";
import { DAYLIGHT_MARGIN_H, daylightHours, formatDaylight, lightIsShort } from "~~/shared/daylight";
import { bySortOrder, formatKcal, formatWeight } from "~~/shared/weights";
import type { BodyWeightUnit } from "~~/shared/trailDistance";
import {
  DEFAULT_BODY_G,
  bodyWeightFieldValue,
  distanceFieldValue,
  formatBodyWeight,
  formatDistance,
  formatDistancePadded,
  heightFieldValue,
  heightStepFor,
  heightValue,
  heightWithUnit,
  parseDistanceM,
} from "~~/shared/trailDistance";
import { tripDays } from "~~/shared/foodPlan";
import { forecastLink } from "~~/shared/forecast";
import { fitTextarea } from "~/composables/dom";
import { useTrailPlanRoute } from "~/composables/useTrailPlanRoute";
import { useTripLoadModel } from "~/composables/useTripLoadModel";

// Planning mode's body: the trip broken into days, and what the pack weighs on each.
//
// It takes the place of the gear, the way packing mode takes the place of the editable
// rows — planning asks a different question of the same list, and the rows would only be
// a long scroll between you and the answer. What stays put is the identity of what you're
// looking at: title, trail, distance, dates and the pack's weight are all above this and
// never move when you switch view.
const props = defineProps<{
  snapshot: ListSnapshot;
  /** the person chip picked: the walker carries that person's pack (shared/tripLoad.ts) */
  personFilter: PersonSelection;
}>();

const c = useGearList();
const uid = useId();

const stored = computed(() => [...(props.snapshot.days ?? [])].sort(bySortOrder));

/**
 * The days of the trip. The DATES already say how many there are, so the itinerary takes
 * its length from them rather than asking you to count the same thing twice.
 *
 * Rows past the stored ones are GHOSTS — real rows you can read and type into, with no
 * entity behind them yet. They materialise on first edit (see `ensureDay`), which is what
 * keeps setting dates from writing a pile of empty days into the list, and keeps a plan
 * you never touched from being something the reducer has to carry.
 *
 * THE DATES DECIDE. A trip is however many days its calendar says, and that is the one
 * control for it — so lengthening the range adds a day and shortening it takes one away.
 *
 * Shortening never destroys anything. The TripDay entities stay in the list whether or not
 * the range currently reaches them, so pulling the end date back and pushing it out again
 * brings the distances back exactly as they were. Only the number SHOWN follows the dates.
 *
 * Without dates at all there is nothing to count from, so a dateless list falls back to
 * however many days it has been given directly — which is also what every list written
 * before this behaved like.
 */
const days = computed(() => {
  const dated = tripDays(props.snapshot.startDate, props.snapshot.endDate) ?? 0;
  // Clamped to the reducer's own ceiling. Nothing stops a date picker describing a
  // two-year trip — setDate validates each end and never compares them — and without this
  // the rows past 60 rendered and accepted typing while the reducer silently dropped
  // their addDay, so every one of those edits landed on day 60 instead. A row you can
  // type into that isn't the row you're typing into is worse than no row.
  const n = Math.min(MAX_DAYS, dated || stored.value.length);
  return Array.from({ length: n }, (_, i) => stored.value[i] ?? null);
});

/**
 * One more day on the trip — by moving the END DATE, when there is one.
 *
 * The alternative, appending a TripDay, quietly created a second source of truth: the
 * calendar said four days and the list said five, and nothing on screen explained which
 * was right. Extending the range keeps one answer to "how long is this trip".
 */
function addDay() {
  const end = props.snapshot.endDate;
  const start = props.snapshot.startDate;
  if (!end || !start) return void c.addDay();
  if (days.value.length >= MAX_DAYS) return;
  c.setMeta({ endDate: shiftIsoDate(end, 1) });
}

/**
 * One fewer day — the mirror of addDay, and it has to move the calendar too or the two
 * controls immediately disagree about how long the trip is.
 *
 * The removed day's ROW is dropped and everything after it shifts up, which is what a
 * person means by deleting the second day of four. Then the range shortens by one, because
 * a four-day itinerary on a five-day calendar is the inconsistency this whole change is
 * for. A dateless list just loses the entity.
 */
function removeDay(i: number) {
  const d = stored.value[i];
  if (d) c.removeDay(d.id);
  const start = props.snapshot.startDate;
  const end = props.snapshot.endDate;
  if (!start || !end) return;
  // pull the END back, never the start: a trip's first day is the one thing about its
  // dates a person is sure of, and moving it would silently reschedule the whole walk
  const iso = shiftIsoDate(end, -1);
  // a one-day trip has nothing left to shorten; clear the range rather than invert it
  c.setMeta(iso < start ? { startDate: "", endDate: "" } : { endDate: iso });
}

/** A ghost row becoming real. Returns the id to patch. Only ever asked for a row the
 *  list shows, and `days` is clamped to the reducer's ceiling, so every add here is
 *  one the reducer takes. */
function ensureDay(i: number): string {
  const existing = stored.value[i];
  if (existing) return existing.id;
  // fill any gap before it too, so sortOrder stays the position in the trip; the last
  // day added is the row's own
  let id = "";
  for (let k = stored.value.length; k <= i; k++) id = c.addDay();
  return id;
}

// ---- a row's identity ----
// A stored day's row is keyed by the day, so removing one folds ITS row away. A ghost has
// no id, so its row is keyed by a token held against its position. When a day first
// appears where a ghost was showing, it takes that ghost's token and keeps it: the row
// is the same row before and after its first figure. Keyed by the new id instead, Vue
// rebuilt the row under the field just typed into, and the Tab out of it landed on
// <body>. The token is handed over, not shared, so the next ghost at that position is a
// row of its own and no two rows can hold one key.
const ghostKeys: (string | undefined)[] = [];
const adoptedKeys = new Map<string, string>();
let ghostSeq = 0;
const dayKey = (d: { id: string } | null, i: number) =>
  d ? (adoptedKeys.get(d.id) ?? d.id) : (ghostKeys[i] ??= `ghost-${ghostSeq++}`);
// sync, so the hand-over is done before the render that would otherwise change the key
watch(
  stored,
  (now, was) => {
    const known = new Set(was.map((d) => d.id));
    for (let i = was.length; i < now.length; i++) {
      const token = ghostKeys[i];
      if (!token || known.has(now[i]!.id)) continue;
      adoptedKeys.set(now[i]!.id, token);
      ghostKeys[i] = undefined;
    }
  },
  { flush: "sync" },
);
const {
  ascentUnit,
  bodyFieldValue,
  bodyG,
  bodyIsDefault,
  bodyUnit,
  commitBody,
  distanceUnit,
  headlineM,
  load,
  packMg,
  routeDescentDiffers,
  routeHeight,
  setBodyUnit,
  totalAscentM,
} = useTripLoadModel({
  snapshot: toRef(props, "snapshot"),
  selection: toRef(props, "personFilter"),
  days,
});
// On a group list's Everyone view the pack is an average, and the chip says whose.
const carriedTip = computed(() => {
  const l = load.value;
  if (l.people < 2) return "";
  const all = formatWeight(l.carriedMg * l.people, props.snapshot.displayUnit);
  return `${all} across the ${l.people} people on this list, shared evenly. Pick a name to plan with one person’s pack.`;
});

// ---- per-day estimates ----
// Everything here is MODELLED, and the `~` in the template says so on every figure. The
// mark isn't decoration: it survives copy-paste and the text exporters, where a colour or
// a tooltip would not, and a number that loses its mark gets quoted back as a fact.
const estimates = computed(() =>
  days.value.map((d, i) =>
    d?.distanceM
      ? estimateDay({
          distanceM: d.distanceM,
          ascentM: climbFor(i) ?? 0,
          descentM: descentFor(i),
          bodyKg: bodyG.value / 1000,
          loadKg: (packMg.value[i] ?? 0) / 1e6,
        })
      : null,
  ),
);
/**
 * "4–4.5 hr" — a BAND, because that is what the model actually knows.
 *
 * It used to say "4 h 11". Those minutes were arithmetic, not information: the estimate is
 * good to about ±20%, so quoting one claimed a precision nothing behind it has, and a
 * figure that precise gets quoted back as a fact. The calories beside it have always
 * rounded to the nearest hundred for exactly this reason; the clock was the holdout.
 *
 * A half-hour band containing the estimate, which is also the unit people plan in — you
 * leave at eight and expect to be in camp by one, not by 12:11.
 *
 * Under an hour it reads in minutes, because "0–0.5 hr" is not how anyone says twenty
 * minutes.
 */
function formatHours(h: number): string {
  const lo = Math.floor(h * 2) / 2;
  const hi = lo + 0.5;
  if (hi <= 1) return `${lo * 60}–${hi * 60} min`;
  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return `${n(lo)}–${n(hi)} hr`;
}
// Rounded to the nearest 100. The model admits ±20%; a figure ending in 7 would claim a
// precision it does not have.
const roundKcal = (k: number) => Math.round(k / 100) * 100;
// The (?) beside a day's calories. While the weight is the default it says where to
// change it: the field is at the foot of the tab, under every day, wearing the same
// word, and from a day's row nothing else says it exists.
const burnTip = computed(() => {
  const at = formatBodyWeight(bodyG.value, bodyUnit.value);
  return `Walking and resting, at ${at}${bodyIsDefault.value ? " (assumed). Set your weight below the days" : ""}. Good to about ±20%.`;
});
const tripKcal = computed(() =>
  estimates.value.reduce((s, e) => s + (e?.totalKcal ?? 0), 0),
);
const tripHours = computed(() => estimates.value.reduce((s, e) => s + (e?.hours ?? 0), 0));

// Route allocation has a separate lifecycle from this visual panel: it drives the
// profile, map, waypoint rows and boundary drags, while this component lays all of
// those answers out. Keep that model in one composable rather than between view blocks.
const {
  armedRange,
  arming,
  dayColors,
  dayDistancesM,
  dayEnds,
  finishDayIndex,
  grouped,
  hasRest,
  onBoundary,
  ranges,
  restFromM,
  routeFinishM,
  traceM,
  waypoints,
} = useTrailPlanRoute({
  snapshot: toRef(props, "snapshot"),
  stored,
  days,
  controller: c,
});

// ---- the route's shape ----
const profile = computed(() => parseProfile(props.snapshot.trailProfile));

// ---- what the day is like, read off the profile ----
// The camp's altitude, the high point, the longest climb and the steepest stretch
// (shared/dayFacts): derived, said in the estimate's foreground, silent on a day with no
// distance. Nothing here is typed; the profile is public but this reads on /e for now.
const facts = computed(() =>
  dayFactsForRanges(profile.value, props.snapshot.trailDistanceM, ranges.value, props.snapshot.trailAscentM),
);
/** a height in the list's own unit, with its unit word */
const heightWord = (m: number) => heightWithUnit(m, distanceUnit.value);
/** the lapse-rate rule of thumb, in the degrees the list's unit system speaks: how many,
 *  and which way against the trailhead, or null when it rounds to nothing */
function coolerBy(aboveM: number): { degrees: string; way: "cooler" | "warmer" } | null {
  const c = coolerByC(aboveM);
  const v = distanceUnit.value === "mi" ? c * 1.8 : c;
  const n = Math.round(Math.abs(v));
  if (n < 1) return null;
  return { degrees: `${n} °${distanceUnit.value === "mi" ? "F" : "C"}`, way: v > 0 ? "cooler" : "warmer" };
}
/**
 * What the day is like, as LINES: one fact each, short enough to stand on one line of a
 * phone, a glyph for its subject, its figures a step forward of its words.
 *
 * They were two sentences ("Camp at 2,080 ft, 1,390 ft below the trailhead and about 5 °F
 * warmer. High point 8,280 ft." and "Longest climb … Steepest stretch …"): seven figures
 * in four wrapped lines of one grey, under three rows of figures in the same grey, and
 * the block read as a paragraph to get through (Ryan, 2026-11-27: "gets kinda heavy").
 * There is one type size and no quieter ink to send them back to, so the lightening is
 * in the words. Two figures went with the sentences: the camp's height against the
 * trailhead, which was there to carry the temperature and is the difference of two
 * numbers on the page, and where the longest climb starts, which the profile's pointer
 * says.
 */
interface FactLine {
  key: string;
  icon: IconNode;
  /** the staircase, descending */
  down?: boolean;
  parts: { t: string; fig?: boolean }[];
}
const fig = (t: string) => ({ t, fig: true });
function factLines(i: number, f: DayFacts): FactLine[] {
  const finish = i === finishDayIndex.value;
  const lines: FactLine[] = [];
  // the night in its own kind's glyph and word, as its row names it: "Hut 7,050 ft"
  const night = nightKindMeta(days.value[i]?.night);
  const camp: FactLine = {
    key: "camp",
    icon: finish ? IconRacingFlag : night.icon,
    parts: [{ t: finish ? "Finish " : `${night.label} ` }, fig(heightWord(f.campM))],
  };
  const cooler = Math.abs(Math.round(f.aboveTrailheadM)) >= 10 ? coolerBy(f.aboveTrailheadM) : null;
  // "than the start", because the figure is a difference and not a temperature: the
  // list knows no weather, only that air cools with height. The `~` is the panel's mark
  // for a single worked-out figure (the calories wear it), and keeps the line to one
  // line of a phone where "about" did not once the comparison was spelled out.
  if (cooler) camp.parts.push({ t: ", " }, fig(`~${cooler.degrees}`), { t: ` ${cooler.way} than the start` });
  lines.push(camp);
  if (f.highM - f.campM >= 10)
    lines.push({ key: "high", icon: MountainGlyph, parts: [{ t: "High point " }, fig(heightWord(f.highM))] });
  if (f.climb)
    lines.push({
      key: "climb",
      icon: StairsGlyph,
      parts: [
        { t: "Longest climb " },
        fig(heightWord(f.climb.gainM)),
        { t: " over " },
        fig(formatDistance(f.climb.lengthM, distanceUnit.value)),
      ],
    });
  if (f.steepest) {
    const g = f.steepest.gradePct;
    lines.push({
      key: "steepest",
      icon: StairsGlyph,
      down: g < 0,
      parts: [
        { t: "Steepest " },
        fig(`${Math.abs(g)}%`),
        { t: ` ${g < 0 ? "down" : "up"} at ` },
        fig(formatDistance(f.steepest.atM, distanceUnit.value)),
      ],
    });
  }
  return lines;
}
/** each day's lines, worked out once: the row reads them, it doesn't rebuild them */
const dayFactLines = computed(() => facts.value.map((f, i) => (f ? factLines(i, f) : [])));

// ---- the longest dry carry ----
// Between one water and the next, measured in full even across a night, from the pins
// already on the route (shared/dryCarry has the rules). The route's ends are sources
// too: you leave the trailhead with water and stop carrying at the finish. Owner-only
// by construction: the pins never ride a read path, so neither can this.
const waterPins = computed(() => waypoints.value.filter((w) => w.kind === "water"));
const carries = computed(() => dryCarries(waterPins.value, headlineM.value));
const dayHours = computed(() => estimates.value.map((e) => e?.hours));
// Each day's longest carry and its hours, once per day like dayEnds above, or null
// when the day has no carry to speak of. The row reads it six times; a function here
// would walk the carries and the ranges six times over to reach the same answer.
const dayCarries = computed(() =>
  ranges.value.map((r) => {
    const carry = longestCarryForDay(carries.value, r);
    return carry ? { carry, hours: carryHours(carry, ranges.value, dayHours.value) } : null;
  }),
);
/** where the carry starts, in words: the trailhead, or the pin by name or by distance */
function carryFromLabel(carry: DryCarry): string {
  const at = formatDistance(carry.fromM, distanceUnit.value);
  if (carry.from.kind === "trailhead") return "the trailhead";
  return carry.from.label ? `${carry.from.label} at ${at}` : `water at ${at}`;
}

/**
 * WHERE a point on the route actually is, worked out rather than looked up.
 *
 * A waypoint stores a DISTANCE and no coordinate, which is the single decision the whole
 * privacy design rests on: the array on its own says "camp at 6.2 miles" and discloses no
 * place at all. Only the route resolves it, and the route is owner-only.
 *
 * So this derives — it does not store. Showing a coordinate costs nothing; keeping one
 * would put a second copy of the most sensitive field in the list into `data`, where every
 * read path that already strips the geometry would have to strip it too, and would
 * eventually forget.
 */
const routePoints = computed(() =>
  props.snapshot.routeGeometry ? decodePolyline(props.snapshot.routeGeometry) : [],
);
// the route's spine, summed once per geometry rather than once per row per render —
// see the note on the walkers in shared/polyline.ts
const routeCum = computed(() => cumulativeM(routePoints.value));
const pointAt = (alongM: number) =>
  routePoints.value.length ? pointAlong(routePoints.value, alongM, routeCum.value) : null;
const coordOf = (alongM: number) => {
  const at = pointAt(alongM);
  return at ? formatLatLon(at) : "";
};

/**
 * A forecast for where each day ends — the camp, or the finish on the last day: a LINK,
 * never a fetch (shared/forecast.ts). Built from the route's geometry, so it is owner-only
 * for the same reason the camp's coordinate is, and nothing is asked of any weather service
 * until the owner opens it. A day that owns no ground has no end to forecast.
 */
const dayForecasts = computed(() =>
  ranges.value.map((r) => {
    const at = r.toM > r.fromM ? pointAt(r.toM) : null;
    return at ? forecastLink(at) : null;
  }),
);

function onPlace(alongM: number) {
  c.addWaypoint(alongM);
  // stays armed: one tap, one pin — drop three water sources in three taps, then name them
}

// ---- the light ----
/**
 * How much daylight each day has: sunrise to sunset at the middle of the day's stretch,
 * on the day's date (shared/daylight). Arithmetic on two things the list already holds,
 * so nothing is fetched and nothing is stored.
 *
 * Owner-only by construction rather than by a check: it needs the route's geometry,
 * which never rides a read path (rowToSnapshot), so the shared view simply has no
 * figure here. A dateless list, or a day with no distance, gets null rather than a
 * guess. The midpoint is the honest one place to ask: a day walks a stretch, and even
 * a long one moves the Sun's answer by well under a minute end to end.
 */
const dayDaylight = computed<(number | null)[]>(() => {
  const start = props.snapshot.startDate;
  if (!start || !routePoints.value.length) return days.value.map(() => null);
  return ranges.value.map((r, i) => {
    if (!(r.toM > r.fromM)) return null;
    const at = pointAt((r.fromM + r.toM) / 2);
    return at ? daylightHours(at, shiftIsoDate(start, i)) : null;
  });
});
/** the walk above runs past the day's light, less the margin (shared/daylight) */
const lightShort = (i: number) => lightIsShort(estimates.value[i]?.hours, dayDaylight.value[i]);
function lightTip(i: number): string {
  const base = "Sunrise to sunset at the middle of the day’s route. It doesn’t allow for hills or weather.";
  return lightShort(i)
    ? `${base} The walking time leaves under ${DAYLIGHT_MARGIN_H} hours of it to spare, so the day may end in the dark.`
    : base;
}

// Naming a day lives in shared/tripDay.ts — a shared list shows the itinerary too, and
// the two views must agree on what a day is called.
const dayOrdinal = (i: number) => dayLabel(i, props.snapshot.startDate);

/** Hand lengths in the icon set's 24-unit box, inside Central's dial (radius 9); the
 *  minute hand reads longer, as on a face. */
const MINUTE_HAND = 4.5;
const HOUR_HAND = 3.1;

/** A point on the dial, clockwise from twelve, as an SVG coordinate pair. */
function polar(angle: number, length: number): string {
  return `${(12 + length * Math.sin(angle)).toFixed(2)} ${(12 - length * Math.cos(angle)).toFixed(2)}`;
}

/**
 * A clock face whose hands read the estimate beside it.
 *
 * The icon set's clock shows one time (`M12 8V12L14.5 14.5`, ten past twelve), so it can't
 * be picked to match a duration. The icon prop takes a plain array though, so the hands
 * are computed here, on Central's own dial in the same 24-unit box the set draws in. Like
 * the set's glyphs, the parts carry no stroke width and take the <svg>'s.
 *
 * Rounded to the nearest hour, and 12 rather than 0 for anything under half an hour,
 * because a face with both hands straight up reads as no time at all.
 */
function clockIcon(hours: number | undefined): IconNode {
  // NO HANDS when there is no estimate, and this is the whole reason the parameter is
  // optional. A day with no distance has no estimate — `estimates[i]` is null, which the
  // figure beside this already knew, because it prints "—". This did not: it read
  // `.hours` off the null and threw during render, taking the panel with it. A blank
  // itinerary is the DEFAULT state of a trip whose dates are set and whose distances
  // aren't, so that was every new plan.
  //
  // An empty dial rather than no icon: the cell still shows "—", and dropping the glyph
  // would pull the column out of line with every other row. A face with no hands states
  // no time, which is exactly the claim.
  const dial: IconChild = ["circle", { cx: "12", cy: "12", r: "9", stroke: "currentColor" }];
  if (hours == null) return [dial];
  // Nearest HALF hour, so a 4 h 39 day reads half past four rather than rounding to five
  // and losing the difference between it and a 4 h 05 one. Never fewer than one half —
  // both hands straight up reads as no time at all rather than as a short day.
  const halves = Math.max(1, Math.round(hours * 2));
  const onHalf = halves % 2 === 1;
  const h = (halves / 2) % 12 || 12; // 12 rather than 0 at the wrap
  const rad = (deg: number) => deg * (Math.PI / 180);
  // The hour hand CREEPS with the minutes — at half past it sits between the two hours,
  // which is what a real face does and what makes the half-hour variants read as halves
  // rather than as a minute hand that came loose.
  const hour = polar(rad((h % 12) * 30), HOUR_HAND);
  const minute = polar(onHalf ? rad(180) : 0, MINUTE_HAND);
  return [
    dial,
    ["path", {
      d: `M${minute}L12 12L${hour}`,
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }],
  ];
}


// Days collapse the way folders do, and remember it the same way — per id, in
// localStorage, never in the list. A plan you come back to should open the way you left
// it, and a long itinerary is exactly the thing you want to fold up.
const dayCollapse = usePersistedCollapse("gear.day.");
const collapsed = ref<Record<string, boolean>>({});
onMounted(() => {
  const next: Record<string, boolean> = {};
  // stored days only — a ghost has no id to remember a collapse against. Storage
  // blocked reads as expanded, like a folder.
  for (const d of stored.value) {
    if (dayCollapse.isCollapsed(d.id)) next[d.id] = true;
  }
  collapsed.value = next;
});
function toggleDay(id: string) {
  const now = !collapsed.value[id];
  collapsed.value = { ...collapsed.value, [id]: now };
  dayCollapse.set(id, now);
}

/**
 * Each day's climb, READ OFF the profile rather than typed — the route already knows it,
 * so asking twice is asking for a disagreement.
 *
 * A typed value still wins: `ascentM` on the day is the override, and the derived figure
 * only fills the gap. That's the same rule the trail's own distance follows, and it means
 * a GPX can't overwrite something somebody entered deliberately.
 */
const derivedClimbs = computed(() =>
  dayClimbs(
    profile.value,
    dayDistancesM.value,
    props.snapshot.trailDistanceM,
    props.snapshot.trailAscentM,
  ),
);
// A derived climb is the day's SHARE of the route, so it only says anything once the day
// has a share to take. Without this a day you haven't given a distance to reads "0 ft" —
// which is a measurement, and states flat ground where there is only an unanswered
// question. Its distance says "—"; its climb has to agree.
const climbFor = (i: number) =>
  shownHeightM(days.value[i]?.ascentM, days.value[i]?.distanceM, derivedClimbs.value[i]?.ascentM);
const climbIsDerived = (i: number) => heightIsDerived(days.value[i]?.ascentM, climbFor(i));
// The matching descent. Nothing in the app writes TripDay.descentM — there is no field
// for it — so without this every day fell back to estimateDay's default of "descends
// exactly what it climbs", while the real figure sat unused in derivedClimbs one line
// above. On a route that ends lower than it starts, that default is simply wrong.
const descentFor = (i: number) =>
  shownHeightM(days.value[i]?.descentM, days.value[i]?.distanceM, derivedClimbs.value[i]?.descentM);

// One commit for both metre fields. Distance reads in the trip's km/mi; ascent is
// a HEIGHT and reads in metres or feet, never the km/mi beside it — same parser,
// the fallback unit is the whole difference.
function commitDayMetres(id: string, field: "distanceM" | "ascentM", e: Event) {
  const raw = (e.target as HTMLInputElement).value.trim();
  const unit = field === "distanceM" ? distanceUnit.value : ascentUnit.value;
  // "" and NOT undefined, spelled out per field. The patch goes through JSON — on its
  // way to the server, and in dispatch before it applies here — and JSON drops an
  // undefined key, so the clear would happen nowhere. See DayPatch;
  // tests/planGhostDayRow.nuxt.test.ts clears each field and expects the "".
  c.updateDay(
    id,
    field === "distanceM"
      ? { distanceM: raw ? (parseDistanceM(raw, unit) ?? "") : "" }
      : { ascentM: raw ? (parseDistanceM(raw, unit) ?? "") : "" },
  );
}

// A day's night, named on a list without a route. A blank day becomes real on its first
// word, as on the note, but not on a name that is only spaces: that would store empty
// days for nothing.
function commitNightName(d: TripDay | null, i: number, e: Event) {
  const label = (e.target as HTMLInputElement).value.trim();
  if (!d && !label) return;
  c.updateDay(d?.id ?? ensureDay(i), { label });
}
// A day that walks nowhere: an arrival, a departure, a day off. A blank day becomes real
// when it's ticked.
function setRest(d: TripDay | null, i: number, rest: boolean) {
  if (!d && !rest) return;
  c.updateDay(d?.id ?? ensureDay(i), { rest });
}
/** each day's night, by index, for the map's pins */
const nightKinds = computed(() => days.value.map((d) => d?.night));
// What kind of night a day ends in. A blank day becomes real when it's given a hut or a
// hotel, but not when it's given a camp, which is what it already was.
function pickNight(d: TripDay | null, i: number, night: NightKind) {
  if (!d && night === "camp") return;
  c.updateDay(d?.id ?? ensureDay(i), { night });
}
/** The routeless night row's finish: on a list with a profile, the day its facts line
 *  calls the finish (by distance, so none while route lies past the last day); without
 *  one there is no such line to disagree with, and the last day ends the trip. */
const routelessFinish = computed(() => (profile.value.length ? finishDayIndex.value : days.value.length - 1));
// A day with no ground on a routed list has no place on the route to read off, so its
// night row's coordinate and distance cells are empty. Those are content-sized columns
// (--wprow-cols), and empty they collapsed: the night's glyph sat a coordinate's width
// right of every other day's. The nearest routed day's readings, drawn invisibly, hold
// the columns at that day's width. Not shown, so nothing claims the night is there.
const ghostEnds = computed(() =>
  days.value.map((_, i) => {
    if (!props.snapshot.routeGeometry || dayDistancesM.value[i]) return null;
    const ends = dayEnds.value;
    for (let d = 1; d < ends.length; d++) {
      const end = ends[i + d] ?? ends[i - d];
      if (end) return { coord: coordOf(end.alongM), dist: formatDistancePadded(end.alongM, distanceUnit.value) };
    }
    return null;
  }),
);

// The day's note commits on change like the figures do. "" is the clear: a string
// survives the JSON trip whole, so it needs no sentinel (see DayPatch).
function commitDayNote(id: string, e: Event) {
  c.updateDay(id, { note: (e.target as HTMLTextAreaElement).value.trim() });
}
// The note grows to fit its text: natively through field-sizing, by hand where that is
// missing, and fitTextarea is the gate (a no-op where it isn't needed). On mount AND on
// update, because a note can arrive from outside (the list loading, a collaborator's
// edit) and a folded day only mounts its note when it opens.
const vFit: Directive<HTMLTextAreaElement> = { mounted: (el) => fitTextarea(el), updated: (el) => fitTextarea(el) };

// The two field formatters are shared/trailDistance.ts's: feet to the nearest 10 and
// ungrouped so the value parses back (heightFieldValue), and a distance padded to at
// least one decimal so the column holds its width (distanceFieldValue's `pad`). The
// reasoning for both lives beside them there.
const ascentValue = (m: number | undefined) => heightFieldValue(m, distanceUnit.value);
// The same figure where it is read, not typed: grouped ("2,000"), like every other number
// on the panel. The field keeps the bare form so what it shows parses back. Same
// conversion and the same stated step as the field's (heightValue at heightStepFor).
const ascentReadout = (m: number | undefined) =>
  m == null ? "" : heightValue(m, distanceUnit.value, heightStepFor(distanceUnit.value));
const distanceValue = (m: number | undefined) => distanceFieldValue(m, distanceUnit.value, { pad: true });
</script>

<template>
  <section class="plan" aria-label="Trip plan">
    <!-- The trip's distance is the one Headline in GearEditor, shared with the weight the
         other two views show — the same element, so switching view changes the number
         without the figure unmounting and re-counting under you. It has the display size
         because it is entered, or exactly summed from what was entered; the burn
         estimates stay small on purpose, so the least certain number on the page never
         gets the most typographic mass. -->

    <!-- THE FIGURES ROW, in the seat the totals row holds in the other two views.
         Flipping between Gear and Trip should look like one number changing and one
         row of small figures changing under it — not like two different pages. So this is
         the first thing under the headline in both, and what differs (rows here, a chart
         and a map there) starts below it. -->
    <!-- Only the figures nothing else on the page states. The day COUNT and the
         miles-per-day average both left with the same reasoning: the date range names the
         days and every row carries its own distance, so a chip restating either was
         summarising a summary. -->
    <div class="plan__chips">
      <!-- The ROUTE's climb, beside the estimates derived from it. Not the sum of the
           days' typed ascents, which is a different and usually smaller number — this is
           what the whole walk climbs. -->
      <FigureChip v-if="snapshot.trailAscentM" label="Route climb" :value="routeHeight(snapshot.trailAscentM)" :unit="ascentUnit" />
      <!-- only when it is a DIFFERENT fact — on a loop it equals the climb by definition -->
      <FigureChip v-if="routeDescentDiffers" label="Route descent" :value="routeHeight(snapshot.trailDescentM)" :unit="ascentUnit" />
      <!-- What the days' typed climbs add up to, ONLY ON A LIST WITH NO ROUTE, where it
           is the one climb on the page: "Total climb". Beside a route's own climb it
           went. It summed only the climbs somebody typed, and on a routed list a day's
           climb is read off the file unless typed over, so it stayed away until one day
           was overridden and then showed that day alone ("Climb in days 4,500 ft" under
           rows adding up to more): neither the route's climb nor the plan's. The
           route's figure answers for a routed list. -->
      <FigureChip v-if="totalAscentM > 0 && !snapshot.trailAscentM" label="Total climb" :value="ascentReadout(totalAscentM)" :unit="ascentUnit" />
      <!-- the pack, kept in view because the totals bar stands down in this mode. The
           unit as its own element, the way the totals bar does it: baked into the
           formatted string it can't take the lesser foreground, so "lb" sat at full weight
           beside every other unit on the panel stepping back -->
      <Tooltip v-if="load.carriedMg > 0" :text="carriedTip" :disabled="!carriedTip" preferred-placement="bottom">
        <FigureChip
          label="Carried"
          :value="formatWeight(load.carriedMg, snapshot.displayUnit, { withUnit: false })"
          :unit="load.people > 1 ? `${snapshot.displayUnit} a person` : snapshot.displayUnit"
        />
      </Tooltip>
      <!-- The trip's own estimates, up here with the facts they're derived from rather
           than in a sentence at the foot. They step back in colour: the chips to their
           left are measured, these are worked out.

           The BURN says "Estimated", because it is a single figure and needs a word to
           hedge it. The time doesn't: it reads as a range, and a range is already the
           hedge — "Estimated 17–17.5 hr" says it twice.

           WALKING TIME, not "time". On a four-day hike "time" reads as how long the trip
           takes, which is four days, not seventeen hours. This figure is time on your
           feet: it counts no camp, no breaks, no waiting out weather — the tooltip on the
           day rows has always said so, and the label should not need the tooltip to stop
           being wrong. -->
      <FigureChip v-if="tripHours > 0" label="Walking time" :value="formatHours(tripHours)" />
      <!-- formatKcal, as every other calorie figure: it pins the locale the share views
           are rendered in, where a bare toLocaleString() took the browser's -->
      <FigureChip v-if="tripHours > 0" label="Estimated burn" :value="formatKcal(roundKcal(tripKcal))" unit="kcal" />
    </div>
    <!-- Whose walk: the person chips, under the figures they choose, where the gear
         view has them under its own. The editor fills it; a list naming nobody leaves
         it empty. -->
    <slot name="people" />

    <!-- The route's shape, cut into days. Directly under the figure it belongs to. -->
    <TrailProfile
      v-if="profile.length && days.length"
      :profile="profile"
      :day-distances-m="dayDistancesM"
      :distance-unit="distanceUnit"
      :total-distance-m="headlineM"
      :ascent-m="snapshot.trailAscentM"
      :descent-m="snapshot.trailDescentM"
      :facts="false"
      @trace="traceM = $event"
    />
    <!-- Where that shape actually is. Directly under the profile, in the same day
         colours, so the two marks read as one answer rather than two charts.

         `Lazy` + `v-if` is the whole cost control: Leaflet and its stylesheet are a
         separate ~45 KB chunk that is only REQUESTED when a list has a route. A packing
         list with no GPX never downloads a byte of it, which is the right default for a
         feature secondary to the actual job here. -->
    <LazyRouteMap
      v-if="snapshot.routeGeometry"
      :geometry="snapshot.routeGeometry"
      :day-distances-m="dayDistancesM"
      :waypoints="waypoints"
      :trace-m="traceM"
      :finish-m="routeFinishM"
      :night-kinds="nightKinds"
      :armed-range="armedRange"
      @place="onPlace"
      :distance-unit="distanceUnit"
      @move="(m) => c.updateWaypoint(m.id, { alongM: m.alongM })"
      @boundary="onBoundary"
      @rename="(m) => c.updateWaypoint(m.id, { label: m.label })"
      @remove="(id) => c.removeWaypoint(id)"
    >
      <!-- Only while the map fills the window, where the day rows are behind it and out
           of reach. Same `arming` ref the rows drive, so this is a second SURFACE for one
           piece of state, never a second copy of it — and the map dims to whichever is
           chosen either way. -->
      <template #overlay>
        <div class="plan__armbar" role="radiogroup" aria-label="Day to place a waypoint on">
          <button
            v-for="(d, i) in dayDistancesM"
            v-show="d > 0"
            :key="i"
            type="button"
            class="plan__armchip"
            :class="{ 'is-on': arming === i }"
            role="radio"
            :aria-checked="arming === i"
            @click="arming = arming === i ? null : i"
          >
            <span class="plan__armdot" :style="{ background: dayColors[i] }" aria-hidden="true" />
            Day {{ i + 1 }}
          </button>
          <button
            v-if="hasRest"
            type="button"
            class="plan__armchip"
            :class="{ 'is-on': arming === 'rest' }"
            role="radio"
            :aria-checked="arming === 'rest'"
            @click="arming = arming === 'rest' ? null : 'rest'"
          >
            <span class="plan__armdot plan__armdot--rest" aria-hidden="true" />
            Rest
          </button>
        </div>
      </template>
    </LazyRouteMap>
    <!-- THE DAY COLOURS, keyed — the same treatment the folder colours get under the weight
         bar in Gear, because it is the same problem: a mark carries colour, and colour that
         has to be learned from the mark itself is decoration. The map draws a coloured leg
         and the profile draws a coloured ridge, and until now nothing said which day was
         which except hovering a leg.
         Under the MAP rather than the profile, though both use these colours, because one
         key answers for both and it belongs after the last thing that spends them. -->
    <ul v-if="snapshot.routeGeometry && days.length" class="legend daykey">
      <li v-for="(d, i) in days" :key="d?.id ?? i" class="legend__item">
        <span class="swatch" :style="{ background: dayColors[i] }" />
        <span>Day {{ i + 1 }}</span>
        <!-- The SAME formatter the day's own row uses, not formatDistance. The two sat a
             decimal place apart — "8.6 mi" in the key against "8.63 mi" in the row it keys —
             and one number written two ways reads as two numbers. distanceValue is what the
             day's field shows, so the key quotes the row rather than recomputing it.
             And a day nobody has given a distance says what its own field says, "—": the
             key read "0.0 mi", a measurement of a day that has none yet. -->
        <span class="t-muted daykey__dist">
          <template v-if="dayDistancesM[i]">{{ distanceValue(dayDistancesM[i]) }} {{ distanceUnit }}</template>
          <template v-else>—</template>
        </span>
      </li>
    </ul>
    <!-- Empty state names what's missing rather than showing an empty table. -->
    <!-- the one line the carry needs before it can say anything: with no water marked
         the whole route is one stretch, and that is not a finding. Said ONCE, here,
         rather than on every day. It sits ABOVE the empty-state paragraph so that
         paragraph's v-else (the days list) keeps its partner. -->
    <p v-if="snapshot.routeGeometry && days.length && !waterPins.length" class="plan__carryhint">
      Mark water on the route and each day shows its longest dry carry.
    </p>
    <p v-if="!days.length" class="plan__note">
      Add days to see each day’s distance, climb, walking time, and daylight.
    </p>

    <!-- A day arrives and leaves the way a gear row does: its box unfolds on the step
         spring (one grid track, hence the single inner wrapper) and folds away when
         removed, so "Add a day" and the day's delete move the days under them rather
         than dropping them a row in one frame (measured 2026-10-17). -->
    <TransitionGroup v-else name="dayin" tag="ol" class="plan__days">
      <li v-for="(d, i) in days" :key="dayKey(d, i)" class="plan__day">
        <div class="plan__dayinner">
        <!-- The heading takes the FOLDER treatment — a day groups a stretch of the walk
             the way a folder groups gear, so it reads at the same level. Unlike a folder
             it is NOT renameable: a day is already named by the trip, and the calendar
             names it better than a typed string would. "Monday, Day 2" is what a person
             says out loud, and it stays correct when the dates move.

             `label` survives on TripDay, and updateDay still accepts it, so the field
             round-trips through export and import untouched. What's gone is the
             affordance, not the data: naming can come back without a migration. -->
        <header class="plan__dayhead">
          <h2 class="t-clip plan__name">{{ dayOrdinal(i) }}</h2>
          <!-- the folder header's chevron (NestChevron), on the folder atom's own box —
               this had a private restatement of its rotate recipe, minus the atom's
               44px touch target -->
          <!-- Only on a day that EXISTS. A fold is remembered against the day's id, and a
               ghost (a day the dates imply that nothing has been typed into) has none: its
               chevron took the press and did nothing. It arrives with the day's first
               figure or note. The header needs no stand-in for it: the name leads and
               the delete goes to the far edge on its own margin. -->
          <NestChevron
            v-if="d"
            folder
            noun="day"
            class="plan__collapse--tight"
            :collapsed="!!collapsed[d.id]"
            :label="dayOrdinal(i)"
            @toggle="toggleDay(d.id)"
          />
          <button
            type="button"
            class="btn btn--icon btn--ghost foreground-quiet plan__del"
            :title="`Remove day ${i + 1}`"
            :aria-label="`Remove day ${i + 1}`"
            @click="removeDay(i)"
          >
            <SvgIcon :icon="IconTrashCan" />
          </button>
        </header>

        <!-- Everything under the heading folds with the chevron on the shared .reveal
             device (atoms/controls.scss), one wrapper for all of it, rather than four
             blocks each snapping off their own v-if. -->
        <Transition name="reveal">
        <div v-if="!collapsed[d?.id ?? '']" class="reveal">
        <div class="plan__body">
        <!-- The owner's own words about the day, under its name the way an item's note sits
             under the item's: the same quiet italic caption, one line until it wraps, and
             Enter commits rather than opening a line, like every field in the editor. A
             ghost day becomes real on its first note, as on its first distance. -->
        <textarea
          v-fit
          class="plan__daynote"
          rows="1"
          :maxlength="MAX_NOTE_LEN"
          :value="d?.note ?? ''"
          placeholder="Add a note"
          :aria-label="`Note for day ${i + 1}`"
          spellcheck="true"
          @input="fitTextarea($event.target as HTMLTextAreaElement)"
          @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
          @change="commitDayNote(d?.id ?? ensureDay(i), $event)"
        />
        <!-- The data reads as one line of glyph-and-figure pairs, the way an item row
             does: what you TYPE first, then what follows from it. -->
        <div class="plan__data">
          <!-- A day that walks nowhere (arriving, leaving, resting) says so, and its walking
               figures step aside rather than sit there as dashes waiting to be filled. -->
          <template v-if="!d?.rest">
          <span class="plan__cell">
            <SvgIcon :icon="IconFootsteps" class="plan__gl" aria-hidden="true" />
            <input
              class="field field--num plan__num"
              inputmode="decimal"
              :value="distanceValue(d?.distanceM)"
              :aria-label="`Distance on day ${i + 1}, in ${distanceUnit}`"
              placeholder="—"
              @change="commitDayMetres(d?.id ?? ensureDay(i), 'distanceM', $event)"
            />
            <span class="t-muted">{{ distanceUnit }}</span>
          </span>

          <!-- Climb comes off the GPX when there is one, and is muted to say so. Typing
               over it makes it yours, and the value stops being derived.

               THE DROP RIDES IN THIS CELL, not in one of its own. Up and down over the same
               ground is one fact read twice, and while the drop had its own cell the climb
               still held a 7.5rem column in front of it — so a short climb left forty-odd
               pixels of nothing between the two halves of a pair, wider than the gap
               between unrelated columns. Sharing the cell puts them a hair apart and hands
               the column back to the figures after them, which the drop's own variable
               width had been shunting around anyway. -->
          <span class="plan__cell" :class="{ 'is-derived': climbIsDerived(i) }">
            <SvgIcon :icon="StairsGlyph" class="plan__gl" aria-hidden="true" />
            <input
              class="field field--num plan__num"
              inputmode="decimal"
              :value="ascentValue(climbFor(i))"
              :aria-label="`Climb on day ${i + 1}, in ${ascentUnit}`"
              placeholder="—"
              @change="commitDayMetres(d?.id ?? ensureDay(i), 'ascentM', $event)"
            />
            <span class="t-muted">{{ ascentUnit }}</span>
            <!-- Not typeable, unlike the two above: nothing in the app writes a day's
                 descent by hand, and a figure that is only ever derived should look like
                 what it is. The same staircase, mirrored: it climbs left-to-right, so its
                 reflection descends. One glyph for one idea, and the pair reads as a
                 matched set in a way two different arrows never did. -->
            <span v-if="descentFor(i) != null" class="plan__drop">
              <SvgIcon :icon="StairsGlyph" class="plan__gl plan__gl--down" aria-hidden="true" />
              <span class="t-num">{{ ascentReadout(descentFor(i)) }} <span class="t-muted">{{ ascentUnit }}</span></span>
            </span>
          </span>

          <!-- Read-only, and worked out rather than measured, so each says how: THE FIGURE
               IS ITS OWN EXPLANATION'S TRIGGER. Each had a (?) after it, three small
               circles in two lines of figures, and the marks outnumbered the things they
               marked up. Tooltip opens on hover and on keyboard focus and never on touch
               (its header says why), so on a phone those circles did nothing at all. The
               figure is a button for the same reason the (?) was: it has to take focus
               for a keyboard to reach the words. -->
          <span class="plan__cell plan__cell--est">
            <!-- no `~` on this one: the RANGE is the hedge, and "~4–4.5" says it twice.
                 The calories beside it keep theirs, being a single figure. -->
            <Tooltip v-if="estimates[i]" text="Walking time only, no breaks. Pace follows the gradient and the weight of your pack." preferred-placement="top">
              <button type="button" class="plan__est" :aria-label="`Walking time ${formatHours(estimates[i]!.hours)}`">
                <SvgIcon :icon="clockIcon(estimates[i]!.hours)" class="plan__gl" aria-hidden="true" />
                <span class="t-num">{{ formatHours(estimates[i]!.hours) }}</span>
              </button>
            </Tooltip>
            <template v-else>
              <SvgIcon :icon="clockIcon(undefined)" class="plan__gl" aria-hidden="true" />
              <span class="t-num">—</span>
            </template>
          </span>

          <!-- How much light there is to walk in: sunrise to sunset at the middle of the
               day's stretch, on its date. Arithmetic rather than an estimate, so it carries
               no `~` and no band. It takes the caution foreground when the walking time
               before it runs past the light less a margin (lightIsShort): a walk that
               ends in the dark is the one thing about a day that a week's notice fixes.
               Only a dated list with a route has it; everything else renders nothing
               rather than a guess. -->
          <span
            v-if="dayDaylight[i] != null"
            class="plan__cell plan__cell--est plan__cell--light"
            :class="{ 'is-short': lightShort(i) }"
          >
            <Tooltip :text="lightTip(i)" preferred-placement="top">
              <button type="button" class="plan__est" :aria-label="`${formatDaylight(dayDaylight[i]!)} of daylight`">
                <SvgIcon :icon="IconSun" class="plan__gl" aria-hidden="true" />
                <span class="t-num">{{ formatDaylight(dayDaylight[i]!) }}</span>
              </button>
            </Tooltip>
          </span>

          <span class="plan__cell plan__cell--est">
            <Tooltip v-if="estimates[i]" :text="burnTip" preferred-placement="top">
              <button type="button" class="plan__est" :aria-label="`About ${formatKcal(roundKcal(estimates[i]!.totalKcal))} kcal burned`">
                <SvgIcon :icon="IconFire2" class="plan__gl" aria-hidden="true" />
                <span class="t-num">~{{ formatKcal(roundKcal(estimates[i]!.totalKcal)) }}</span>
              </button>
            </Tooltip>
            <template v-else>
              <SvgIcon :icon="IconFire2" class="plan__gl" aria-hidden="true" />
              <span class="t-num">—</span>
            </template>
          </span>

          <!-- The forecast where the day ends, on somebody else's site, in a new tab:
               weather.gov inside the US, yr.no elsewhere. WORDS, not a weather glyph: a sun
               or a cloud here would read as the day's weather, when this is only the way
               to look it up. The arrow is the link's own mark — it leaves the app. -->
          <a
            v-if="dayForecasts[i]"
            class="link plan__forecast"
            :href="dayForecasts[i]!.href"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="`Forecast where day ${i + 1} ends, on ${dayForecasts[i]!.site}`"
          >Forecast<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
          </template>

          <!-- Offered only while the day has no distance: a day with ground under it is a
               walking day, and a rest day that took a distance would be two answers at
               once. The packing list's own check, so a tick reads as a tick everywhere. -->
          <label v-if="d?.rest || !d?.distanceM" class="plan__nowalk">
            <span class="check">
              <input
                type="checkbox"
                class="check__box"
                :checked="!!d?.rest"
                @change="setRest(d, i, ($event.target as HTMLInputElement).checked)"
              />
              <SvgIcon :icon="IconFormSquare" class="check__icon check__icon--empty" aria-hidden="true" />
              <SvgIcon :icon="IconSquareCheck" class="check__icon check__icon--check" aria-hidden="true" />
            </span>
            <span>No walking</span>
          </label>
        </div>

        <!-- What the day is like, read off the profile, a fact a line (factLines says
             why they stopped being sentences): where you end up and how it compares, the
             high point, the climb you'll remember, the steepest bit. Any of them goes
             quiet when there is nothing to say (flat ground, a day with no distance). -->
        <div v-if="dayDistancesM[i] && dayFactLines[i]?.length" class="plan__facts">
          <p v-for="line in dayFactLines[i]" :key="line.key" class="plan__fact">
            <SvgIcon :icon="line.icon" class="plan__gl" :class="{ 'plan__gl--down': line.down }" aria-hidden="true" />
            <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="plan__fig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
          </p>
        </div>

        <!-- The longest carry this day walks any part of: a sentence, not a cell, because
             it names a place. Measured in full even when it straddles the night; the
             hours follow each day's own pace, and are left out when part of the carry
             falls on ground with no estimate. -->
        <p v-if="dayDistancesM[i] && dayCarries[i]" class="plan__fact">
          <SvgIcon :icon="IconDrop" class="plan__gl" aria-hidden="true" />
          <span>
            Longest carry
            <span class="plan__fig">{{ formatDistance(dayCarries[i]!.carry.toM - dayCarries[i]!.carry.fromM, distanceUnit) }}</span><template v-if="dayCarries[i]!.hours != null">, <span class="plan__fig">{{ formatHours(dayCarries[i]!.hours!) }}</span></template>,
            from {{ carryFromLabel(dayCarries[i]!.carry) }}.
          </span>
        </p>

        <!-- The pins on THIS day's stretch, and how you add one — the place in a day that
             "Add an item" holds in a folder, and deliberately the same gesture: arming
             from here clamps the tap to this day's leg, so what you add lands in the day
             you asked from rather than wherever the finger came down.

             Only a day with a distance gets it. A blank day owns no ground — its climb
             already reads "—" for exactly this reason — and an add button that could never
             produce a row under it is worse than no button at all. -->
        <div
          v-if="snapshot.routeGeometry && dayDistancesM[i]"
          class="plan__wps"
        >
          <!-- ONE list, pins and the night together, because the hairlines between them
               are the thing that makes this read as a day's contents rather than as two
               stacked blocks — and a rule can only run between siblings. -->
          <ol
            v-if="grouped.byDay[i]?.length || dayEnds[i]"
            class="plan__wplist"
          >
            <WaypointRow
              v-for="w in grouped.byDay[i]"
              :key="w.id"
              :waypoint="w"
              :distance-unit="distanceUnit"
              :coord="coordOf(w.alongM)"
            />
            <!-- ONE row for either kind of day's end, coming LAST because that is the
                 order you meet them in: you pass the spring and the col, and then you
                 arrive. A camp (tent) on every day the route runs past — or, on the
                 last day, THE FINISH (flag), which answers the same question: where
                 does this day leave you. Neither is deletable or re-kindable, because
                 it isn't a pin — deleting it would mean deleting the day. On a loop
                 the finish is the trailhead again, which is why it is drawn rather
                 than stored.
                 Both kinds are NAMED through the day's own `label` — free of conflict,
                 because a day has exactly one end, so the two can never want the field
                 at once. The placeholder (not a typed-over name) is what says which
                 kind an empty row is. -->
            <!-- It wears the waypoint row's own classes (WaypointRow.vue's unscoped
                 .wprow recipe): the same grid, the same cells, so the two can't line
                 up differently. What's this row's alone is named plan__camp*. -->
            <li v-if="dayEnds[i]" class="wprow">
              <input
                class="field wprow__name"
                :value="d?.label ?? ''"
                :placeholder="dayEnds[i]!.kind === 'camp' ? 'Where you sleep' : 'Where you end up'"
                :maxlength="MAX_LABEL_LEN"
                :aria-label="`Name for the ${dayEnds[i]!.kind === 'camp' ? 'night' : 'finish'} at the end of day ${i + 1}`"
                @change="(e) => d && c.updateDay(d.id, { label: (e.target as HTMLInputElement).value.trim() })"
              />
              <!-- The glyph, in the same cell the pins' toggles occupy and boxed to the same
                   width, so it sits exactly where a toggle's glyph sits. A night's is the
                   control for what kind of night it is (a tent, a hut, a bed); the finish's
                   flag is fixed, because nobody sleeps at the end of the route. -->
              <NightKindPicker
                v-if="dayEnds[i]!.kind === 'camp'"
                class="plan__campkind"
                :kind="d?.night"
                :day="i + 1"
                @pick="(k) => pickNight(d, i, k)"
              />
              <span v-else class="wprow__fixedkind plan__campkind" role="img" aria-label="The end of the route">
                <SvgIcon :icon="IconRacingFlag" aria-hidden="true" />
              </span>
              <span class="wprow__coord">{{ coordOf(dayEnds[i]!.alongM) }}</span>
              <span class="wprow__dist">{{ formatDistancePadded(dayEnds[i]!.alongM, distanceUnit) }}</span>
              <!-- the delete column, left empty: a day's end is the end of a day, and
                   removing it would mean removing the day. The cell stays so every other
                   column in the list still lines up through this row. -->
              <span class="wprow__del" aria-hidden="true" />
            </li>
          </ol>
          <!-- the add row, carrying the same rule and the same padding as a row above it,
               so it reads as the NEXT row rather than a button parked under a list —
               exactly what .folder__add does under a folder's items -->
          <div class="plan__wpadd" :class="{ 'is-first': !grouped.byDay[i]?.length && dayEnds[i]?.kind !== 'camp' }">
            <button type="button" class="folder__addbtn" @click="arming = arming === i ? null : i">
              {{ arming === i ? "Tap the route to place it" : "Add a waypoint" }}
            </button>
          </div>
        </div>
        <!-- A day with no ground on the route still ends somewhere: the hut or town is often
             the first thing known about a trip, long before a GPX, and an arrival day or a
             rest day walks no distance at all yet sleeps in a named place. So the night's
             row stands alone, on every such day (a blank one too, made on its first word, as
             the note is), with the route's columns left empty: on a list without a route,
             and on a routed list's days that have no distance. The last day ends rather than
             sleeps, unless the list has a profile, whose facts line already names the finish
             by distance; the row agrees with it (and on a routed list that finish is always
             a day with a distance, so these rows are all nights). Once a day has ground on a
             route, the row above shows the same `label`. -->
        <div v-else class="plan__wps">
          <ol class="plan__wplist">
            <li class="wprow">
              <input
                class="field wprow__name"
                :value="d?.label ?? ''"
                :placeholder="i === routelessFinish ? 'Where you end up' : 'Where you sleep'"
                :maxlength="MAX_LABEL_LEN"
                :aria-label="`Name for the ${i === routelessFinish ? 'finish' : 'night'} at the end of day ${i + 1}`"
                @change="commitNightName(d, i, $event)"
              />
              <span v-if="i === routelessFinish" class="wprow__fixedkind plan__campkind" role="img" aria-label="The end of the trip">
                <SvgIcon :icon="IconRacingFlag" aria-hidden="true" />
              </span>
              <NightKindPicker v-else class="plan__campkind" :kind="d?.night" :day="i + 1" @pick="(k) => pickNight(d, i, k)" />
              <span class="wprow__coord"><span v-if="ghostEnds[i]" class="plan__ghost" aria-hidden="true">{{ ghostEnds[i]!.coord }}</span></span>
              <span class="wprow__dist"><span v-if="ghostEnds[i]" class="plan__ghost" aria-hidden="true">{{ ghostEnds[i]!.dist }}</span></span>
              <span class="wprow__del" aria-hidden="true" />
            </li>
          </ol>
        </div>
        </div>
        </div>
        </Transition>
        </div>
      </li>
    </TransitionGroup>

    <!-- The ground no day has claimed: the grey tail on the chart above, which is real
         route and holds pins like any other stretch.
         It is also where everything lands before an itinerary exists — on a fresh GPX no
         day has a distance yet, so this IS the route, and it says so. -->
    <div
      v-if="snapshot.routeGeometry && (hasRest || grouped.rest.length)"
      class="plan__rest"
    >
      <h2 class="plan__restname">{{ restFromM > 0 ? "Rest of the route" : "The route" }}</h2>
      <div class="plan__wps">
        <ol v-if="grouped.rest.length" class="plan__wplist">
          <WaypointRow
            v-for="w in grouped.rest"
            :key="w.id"
            :waypoint="w"
            :distance-unit="distanceUnit"
            :coord="coordOf(w.alongM)"
          />
        </ol>
        <button
          v-if="hasRest"
          type="button"
          class="folder__addbtn"
          @click="arming = arming === 'rest' ? null : 'rest'"
        >
          {{ arming === "rest" ? "Tap the route to place it" : "Add a waypoint" }}
        </button>
      </div>
    </div>

    <!-- The assumption, never silent. It sits with the estimates it feeds rather than in
         a footnote, and it retires its own "assuming" the moment a real number is set. -->
    <p v-if="tripHours > 0" class="plan__assume">
      <label :for="`${uid}-body`">Your weight</label>
      <span>
        <input
          :id="`${uid}-body`"
          class="field field--num plan__num plan__bodynum"
          inputmode="decimal"
          :value="bodyFieldValue"
          :placeholder="bodyWeightFieldValue(DEFAULT_BODY_G, bodyUnit)"
          @change="commitBody"
        />
        <!-- kg or lb, pickable — the third field to take the same three rules (two units
             only, absent follows the weight system this device works in, the stored
             grams never move). A body in ounces is not a thing anyone wants to read. -->
        <OptionMenu
          class="plan__bodyunit"
          :options="BODY_WEIGHT_UNIT_OPTIONS"
          :current="bodyUnit"
          label="Body weight unit"
          title="Change unit"
          @pick="(u) => setBodyUnit(u as BodyWeightUnit)"
        >
          <template #trigger="{ open }">
            <span class="t-muted">{{ bodyUnit }}</span>
            <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" size="xs" aria-hidden="true" />
          </template>
        </OptionMenu>
      </span>
      <span v-if="bodyIsDefault" class="plan__assumed">assumed</span>
    </p>
    <!-- What the MARK means, and nothing else. The ±20% and the model behind it live in
         the (?) beside each figure, where they're asked for — repeating them here was the
         same sentence twice. But the tilde still has to be explained somewhere you can't
         miss: a tooltip is discovered, not read, and an unexplained character stuck to a
         number is worse than no mark at all. -->
    <p v-if="tripHours > 0" class="plan__accuracy">~ means estimated.</p>

    <!-- Adds a day to the CALENDAR, not a loose row beside it. The date range is the one
         place a trip's length is set, so this pushes the end date out by one rather than
         creating a day the dates don't know about. A list with no dates has no range to
         extend, so it still gets a plain day. -->
    <div class="plan__addwrap">
      <button type="button" class="addfolder__btn" @click="addDay">Add a day</button>
    </div>
  </section>
</template>

<style scoped lang="scss">
.plan {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  /* no padding at the TOP: the headline above already carries the gap, and two of them
     stacked is what put the chart a whole 48px clear of the number it belongs to */
  padding-block: 0 var(--space-4);
}
.plan__chips {
  display: flex;
  flex-wrap: wrap;
  /* per axis, as the Gear view's row of figures has it (TotalsBar): across a line the
     chips stand --space-5 apart, down the page two lines of one little table stand
     closer, or the wrapped line drifts off as a block of its own */
  gap: var(--space-3) var(--space-5);
}
/* ON A PHONE THE FIGURES STAND IN TWO COLUMNS, the two a day's figures stand in below
   (.plan__data). Wrapped as a row, each line broke where its own chips happened to end,
   so "Walking time" sat under "Route climb" but "Estimated burn" started a third of the
   way under "Route descent": two lines of a table with no column in common. The same
   two edges down the whole tab now. */
@media (max-width: $bp-stack) {
  .plan__chips {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--space-3);
  }
}
.plan__note {
  color: var(--foreground-tertiary);
  max-width: 46ch;
}
.plan__days {
  /* The itinerary starts a --folder-gap below the figures, the same distance one folder
     sits from the next in the editor — and the same distance the days keep between
     themselves, which was already true and made the 16px above the first one look like a
     mistake. Reached from the panel's own --space-4 gap, the identical arithmetic
     .editor__addfolder does for exactly this reason. */
  margin: calc(var(--folder-gap, var(--space-6)) - var(--space-4)) 0 0;
  display: flex;
  flex-direction: column;
  gap: var(--folder-gap, var(--space-6));
}
/* A day's arrival and departure: the <li> is a one-track grid around .plan__dayinner,
   so the TransitionGroup's enter/leave can run the track 0fr↔1fr on the step spring
   (height:auto doesn't animate in Safari) while the day fades. The clip exists only
   while the track moves — the body holds tooltips that an always-on clip would cut.
   The list's gap goes with it (margin-top on the step spring, not on the first day,
   which has no gap above): a 0fr flex child still pays the gap otherwise. */
.plan__day {
  display: grid;
  grid-template-rows: 1fr;
}
.dayin-enter-active,
.dayin-leave-active {
  transition:
    grid-template-rows var(--spring-step-dur) var(--spring-step),
    margin-top var(--spring-step-dur) var(--spring-step),
    opacity var(--spring-fade-dur) var(--spring-fade);
}
.dayin-enter-active > *,
.dayin-leave-active > * {
  min-height: 0;
  overflow: hidden;
}
.dayin-enter-from,
.dayin-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}
.dayin-enter-from:not(:first-child),
.dayin-leave-to:not(:first-child) {
  margin-top: calc(-1 * var(--folder-gap, var(--space-6)));
}
/* A day is a folder-shaped thing: a heading at title size, its own actions, then its
   contents underneath. Same rhythm, so the two read as siblings — the one difference is
   that this heading is written by the calendar rather than typed. */
.plan__dayhead {
  display: flex;
  align-items: baseline;
  /* .folder__head's gap and its 4px to the body, not near-misses of them — the two
     headers sit in the same column one mode apart, and an 8px gap here read as a
     different rhythm rather than a different view. */
  gap: var(--space-4);
  margin-bottom: var(--space-1);
}
/* Sized to its text so the chevron stays hugged against it rather than being pushed to
   the column's far edge — the same reason the folder title does it. */
.plan__name {
  flex: 0 1 auto;
  color: var(--foreground-primary);
}
/* A day's heading, and the heading over the ground no day claims, at one size.
   A folder's name is an <input>, which builds a 41px box out of a 33px line and 4px
   of padding. These are headings and would otherwise sit at 26px, putting every day
   header 15px shorter than every folder header in the same column. Matching the box
   is what makes the two modes feel like one page. */
.plan__name,
.plan__restname {
  padding-block: var(--space-1);
  line-height: var(--leading-normal);
  font-size: var(--text-title);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--tracking-tight);
}
/* the chevron rides with the NAME, as a folder's does — it belongs to the thing it
   folds, not to the row's trailing actions */
.plan__collapse--tight {
  margin-left: calc(var(--space-2) * -1 + 2px);
}
/* …and only the delete goes to the far edge. Its foregrounds are .foreground-quiet's
   (controls.scss): a resting colour stated here tied the ghost button's hover on
   specificity and won on order, so the glyph never answered the pointer. */
.plan__del {
  flex: none;
  margin-left: auto;
}
/* The day's note: the item note's caption voice, at day scale — the lightest foreground,
   italic, no box and no handle, one line until the text wraps. 16px, static, so focusing
   it on a phone never zooms the page. That is the shared caption field (atoms/item.scss,
   one rule with ItemRow's .item__note); only its box in this column is set here. */
.plan__daynote {
  display: block;
}
/* the row's data, as glyph-and-figure pairs — an item row's grammar at day scale */
/* EACH CELL AS WIDE AS WHAT IT HOLDS, and one even gap between them.
 *
 * The cells used to hold fixed columns (7.5rem, 10rem for the climb) so a figure would sit
 * over the same figure on the next day. But the days are a waypoint list apart, too far for
 * the eye to run a column down, and the fixed widths left a hole after every short figure
 * ("8.08 mi", "— ft") and none after the long ones ("10 h 13 min"): the row read as
 * unevenly spaced, which is the one thing a row of figures must not.
 *
 * And every cell stands one input tall. The distance and the climb are fields, and a field
 * is --field-h; the figures beside them were only a line of text. Once the row wraps, the
 * line holding the fields stood taller than the lines without, so the gaps between lines
 * differed for no reason the reader could see.
 */
.plan__data {
  margin-top: var(--space-2);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  column-gap: var(--space-5);
}
.plan__cell {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: var(--field-h);
  color: var(--foreground-secondary);
  /* the editor's row size — .field pins its inputs to a literal 1rem for the iOS
     zoom rule, and the text beside them has to sit on the same line as those */
  font-size: var(--text-base);
}
/* A phone has room for two figures a line, so it gets two even columns: distance and
   climb, time and light, burn and forecast, each pair starting at the same two edges. */
@media (max-width: $bp-stack) {
  .plan__data {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--space-3);
    /* a cell that took a second line (below) leaves its neighbour on the first, not
       floating between the two */
    align-items: start;
  }
  /* A CELL TOO FULL FOR ITS COLUMN BREAKS BETWEEN ITS PARTS, NEVER INSIDE ONE. The climb
     cell holds the climb, its unit and the day's descent, and at 375px that is a few px
     more than half the row: the flex line squeezed every part at once and the units
     broke mid-word ("4500 f / t", "6,180 / ft"). The parts keep their width now, and
     the one that doesn't fit (the descent) takes a line of its own under the climb. */
  .plan__cell {
    flex-wrap: wrap;
    row-gap: 0;
  }
  .plan__cell > * {
    flex: none;
  }
  /* on its own line the descent starts at the climb's edge, glyph under glyph */
  .plan__cell > .plan__drop {
    margin-left: 0;
  }
}
/* a unit never breaks from its figure, or in two, at any width */
.plan__cell .t-muted,
.plan__drop {
  white-space: nowrap;
}
/* the day's forecast link: a word and its leaving arrow, at the row's size, sized to
   itself rather than to a figure column (nothing lines up under it but itself) */
.plan__forecast {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: var(--space-half);
  min-height: var(--field-h);
  font-size: var(--text-base);
}
/* "No walking": the packing row's check and a word, at the row's size, in the quiet ink of
   the estimates until it's ticked, when it's the day's one fact and takes the figures' */
/* The fold (.reveal) clips a day's body so it can slide, and it only needs to while it
   slides. At rest the body is its full height, so nothing it holds is cut, except what is
   MEANT to hang outside it: the night's kind menu, which opened behind its own clip. */
.reveal:not(.reveal-enter-active, .reveal-leave-active) > .plan__body {
  overflow: visible;
}
/* the neighbour's readings, holding the columns open (ghostEnds) and never seen; on a
   phone the readings take their own line under fixed tracks, so there is nothing to hold */
.plan__ghost {
  visibility: hidden;
}
@media (max-width: $bp-stack) {
  .plan__ghost {
    display: none;
  }
}
.plan__nowalk {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: var(--space-1);
  min-height: var(--field-h);
  font-size: var(--text-base);
  color: var(--foreground-tertiary);
  cursor: pointer;
}
.plan__nowalk:has(.check__box:checked) {
  color: var(--foreground-secondary);
}
/* estimates sit a step back from the figures you entered — the `~` carries the claim,
   this only keeps the eye on what's yours */
.plan__cell--est {
  color: var(--foreground-tertiary);
}
/* a derived sentence under the day's figures (the camp, the ground, the carry), in the
   estimate's foreground, with a glyph for its subject so a stack of them scans by shape */
.plan__fact {
  margin-top: var(--space-1);
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--foreground-tertiary);
}
.plan__fact .plan__gl {
  /* the glyph's box sits on the baseline row; nudge it to the text's optical centre */
  position: relative;
  top: 0.2em;
}
/* TWO GROUPS, not one block: the day's figures, then what the ground is like. The first
   line of facts stands a step off the figures, where it sat a hair under them and the
   seven lines read as one. */
.plan__data + .plan__fact,
.plan__facts {
  margin-top: var(--space-3);
}
/* The facts run as the figures above them run: glyph-and-phrase pairs along a line that
   wraps, the figures' own gap between them. Stacked, four short lines stood twice as
   tall on a wide screen as the two sentences they replaced, with most of the row empty
   beside them. A phone gets the stack (below): no two of them fit a line there, and a
   column that is always a column reads steadier than one that pairs up now and then. */
.plan__facts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-5);
}
.plan__facts .plan__fact {
  margin-top: 0;
}
@media (max-width: $bp-stack) {
  .plan__facts {
    flex-direction: column;
  }
}
/* a fact's figures, a step forward of its words: the line is scanned by its numbers,
   and with one size on the panel the foreground is what can say which they are */
.plan__fig {
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
/* An estimate that explains itself on hover or focus (the walking time, the light, the
   burn): the glyph and the figure are one control, laid out as the cell lays them out,
   in the cell's own foreground. `help`, as the (?) it replaces had. */
.plan__est {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: inherit;
  cursor: help;
}
/* the once-only hint above the days, same foreground, same size, no glyph */
.plan__carryhint {
  margin-top: var(--space-2);
  color: var(--foreground-tertiary);
}
/* THE CLIMB AND ITS DROP SHARE ONE CELL: one fact read twice, up and down over the same
   ground, drawn as a staircase and its own reflection. So the drop sits a HAIR from the
   climb, far narrower than the gap between cells, and the eye reads the two as one thing.
   --space-1 on top of the cell's own --space-1 between its parts. */
.plan__drop {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: var(--space-1);
  /* derived, like every other estimate on the row */
  color: var(--foreground-tertiary);
}
/* a climb read off the GPX rather than typed */
.plan__cell.is-derived .plan__num {
  color: var(--foreground-tertiary);
}
/* The light, when the walk runs past it: the figure and its sun step FORWARD to full
   foreground, from the estimate's step back. Not --danger: that token is spent on destruction
   alone (tokens.scss), and the chrome is monochrome by rule, so a caution here is the
   same move every emphasis on this site makes, a darker foreground. On a row of stepped-back
   figures one at full strength is the thing the eye lands on, and the (?) beside it
   says why. */
.plan__cell--light.is-short,
.plan__cell--light.is-short .plan__gl {
  color: var(--foreground-primary);
}
.plan__gl {
  flex: none;
  color: var(--foreground-tertiary);
}
/* Units and other trailing small text take --foreground-tertiary, the lesser foreground.
 *
 * NOT `.t-muted`, which is --foreground-secondary and therefore DARKER — beside a derived
 * figure (also --foreground-tertiary) it made the unit louder than the number it
 * qualifies, which is backwards. One token for every unit on the panel, so "ft" reads the
 * same weight wherever it appears. */
.plan__cell .t-muted,
.plan__assume .t-muted {
  color: var(--foreground-tertiary);
}
/* :deep, because the chips' spans are FigureChip's — rendered by a child, they carry
   its scope and not this panel's, so a plain scoped selector matches nothing */
.plan__chips :deep(.t-muted) {
  color: var(--foreground-tertiary);
}
/* mirrored, not a second icon — see the template */
.plan__gl--down {
  transform: scaleX(-1);
}
/* .field + .field--num carry the shape (uncontained, no fill, caret-as-focus, the
   tabular numerals and the iOS 16px rule) — an item row's weight box and this are the
   same object, so they are the same atom. Only the width is local: a day's figures are
   short, and .field is width:100%. */
/* Sized to CONTENT, and left-aligned. `.field--num` right-aligns inside a fixed box,
   which is right in the item grid where weights form a column — here the figures sit in
   a flex row behind their own glyph, so a fixed box just parked a gap between the icon
   and its number, or between the number and its unit. */
.plan__num {
  padding-inline: 0;
  width: auto;
  field-sizing: content;
  min-width: 2ch;
  max-width: 7ch;
  text-align: left;
}
/* Literally the "Add folder" treatment — same type, same foregrounds, same distance from the
   run of things above it. .editor__addfolder reaches --space-7 from a --space-4 parent
   gap and this has the identical arithmetic to do, so it does it the identical way. */
.plan__addwrap {
  align-self: flex-start;
  margin-top: calc(var(--space-7) - var(--space-4));
}
/* EVERY chip reads at the same weight, measured or estimated.
 *
 * The estimates used to step back a tone from the figures beside them, on the reasoning
 * that one kind is measured and the other worked out. That distinction is now carried by
 * the words — "Estimated time", "Estimated burn" — which says it better than a shade
 * does, and leaves the row reading as one set of figures rather than two classes of
 * citizen. `--est` survives only as a hook for anything that needs the difference.
 *
 * Tabular numerals go too: they exist to make a COLUMN of figures line up, and these sit
 * in a row where nothing is above or below anything. Proportional digits set better. */
.plan__chips .chip :deep(.t-num) {
  color: var(--foreground-tertiary);
  font-variant-numeric: normal;
}
.plan__assume,
.plan__accuracy {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  flex-wrap: wrap;
  color: var(--foreground-tertiary);
}
.plan__accuracy {
  max-width: 56ch;
}
.plan__assumed {
  color: var(--foreground-tertiary);
}
.plan__bodynum {
  width: 4rem;
}

/* The day picker that floats over the expanded map. White-on-map like Leaflet's own
   controls, because the basemap stays light in both themes — see RouteMap. */
.plan__armbar {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-half);
  padding: var(--space-1);
  border-radius: var(--radius-2);
  background: var(--map-background);
  box-shadow: var(--map-control-shadow);
}
.plan__armchip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  height: calc(26 * var(--px));
  padding: 0 var(--space-2);
  border-radius: var(--radius-1);
  font-size: var(--text-chrome);
  color: var(--map-foreground-tertiary);
  white-space: nowrap;
}
/* pointer-gated — it paints (see the note on .btn:hover, controls.scss). The armed
   state below is the only thing on screen naming the day the next tap lands in, so a
   latched hover plate beside it would put two chips forward at once. */
@media (hover: hover) and (pointer: fine) {
  .plan__armchip:hover {
    background: var(--map-control-hover);
    color: var(--map-foreground-primary);
  }
}
/* armed is a STATE, and it has to hold its plate whether the pointer is on it or not —
   it is the only thing on screen saying which day the next tap lands in */
.plan__armchip.is-on {
  background: var(--map-control-selected);
  color: var(--map-foreground-primary);
  font-weight: var(--font-weight-semibold);
}
.plan__armdot {
  width: calc(8 * var(--px));
  height: calc(8 * var(--px));
  border-radius: var(--radius-round);
}
/* the unclaimed stretch has no day colour, because it is nobody's */
.plan__armdot--rest {
  background: var(--map-unassigned);
}

/* A day's pins, sitting under its figures the way a folder's items sit under its name —
   and taking the folder's add row verbatim (.folder__addbtn is the shared atom), because
   "Add a waypoint" here and "Add an item" there are the same affordance in the same place
   doing the same job. The rule line comes with it: the pins read as the day's contents
   rather than as a second block stuck to the bottom of it. */
.plan__wps {
  margin-top: var(--space-3);
  /* NO gap and no padding of its own: the rows carry their own rhythm below, exactly as a
     folder's items do. A gap here would sit on top of that and make every rule line float
     between two bands of space instead of dividing two rows. */
  display: flex;
  flex-direction: column;
}
/* THE GEAR LIST'S RHYTHM, verbatim (.folder__items > * in atoms/folder.scss): --space-2
   above and below each row, a hairline between siblings and never above the first. These
   are the same kind of list doing the same kind of job one mode over, and they were set at
   a different density — a --space-1 stack with no rules, which read as a cluster of chips
   rather than as a list you scan down. */
.plan__wplist > *,
.plan__wpadd {
  padding-block: var(--space-2);
}
.plan__wplist > * + *,
.plan__wpadd {
  border-top: 1px solid var(--border-primary);
}
/* …and when the day has no pins yet, the add row IS the first row, so it drops its rule —
   the same exception .folder__add--first makes for an empty folder. */
.plan__wpadd.is-first {
  border-top: 0;
}
/* The night, on the SAME grid as a waypoint row — it wears .wprow and its cells
   (WaypointRow.vue's unscoped recipe; see --wprow-cols below for the tracks the list
   hands both). Its own template only lined it up with itself, which put its distance
   somewhere the pins' never was. The trailing action cell is empty; there is nothing
   to delete here. What's left here is the one thing the camp says differently: */
/* foreground, not a category hue — it is the itinerary talking, the same thing the handle on
   the map says by being paper-filled rather than solid */
.plan__campkind {
  color: var(--foreground-tertiary);
}
/* Lifted wholesale from .catbar__legend, deliberately: "the same treatment" means the same
   spacing and the same hanging indent, not something that merely resembles it. */
/* the key is the .legend atom (controls.scss) — the row, the hanging indent and the
   dot's gap are CategoryBar's, shared rather than lifted; only the distance is this
   key's */
.daykey__dist {
  margin-inline-start: var(--space-2);
}
.plan__wplist {
  /* ONE COLUMN SET for every row in the day — the pins and the night alike. Declared here
     rather than in either row so neither can drift from the other: kind, name, coordinate,
     distance and the delete button each line up straight down the list, which is the only
     thing that makes a distance comparable to the one above it.
     Custom properties pierce scoped styles, so WaypointRow reads this from its own file. */
  /* FIXED at both ends, not `auto`. Every row is its own grid, so an `auto` column sizes
     to that row's own content and nothing lines up between them: the camp's single tent
     resolved to 62px against the pins' three buttons at 100, and the whole list stepped in
     and out. The two icon columns are the ones whose contents differ, so they are the ones
     that have to be told a width. The rest can stay content-sized — the name takes the
     slack, and the coordinate and distance are tabular text of a fixed shape.
     NAME FIRST. It is what you read the row by, so it takes the left edge where the eye
     lands; the kind toggles are what you set once and then stop looking at. */
  /* THE TRACK FOLLOWS THE POINTER, because the buttons in it do. An icon button is
     --icon-btn under a mouse and --touch-target under a thumb (controls.scss grows it for the
     44px target). Pinned at --icon-btn, these tracks were 32px boxes holding 44px
     buttons — and a grid track narrower than its content doesn't clip it, it lets it
     paint over the neighbour. The delete button hung off the end of the row and the
     second kind toggle sat on top of the coordinate. */
  --wprow-btn: var(--icon-btn);
  --wprow-cols:
    minmax(0, 1fr)
    calc(var(--wprow-btn) * 2 + var(--space-half))
    auto
    auto
    var(--wprow-btn);
  /* Named even here, where the order is just the source order, because a cell asks for its
     area BY NAME in both files — and an area name with nothing to resolve against doesn't
     quietly fall back to auto placement, it invents an implicit track per cell. Naming the
     one-line arrangement too is what keeps the narrow one (below) a change of ARRANGEMENT
     rather than a change of mechanism. */
  --wprow-areas: "name kind coord dist del";
  /* WIDER THAN THE ROW'S OTHER SPACING, and it comes out of slack the name column has in
     abundance — at this width the name is a 1fr track with hundreds of pixels spare while
     the coordinate, the distance and the delete button are pressed into a block at the
     right edge. Eight pixels between two numbers reads as one number that happens to have
     a space in it. */
  --wprow-gap: var(--space-5);
  align-self: stretch;
  display: flex;
  flex-direction: column;
  /* no gap — the rows' own padding-block is the rhythm, so the rule lines land between
     two rows rather than floating in the middle of a space */
}
/* A thumb gets the bigger boxes, so the row gets the bigger tracks. */
@media (pointer: coarse) {
  .plan__wplist {
    --wprow-btn: var(--touch-target);
  }
}
/* TWO LINES, and the split is by KIND of thing rather than by what happens to fit.
   In one line the name is the column that pays for every other one: at 375px it had
   collapsed to TEN PIXELS — a field you cannot see, let alone type in — while the
   coordinate beside it kept its full 171.
   So the first line is what the row IS and what you can do to it: the name, its kind, and
   the delete button. The second is what you READ off it: where the pin sits, and how far
   along it is. Pushed to opposite ends of their line, because they are two facts and not
   one string; sat side by side at the end of a line they read as a single run of digits.
   The alternative — name alone on top, all four cells beneath — does not fit. Four cells
   plus their gaps need about 373px of the 356 a phone has, which is how the collision got
   here in the first place. */
@media (max-width: $bp-stack) {
  .plan__wplist {
    --wprow-cols:
      minmax(0, 1fr)
      calc(var(--wprow-btn) * 2 + var(--space-half))
      var(--wprow-btn);
    --wprow-areas:
      "name kind del"
      "coord dist dist";
    /* left edge, against the distance's right — the air between them IS the separation */
    --wprow-coord-justify: start;
    /* back to the tighter gap: the slack that paid for --space-5 above is what the name is
       using now, and at this width the row has none to spare */
    --wprow-gap: var(--space-2);
  }
}
/* NOTHING TO DELETE, NO DELETE COLUMN. The last track is there so a pin's delete lines up
   with the rows around it; a list holding only rows with nothing to press (the trailhead,
   the camp, the route's End) kept it open anyway, a blank button-wide strip at the right
   edge, so its distances stopped a button short of the rule they sit on. With no delete in
   the list there is nothing to line up, so the column goes, and the empty cells with it
   (an area name with no track to resolve against would invent one per cell). */
.plan__wplist:not(:has(button.wprow__del)) {
  --wprow-cols:
    minmax(0, 1fr)
    calc(var(--wprow-btn) * 2 + var(--space-half))
    auto
    auto;
  --wprow-areas: "name kind coord dist";
}
.plan__wplist:not(:has(button.wprow__del)) :deep(.wprow__del) {
  display: none;
}
@media (max-width: $bp-stack) {
  .plan__wplist:not(:has(button.wprow__del)) {
    --wprow-cols:
      minmax(0, 1fr)
      calc(var(--wprow-btn) * 2 + var(--space-half));
    --wprow-areas:
      "name kind"
      "coord dist";
  }
}
/* The unclaimed stretch is a day-shaped thing without being a day, so it takes the day's
   spacing and its heading size but never its figures — there is nothing to estimate about
   ground nobody has planned. */
.plan__rest {
  margin-top: var(--folder-gap, var(--space-6));
}
.plan__restname {
  /* a step back from a day's heading: this names the ground left over, not a plan */
  color: var(--foreground-tertiary);
}
</style>
