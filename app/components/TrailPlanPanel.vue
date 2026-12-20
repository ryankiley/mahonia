<script setup lang="ts">
import { IconArrowUpRight, IconDotGrid2x3, IconDraw, IconDrop, IconFire2, IconFootsteps, IconRacingFlag, IconSun, IconSunriseArrowUp, IconSunsetArrowDown, IconTrashCan } from "~/icons/central";
import { carryFromLabel, factLinesFor } from "~/utils/dayFactLines";
import { clockIcon } from "~/utils/clockIcon";
import { StairsGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import type { Directive } from "vue";
import type { DayEntry, HikeEnd, ListSnapshot, NightKind, PlaceKind, TripDay } from "~~/shared/types";
import { uid as newId } from "~~/shared/id";
import type { PersonSelection } from "~~/shared/people";
import { estimateHikes } from "~~/shared/tripPlan";
import { carryHours } from "~~/shared/dryCarry";
import { MAX_DAYS, MAX_LABEL_LEN, MAX_NOTE_LEN, type DayPatch } from "~~/shared/ops";
import { shiftIsoDate } from "~~/shared/calendar";
import { dayDate, dayLabel, dayStay, dayTimeline, isWalk, moveDayRow, nightIsTrailEnd, nightKindOf, placeByTime, sameName, tripDayRanges } from "~~/shared/tripDay";
import { formatClockSpan, parseClockSpan } from "~~/shared/clockTime";
import { formatHours, guessDayTimes, newRowIndex } from "~~/shared/dayTimes";
import { guessPlaceKind, locatedPlaces, placeKindOf, placeOf, TRAIL_END, trailEndIdOf, TRAILHEAD, type PickedPlace } from "~~/shared/places";
import { HIKE_END_ICON, placeWhat } from "~/utils/placeKinds";
import { snapAlong } from "~~/shared/polyline";
import { walkerKcal } from "~~/shared/tripLoad";
import { DAYLIGHT_MARGIN_H, formatDaylight, lightIsShort } from "~~/shared/daylight";
import { bySortOrder, formatKcal, formatWeight } from "~~/shared/weights";
import {
  distanceFieldValue,
  formatBodyWeight,
  formatDistance,
  formatDistancePadded,
  heightStepFor,
  heightValue,
  heightWithUnit,
  parseDistanceM,
} from "~~/shared/trailDistance";
import { tripDays } from "~~/shared/foodPlan";
import { fitTextarea, gripStep, refocusGrip } from "~/composables/dom";
import { createPointerDrag } from "~/utils/pointerDrag";
import { useTrailPlanRoute } from "~/composables/useTrailPlanRoute";
import { useRouteSave } from "~/composables/useRouteSave";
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
// the day picked under the map, for the map, the profile and the days below (DayKey)
const focusDay = useDayFocus(() => days.value.length);
// ...for the visit, as useDayFocus means it to be: this panel stays mounted behind Gear and
// Packing (GearEditor's everPlan), so a pick outlived a trip to the gear, and a newcomer
// back on Trip found two of three days gone (2026-12-20 walkthrough). Every return starts
// on all of them. Watched, not passed in: a prop would re-render the hidden panel each
// switch, which GearEditor's slot comment measures. The person chips stay shared between
// the tabs, which is their design.
const { mode: editorMode } = useEditorMode();
watch(
  () => editorMode.value === "plan",
  (onTrip) => {
    if (!onTrip) focusDay.value = null;
  },
);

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
  // The picked day is the only one on show, so its bin is the only one there: gone, the
  // day after it would slide into its place under the same chip, a second press away from
  // going too. Back to all of them instead.
  if (focusDay.value === i) focusDay.value = null;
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
  bodyG,
  bodyIsDefault,
  bodyUnit,
  distanceUnit,
  headlineM,
  load,
  packMg,
  routeDescentDiffers,
  routeHeight,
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
// A day of several hikes walks each on its own ground and rests once (estimateHikes).
const estimates = computed(() =>
  dayHikes.value.map((hs, i) => estimateHikes(hs, { bodyKg: bodyG.value / 1000, loadKg: (packMg.value[i] ?? 0) / 1e6 })),
);
// Rounded to the nearest 100. The model admits ±20%; a figure ending in 7 would claim a
// precision it does not have.
const roundKcal = (k: number) => Math.round(k / 100) * 100;
// The (?) beside a day's calories. While the weight is the default it says where to
// change it: the ⋯ menu's "Your weight…" (BodyWeightModal), and from a day's row nothing
// else says it exists.
const burnTip = computed(() => {
  const at = formatBodyWeight(bodyG.value, bodyUnit.value);
  return `Walking and resting, at ${at}${bodyIsDefault.value ? " (assumed). Set your weight in the ⋯ menu" : ""}. Good to about ±20%.`;
});
const tripKcal = computed(() =>
  estimates.value.reduce((s, e) => s + (e?.totalKcal ?? 0), 0),
);
const tripHours = computed(() => estimates.value.reduce((s, e) => s + (e?.hours ?? 0), 0));
/** the food the walker carries, beside the burn (shared/tripLoad walkerKcal) */
const foodKcal = computed(() => walkerKcal(props.snapshot, props.personFilter));
/** the unit the calorie chips read in: one person's, which both are, said where the list
 *  names several (the walkthrough asked whether the burn was the group's) */
const kcalUnit = computed(() => (load.value.people > 1 ? "kcal a person" : "kcal"));

// Route allocation has a separate lifecycle from this visual panel: it drives the
// profile, map, waypoint rows and boundary drags, while this component lays all of
// those answers out. Keep that model in one composable rather than between view blocks.
const {
  climbFor,
  dayCarries: carryOf,
  dayHikes,
  dayColors,
  dayDistancesM,
  dayEnds,
  dayProfiles,
  descentFor,
  facts,
  finishIndex,
  dayPins,
  foldedEnds,
  grouped,
  onBoundary,
  onTrail,
  perHike,
  profile,
  ranges,
  restFromM,
  routeFinishM,
  routeM,
  routePoints,
  traceAt,
  traceM,
  waypoints,
} = useTrailPlanRoute({
  snapshot: toRef(props, "snapshot"),
  stored,
  days,
  controller: c,
  keyOf: dayKey,
});

// The route reshaped on the expanded map (RouteMap's Edit): the line, the pins and the days
// carried onto it in one change. Not on a trip whose hikes each walk their own trail, whose
// list route isn't drawn.
const { saveRoute, replaced: drawnReplaced } = useRouteSave({ snapshot: toRef(props, "snapshot"), ranges, stored, waypoints, controller: c });
/** A route being drawn on a list that has none: the map is up for it, empty, until the line is
 *  in or the drawing is left. */
const drawingRoute = ref(false);
watch(
  () => props.snapshot.routeGeometry,
  (g) => {
    if (g) drawingRoute.value = false;
  },
);

// "Show my location": where the phone is, and where that puts you in the plan. Kept on
// this device and nowhere else (app/composables/useHere).
const { here, toggle: toggleHere } = useHere({
  snapshot: toRef(props, "snapshot"),
  days,
  routePoints,
  ranges,
  profile,
  routeM,
  unit: distanceUnit,
  focusDay,
});

// ---- what the day is like, read off the profile (useTrailPlanRoute's facts) ----
/** each day's lines (app/utils/dayFactLines), worked out once: the row reads them, it
 *  doesn't rebuild them */
const dayFactLines = computed(() => facts.value.map((f) => (f ? factLinesFor(f, distanceUnit.value) : [])));
/** where each walking day's trail ends, as a height, for its night's row or the hike's */
const campHeights = computed(() =>
  facts.value.map((f, i) => (f && dayDistancesM.value[i] ? heightWithUnit(f.campM, distanceUnit.value) : null)),
);

// ---- the longest dry carry (useTrailPlanRoute's), and its hours at this pace ----
const dayHours = computed(() => estimates.value.map((e) => e?.hours));
// Once per day, or null when the day has no carry to speak of. The row reads it six
// times; a function here would work the hours out six times over.
const dayCarries = computed(() =>
  carryOf.value.map((carry) => (carry ? { carry, hours: carryHours(carry, ranges.value, dayHours.value) } : null)),
);

// Where a point on the route is, the forecast where each day ends, and each day's
// daylight: the share page's Trip view reads the same (app/composables/useRouteReadings).
const { dayEndPoints, dayForecasts, dayDaylight, daySunTimes } = useRouteReadings({
  geometry: () => props.snapshot.routeGeometry,
  ranges: () => ranges.value,
  startDate: () => props.snapshot.startDate,
  trailM: () => props.snapshot.trailDistanceM,
});

// ---- the light ----
/** the walk above runs past the day's light, less the margin (shared/daylight) */
const lightShort = (i: number) => lightIsShort(estimates.value[i]?.hours, dayDaylight.value[i]);
function lightTip(i: number): string {
  const hours = dayDaylight.value[i];
  const base = `Sunrise and sunset at the middle of the day’s route, on its clocks${
    hours != null && hours > 0 && hours < 24 ? `: ${formatDaylight(hours)} of light` : ""
  }. They don’t allow for hills or weather.`;
  return lightShort(i)
    ? `${base} The walking time leaves under ${DAYLIGHT_MARGIN_H} hours of it to spare, so the day may end in the dark.`
    : base;
}

// Naming a day lives in shared/tripDay.ts — a shared list shows the itinerary too, and
// the two views must agree on what a day is called.
const dayOrdinal = (i: number) => dayLabel(i, props.snapshot.startDate);
/** each day's date, "Monday, July 6", or null on a list with no dates */
const dayDates = computed(() => days.value.map((_, i) => dayDate(i, props.snapshot.startDate)));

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

/**
 * The one way a day's field writes: to the stored day, or on a blank day the dates imply,
 * to a day made for it (ensureDay), with the blank days before it. `unchanged` says the edit
 * leaves the day reading as it already does (a name of only spaces, an unticked box, a
 * camp, which is what a night already is), so a blank day stays blank rather than stored
 * for nothing.
 */
function patchDay(d: TripDay | null, i: number, patch: DayPatch, unchanged = false) {
  if (!d && unchanged) return;
  c.updateDay(d?.id ?? ensureDay(i), patch);
}
/** the field's text, trimmed: what every text field on a day commits */
const typed = (e: Event) => (e.target as HTMLInputElement | HTMLTextAreaElement).value.trim();
// A day's night, named.
function commitNightName(d: TripDay | null, i: number, e: Event) {
  const label = typed(e);
  patchDay(d, i, { label }, !label);
}
/**
 * Days opened to type a distance into while they read "No walking", by index: see
 * walksNowhere. Only the screen's, never stored, and closed again once focus leaves the
 * day's figures with nothing typed.
 */
const opened = ref(new Set<number>());
/**
 * A day that walks nowhere: an arrival, a departure, a day off. Stored as `rest`, or, on a
 * list with a route, a day the route doesn't reach with nothing typed into it (Ryan,
 * 2026-12-06: "if there's no info, we should just say no walking"). A list without a route
 * keeps its dashes for a blank day: there, it's one still to be typed in.
 */
function walksNowhere(d: TripDay | null, i: number): boolean {
  if (opened.value.has(i)) return false;
  return !!d?.rest || (!!props.snapshot.routeGeometry && !d?.distanceM && climbFor(i) == null);
}
// "No walking", pressed: the figures it stands in for, to type a distance into.
function openWalking(i: number) {
  opened.value = new Set(opened.value).add(i);
  nextTick(() => document.querySelector<HTMLInputElement>(`input[aria-label^="Distance on day ${i + 1},"]`)?.focus());
}
// focus left an opened day's figures: it reads as whatever it now is
function closeWalking(i: number, e: FocusEvent) {
  if (!opened.value.has(i) || (e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return;
  const next = new Set(opened.value);
  next.delete(i);
  opened.value = next;
}
/** a typed zero, with or without its unit: "0", "0.0", "0 mi" */
const isZero = (raw: string) => /^0+(?:[.,]0*)?(?:\s*[a-z]+)?$/i.test(raw);
/**
 * A day's distance, which is also how a day says whether it walks. 0 is "No walking": a
 * zero distance can't be stored (ops clears it, a zero reads as a claim), so the day's
 * `rest` says it. A distance on a day marked so takes the mark off. Clearing it leaves
 * the mark as it was.
 */
function commitDayDistance(d: TripDay | null, i: number, e: Event) {
  const raw = typed(e);
  if (isZero(raw)) {
    patchDay(d, i, { distanceM: "", rest: true });
    const next = new Set(opened.value);
    next.delete(i);
    opened.value = next;
    return;
  }
  const m = raw ? parseDistanceM(raw, distanceUnit.value) : null;
  if (d?.rest && m) return c.updateDay(d.id, { distanceM: m, rest: false });
  commitDayMetres(d?.id ?? ensureDay(i), "distanceM", e);
}
/** each day's night, by index, for the map's pins */
const nightKinds = computed(() => days.value.map(nightKindOf));
/** each day's places that know where they are, for the map's stars */
const mapPlaces = computed(() => locatedPlaces(days.value));
// What kind of night a day ends in: a hut or a hotel, or a camp.
function pickNight(d: TripDay | null, i: number, night: NightKind) {
  patchDay(d, i, { night }, night === "camp");
}

/** A place on the route's reading, as a row shows it: how far along. */
const readingAt = (m: number) => ({ dist: formatDistancePadded(m, distanceUnit.value) });
/**
 * Each day's last row, where it ends: the night, or on the last day the finish, with its
 * place on the route. Null on a routed day whose finish an end pin already marks in its
 * own row.
 *
 * A day with no ground on a routed list has no place on the route to read off, so its
 * distance cell would be empty. That is a content-sized column
 * (--wprow-cols), and empty they collapsed: the night's glyph sat a coordinate's width
 * right of every other day's. So the nearest routed day's readings stand in, drawn
 * invisibly (`ghost`), holding the columns at that day's width without claiming the night
 * is there.
 *
 * Null too on the trip's last day when it comes after the finish and names no night: the
 * day you leave on, which ends at home, not anywhere the plan asks you to sleep (Ryan,
 * 2026-12-06: "do we need to always have a place to sleep?"). One named already keeps
 * its row, so nothing typed disappears; the share page shows a night only by name.
 */
const dayEndRows = computed(() =>
  days.value.map((d, i) => {
    if (i === days.value.length - 1 && i > finishIndex.value && !d?.label) return null;
    const ends = dayEnds.value;
    if (props.snapshot.routeGeometry && dayDistancesM.value[i]) {
      const end = ends[i];
      return end ? { finish: end.kind === "finish", ...readingAt(end.alongM), ghost: false } : null;
    }
    let near: (typeof ends)[number] | undefined;
    if (props.snapshot.routeGeometry) for (let k = 1; k < ends.length && !near; k++) near = ends[i + k] ?? ends[i - k];
    return { finish: i === finishIndex.value, ...(near ? readingAt(near.alongM) : { dist: "" }), ghost: true };
  }),
);

// ---- a day's places off the route (TripDay.entries) ----
// The whole list goes back on every change, as DayPatch takes it.
/** The day whose "Add a place" has become a field to type into (DayPlaceInput), if any. */
const addingTo = ref<number | null>(null);
function setEntries(i: number, entries: DayEntry[]) {
  patchDay(days.value[i] ?? null, i, { entries });
}
/** Each day's rows in the order they happen, the walk among them (shared/tripDay's
 *  dayTimeline): the list the day shows. The walk is there on any day that isn't a
 *  No-walking one, a day still to be typed in too, since its row is where the distance
 *  is typed. The walk nobody has touched takes its id from the day's row key, not the
 *  day's id, so a blank day made real by its first distance keeps the row, and the field,
 *  that distance was typed into (dayKey says why). */
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d?.entries, dayKey(d ?? null, i), !walksNowhere(d ?? null, i))));
/**
 * The rows an edit to row `id` of day `i` starts from: what's stored, a walk hidden on a
 * day that walks nowhere included, so the edit keeps it. The walk nobody has touched isn't
 * stored, and stands where the day's rows put it (defaultWalkIndex), so it moves as places
 * are added round it; an edit to THE WALK itself stores it, where it stood, and there it
 * stays.
 */
function rowsFor(i: number, id: string): DayEntry[] {
  const stored = days.value[i]?.entries ?? [];
  return stored.some((x) => x.id === id) ? stored : timelines.value[i]!;
}
/**
 * One end of a day's walk, picked or typed (DayPlaceInput), or cleared with its field
 * emptied. With both ends placing the day on the route, its distance is stored too, the
 * stretch's length: what reads a day's distance without the route (the connector, a list
 * exported) then says what the day walks, and a typed distance from before stands down
 * rather than disagreeing.
 */
function setHikeEnd(i: number, id: string, end: "from" | "to", place: HikeEnd) {
  const at: HikeEnd | undefined = place.label
    ? { label: place.label, ...(place.lat != null && place.lon != null ? { lat: place.lat, lon: place.lon } : {}) }
    : undefined;
  const entries = rowsFor(i, id).map((x) => {
    if (x.id !== id) return x;
    const next = { ...x };
    if (at) next[end] = at;
    else delete next[end];
    return next;
  });
  const d = days.value[i] ?? null;
  const placed = tripDayRanges(
    days.value.map((x, k) => (k === i ? { ...x, entries } : x)),
    routePoints.value,
    props.snapshot.trailDistanceM,
  )[i];
  // where the night is the trail end's (campFolded), it's named with it: the map's night,
  // the share page and anything reading the day's night say the place the row does
  const was = rowsFor(i, id).find((x) => x.id === id)?.[end];
  const named = at?.label ?? "";
  const night = end === "to" && campFolded.value[i] && lastWalkIds.value[i] === id && named !== (d?.label ?? "") ? { label: named } : {};
  patchDay(d, i, placed?.placed ? { entries, distanceM: Math.round(placed.toM - placed.fromM), ...night } : { entries, ...night });
  // The next day starts where this one ends, until it's told otherwise: the bus or the
  // cable car between them is its trailhead to change. A day the dates make and nobody has
  // typed into yet too, which is most of them: only a stored one used to take it, so every
  // day after the first read "Trailhead, Add location" (2026-12-20 walkthrough). A trailhead
  // that was the last trail end follows it when that changes; one typed itself stays.
  // After the list has this day's change: a day made real by it is in the list by then, so
  // the next one is made after it and not in its place.
  if (end !== "to" || !at) return;
  void nextTick(() => {
    if (i + 1 >= days.value.length) return;
    const next = timelines.value[i + 1]?.find(isWalk);
    if (next && (!next.from || sameName(next.from.label, was?.label))) setHikeEnd(i + 1, next.id, "from", at);
  });
}
/**
 * A place typed or picked joins the day where its words put it (shared/dayTimes
 * newRowIndex): breakfast above the hike, the hotel after it, a bus with no word for when
 * after the rest. Typed, it's named as typed ("Dinner"); picked, it's named by what the map
 * says it is ("Hotel"), its common name, with the map's name for it as where it is after
 * that (DayEntry.place). It's placed among the rows as they read, the walk among them; a
 * walk nobody has put anywhere stays unstored, and stands where the rows then put it
 * (defaultWalkIndex), which reads the same words. A walk kept out of sight on a day that
 * walks nowhere stays in the list.
 */
function addEntry(i: number, p: PickedPlace) {
  if (pinOnRoute(i, p)) return;
  const { label, lat, lon, kind, category } = p;
  const entry: DayEntry = {
    id: newId(),
    ...(lat != null && lon != null ? { label: placeWhat({ label, kind, category }), place: label, lat, lon, ...(kind ? { kind } : {}) } : { label }),
  };
  const stored = days.value[i]?.entries ?? [];
  const shown = timelines.value[i]!;
  const walkStored = stored.some(isWalk);
  const rows = walkStored && !shown.some(isWalk) ? stored : shown;
  const at = newRowIndex(rows, entry, estimates.value[i]?.hours);
  const next = [...rows.slice(0, at), entry, ...rows.slice(at)];
  setEntries(i, walkStored ? next : next.filter((e) => !isWalk(e)));
}
/** How near the route a sight has to be for the hike to read as passing it: a lighthouse
 *  down a short spur, a summit a little off the path. */
const PASSED_WITHIN_M = 2000;
/**
 * A SIGHT THE HIKE PASSES, ON THE ROUTE (2026-12-20 walkthrough: a lighthouse three miles
 * into the day was added after the trail end, at "~11:30 AM", as if visited after
 * arriving). A place picked from the search that is a sight rather than a bed, a meal or a
 * ride (placeKindOf "place"), within PASSED_WITHIN_M of the day's own stretch of the route,
 * goes on the route as a landmark pin at its distance, named as the map names it: among
 * the pins the hike passes, in the order it passes them, and on the map. Anything else,
 * and anywhere else, joins the day's rows as before. True where it was pinned.
 */
function pinOnRoute(i: number, p: PickedPlace): boolean {
  const r = ranges.value[i];
  if (p.lat == null || p.lon == null || perHike.value || routePoints.value.length < 2 || !r || !(r.toM > r.fromM)) return false;
  if (placeKindOf({ label: placeWhat(p), kind: p.kind }) !== "place") return false;
  const hit = snapAlong(routePoints.value, { lat: p.lat, lon: p.lon });
  const atM = hit ? onTrail(hit.alongM) : NaN;
  if (!hit || hit.offM > PASSED_WITHIN_M || atM < r.fromM || atM > r.toM) return false;
  c.addWaypoint(hit.alongM, "landmark", p.label.slice(0, MAX_LABEL_LEN));
  return true;
}
/**
 * Each day whose night a place on it already names (shared/tripDay dayStay): it lists no
 * night row, since the hotel's row says where you sleep. The finish's day too: its flag
 * row under the hotel's said the same place again, with the route's end and its height,
 * which the trail end's row already carries (Ryan, 2026-12-06: "I don't know where this
 * came from either").
 */
const nightFolded = computed(() => days.value.map((d, i) => !!dayEndRows.value[i] && !!dayStay(d)));
/** each day's last hike, by its row id: its trail end is where the day's walking stops */
const lastWalkIds = computed(() => timelines.value.map((rows) => rows.findLast(isWalk)?.id));
/** each day's first hike, by its row id: its trailhead is where the day's walking starts */
const firstWalkIds = computed(() => timelines.value.map((rows) => rows.find(isWalk)?.id));
/** the days whose night was set apart from the trail end on this screen ("Sleep somewhere
 *  else"), by row key, until it has a name of its own: only the screen's, never stored */
const nightApart = ref(new Set<string>());
/**
 * Each day whose night its last hike's trail end says (shared/tripDay nightIsTrailEnd): the
 * trail end's row carries it, the night's kind in the glyph's place (the finish's flag on
 * the last day), its distance and its height, and naming the trail end names the night
 * (setHikeEnd). A night named somewhere else has its own row, as before, so nothing typed
 * moves; "Sleep somewhere else" on the trail end's row brings that row back to name it. Not
 * where a hotel's row says where you sleep (nightFolded), and not on a day with no hike.
 */
const campFolded = computed(() =>
  days.value.map((d, i) => {
    const walk = timelines.value[i]?.findLast(isWalk);
    if (!dayEndRows.value[i] || nightFolded.value[i] || !walk || nightApart.value.has(dayKey(d, i))) return false;
    return nightIsTrailEnd(d, walk);
  }),
);
/** The night's own row again, named in the field it brings back, its text picked so typing
 *  replaces the trail end's name */
function setNightApart(i: number) {
  nightApart.value = new Set(nightApart.value).add(dayKey(days.value[i] ?? null, i));
  void nextTick(() => {
    const field = document.getElementById(`${nightFieldId}-${i}`) as HTMLInputElement | null;
    field?.focus();
    field?.select();
  });
}
/** a night set apart keeps its row once it has a name of its own, and gives the trail end
 *  its night back if the name is taken away again */
watch(
  () => days.value.map((d, i) => [dayKey(d, i), d?.label ?? ""] as const),
  (now, was) => {
    if (!nightApart.value.size) return;
    const before = new Map(was);
    const next = new Set(nightApart.value);
    for (const [key, label] of now) if (before.has(key) && before.get(key) && !label) next.delete(key);
    if (next.size !== nightApart.value.size) nightApart.value = next;
  },
);
const nightFieldId = useId();
/** a hike's Trailhead's distance, read where the route's trailhead pin stands for it */
const trailheadReading = (i: number, walkId: string) => {
  const pin = firstWalkIds.value[i] === walkId ? foldedEnds.value[i]?.start : undefined;
  return pin ? readingAt(onTrail(pin.alongM)).dist : null;
};
/**
 * How a hike's Trail end reads where it ends the day: the night it carries (campFolded),
 * with its distance, or the route's end pin it stands for (foldedEnds), the finish. Null
 * where the row is the trail end alone.
 */
const trailEndAs = (i: number, walkId: string): { finish: boolean; dist: string | null } | null => {
  if (lastWalkIds.value[i] !== walkId) return null;
  const row = dayEndRows.value[i];
  if (campFolded.value[i] && row) return { finish: row.finish, dist: row.ghost ? null : row.dist };
  const pin = foldedEnds.value[i]?.end;
  return pin ? { finish: !row, dist: readingAt(onTrail(pin.alongM)).dist } : null;
};
/** A row's time as it reads, on the reader's clock: "4:30 PM", "8:00 to 8:20 AM". */
const timeText = (e: Pick<DayEntry, "time" | "until">) => (e.time ? formatClockSpan(e.time, e.until) : "");
/**
 * A guess at each untimed row's time, day by day (shared/dayTimes guessDayTimes; Ryan,
 * 2026-12-06: "make a proactive guess on time for all rows, if empty"), shown in the row's
 * empty time field and never stored. Its trail end is when the hike reaches it, worked out
 * from the trailhead's time, typed or guessed, and the walking time (Ryan, 2026-12-06:
 * "estimate trail end time per day by adding a trailhead time"): the walking time's band on
 * from the start, "12:30 to 1:00 PM", without breaks as the walking time is.
 */
const dayGuesses = computed(() =>
  timelines.value.map((rows, i) => {
    const text = new Map<string, string>();
    for (const [id, g] of guessDayTimes(rows, estimates.value[i]?.hours)) text.set(id, `~${formatClockSpan(g.time, g.until)}`);
    return text;
  }),
);
/** whether a day's distance is read off the chart under its hike row, whose scale ends at
 *  it (Ryan, 2026-12-06: "remove this one since it's on the graph"): placed by its ends,
 *  so it's a readout and not a field to type */
const distanceOnChart = (i: number) => !!(ranges.value[i]?.placed && dayProfiles.value[i]);
/** a row's guessed time as it reads, "~7:30 AM", or "" where it has one or there's none */
const guessText = (i: number, id: string) => dayGuesses.value[i]?.get(id) ?? "";
/** when the hike reaches its trail end: plain from a typed trailhead time, a guess from a
 *  guessed one */
function arrivalText(i: number, walk: DayEntry): string {
  const text = guessText(i, trailEndIdOf(walk.id));
  return walk.time ? text.slice(1) : text;
}
/**
 * A row's time, typed: a time or a span, and the row goes where it puts it among the
 * day's other timed rows (placeByTime). Cleared, the row keeps its place. What isn't a
 * time goes back to what was there rather than storing a guess.
 */
function timeEntry(i: number, id: string, e: Event) {
  const field = e.target as HTMLInputElement;
  const rows = rowsFor(i, id);
  const row = rows.find((x) => x.id === id);
  if (!row) return;
  const read = parseClockSpan(field.value);
  if (read === null) {
    field.value = timeText(row);
    return;
  }
  const { time: _time, until: _until, ...rest } = row;
  const next: DayEntry = read ? { ...rest, ...read } : rest;
  field.value = timeText(next);
  setEntries(i, placeByTime(rows.map((x) => (x.id === id ? next : x)), id));
}
/**
 * Where each day's place search leans: where the day ends, or on a day with no ground,
 * where the nearest day that has some ends (the inn for a rest day is in the town the
 * walk stopped in). Null on a list with no route, which searches everywhere.
 */
const placeBias = computed(() => {
  const ends = dayEndPoints.value;
  // with no route, where the day's own places are: its trail end, its hotel, its trailhead
  // (Ryan, 2026-12-06: "stress test this UX"; "Breakfast" found a creek in Australia)
  const own = days.value.map((d) => locatedPlaces([d]).at(-1) ?? null);
  const near = (k: number) => ends[k] ?? own[k] ?? null;
  return days.value.map((_, i) => {
    for (let k = 0; k < days.value.length; k++) {
      const at = near(i - k) ?? near(i + k);
      if (at) return { lat: at.lat, lon: at.lon };
    }
    return null;
  });
});
/** each day's end's readings, for a row with none of its own to hold the columns */
const endReadings = computed(() =>
  days.value.map((_, i) => {
    const row = dayEndRows.value[i];
    if (row?.dist) return { dist: row.dist };
    const r = ranges.value[i];
    return props.snapshot.routeGeometry && r ? readingAt(r.toM) : { dist: "" };
  }),
);
/** A row's common name, typed ("Breakfast"). Emptied, the row goes, as a blank one is
 *  never kept. */
function nameEntry(i: number, id: string, e: Event) {
  const label = (e.target as HTMLInputElement).value.trim();
  const rows = rowsFor(i, id);
  setEntries(i, label ? rows.map((x) => (x.id === id ? { ...x, label } : x)) : rows.filter((x) => x.id !== id));
}
/**
 * Where a row is, after its common name: typed or picked from the search (DayPlaceInput).
 * Typed over, it's renamed where it stands, so a typo mended keeps its spot on the map.
 * Picked, the row is put where that place is, and keeps what it IS on the day, as picked
 * or as its name says: Breakfast at its hotel stays a meal on the day, not a second
 * night's stay, and a bus at its stop stays the bus. Emptied, the row keeps its name and
 * lets go of where it was.
 */
function placeEntry(i: number, id: string, p: PickedPlace) {
  setEntries(i, rowsFor(i, id).map((x) => {
    if (x.id !== id) return x;
    const { place: _place, lat: _lat, lon: _lon, ...rest } = x;
    if (!p.label) return rest;
    if (p.lat == null || p.lon == null) return { ...x, place: p.label };
    const kind = x.kind ?? guessPlaceKind(x.label) ?? p.kind;
    return {
      ...rest,
      place: p.label,
      lat: p.lat,
      lon: p.lon,
      ...(kind ? { kind } : {}),
    };
  }));
}
function removeEntry(i: number, id: string) {
  setEntries(i, rowsFor(i, id).filter((x) => x.id !== id));
}

// ---- a day's places, moved by hand ----
// A grip on each place, dragged or stepped with the arrow keys, as a gear row's is (Ryan,
// 2026-12-07: "in trip view I think I should be able to reorder items easily. same way as
// gear packing view"). The hike, its trail end and the night are the day's own, so they
// have no grip, as they have no bin; a place goes above or below the hike instead. A place
// can be dragged to another day, as gear goes to another folder; the keys keep to its day,
// as a gear row's do to its folder. A time stays on the row it's on: it says when, and the
// drag only where (shared/tripDay moveDayRow).

/**
 * A day's rows as a move edits them: as they read, the walk where it stands, so a day
 * reordered round a walk nobody had put anywhere keeps it there; or on a day that walks
 * nowhere, what's stored, a hidden walk kept for the day it walks again (addEntry's rows).
 */
function editRows(i: number): DayEntry[] {
  const stored = days.value[i]?.entries ?? [];
  const shown = timelines.value[i] ?? [];
  return stored.some(isWalk) && !shown.some(isWalk) ? stored : shown;
}
/** Row `id` of day `from` put before `beforeId` (null: last) on day `to`. */
function moveRow(from: number, id: string, to: number, beforeId: string | null) {
  const moved = moveDayRow(editRows(from), id, beforeId, to === from ? undefined : editRows(to));
  if (!moved) return;
  setEntries(from, moved.from);
  if (moved.into) setEntries(to, moved.into);
}
/** The grip's keys: one row up or down among the rows the day shows. */
function onRowGripKey(i: number, id: string, e: KeyboardEvent) {
  const step = gripStep(e);
  if (!step) return;
  const shown = timelines.value[i] ?? [];
  const k = shown.findIndex((x) => x.id === id);
  if (k < 0 || !shown[k + step]) return;
  moveRow(i, id, i, step < 0 ? shown[k - 1]!.id : (shown[k + 2]?.id ?? null));
  refocusGrip(e);
}

/** Where a dragged place lands: on day `day`, before row `beforeId`, or last. It carries
 *  the day the place left, since createPointerDrag resets the gesture before it commits. */
interface RowDrop {
  from: number;
  day: number;
  beforeId: string | null;
}
const rowDrop = shallowRef<RowDrop | null>(null);
// the day the dragged place left, the row lifted off the page and where the pointer
// picked it up: the gesture's own, kept off reactivity, the lift's offset written straight
// onto the row as --drag-dy (useItemDnd's reason: a ref re-rendered the row a pointermove).
// The pickup is on the page, not the screen: held at the screen's edge the drag scrolls
// the page under it, and the row's slot moves with the page while the finger stays put.
let rowFrom = -1;
let liftedRow: HTMLElement | null = null;
let liftY = 0;
/**
 * The slot under the pointer: the day it's over and, among that day's rows, before the
 * first whose middle is below it. The hike's row and the pins and trail end under it are
 * one block, so a place goes above the hike or below its trail end, never between.
 * A folded day takes it last.
 */
function rowDropAt(el: HTMLElement | null, y: number, dragId: string): RowDrop | null {
  const dayEl = el?.closest<HTMLElement>("[data-plan-day]");
  if (!dayEl) return null;
  const from = rowFrom;
  const day = Number(dayEl.dataset.planDay);
  const list = dayEl.querySelector<HTMLElement>("[data-day-rows]");
  if (!list) return { from, day, beforeId: null };
  for (const row of list.querySelectorAll<HTMLElement>("[data-entry]")) {
    const id = row.dataset.entry!;
    if (id === dragId) continue;
    const end = list.querySelector<HTMLElement>(`[data-entry-end="${CSS.escape(id)}"]`) ?? row;
    if (y < (row.getBoundingClientRect().top + end.getBoundingClientRect().bottom) / 2) return { from, day, beforeId: id };
  }
  return { from, day, beforeId: null };
}
const rowDrag = createPointerDrag<RowDrop>({
  copyable: () => false,
  onStart(ev) {
    liftY = ev.clientY + window.scrollY;
  },
  track(ev, el, dragId) {
    liftedRow?.style.setProperty("--drag-dy", `${ev.clientY + window.scrollY - liftY}px`);
    const next = rowDropAt(el, ev.clientY, dragId);
    // Between two days (or off them) the last slot stands, as a gear row keeps its folder
    // over a gap: held at the screen's edge the page scrolls gaps under a still finger, and
    // letting go in one dropped nothing. Escape, or a drag off the top or bottom, still cancels.
    if (!next) return;
    const cur = rowDrop.value;
    if (cur?.day !== next.day || cur?.beforeId !== next.beforeId) rowDrop.value = next;
  },
  target: () => rowDrop.value,
  commit(dragId, to) {
    moveRow(to.from, dragId, to.day, to.beforeId);
  },
  onReset() {
    liftedRow?.style.removeProperty("--drag-dy");
    liftedRow = null;
    rowDrop.value = null;
    rowFrom = -1;
  },
});
function startRowDrag(i: number, id: string, ev: PointerEvent) {
  if (ev.button !== 0) return;
  rowFrom = i;
  liftedRow = (ev.currentTarget as HTMLElement).closest("li");
  rowDrag.start(id, ev);
}
onBeforeUnmount(() => rowDrag.reset());
/** the line over a row the dragged place will go before */
const dropsBefore = (i: number, id: string) => rowDrop.value?.day === i && rowDrop.value.beforeId === id;
/** the line under a day's last row, its trail end's where the hike is last, for a place
 *  that will go last; or the folded day's heading */
const dropsLast = (i: number) => rowDrop.value?.day === i && rowDrop.value.beforeId == null;
const lastRowId = (i: number) => timelines.value[i]?.at(-1)?.id;
/** the place being dragged, lifted off the page */
const liftedRowId = computed(() => rowDrag.dragId.value);
/** A place's kind, as picked: stored even when it's what the name already said, so a
 *  rename can't change it. */
function kindEntry(i: number, id: string, kind: PlaceKind) {
  setEntries(i, rowsFor(i, id).map((x) => (x.id === id ? { ...x, kind } : x)));
}
/** A place's note, "" to clear it; on the walk, the trailhead's, or the trail end's
 *  (`endNote`, its row of its own) */
function noteEntry(i: number, id: string, e: Event, key: "note" | "endNote" = "note") {
  const note = (e.target as HTMLTextAreaElement).value.trim() || undefined;
  setEntries(i, rowsFor(i, id).map((x) => (x.id === id ? { ...x, [key]: note } : x)));
}
/** The place whose row is being edited, which offers its note: set by focus landing in
 *  one of its fields, held while focus moves within the row, and let go when it leaves,
 *  as a gear row holds its sub-line (ItemRow's nameEditing). An empty note folds back. */
const notingPlace = ref<string | null>(null);
function onPlaceFocusIn(id: string, e: FocusEvent) {
  if ((e.target as HTMLElement | null)?.matches?.("input, textarea")) notingPlace.value = id;
}
function onPlaceFocusOut(id: string, e: FocusEvent) {
  if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) return;
  if (notingPlace.value === id) notingPlace.value = null;
}
// Trailhead and Trail end are fixed names with no field to click into, so a click on
// one opens its row's note (Ryan, 2026-12-06: "trail head and trail ends need note
// fields"), where a place's name opens its row by being typed in.
async function noteFixedRow(id: string, e: MouseEvent) {
  const row = (e.currentTarget as HTMLElement).closest("li");
  notingPlace.value = id;
  await nextTick();
  row?.querySelector<HTMLTextAreaElement>(".plan__placenote textarea")?.focus();
}

// The day's title and note commit on change like the figures do. "" is the clear: a
// string survives the JSON trip whole, so it needs no sentinel (see DayPatch).
function commitDayTitle(d: TripDay | null, i: number, e: Event) {
  const title = typed(e);
  patchDay(d, i, { title }, !title);
}
function commitDayNote(d: TripDay | null, i: number, e: Event) {
  const note = typed(e);
  patchDay(d, i, { note }, !note);
}
// The note grows to fit its text: natively through field-sizing, by hand where that is
// missing, and fitTextarea is the gate (a no-op where it isn't needed). On mount AND on
// update, because a note can arrive from outside (the list loading, a collaborator's
// edit) and a folded day only mounts its note when it opens.
const vFit: Directive<HTMLTextAreaElement> = { mounted: (el) => fitTextarea(el), updated: (el) => fitTextarea(el) };

// A height, typed or read, grouped ("3,930") like every other number on the panel, feet
// to the nearest 10 (heightValue at heightStepFor). The climb's field showed it bare so
// it would parse back, beside a grouped drop, and the pair read as two kinds of number
// (Ryan, 2026-12-06: "why do some get comma but not the other"). The parser reads a
// comma before three digits as a thousands mark (shared/typedNumber), so "3,930" goes
// back in as it came out, as a gear row's grouped weight does.
const ascentReadout = (m: number | undefined) =>
  m == null ? "" : heightValue(m, distanceUnit.value, heightStepFor(distanceUnit.value));
const ascentValue = ascentReadout;
// A distance padded to at least one decimal so the column holds its width
// (distanceFieldValue's `pad`, which says why).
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
      <FigureChip v-if="tripHours > 0" label="Estimated burn" :value="formatKcal(roundKcal(tripKcal))" :unit="kcalUnit" />
      <!-- THE FOOD, beside what it's eaten against: what the walker carries, as logged,
           in the same unit. Side by side and no more, never coloured: the burn is an
           estimate, and the two set together say enough (shared/tripLoad walkerKcal). -->
      <FigureChip v-if="tripHours > 0 && foodKcal" label="Food packed" :value="formatKcal(foodKcal)" :unit="kcalUnit" />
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
      :ranges="ranges"
      :distance-unit="distanceUnit"
      :total-distance-m="snapshot.trailDistanceM || headlineM"
      :ascent-m="snapshot.trailAscentM"
      :descent-m="snapshot.trailDescentM"
      :facts="false"
      :focus-day="focusDay"
      :here-m="here.fix?.kind === 'on' ? here.fix.alongM : null"
      @trace="traceM = $event"
    />
    <!-- Where that shape actually is. Directly under the profile, in the same day
         colours, so the two marks read as one answer rather than two charts.

         `Lazy` + `v-if` is the whole cost control: the map, and MapLibre behind it (~380 KB
         brotli with its worker, utils/mapKit.ts), are only REQUESTED when a list has a route.
         A packing list with no GPX never downloads a byte of it, which is the right default
         for a feature secondary to the actual job here. -->
    <!-- No route yet: the other way to one, beside the file the trail row above takes, is to
         draw it. The map comes up for it, open and drawing (RouteMap's drawFirst). -->
    <p v-if="!snapshot.routeGeometry && !drawingRoute" class="plan__draw">
      <button type="button" class="btn btn--quiet" @click="drawingRoute = true">
        <SvgIcon :icon="IconDraw" aria-hidden="true" />
        Draw the route on the map
      </button>
    </p>
    <LazyRouteMap
      v-if="snapshot.routeGeometry || drawingRoute"
      :geometry="snapshot.routeGeometry ?? ''"
      :draw-first="drawingRoute && !snapshot.routeGeometry"
      :day-distances-m="dayDistancesM"
      :ranges="ranges"
      :trail-m="snapshot.trailDistanceM"
      :waypoints="waypoints"
      :trace-at="traceAt"
      :finish-m="routeFinishM"
      :night-kinds="nightKinds"
      :places="mapPlaces"
      :distance-unit="distanceUnit"
      :focus-day="focusDay"
      :here="here"
      :save-route="perHike ? undefined : saveRoute"
      @closed="drawingRoute = false"
      @locate="toggleHere"
      @place="(alongM) => c.addWaypoint(alongM)"
      @move="(m) => c.updateWaypoint(m.id, { alongM: m.alongM })"
      @boundary="onBoundary"
      @rename="(m) => c.updateWaypoint(m.id, { label: m.label })"
      @remove="(id) => c.removeWaypoint(id)"
    />
    <!-- A first route drawn on a list that had a typed distance: its length is the list's
         now, and that is said, as an imported file's is in the trail panel (useRouteSave). -->
    <p v-if="drawnReplaced" class="plan__replaced" role="status">
      Distance changed from {{ distanceValue(drawnReplaced.wasM) }} {{ distanceUnit }} to the drawn route’s
      {{ distanceValue(drawnReplaced.nowM) }} {{ distanceUnit }}.
      <button type="button" class="plan__replacedok foreground-quiet" @click="drawnReplaced = null">OK</button>
    </p>
    <!-- THE DAY COLOURS, keyed — the same treatment the folder colours get under the weight
         bar in Gear, because it is the same problem: a mark carries colour, and colour that
         has to be learned from the mark itself is decoration. The map draws a coloured leg
         and the profile draws a coloured ridge, and until now nothing said which day was
         which except hovering a leg.
         Under the MAP rather than the profile, though both use these colours, because one
         key answers for both and it belongs after the last thing that spends them. -->
    <DayKey
      v-if="snapshot.routeGeometry && days.length"
      :days="days"
      :colors="dayColors"
      :distances-m="dayDistancesM"
      :walks-nowhere="(i) => walksNowhere(days[i] ?? null, i)"
      :unit="distanceUnit"
      :format="(m) => `${distanceValue(m)} ${distanceUnit}`"
      :selected="focusDay"
      @pick="focusDay = $event"
    />
    <!-- Empty state names what's missing rather than showing an empty table. -->
    <p v-if="!days.length" class="plan__note">
      Add days to see each day’s distance, climb, walking time, and daylight.
    </p>

    <!-- A day arrives and leaves the way a gear row does: its box unfolds on the step
         spring (one grid track, hence the single inner wrapper) and folds away when
         removed, so "Add a day" and the day's delete move the days under them rather
         than dropping them a row in one frame (measured 2026-10-17). -->
    <!-- A day picked in the chips above narrows the days to it, as the people chips narrow
         the gear (Ryan, 2026-12-07: "Should the date chips also filter out the days in the
         list below?"). Shown and hidden rather than dropped, so a folded day, a half-typed
         place and the fold's own spring all stay theirs: the others fold away on the
         spring a removed day leaves on, and unfold on it coming back. -->
    <TransitionGroup v-else name="dayin" tag="ol" class="plan__days tripday__days">
      <li v-for="(d, i) in days" v-show="focusDay == null || focusDay === i" :key="dayKey(d, i)" class="plan__day" :data-plan-day="i" :class="{ 'is-drop-into': dropsLast(i) && !!collapsed[d?.id ?? ''] }">
        <div class="plan__dayinner">
        <!-- The heading takes the FOLDER treatment — a day groups a stretch of the walk
             the way a folder groups gear, so it reads at the same level. Its NUMBER is
             the calendar's and can't be typed over, because it stays right when the
             dates move; the owner's own TITLE for the day is the heading, typed in place
             the way a folder's name is, and the number and date read on one quiet line
             under it ("Over the Col de Voza" over "Day 2 · Monday, July 5"). Ryan,
             2026-12-06: "I always want it to be 'Day #' but I also want a title I can
             give like location name", then "Make the title the big text ... put day #
             and date on a small shared line below". (`label` is the night's name, on the
             night row; the title is its own field.) -->
        <!-- A FOLDER'S HEADER, piece for piece (atoms/folder.scss, as My Gear's
             VaultSection wears it): the name field, the chevron hugging it, and the
             remove opposite. Its own copy had its own gap and its own chevron offset, and
             the chevron sat 10px off a title where a folder's sits 3px off its name. -->
        <header class="folder__head folder__head--plain">
          <div class="folder__title">
            <input
              class="field folder__name plan__daytitle"
              :value="d?.title ?? ''"
              placeholder="Add a title"
              :maxlength="MAX_LABEL_LEN"
              :aria-label="`Title for day ${i + 1}`"
              spellcheck="true"
              @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              @change="commitDayTitle(d, i, $event)"
            />
            <!-- Only on a day that EXISTS. A fold is remembered against the day's id, and
                 a ghost (a day the dates imply that nothing has been typed into) has none:
                 its chevron took the press and did nothing. It arrives with the day's
                 first figure, note or title. -->
            <NestChevron
              v-if="d"
              folder
              noun="day"
              :collapsed="!!collapsed[d.id]"
              :label="dayOrdinal(i)"
              @toggle="toggleDay(d.id)"
            />
          </div>
          <button
            type="button"
            class="btn btn--icon btn--ghost foreground-quiet plan__daydel"
            :title="`Remove day ${i + 1}`"
            :aria-label="`Remove day ${i + 1}`"
            @click="removeDay(i)"
          >
            <SvgIcon :icon="IconTrashCan" />
          </button>
        </header>
        <p class="plan__daydate tripday__date">Day {{ i + 1 }}<template v-if="dayDates[i]"> · {{ dayDates[i] }}</template></p>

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
        <div class="plan__daynoteline tripday__noteline">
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
            @change="commitDayNote(d, i, $event)"
          />
          <NoteCalls :text="d?.note" />
        </div>
        <!-- THE DAY'S OWN FIGURES, what isn't the hike's: the light there is to walk in, and
             what the whole day burns, walking and resting. How far, how long, the climb and
             the ground are the hike's, and sit under its row in the list (Ryan, 2026-12-06:
             "relevant data there instead of the day top"). -->
        <div v-if="walksNowhere(d, i) || daySunTimes[i] || estimates[i] || dayForecasts[i]" class="plan__data tripday__data">
          <!-- A DAY THAT WALKS NOWHERE SAYS SO, in words where its figures would be, the
               footsteps in the distance cell's place. Text, not a control that looks like
               one: it was a pill that filled when on, a toggle reading as a statement, and
               which it was couldn't be told (Ryan, 2026-12-06: "this ux confuses me").
               Pressed, it opens the figures, to type the day's distance into; a 0 there
               is how a walking day becomes one that doesn't (commitDayDistance). -->
          <button
            v-if="walksNowhere(d, i)"
            type="button"
            class="plan__nowalk"
            :aria-label="`No walking on day ${i + 1}. Add a distance`"
            @click="openWalking(i)"
          >
            <SvgIcon :icon="IconFootsteps" class="tripday__gl" aria-hidden="true" />
            <span>No walking</span>
          </button>
          <template v-else>
          <!-- The light there is to walk in: sunrise and sunset at the middle of the day's
               stretch, on its date and on the clocks kept there, in the reader's own 12- or
               24-hour clock. Arithmetic rather than an estimate, so it carries
               no `~` and no band. It takes the caution foreground when the walking time
               before it runs past the light less a margin (lightIsShort): a walk that
               ends in the dark is the one thing about a day that a week's notice fixes.
               Only a dated list with a route has it; everything else renders nothing
               rather than a guess. -->
          <span
            v-if="daySunTimes[i]"
            class="plan__cell tripday__cell plan__cell--light"
            :class="{ 'is-short': lightShort(i) }"
          >
            <Tooltip :text="lightTip(i)" preferred-placement="top">
              <button
                type="button"
                class="plan__est"
                :aria-label="daySunTimes[i]!.rise ? `Sunrise ${daySunTimes[i]!.rise}, sunset ${daySunTimes[i]!.set}` : daySunTimes[i]!.text"
              >
                <!-- the climb's pair, read the same way: the sun coming up, then going down,
                     each glyph before its time (Ryan, 2026-12-06: "sunrise and sunset icons
                     ... like we do for elevation and descent"). A polar day says what it is. -->
                <template v-if="daySunTimes[i]!.rise">
                  <SvgIcon :icon="IconSunriseArrowUp" class="tripday__gl" aria-hidden="true" />
                  <span class="t-num">{{ daySunTimes[i]!.rise }}</span>
                  <span class="plan__drop tripday__drop">
                    <SvgIcon :icon="IconSunsetArrowDown" class="tripday__gl" aria-hidden="true" />
                    <span class="t-num">{{ daySunTimes[i]!.set }}</span>
                  </span>
                </template>
                <template v-else>
                  <SvgIcon :icon="IconSun" class="tripday__gl" aria-hidden="true" />
                  <span class="t-num">{{ daySunTimes[i]!.text }}</span>
                </template>
              </button>
            </Tooltip>
          </span>

          <span v-if="estimates[i]" class="plan__cell tripday__cell">
            <Tooltip :text="burnTip" preferred-placement="top">
              <button type="button" class="plan__est" :aria-label="`About ${formatKcal(roundKcal(estimates[i]!.totalKcal))} kcal burned`">
                <SvgIcon :icon="IconFire2" class="tripday__gl" aria-hidden="true" />
                <span class="t-num">~{{ formatKcal(roundKcal(estimates[i]!.totalKcal)) }} <span class="t-muted">kcal</span></span>
              </button>
            </Tooltip>
          </span>

          <!-- The forecast where the day ends, back among the day's own figures now the
               hike's have left them (Ryan, 2026-12-06: "move forcast back into the row
               columns with kcal"). On somebody else's site, in a new tab: weather.gov
               inside the US, yr.no elsewhere. WORDS, not a weather glyph: a sun or a cloud
               would read as the day's weather. The arrow is the link's own mark; it leaves
               the app. -->
          <span v-if="dayForecasts[i]" class="plan__cell tripday__cell">
            <a
              class="link tripday__forecast"
              :href="dayForecasts[i]!.href"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="`Forecast where day ${i + 1} ends, on ${dayForecasts[i]!.site}`"
            >See forecast<SvgIcon :icon="IconArrowUpRight" size="sm" aria-hidden="true" /></a>
          </span>
          </template>
        </div>

        <!-- THE DAY'S LIST, and ONE list, because the hairlines between its rows are what
             make it read as the day's contents rather than as stacked blocks, and a rule
             only runs between siblings. In the order you meet them: the morning's places,
             the walk and the pins along it, the evening's, then the night it ends in.

             Pins are dropped by tapping the route on the map (RouteMap); this list names
             them. What isn't on the route (the dinner booking, the bus, the bakery in town)
             is typed under "Add a place", the gear list's own add row: the link becomes the
             field you type into, and what's typed joins this list. -->
        <div class="plan__wps plan__wps--day tripday__list">
          <ol class="plan__wplist plan__wplist--day folder__items" data-day-rows>
            <!-- THE DAY IN THE ORDER IT HAPPENS (Ryan, 2026-12-06: "hike is after
                 breakfast or hotel", and Macs Adventure's dotted line down the day): its
                 places, and its walk as a row among them, with the pins it passes right
                 under it, each row's glyph on a dotted line down the left. A time is a
                 detail of its row, under its name (Ryan, 2026-12-06: "time should be a
                 detail of the row"), and a row given one goes where it says among the other
                 timed rows (placeByTime); untimed rows keep their place. -->
            <template v-for="e in timelines[i]" :key="e.id">
            <li
              class="wprow plan__entry"
              :class="{
                'plan__entry--walk': isWalk(e),
                'is-dragging': liftedRowId === e.id,
                'is-drop-before': dropsBefore(i, e.id),
                'is-drop-after': !isWalk(e) && e.id === lastRowId(i) && dropsLast(i),
              }"
              :data-entry="e.id"
              @focusin="onPlaceFocusIn(e.id, $event)"
              @focusout="onPlaceFocusOut(e.id, $event)"
            >
              <!-- the hike's own mark is a boot (Ryan, 2026-12-06: "use the boot for the
                   main hike icon"); the footsteps stay on its distance -->
              <span v-if="isWalk(e)" class="wprow__fixedkind wprow__rail plan__campkind" role="img" aria-label="The hike, from its trailhead">
                <SvgIcon :icon="HIKE_END_ICON.trailhead" aria-hidden="true" />
              </span>
              <PlaceKindPicker v-else class="wprow__rail plan__campkind" :kind="placeKindOf(e)" :label="e.label" @pick="(k) => kindEntry(i, e.id, k)" />
              <!-- EVERY ROW READS ITS COMMON NAME, THEN WHERE IT IS (Ryan, 2026-12-06:
                   "very clear formatting consistency with common name of row, then a maps
                   named location too"): "Breakfast", then the hotel it's at, first on the
                   line under it. The hike's is Trailhead, its other end's row Trail end
                   (Ryan, 2026-12-06: "trail head and trail end as two rows"), fixed, since
                   that is what they are; a place's is typed. -->
              <span v-if="isWalk(e)" class="field wprow__name plan__fixedname" @click="noteFixedRow(e.id, $event)">{{ TRAILHEAD }}</span>
              <input
                v-else
                class="field wprow__name"
                :value="e.label"
                placeholder="Name"
                :maxlength="MAX_LABEL_LEN"
                :aria-label="`Name for a place on day ${i + 1}`"
                @change="nameEntry(i, e.id, $event)"
              />
              <!-- The trailhead where the route's own stands for it, at its distance
                   (foldedEnds). Anything else has no reading of its own on the route: the
                   day's end's distance, unseen, holds that column (the ghost readings'
                   reason, on dayEndRows). -->
              <span v-if="isWalk(e) && trailheadReading(i, e.id)" class="wprow__dist">{{ trailheadReading(i, e.id) }}</span>
              <span v-else class="wprow__dist" aria-hidden="true"><span class="plan__ghost">{{ endReadings[i]!.dist }}</span></span>
              <!-- the walk is the day's, so it can't go: an empty cell holds the column -->
              <span v-if="isWalk(e)" class="wprow__del" aria-hidden="true" />
              <button
                v-else
                type="button"
                class="btn btn--icon btn--ghost wprow__del"
                :aria-label="`Remove ${e.label} from day ${i + 1}`"
                @click="removeEntry(i, e.id)"
              >
                <SvgIcon :icon="IconTrashCan" />
              </button>
              <!-- dragged, or stepped with the arrow keys (a drag needs a pointer), as a gear
                   row's grip is; the hike has none, as it has no bin -->
              <button
                v-if="!isWalk(e)"
                type="button"
                class="btn btn--icon btn--ghost grip wprow__grip foreground-quiet"
                title="Drag to reorder"
                :aria-label="`Reorder ${e.label || 'place'} on day ${i + 1}`"
                @pointerdown="startRowDrag(i, e.id, $event)"
                @keydown="onRowGripKey(i, e.id, $event)"
              >
                <SvgIcon :icon="IconDotGrid2x3" />
              </button>
              <!-- THE PLACE'S SUB-LINE, a gear row's (ItemRow's .item__subfields; Ryan,
                   2026-12-06: "be sure to match gear packing list design"): where it is,
                   upright in the gear type's quiet voice, its time, then its note in the
                   aside voice, each after the last where it fits and under it where it
                   doesn't. Where it is: always, a place or the field to give it one. The
                   time: there when it has one, a span with its two ends ("8:00 to 8:20
                   AM"), else a guess at one in its empty field (dayGuesses), and offered
                   while the row is being edited. The walk's figures follow, a block of
                   their own (plan__hikefigs).
                   The note: there when it holds something and offered while the row is
                   being edited, with no control of its own to add one (ItemRow's
                   noteShown), for what a name shouldn't carry: the booking, "no signal
                   there" (Ryan, 2026-12-06: "probably good for details like time"). -->
              <div class="wprow__sub plan__placesub">
                <!-- WHERE IT IS, first, after the name, on every row (Ryan, 2026-12-06:
                     "really all rows should allow location entry. transportation too", and
                     "cable car and luggage transfer and breakfast all need locations"): the
                     map's name for it, from the place search, picked or typed, the arrow
                     after it the way out to Google Maps where it knows where it is (Ryan,
                     2026-12-06: "put the arrow for links on the trailing side"). The hike's is
                     its trailhead: with its trail end it puts the day on the route
                     (shared/tripDay tripDayRanges), so the map's colour, the profile, the
                     distance and the climb follow. -->
                <span class="plan__subpart plan__at">
                  <RowPlaceField
                    :day="i + 1"
                    :near="placeBias[i] ?? null"
                    :place="placeOf(e)"
                    :label="isWalk(e) ? `Where the hike on day ${i + 1} starts` : `Where ${e.label} is, on day ${i + 1}`"
                    @add="(p) => (isWalk(e) ? setHikeEnd(i, e.id, 'from', p) : placeEntry(i, e.id, p))"
                  />
                </span>
                <span v-if="e.time || notingPlace === e.id || guessText(i, e.id)" class="plan__subpart">
                  <input
                    class="plan__time"
                    :value="timeText(e)"
                    :size="Math.max(8, timeText(e).length, guessText(i, e.id).length)"
                    :placeholder="guessText(i, e.id) || 'Add time'"
                    :aria-label="`Time for ${e.label} on day ${i + 1}`"
                    @change="timeEntry(i, e.id, $event)"
                  />
                </span>
                <Transition name="reveal">
                  <div v-if="e.note || notingPlace === e.id" class="reveal plan__subpart plan__placenote">
                    <textarea
                      v-fit
                      class="item__note"
                      rows="1"
                      :maxlength="MAX_NOTE_LEN"
                      :value="e.note ?? ''"
                      placeholder="Add a note"
                      :aria-label="isWalk(e) ? `Note for the trailhead on day ${i + 1}` : `Note for ${e.label}`"
                      spellcheck="true"
                      @input="fitTextarea($event.target as HTMLTextAreaElement)"
                      @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
                      @change="noteEntry(i, e.id, $event)"
                    />
                  </div>
                </Transition>
                <!-- a number in the note, to call: after the fold, which holds one child -->
                <NoteCalls :text="e.note" />
              </div>
              <!-- THE HIKE'S FIGURES, under its name and not at the top of the day (Ryan,
                   2026-12-06: "still looking for that hike row edit with relevant data
                   there instead of the day top"), as TWO QUIET LINES, the shape a gear
                   row's caption has (Ryan, 2026-12-06: "two quiet lines"; the six-line
                   block before it "doesn't seem great"). The first is the hike's figures:
                   how far, typed; how long, worked out; the climb, typed or off the GPX;
                   the descent, read. The second, quieter, is the ground: the high point,
                   the steepest stretch, the longest carry, and where the trail ends on a
                   day whose hotel has its own row (nightFolded). Each figure behind its
                   glyph, the ones the day's figures had (Ryan, 2026-12-06: "I also miss
                   the icons we had"). The typed figures are fields drawn as text, as a
                   row's time is. A No-walking day opened to type a distance keeps the row
                   while focus moves through its fields (closeWalking). The worked-out
                   time is its own explanation's trigger, a button a keyboard can reach. -->
              <div v-if="isWalk(e)" class="wprow__sub plan__hikefigs tripday__hikefigs" @focusout="closeWalking(i, $event)">
                <p class="plan__hikeline tripday__hikeline tripday__hikeline--figs">
                  <!-- not where the day's chart is drawn under it, whose scale ends at the
                       same figure (Ryan, 2026-12-06: "remove this one since it's on the
                       graph"); typed, it stays, as the field it's set in -->
                  <span v-if="!distanceOnChart(i)" class="tripday__hikepart plan__hikepart">
                    <SvgIcon :icon="IconFootsteps" class="tripday__gl" aria-hidden="true" />
                    <!-- placed by its ends, the day walks its stretch's length, not a figure
                         to type -->
                    <span v-if="ranges[i]?.placed"><span class="visually-hidden">Distance </span><span class="plan__fig tripday__fig">{{ distanceValue(dayDistancesM[i]) }}</span></span>
                    <input
                      v-else
                      class="plan__time"
                      inputmode="decimal"
                      :value="distanceValue(d?.distanceM)"
                      :size="Math.max(1, distanceValue(d?.distanceM).length)"
                      :aria-label="`Distance on day ${i + 1}, in ${distanceUnit}`"
                      placeholder="—"
                      @change="commitDayDistance(d, i, $event)"
                    />
                    <span>{{ distanceUnit }}</span>
                  </span>
                  <!-- no `~` on this one: the RANGE is the hedge -->
                  <span class="tripday__hikepart plan__hikepart">
                    <Tooltip v-if="estimates[i]" text="Walking time only, no breaks. Pace follows the gradient and the weight of your pack." preferred-placement="top">
                      <button type="button" class="plan__est" :aria-label="`Walking time ${formatHours(estimates[i]!.hours)}`">
                        <SvgIcon :icon="clockIcon(estimates[i]!.hours)" class="tripday__gl" aria-hidden="true" />
                        <span class="plan__fig tripday__fig">{{ formatHours(estimates[i]!.hours) }}</span>
                      </button>
                    </Tooltip>
                    <template v-else>
                      <SvgIcon :icon="clockIcon(undefined)" class="tripday__gl" aria-hidden="true" />
                      <span><span class="plan__fig tripday__fig">—</span> hr</span>
                    </template>
                  </span>
                  <span class="tripday__hikepart plan__hikepart">
                    <SvgIcon :icon="StairsGlyph" class="tripday__gl" aria-hidden="true" />
                    <input
                      class="plan__time"
                      inputmode="decimal"
                      :value="ascentValue(climbFor(i))"
                      :size="Math.max(1, ascentValue(climbFor(i)).length)"
                      :aria-label="`Climb on day ${i + 1}, in ${ascentUnit}`"
                      placeholder="—"
                      @change="commitDayMetres(d?.id ?? ensureDay(i), 'ascentM', $event)"
                    />
                    <span>{{ ascentUnit }}</span>
                  </span>
                  <span v-if="descentFor(i) != null" class="tripday__hikepart plan__hikepart plan__descent">
                    <SvgIcon :icon="StairsGlyph" class="tripday__gl tripday__gl--down" aria-hidden="true" />
                    <span><span class="visually-hidden">Descent </span><span class="plan__fig tripday__fig">{{ ascentReadout(descentFor(i)) }}</span> {{ ascentUnit }}</span>
                  </span>
                </p>
                <p v-if="dayDistancesM[i] && (dayFactLines[i]?.length || dayCarries[i])" class="plan__facts tripday__hikeline">
                  <span v-for="line in dayFactLines[i]" :key="line.key" class="tripday__hikepart plan__hikepart plan__fact">
                    <SvgIcon :icon="line.icon" class="tripday__gl" :class="{ 'tripday__gl--down': line.down }" aria-hidden="true" />
                    <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="plan__fig tripday__fig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
                  </span>
                  <span v-if="dayCarries[i]" class="tripday__hikepart plan__hikepart plan__fact">
                    <SvgIcon :icon="IconDrop" class="tripday__gl" aria-hidden="true" />
                    <span>Longest carry <span class="plan__fig tripday__fig">{{ formatDistance(dayCarries[i]!.carry.toM - dayCarries[i]!.carry.fromM, distanceUnit) }}</span><template v-if="dayCarries[i]!.hours != null">, <span class="plan__fig tripday__fig">{{ formatHours(dayCarries[i]!.hours!) }}</span></template>, from {{ carryFromLabel(dayCarries[i]!.carry, distanceUnit) }}</span>
                  </span>
                </p>
                <!-- THE DAY'S PROFILE, its stretch of the route's (Ryan, 2026-12-06: "put the
                     trail profile view of the day in the hike field"): the route's chart cut
                     to the day, in the day's colour, read from the trailhead, and scrubbing
                     it moves the map's cursor along the same ground -->
                <DayProfile
                  v-if="dayProfiles[i]"
                  class="plan__dayprofile"
                  :stretch="dayProfiles[i]!"
                  :color="dayColors[i]"
                  :distance-unit="distanceUnit"
                  @trace="traceM = $event"
                />
              </div>
            </li>
            <!-- the pins along the day's stretch of the route, in the order you pass them:
                 they're on the walk, so they follow it -->
            <template v-if="isWalk(e)">
              <template v-if="snapshot.routeGeometry">
                <WaypointRow
                  v-for="w in dayPins[i]"
                  :key="w.id"
                  class="plan__onhike"
                  :waypoint="w"
                  :at-m="onTrail(w.alongM)"
                  :distance-unit="distanceUnit"
                  rail
                />
              </template>
              <!-- the hike's other end, its own row: where the trail ends, and its height
                   there where the night's row folded into the hotel's and doesn't say it.
                   Where the day's walking stops, the night it ends in or the route's end
                   (trailEndAs): its kind in the glyph's place, pickable, or the finish's
                   flag, and its distance. -->
              <li
                class="wprow plan__entry plan__entry--trailend"
                :class="{ 'is-drop-after': e.id === lastRowId(i) && dropsLast(i) }"
                :data-entry-end="e.id"
                @focusin="onPlaceFocusIn(trailEndIdOf(e.id), $event)"
                @focusout="onPlaceFocusOut(trailEndIdOf(e.id), $event)"
              >
                <span v-if="trailEndAs(i, e.id)?.finish" class="wprow__fixedkind wprow__rail plan__campkind" role="img" aria-label="The finish">
                  <SvgIcon :icon="IconRacingFlag" aria-hidden="true" />
                </span>
                <NightKindPicker v-else-if="campFolded[i] && trailEndAs(i, e.id)" class="wprow__rail plan__campkind" :kind="nightKindOf(d)" :day="i + 1" @pick="(k) => pickNight(d, i, k)" />
                <span v-else class="wprow__fixedkind wprow__rail plan__campkind" role="img" aria-label="The trail end">
                  <SvgIcon :icon="HIKE_END_ICON.trailend" aria-hidden="true" />
                </span>
                <span class="field wprow__name plan__fixedname" @click="noteFixedRow(trailEndIdOf(e.id), $event)">{{ TRAIL_END }}</span>
                <span v-if="trailEndAs(i, e.id)?.dist" class="wprow__dist">{{ trailEndAs(i, e.id)!.dist }}</span>
                <span v-else class="wprow__dist" aria-hidden="true"><span class="plan__ghost">{{ endReadings[i]!.dist }}</span></span>
                <span class="wprow__del" aria-hidden="true" />
                <div class="wprow__sub plan__placesub">
                  <span class="plan__subpart plan__at">
                    <RowPlaceField :day="i + 1" :near="placeBias[i] ?? null" :place="e.to" :label="`Where the hike on day ${i + 1} ends`" @add="(p) => setHikeEnd(i, e.id, 'to', p)" />
                  </span>
                  <!-- when it's reached, from the trailhead's time and the walking time, a
                       guess's quieter shade while the trailhead's is one too -->
                  <span v-if="arrivalText(i, e)" class="plan__subpart" :class="{ plan__guess: !e.time }"><span class="visually-hidden">Reached about </span>{{ arrivalText(i, e) }}</span>
                  <span v-if="(nightFolded[i] || (campFolded[i] && trailEndAs(i, e.id))) && campHeights[i]" class="plan__subpart"><span class="visually-hidden">Height </span><span class="plan__fig tripday__fig">{{ campHeights[i] }}</span></span>
                  <!-- the night somewhere other than the trail end: its own row back, to name
                       it. Offered while the row is being edited, as its note is. -->
                  <span v-if="campFolded[i] && trailEndAs(i, e.id) && !dayEndRows[i]!.finish && notingPlace === trailEndIdOf(e.id)" class="plan__subpart">
                    <button type="button" class="plan__apart foreground-quiet" @click="setNightApart(i)">Sleep somewhere else</button>
                  </span>
                  <!-- its note, as any row's (Ryan, 2026-12-06: "trailhead and trail end can
                       take notes too"): there when it holds something, offered while the
                       row is being edited -->
                  <Transition name="reveal">
                    <div v-if="e.endNote || notingPlace === trailEndIdOf(e.id)" class="reveal plan__subpart plan__placenote">
                      <textarea
                        v-fit
                        class="item__note"
                        rows="1"
                        :maxlength="MAX_NOTE_LEN"
                        :value="e.endNote ?? ''"
                        placeholder="Add a note"
                        :aria-label="`Note for the trail end on day ${i + 1}`"
                        spellcheck="true"
                        @input="fitTextarea($event.target as HTMLTextAreaElement)"
                        @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
                        @change="noteEntry(i, e.id, $event, 'endNote')"
                      />
                    </div>
                  </Transition>
                  <NoteCalls :text="e.endNote" />
                </div>
              </li>
            </template>
            </template>
            <!-- ONE row for either kind of day's end, LAST because that is the order you meet
                 it in: you pass the spring and the col, and then you arrive. A night (its
                 kind a tent, a hut or a bed, and pickable), or on the last day THE FINISH
                 (a flag), which answers the same question: where does this day leave you.
                 Neither is deletable, because it isn't a pin: deleting it would mean
                 deleting the day. Both are named through the day's own `label`, which a day
                 has one of because it has one end. It wears the waypoint row's classes
                 (WaypointRow.vue's unscoped .wprow recipe), so the two can't line up
                 differently. On a day with no ground on the route, the night still has a
                 name (the hut is often the first thing known about a trip), and its
                 position cells hold a neighbour's readings, unseen (dayEndRows). Not on a
                 day whose hotel has a row of its own (nightFolded). -->
            <li v-if="dayEndRows[i] && !nightFolded[i] && !campFolded[i]" class="wprow">
              <input
                :id="`${nightFieldId}-${i}`"
                class="field wprow__name"
                :value="d?.label ?? ''"
                :placeholder="dayEndRows[i]!.finish ? 'Where you end up' : 'Where you sleep'"
                :maxlength="MAX_LABEL_LEN"
                :aria-label="`Name for the ${dayEndRows[i]!.finish ? 'finish' : 'night'} at the end of day ${i + 1}`"
                @change="commitNightName(d, i, $event)"
              />
              <span v-if="dayEndRows[i]!.finish" class="wprow__fixedkind wprow__rail plan__campkind" role="img" aria-label="The finish">
                <SvgIcon :icon="IconRacingFlag" aria-hidden="true" />
              </span>
              <NightKindPicker v-else class="wprow__rail plan__campkind" :kind="nightKindOf(d)" :day="i + 1" @pick="(k) => pickNight(d, i, k)" />
              <span class="wprow__dist"><span :class="{ plan__ghost: dayEndRows[i]!.ghost }" :aria-hidden="dayEndRows[i]!.ghost || undefined">{{ dayEndRows[i]!.dist }}</span></span>
              <!-- the delete column, left empty, so every other column still lines up -->
              <span class="wprow__del" aria-hidden="true" />
              <p v-if="campHeights[i]" class="wprow__sub">
                <span class="plan__fig tripday__fig">{{ campHeights[i] }}</span>
              </p>
            </li>
          </ol>
          <!-- THE ADD LINK BECOMES THE FIELD, on its own pixel, as a folder's does: what's
               typed or picked joins the places above the night, and the field stays put
               for the next one. It used to open as a row above the night, so the field you
               were about to type in jumped up over the row before it (Ryan, 2026-12-06). -->
          <div class="plan__wpadd">
            <DayPlaceInput v-if="addingTo === i" :day="i + 1" :near="placeBias[i] ?? null" @add="(p) => addEntry(i, p)" @close="addingTo = null" />
            <button v-else type="button" class="folder__addbtn" @click="addingTo = i">Add a place</button>
          </div>
        </div>
        </div>
        </div>
        </Transition>
        </div>
      </li>
    </TransitionGroup>

    <!-- The ground no day has claimed: the grey tail on the chart above, which is real
         route and holds pins like any other stretch, dropped there by a tap on the map.
         It is also where pins land before an itinerary exists: on a fresh GPX no day has a
         distance yet, so this IS the route, and it says so. No day's, so it goes while a
         day is picked. -->
    <div v-if="snapshot.routeGeometry && grouped.rest.length && focusDay == null" class="plan__rest">
      <h2 class="folder__name tripday__heading plan__restname">{{ restFromM > 0 ? "Rest of the route" : "The route" }}</h2>
      <div class="plan__wps tripday__list">
        <ol class="plan__wplist folder__items">
          <WaypointRow
            v-for="w in grouped.rest"
            :key="w.id"
            :waypoint="w"
            :at-m="onTrail(w.alongM)"
            :distance-unit="distanceUnit"
          />
        </ol>
      </div>
    </div>

    <!-- Adds a day to the CALENDAR, not a loose row beside it. The date range is the one
         place a trip's length is set, so this pushes the end date out by one rather than
         creating a day the dates don't know about. A list with no dates has no range to
         extend, so it still gets a plain day. Not while a day is picked: the new one
         would arrive hidden, as the people chips take Add folder away while they narrow. -->
    <div v-if="focusDay == null" class="plan__addwrap">
      <button type="button" class="addfolder__btn" @click="addDay">Add a day</button>
    </div>
  </section>
</template>

<style scoped lang="scss">
@use "~/assets/styles/atoms/tripday";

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
/* An untitled day's "Add a title" in a heading's weight read as the day's title, and the
   day as one called "Add a title" (2026-12-20 walkthrough): the prompt at the body's weight,
   the title typed over it at the heading's. */
.plan__daytitle::placeholder {
  font-weight: var(--font-weight-regular);
}
.plan__replaced {
  color: var(--foreground-secondary);
}
/* a text button in a row's sub-line, as the trail panel's answers to a file's notice are
   (ListHead .head__gpxno) */
.plan__apart {
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* a text button inside the sentence, as the trail panel's answer to a file's notice is
   (ListHead .head__gpxno) */
.plan__replacedok {
  margin-inline-start: var(--space-1);
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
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
  /* the gap between days is the shared one, atoms/tripday.scss .tripday__days */
}
/* A day's arrival and departure: the <li> is a one-track grid around .plan__dayinner,
   so the TransitionGroup's enter/leave can run the track 0fr↔1fr on the step spring
   (height:auto doesn't animate in Safari) while the day fades. The clip exists only
   while the track moves — the body holds tooltips that an always-on clip would cut.
   The list's gap goes with it (a margin on the step spring, below): a 0fr flex child
   still pays the gap otherwise. */
.plan__day {
  display: grid;
  grid-template-rows: 1fr;
  /* A DAY OFF SCREEN IS NOT RENDERED, as a gear row off screen isn't (atoms/item.scss).
     The days are nine tenths of the panel, 4,100 of its 4,600 elements on a twelve-day
     walk, and every one of them starts below the map: arriving at Trip styled and laid
     them all out inside the press that switched (24ms of a first frame, 96ms on a phone
     a quarter as fast), for a screen that shows none of them. A day that has been drawn
     keeps its size, one that hasn't is guessed at a typical day's, and the page's
     height settles as they come into view. */
  content-visibility: auto;
  contain-intrinsic-size: auto calc(900 * var(--px));
  /* Paint containment comes with it and clips at this box's padding edge, so the box
     reaches past what a day hangs outside it and pads the same amount back, the gear
     row's answer for its grip (atoms/item.scss), and the layout does not move. Measured:
     a row's kind button stands 6px into the left gutter (12px on a phone) and its focus
     ring 10px (16px), a ring on the right 4px, one at the top 1px. The page's gutter is
     --space-4, so the reach stops at the screen's edge on a phone. Lifting containment
     for a focused control instead, as the gear rows do, is not free here: a day's
     contents are placed on the pixel grid from the day's own corner while it is
     contained, so every lift and return moved some of its rows by a device pixel, on
     each Tab. */
  --day-bleed: var(--space-4);
  --day-bleed-block: var(--space-1);
  padding: var(--day-bleed-block) var(--day-bleed);
  margin: calc(-1 * var(--day-bleed-block)) calc(-1 * var(--day-bleed));
}
/* …and where no reach is enough, a day gives the clip up. One holding a menu (the kinds,
   a place's suggestions, all .popover) keeps the rest of its containment: that, not the
   clip, is what places a day's contents on the pixel grid from the day's own corner, and
   dropping it moved some of the day's rows by a device pixel as the suggestions opened
   under a place being typed, and back as they closed. Contained, a day is a stacking
   context, as each day after it is, so it steps above them for as long as the menu is
   there, and stays under the top bar. (Not a day whose row is being dragged: the next
   rule's.) */
.plan__day:has(.popover):not(:has(.is-dragging)) {
  content-visibility: visible;
  contain: layout style;
  position: relative;
  z-index: 1;
}
/* A day holding the row a drag has lifted drops all of it, as a gear row does: the row
   travels to other days over everything on the page, the top bar included, which a day
   that is a stacking context can't let it do. So does a day folding in or out, which
   runs its track from a height a skipped day doesn't have. */
.plan__day:has(.is-dragging),
.plan__day.dayin-enter-active,
.plan__day.dayin-leave-active {
  content-visibility: visible;
  contain: none;
}
.dayin-enter-active,
.dayin-leave-active {
  transition:
    grid-template-rows var(--spring-step-dur) var(--spring-step),
    margin-top var(--spring-step-dur) var(--spring-step),
    margin-bottom var(--spring-step-dur) var(--spring-step),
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
/* (the gap, and the day's own reach above it: its padding stays while the track folds) */
.dayin-enter-from:not(:first-child),
.dayin-leave-to:not(:first-child) {
  margin-top: calc(-1 * var(--folder-gap, var(--space-6)) - var(--day-bleed-block));
}
/* The first day has no gap above it to give up, but the one under it it still pays: that
   gap is the next day's, and the next day isn't first until this one is gone. So a day
   chip that narrowed the list to any day but the first ended with that day jumping the
   gap's 48px up as the folded days left the flow, and coming back began with it jumping
   down. The first day gives up the gap under it instead. */
.dayin-enter-from:first-child,
.dayin-leave-to:first-child {
  margin-bottom: calc(-1 * var(--folder-gap, var(--space-6)) - var(--day-bleed-block));
}
/* (a day is a folder-shaped thing, and its header IS the folder's: the atom's grid,
   title and chevron, in its plain form, .folder__head--plain, since a day has no item
   columns to line up with, only its title and its remove) */
/* the day's bin rests unseen under a pointer that can hover, as a folder heading's does
   (FolderSection) and the rows' below it (WaypointRow); touch keeps it */
@media (hover: hover) and (pointer: fine) {
  .plan__daydel {
    opacity: 0;
    transition: opacity var(--spring-fade-dur) var(--spring-fade);
  }
  .folder__head:hover .plan__daydel,
  .folder__head:focus-within .plan__daydel {
    opacity: 1;
  }
}
/* A DAY IS FOUR GROUPS, the heading (title and date), the note, the figures and the
   list, and the steps between them, the date's line, the note's type, the figures' cells
   and the hike's two lines are the share page's too, so they live in one place:
   atoms/tripday.scss. What stays here is about editing a day. The heading over the
   ground no day claims wears the folder name's type in a day title's box there too
   (.tripday__heading). */
/* The day's note: the item note's caption voice, at day scale — the lightest foreground,
   italic, no box and no handle, one line until the text wraps. That is the shared caption
   field (atoms/item.scss, one rule with ItemRow's .item__note); its box in this column and
   its size are set here: --text-lead, a step over body and under the heading (see the
   token). Over 16px, so a phone still never zooms on focus; the snug leading because an
   18px line at the body's 1.5 opens wide gaps between a note's lines. */
/* the day's note, and a phone after it for each number it holds (NoteCalls), in the
   note's own line so the phone stands on its first line */
.plan__daynoteline {
  display: flex;
  align-items: flex-start;
}
.plan__daynote {
  display: block;
  font-size: var(--text-lead);
  line-height: var(--leading-snug);
}
/* a note that holds a number hugs its words and leaves a phone's room beside it, so the
   phone sits where one line ends and on the last line of a note that wraps */
.plan__daynoteline {
  /* the day's delete button's width, so the phone stands under it */
  --notecall-w: var(--icon-btn);
}
@media (pointer: coarse) {
  .plan__daynoteline {
    --notecall-w: var(--touch-target);
  }
}
.plan__daynoteline:has(> .notecalls) > .plan__daynote {
  max-width: calc(100% - var(--notecall-w));
}
@supports (field-sizing: content) {
  .plan__daynoteline:has(> .notecalls) > .plan__daynote {
    width: auto;
    min-width: 2ch;
  }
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
/* The same wrapping line at every width: the light, the burn and the forecast, the
   forecast on the burn's line wherever there is room for it (Ryan, 2026-12-06: "back into
   the row columns with kcal"). The line, its cells, a pair in one cell and how a cell
   breaks on a phone are the share page's too: atoms/tripday.scss. */
/* a unit never breaks from its figure, or in two, at any width */
.plan__cell .t-muted {
  white-space: nowrap;
}
/* The fold (.reveal) clips a day's body so it can slide, and it only needs to while it
   slides. At rest the body is its full height, so nothing it holds is cut, except what is
   MEANT to hang outside it: the night's kind menu, which opened behind its own clip. */
.reveal:not(.reveal-enter-active, .reveal-leave-active) > .plan__body {
  overflow: visible;
}
/* the neighbour's readings, holding the columns open (dayEndRows) and never seen; on a
   phone the readings take their own line under fixed tracks, so there is nothing to hold */
.plan__ghost {
  visibility: hidden;
}
@media (max-width: $bp-stack) {
  .plan__ghost {
    display: none;
  }
}
/* "No walking": the day's figures said in words, in a figure's ink, its footsteps where
   the distance cell's stand. A press opens that cell, so it takes the text caret rather
   than a hand, and lifts to full ink under the pointer like the other quiet controls. */
.plan__nowalk {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  gap: var(--space-1);
  min-height: var(--field-h);
  font-size: var(--text-base);
  color: var(--foreground-secondary);
  cursor: text;
}
@media (hover: hover) and (pointer: fine) {
  .plan__nowalk:hover {
    color: var(--foreground-primary);
  }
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
/* The light, when the walk runs past it: the figure and its sun step FORWARD to full
   foreground, from the row's figure ink. Not --danger: that token is spent on destruction
   alone (tokens.scss), and the chrome is monochrome by rule, so a caution here is the
   same move every emphasis on this site makes, a darker foreground. On a row of stepped-back
   figures one at full strength is the thing the eye lands on, and the (?) beside it
   says why. */
.plan__cell--light.is-short,
.plan__cell--light.is-short .tripday__gl {
  color: var(--foreground-primary);
}
/* Units and other trailing small text take --foreground-tertiary, the lesser foreground.
 *
 * NOT `.t-muted`, which is --foreground-secondary and therefore DARKER — beside a derived
 * figure (also --foreground-tertiary) it made the unit louder than the number it
 * qualifies, which is backwards. One token for every unit on the panel, so "ft" reads the
 * same weight wherever it appears. */
.plan__cell .t-muted {
  color: var(--foreground-tertiary);
}
/* :deep, because the chips' spans are FigureChip's — rendered by a child, they carry
   its scope and not this panel's, so a plain scoped selector matches nothing */
.plan__chips :deep(.t-muted) {
  color: var(--foreground-tertiary);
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
/* A day's list, sitting under its figures the way a folder's items sit under its name, and
   taking the folder's add row verbatim (.folder__addbtn is the shared atom), because "Add a
   place" here and "Add an item" there are the same affordance in the same place doing the
   same job. The rule line comes with it: the rows read as the day's contents rather than as
   a second block stuck to the bottom of it. */
.plan__wps {
  /* its step from the figures is the shared one (atoms/tripday.scss .tripday__list).
     NO gap and no padding of its own: the rows carry their own rhythm below, exactly as a
     folder's items do. A gap here would sit on top of that and make every rule line float
     between two bands of space instead of dividing two rows. */
  display: flex;
  flex-direction: column;
}
/* THE GEAR LIST'S RHYTHM: the list wears .folder__items itself (atoms/folder.scss), the
   --space-2 above and below each row and the hairline between siblings, and the add row is
   the next row in it, as .folder__add is under a folder's items. */
.plan__wpadd {
  padding-block: var(--space-2);
  border-top: 1px solid var(--border-primary);
}
/* …and when the list is empty, the add row IS the first row, so it drops its rule, the same
   exception .folder__add--first makes for an empty folder */
.plan__wplist:empty + .plan__wpadd {
  border-top: 0;
}
/* On a phone a place's sub-line sits right under its name, as a gear row's does. */
@media (max-width: $bp-stack) {
  .plan__entry {
    row-gap: 0;
  }
}
/* THE SUB-LINE, ItemRow's .item__subfields: what it is, then the note after it where it
   fits and under it where it doesn't, a dot between them on a shared line and none when
   the note starts its own. The dot rides a strip on the note's left that a negative
   margin gives back: between the two on a shared line, hanging off this clipped box's
   left edge at the start of one. With nothing in it (a place typed by name, no note) it
   takes no line at all. */
.plan__placesub {
  --sub-sep: calc(2 * var(--space-1) + 0.35em);
  display: flex;
  flex-wrap: wrap;
  /* top, not baseline: the link's first item is its arrow, so its baseline is the glyph's
     foot, and lining that up with a line of text stood the sub-line a pixel taller than
     the note's. Both are one 24px line, so their text meets anyway. */
  align-items: flex-start;
  overflow: hidden;
}
.plan__placesub:empty {
  display: none;
}
.plan__placenote {
  flex: 1 1 auto;
}
/* a note that holds a number leaves room beside it for a phone (NoteCalls) as wide as the
   row's delete column, so the phone stays on the note's last line, under the delete */
.plan__placesub {
  --notecall-w: var(--wprow-btn);
}
.plan__placesub:has(> .notecalls) > .plan__subpart + .plan__placenote {
  max-width: calc(100% + var(--sub-sep) - var(--notecall-w));
}
/* the hike's two rows' common names, which aren't typed: the name field's box and line, so
   they sit as a typed name does */
.plan__fixedname {
  display: flex;
  align-items: center;
  /* a click on it opens the row's note (noteFixedRow) */
  cursor: text;
}
/* WHERE A ROW IS, the place search (DayPlaceInput) drawn as the sub-line's text, as a
   row's time is (plan__time): upright, quiet, as wide as what it holds, its arrow out to
   Google Maps after it */
.plan__at {
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
}
.plan__placesub .plan__at :deep(.field) {
  min-height: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--text-input);
  line-height: inherit;
  color: var(--foreground-secondary);
}
@supports (field-sizing: content) {
  .plan__placesub .plan__at :deep(.field) {
    field-sizing: content;
    width: auto;
    min-width: 2ch;
    max-width: 100%;
  }
}
.plan__at :deep(.placein__menu) {
  width: min(24rem, 85vw);
}
/* the suggestions hang below the sub-line, which clips what hangs off it (the dot's strip,
   above): while they're open, nothing is clipped */
.plan__placesub:has(.placein__menu) {
  overflow: visible;
}
/* THE HIKE'S TWO LINES under its row, the figures and then the ground, are the share
   page's too: atoms/tripday.scss (.tripday__hikeline, .tripday__hikepart). */
/* the day's own chart under its lines, shorter than the route's */
.plan__dayprofile {
  margin: 0;
}
/* A FIGURE TYPED INTO A ROW'S CAPTION, a row's time or the hike's distance and climb: a
   figure, upright in the figures' voice, in a field as wide as what it holds (`size` says
   so where field-sizing can't), drawn as the text around it is so the caption keeps one
   line height */
.plan__time {
  min-width: 2ch;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--text-input);
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
@supports (field-sizing: content) {
  .plan__time {
    field-sizing: content;
  }
}
.plan__time::placeholder,
.plan__guess {
  color: var(--foreground-tertiary);
}
.plan__time:focus {
  outline: none;
}
/* the dot between two parts, on whichever follows */
.plan__subpart:has(+ .plan__subpart) {
  margin-right: var(--sub-sep);
}
.plan__subpart + .plan__subpart {
  position: relative;
  flex: 0 1 auto;
  max-width: calc(100% + var(--sub-sep));
  margin-left: calc(-1 * var(--sub-sep));
  padding-left: var(--sub-sep);
}
.plan__subpart + .plan__subpart::before {
  content: "·";
  position: absolute;
  left: 0;
  top: 0;
  width: var(--sub-sep);
  text-align: center;
  color: var(--foreground-tertiary);
}
@supports (field-sizing: content) {
  .plan__subpart + .plan__placenote > textarea.item__note {
    width: auto;
    min-width: 2ch;
    max-width: 100%;
  }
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
  /* a pin's two kind toggles, side by side */
  --wprow-kind: calc(var(--wprow-btn) * 2 + var(--space-half));
  --wprow-cols:
    minmax(0, 1fr)
    var(--wprow-kind)
    auto
    var(--wprow-btn);
  /* Named even here, where the order is just the source order, because a cell asks for its
     area BY NAME in both files — and an area name with nothing to resolve against doesn't
     quietly fall back to auto placement, it invents an implicit track per cell. Naming the
     one-line arrangement too is what keeps the narrow one (below) a change of ARRANGEMENT
     rather than a change of mechanism. */
  --wprow-areas: "name kind dist del";
  /* WIDER THAN THE ROW'S OTHER SPACING, and it comes out of slack the name column has in
     abundance — at this width the name is a 1fr track with hundreds of pixels spare. */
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
/* AS A GEAR ROW IS CUT (Ryan, 2026-12-06: "can we put any of the row information in
   columns, like we do for gear list items"): on a phone the distance is a column on the
   name's line, right-aligned, beside it, so the distances stand in a column down the day
   as weights do down a folder. NO COORDINATE on any row (Ryan, 2026-12-06: "thought we got
   rid of lat/long"): the map says where, and a row's reading is how far along. */
@media (max-width: $bp-stack) {
  .plan__wplist {
    --wprow-cols:
      minmax(0, 1fr)
      auto
      var(--wprow-kind)
      var(--wprow-btn);
    --wprow-areas: "name dist kind del";
    /* back to the tighter gap: the slack that paid for --space-5 above is what the name is
       using now, and at this width the row has none to spare */
    --wprow-gap: var(--space-2);
  }
}
/* NO PIN, ONE BUTTON OF KIND. A day with no pins has only the night's glyph in the kind
   column, and a column cut for two toggles left a button's width of nothing at the row's
   right edge, past the distance, once the distance moved up beside it. */
.plan__wplist:not(:has(.wprow__kind)) {
  --wprow-kind: var(--wprow-btn);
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
    var(--wprow-kind)
    auto;
  --wprow-areas: "name kind dist";
}
.plan__wplist:not(:has(button.wprow__del)) :deep(.wprow__del) {
  display: none;
}
@media (max-width: $bp-stack) {
  .plan__wplist:not(:has(button.wprow__del)) {
    --wprow-cols:
      minmax(0, 1fr)
      auto
      var(--wprow-kind);
    --wprow-areas: "name dist kind";
  }
}
/* A DAY AS A TIMELINE (Ryan, 2026-12-06: "the dotted line connecting showing timeline",
   and "I prefer the icons on the left"): each row's glyph, a place's kind, the walk's
   footsteps, a pin's dot, the night's bed, leads the row and stands on a dotted line that
   runs from the first row to the last. The kind's picker moved here off the right of the
   row, so on a day with no pins the kind column holds nothing and closes (no-kind, below).
   A row's time is under its name, in its sub-line. */
.plan__wplist.plan__wplist--day {
  /* THE GLYPHS SIT ON THE PAGE'S MARGIN (Ryan, 2026-12-06: "push the timeline icons to the
     left page margin"), flush with the day's heading over them, their buttons' boxes
     hanging out past it by the inset, as a flush button's do (.btn--flush-end): the track
     is the box less that inset */
  --rail-w: calc((var(--wprow-btn) + var(--icon)) / 2);
  /* where the line runs, and where a row's name (and the hairline over it) starts */
  --rail-x: calc(var(--icon) / 2);
  --name-x: calc(var(--rail-w) + var(--wprow-gap));
  /* a row's glyph's middle, down from its top: the middle of its first line */
  --rail-mid: calc(var(--space-2) + var(--field-h) / 2);
  --wprow-cols:
    var(--rail-w)
    minmax(0, 1fr)
    var(--wprow-kind)
    auto
    var(--wprow-btn);
  --wprow-areas: "rail name kind dist del";
  /* tighter than the readings' gap: the glyph and the name are one phrase */
  --wprow-gap: var(--space-3);
}
.plan__wplist.plan__wplist--day:not(:has(.wprow__kind)) {
  --wprow-kind: 0px;
}
.plan__wplist.plan__wplist--day:not(:has(button.wprow__del)) {
  --wprow-cols:
    var(--rail-w)
    minmax(0, 1fr)
    var(--wprow-kind)
    auto;
  --wprow-areas: "rail name kind dist";
}
.plan__wplist--day :deep(.wprow__rail) {
  margin-left: calc((var(--icon) - var(--wprow-btn)) / 2);
}
/* THE LINE, a segment a row: from under its glyph to over the next row's, clear of both by
   the same margin, so it joins the glyphs without running through them and needs nothing
   painted behind them to hide it. The last row's glyph ends it. */
.plan__wplist--day > li {
  position: relative;
}
.plan__wplist--day > li:not(:last-child)::before {
  --rail-clear: calc(var(--icon) / 2 + var(--space-1));
  content: "";
  position: absolute;
  left: calc(var(--rail-x) - 1px);
  top: calc(var(--rail-mid) + var(--rail-clear));
  bottom: calc(var(--rail-clear) - var(--rail-mid));
  border-left: 2px dotted var(--border-strong);
  pointer-events: none;
}
/* THE HIKE, from its trailhead's row through the pins it passes to its trail end's: one
   walk, so one unbroken line (Ryan, 2026-12-06: "trail head and trail end as two rows",
   after "one interconnected items"), the wave the share view draws too (tokens.scss
   --wave-mask) */
.plan__wplist--day > li.plan__entry--walk::before,
.plan__wplist--day > li.plan__onhike::before {
  left: calc(var(--rail-x) - var(--wave-w) / 2);
  width: var(--wave-w);
  border-left: 0;
  background: var(--border-strong);
  padding-block: var(--wave-r);
  mask: var(--wave-mask);
}
/* THE HAIRLINES START AT THE NAME, as a folder's do at its items: the glyphs and the line
   down the left are the day's margin, and a rule crossing the line cut it into pieces. */
.plan__wplist--day > * + * {
  border-top: 0;
}
.plan__wplist--day > li + li::after {
  content: "";
  position: absolute;
  top: 0;
  left: var(--name-x);
  right: 0;
  border-top: 1px solid var(--border-primary);
}
/* THE HIKE'S TWO ENDS ARE ONE WALK, so no rule between them (Ryan, 2026-12-06: "no
   hairline over trail end pls"), and its figures sit between them with as much room
   above as below (Ryan, 2026-12-06: "equally padded between trail head and end"): the
   two rows' paddings below, the same again above (.tripday__hikefigs) */
.plan__wplist--day > li.plan__entry--trailend::after {
  content: none;
}
/* "Add a place" stands under the names, its rule with theirs */
.plan__wps--day > .plan__wpadd {
  margin-left: calc((var(--icon-btn) + var(--icon)) / 2 + var(--space-3));
}
@media (pointer: coarse) {
  .plan__wps--day > .plan__wpadd {
    margin-left: calc((var(--touch-target) + var(--icon)) / 2 + var(--space-3));
  }
}
@media (max-width: $bp-stack) {
  .plan__wplist.plan__wplist--day {
    --rail-mid: calc(var(--space-2) + var(--space-half) + var(--leading-snug) * 0.5rem);
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto
      var(--wprow-kind)
      var(--wprow-btn);
    --wprow-areas: "rail name dist kind del";
    --wprow-gap: var(--space-2);
  }
  .plan__wplist.plan__wplist--day:not(:has(.wprow__kind)) {
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto
      var(--wprow-btn);
    --wprow-areas: "rail name dist del";
  }
  .plan__wplist.plan__wplist--day:not(:has(button.wprow__del)) {
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto
      var(--wprow-kind);
    --wprow-areas: "rail name dist kind";
  }
  .plan__wplist.plan__wplist--day:not(:has(.wprow__kind)):not(:has(button.wprow__del)) {
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto;
    --wprow-areas: "rail name dist";
  }
  .plan__wps--day > .plan__wpadd {
    margin-left: calc((var(--icon-btn) + var(--icon)) / 2 + var(--space-2));
  }
}
@media (max-width: $bp-stack) and (pointer: coarse) {
  .plan__wps--day > .plan__wpadd {
    margin-left: calc((var(--touch-target) + var(--icon)) / 2 + var(--space-2));
  }
}
/* A DAY WITH A PLACE HAS A GRIP COLUMN, after the bin, as a gear row's grip ends its row
   (ItemRow). Only where there's a grip: a day of the hike and its pins alone keeps the
   columns it had. After the rules above, which it overrides where both match. */
.plan__wplist.plan__wplist--day:has(.wprow__grip) {
  --wprow-cols:
    var(--rail-w)
    minmax(0, 1fr)
    var(--wprow-kind)
    auto
    var(--wprow-btn)
    var(--wprow-btn);
  --wprow-areas: "rail name kind dist del grip";
}
@media (max-width: $bp-stack) {
  .plan__wplist.plan__wplist--day:has(.wprow__grip) {
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto
      var(--wprow-kind)
      var(--wprow-btn)
      var(--wprow-btn);
    --wprow-areas: "rail name dist kind del grip";
  }
  .plan__wplist.plan__wplist--day:has(.wprow__grip):not(:has(.wprow__kind)) {
    --wprow-cols:
      var(--rail-w)
      minmax(0, 1fr)
      auto
      var(--wprow-btn)
      var(--wprow-btn);
    --wprow-areas: "rail name dist del grip";
  }
}
.wprow__grip {
  grid-area: grip;
}
/* PICKED UP, a gear row's lift (ItemRow's .item-wrap.is-dragging): off the page, following
   the pointer (--drag-dy, written by the drag), its own line and hairline left behind.
   pointer-events:none so the drop's elementFromPoint sees the rows under it. */
.plan__wplist--day > li.is-dragging {
  z-index: var(--z-lifted);
  pointer-events: none;
  transform: translateY(var(--drag-dy, 0)) scale(1.01);
  background: var(--background-secondary);
  border-radius: var(--radius-2);
  box-shadow:
    0 0 0 1px var(--border-strong),
    var(--shadow-pop);
}
.plan__wplist--day > li.is-dragging::before,
.plan__wplist--day > li.is-dragging::after {
  content: none;
}
/* where it will land: a line over the row it goes before, or under the day's last row
   (its trail end's, where the hike is last). An inset shadow, since both of a row's
   pseudo-elements already draw its line down the left and its hairline. */
.plan__wplist--day > li.is-drop-before {
  box-shadow: inset 0 var(--space-half) 0 var(--foreground-primary);
}
.plan__wplist--day > li.is-drop-after {
  box-shadow: inset 0 calc(-1 * var(--space-half)) 0 var(--foreground-primary);
}
/* a folded day takes it last: its heading says so, as a gear row's nest target does */
.plan__day.is-drop-into .folder__title {
  box-shadow: inset 2px 0 0 var(--foreground-primary);
  background: var(--background-secondary);
  border-radius: var(--radius-1);
}
/* a row's sub-line starts at its name, past the time and the line */
.plan__wplist--day .wprow__sub {
  grid-column: name-start / -1;
}
/* The unclaimed stretch is a day-shaped thing without being a day, so it takes the day's
   spacing and its heading size but never its figures — there is nothing to estimate about
   ground nobody has planned. */
.plan__rest {
  margin-top: var(--folder-gap, var(--space-6));
}
/* where the map stands once there's a route, so the way to draw one sits in the same place */
.plan__draw {
  margin: var(--space-4) 0 0;
}
.plan__restname {
  /* a step back from a day's heading: this names the ground left over, not a plan */
  color: var(--foreground-tertiary);
}
</style>
