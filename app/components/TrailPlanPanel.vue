<script setup lang="ts">
import { IconDotGrid2x3, IconExclamationTriangle, IconDrop, IconFire2, IconFootsteps, IconSun, IconSunriseArrowUp, IconSunsetArrowDown, IconTrashCan } from "~/icons/central";
import { clockIcon } from "~/utils/clockIcon";
import { StairsGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import { DAY_FLIGHT, DAY_WALK, LANDS_ON, type DayEntry, type HikeEnd, type ListSnapshot, type NightKind, type PlaceKind, type TripDay, type Waypoint } from "~~/shared/types";
import { FLIGHT_LABEL, flightName, flightNamed, isFlightRow, landingIdOf, landingName, landsApart, landsLater, landsWords, tidyFlightNo, withLandingDay, type Landing } from "~~/shared/flights";
import { reusableTemplate } from "~/utils/reusableTemplate";
import { uid as newId } from "~~/shared/id";
import type { PersonSelection } from "~~/shared/people";
import { estimateHikes, restingKcal } from "~~/shared/tripPlan";
import { MAX_DAYS, MAX_FLIGHT_NO_LEN, MAX_LABEL_LEN, type DayPatch } from "~~/shared/ops";
import { shiftIsoDate } from "~~/shared/calendar";
import { dayLabel, dayTimeline, END_OFF_ROUTE_M, isWalk, moveDayRow, nightIsFlight, nightKindOf, placeByTime, placeNewRow, shownDayCount, tripDayRanges } from "~~/shared/tripDay";
import { parseClockEnd, parseClockSpan } from "~~/shared/clockTime";
import { formatHours, guessedTime, typedEnd, typedLanding, typedTime } from "~~/shared/dayTimes";
import { parseHikeLink, parseTrailLink, trailCount } from "~~/shared/trailLink";
import { locatedPlaces, placeKindOf, placeLeads, placeOf, routePinKind, rowName, rowWhat, TRAIL_END, trailEndIdOf, TRAILHEAD, type PickedPlace } from "~~/shared/places";
import { type DayRowKind, HIKE_END_ICON, newRowOptions, PLACE_KIND_META, PLACE_KIND_OPTIONS } from "~/utils/placeKinds";
import { nameRow, placeRow, tellRow, unplaced } from "~/utils/rowPlace";
import { sameText } from "~~/shared/tidyText";
import { daylightTip, lightIsShort } from "~~/shared/daylight";
import { bySortOrder, formatKcal } from "~~/shared/weights";
import {
  distanceAsTyped,
  distanceFieldValue,
  formatBodyWeight,
  rowDistance,
  heightStepFor,
  heightValue,
  parseDistanceM,
  type DistanceUnit,
} from "~~/shared/trailDistance";
import { gripStep, refocusGrip, typeOneLine, vFit } from "~/composables/dom";
import { useTrailPlanRoute } from "~/composables/useTrailPlanRoute";
import { useRouteSave } from "~/composables/useRouteSave";
import { mainLine, walksOf } from "~~/shared/hikes";
import { editDays } from "~~/shared/routeDaysEdit";
import { routeSegments } from "~~/shared/routeSegments";
import { trailSearchName } from "~/utils/mapOpening";
import { foldRow, revealRows } from "~/utils/rowReveal";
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
 * before this behaved like (shared/tripDay shownDayCount).
 */
const days = computed(() =>
  Array.from({ length: shownDayCount(props.snapshot, stored.value.length) }, (_, i) => stored.value[i] ?? null),
);
// the day picked under the map, for the map, the profile and the days below (DayKey). The
// panel stays mounted behind Gear and Packing (GearEditor's everPlan), so it's let go of
// once the plan is off screen: read from the editor's mode, not a prop, which would
// re-render the hidden panel on every switch.
const { shown: editorShown } = useEditorMode();
const focusDay = useDayFocus(
  () => days.value.length,
  () => editorShown.value === "plan",
);
// a day added or taken off at the front (shared/tripDates) moves the picked one along the
// chips: the pick follows its day
watch(stored, (now, was) => {
  const id = focusDay.value == null ? undefined : was[focusDay.value]?.id;
  if (!id) return;
  const at = now.findIndex((d) => d.id === id);
  if (at !== focusDay.value) focusDay.value = at < 0 ? null : at;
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
  load,
  packMg,
} = useTripLoadModel({
  snapshot: toRef(props, "snapshot"),
  selection: toRef(props, "personFilter"),
  days,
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
  return `What walking and resting burn at ${at}${bodyIsDefault.value ? ", a guess until you set your weight in the ⋯ menu" : ""}. Could be 20% either way.`;
});
/** the trip's burn: each day's walking and resting, and a day with no hike a day at rest */
const tripKcal = computed(() =>
  estimates.value.reduce((s, e) => s + (e?.totalKcal ?? restingKcal(bodyG.value / 1000, 24)), 0),
);
const tripHours = computed(() => estimates.value.reduce((s, e) => s + (e?.hours ?? 0), 0));

// Route allocation has a separate lifecycle from this visual panel: it drives the
// profile, map, waypoint rows and boundary drags, while this component lays all of
// those answers out. Keep that model in one composable rather than between view blocks.
const {
  campHeights,
  campM,
  climbFor,
  dayDates,
  factLines,
  dayHikes,
  dayColors,
  dayDistancesM,
  dayPlaces,
  dayProfiles,
  descentFor,
  distanceOnChart,
  endsWithRow,
  finishesOn,
  foldDays,
  grouped,
  nightAway,
  nightFolded,
  nightKinds,
  onBoundary,
  pinAt,
  perHike,
  profile,
  profileM,
  nightM,
  pinM,
  jumpsM,
  ranges,
  restFromM,
  routeFinishM,
  routePoints,
  snapOnDay,
  traceAt,
  traceM,
  walksNowhere,
  waypoints,
} = useTrailPlanRoute({
  snapshot: toRef(props, "snapshot"),
  days,
  controller: c,
  keyOf: dayKey,
});

// The route reshaped on the expanded map (RouteMap's Edit): the line, the pins and the days
// carried onto it in one change. Not on a trip whose hikes each walk their own trail, whose
// list route isn't drawn.
const { saveRoute, addForDay, replaced: drawnReplaced } = useRouteSave({
  snapshot: toRef(props, "snapshot"),
  ranges,
  stored,
  waypoints,
  controller: c,
});
/** the days that walk each of the route's segments, for the map's edit (shared/routeDays) */
const segmentDays = () => editDays(days.value, routeSegments(mainLine(props.snapshot)), ranges.value);
const hasRoute = computed(() => !!(props.snapshot.routeGeometry || props.snapshot.trailProfile));
/** A map file goes in here on a trip whose hikes link to several trails (ListHead's count has no
 *  panel to hold it), until there's a route: from then on it's the map's edit that replaces it.
 *  Not where each hike walks a route of its own, and the list's isn't drawn. */
const takesFile = computed(() => !perHike.value && trailCount(props.snapshot) > 1 && !hasRoute.value);
const routeFile = useRouteFile();
const routeMap = useTemplateRef<{ draw: (day?: number) => Promise<void>; leave: () => Promise<boolean> }>("routeMap");
const { confirm: askConfirm } = useDialogs();
/** A file given to the map. It takes the place of the whole trip's line, so with one there it asks
 *  first, and an edit of that line is left. */
async function mapFile(file: File) {
  if (hasRoute.value) {
    const ok = await askConfirm({
      title: "Replace the route?",
      message: `The route in “${file.name}” takes the place of the one on the map, for the whole trip.`,
      confirmLabel: "Replace route",
    });
    if (!ok) return;
  }
  if (routeMap.value && !(await routeMap.value.leave())) return;
  await routeFile.open(file);
}
/** the trip's own link, under the title, and nothing but its name from it: the map's pen says how a
 *  route goes in, so no hike's row does as well (hikeLinkOnly) */
const linkOnly = computed(
  () => !perHike.value && trailCount(props.snapshot) < 2 && !!parseTrailLink(props.snapshot.trailUrl) && !hasRoute.value,
);
/** the days a line of the route is walked on */
const drawnDays = computed(() => new Set(segmentDays().of.flat()));
/** whether a hike's own link has no route to go with it: once a day, on its first with a link */
const hikeLinkOnly = (i: number, e: DayEntry) =>
  !perHike.value && !linkOnly.value && !drawnDays.value.has(i) && walksOf(days.value[i]).find((w) => parseHikeLink(w.trailUrl))?.id === e.id;
/** the one hike whose card about that is out by itself: the trip's first without a route, until
 *  it's closed, which closes it for the trip in this browser. Every hike's button still opens it. */
const routeTipKey = computed(() => `gear.routeTip.v1.${props.snapshot.shareCode}`);
const routeTipClosed = ref(recall(routeTipKey.value) === "1");
const routeTipDay = computed(() =>
  routeTipClosed.value ? -1 : days.value.findIndex((d, i) => walksOf(d).some((e) => hikeLinkOnly(i, e))),
);
function closeRouteTip() {
  routeTipClosed.value = true;
  remember(routeTipKey.value, "1");
}
/** the name that empty map looks for (RouteMap's trailName) */
const trailName = computed(() => trailSearchName(props.snapshot));

// "Show my location": where the phone is, and where that puts you in the plan. Kept on
// this device and nowhere else (app/composables/useHere).
const { here, toggle: toggleHere } = useHere({
  snapshot: toRef(props, "snapshot"),
  days,
  routePoints,
  ranges,
  profile,
  profileM,
  jumpsM,
  unit: distanceUnit,
  focusDay,
});

const dayHours = computed(() => estimates.value.map((e) => e?.hours));
/** what each day's hike says of itself: its ground and its longest carry */
const dayFactLines = factLines(dayHours);

// Where a point on the route is, the weather where each day ends, and each day's
// daylight: the share page's Trip view reads the same (app/composables/useRouteReadings).
const { dayDaylight, daySunTimes, dayWeather } = useRouteReadings({
  places: () => dayPlaces.value,
  startDate: () => props.snapshot.startDate,
  dayHeights: () => campM.value,
  unit: () => distanceUnit.value,
});

// ---- the light ----
/** the walk above runs past the day's light, less the margin (shared/daylight) */
const lightShort = (i: number) => lightIsShort(estimates.value[i]?.hours, dayDaylight.value[i]);
const lightTip = (i: number) => daylightTip(dayDaylight.value[i], lightShort(i));

// Naming a day lives in shared/tripDay.ts — a shared list shows the itinerary too, and
// the two views must agree on what a day is called.
const dayOrdinal = (i: number) => dayLabel(i, props.snapshot.startDate);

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
/**
 * A typed length or height in metres, a bare number read in `unit`; "" where the field
 * holds neither. "" and NOT undefined: the patch goes through JSON — on its way to the
 * server, and in dispatch before it applies here — and JSON drops an undefined key, so the
 * clear would happen nowhere. See DayPatch; tests/planGhostDayRow.nuxt.test.ts clears each
 * field and expects the "".
 */
const typedMetres = (e: Event, unit: DistanceUnit) => parseDistanceM(typed(e), unit) ?? "";
/** a set without one of its members, as a new set, so what reads it hears of it */
function without<T>(set: ReadonlySet<T>, member: T): Set<T> {
  const next = new Set(set);
  next.delete(member);
  return next;
}
// A day's night, named. Emptied, a night set apart from the trail end goes back to it.
function commitNightName(d: TripDay | null, i: number, e: Event) {
  const label = typed(e);
  patchDay(d, i, { label }, !label);
  const key = dayKey(d, i);
  if (!label && nightApart.value.has(key)) nightApart.value = without(nightApart.value, key);
}
/**
 * The blank row's place taken by the two ends of the hike or flight it turned out to be, once
 * `list` has put that in the day and said its id: they grow from its height, and `focus` is the
 * field of theirs that's next.
 */
function becomes(i: number, d: Draft, list: (typed: DayEntry) => string | undefined, focus: string) {
  const dayEl = () => document.querySelector<HTMLElement>(`[data-plan-day="${i}"]`);
  const figures = () => dayEl()?.querySelector<HTMLElement>(".plan__data");
  const [from, apart, hadFigures] = [draftRow()?.offsetHeight, listsNothing(dayEl()), !!figures()];
  // taken before its field is left, or leaving would add it as a place
  draft.value = null;
  leaveField();
  dropFold();
  const id = list(d.entry);
  void nextTick(() => {
    const rows = [...(dayEl()?.querySelectorAll<HTMLElement>(`[data-entry="${id}"], [data-entry-end="${id}"]`) ?? [])];
    if (rows[0]) revealRows(rows, linksUnder(rows[0]), { apart, from, figures: hadFigures ? null : figures() });
    rows[0]?.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  });
}
/**
 * A hike added to a day that has none: stored, so it's there until it's taken off, and its
 * distance ready to type. It starts where the hike the day before ended, until it's told
 * otherwise (setHikeEnd). A hike the day had kept out of sight is that one again, under an id
 * that says it was added (walksNowhere).
 */
function addHike(i: number, entry: DayEntry) {
  const d = days.value[i] ?? null;
  const from = walksOf(days.value[i - 1]).at(-1)?.to;
  const entries = dayTimeline(d?.entries, dayKey(d, i), true).map((e) => (isWalk(e) ? { ...e, id: newId(), ...(from && !e.from ? { from } : {}), ...carried(entry) } : e));
  patchDay(d, i, { entries, ...(d?.rest ? { rest: false } : {}) });
  return entries.find(isWalk)?.id;
}
/** A flight added to a day: both its ends at once, to be filled in, as a hike's are. */
function addFlight(i: number, entry: DayEntry) {
  const id = newId();
  const { label, time, note } = entry;
  addEntry(i, { id, kind: DAY_FLIGHT, ...(time ? { time } : {}), ...(note ? { note } : {}), ...flightNamed(label) });
  return id;
}
/** the flights that land on each day from an earlier one, the rows it opens with, and what a
 *  flight's times and places work out to (useFlights) */
const { landings, flightClock, travels } = useFlights(days, () => props.snapshot.startDate);
/** One end of a hike or a flight as stored, from what its field was given; none from one emptied. */
const endOf = ({ label, lat, lon, city }: HikeEnd): HikeEnd | undefined =>
  label ? { label, ...(lat != null && lon != null ? { lat, lon } : {}), ...(city ? { city } : {}) } : undefined;
/** a change to a flight that can move the day it lands on */
const editFlight = (i: number, id: string, change: (f: DayEntry) => Partial<DayEntry>) => editEntry(i, id, (x) => withLandingDay({ ...x, ...change(x) }, flightClock(i)));
/** One of a flight's airports, picked or typed, or cleared with its field emptied. */
function setFlightEnd(i: number, id: string, end: "from" | "to", p: PickedPlace) {
  editFlight(i, id, () => ({ [end]: endOf(p) }));
}
/** A flight's name, typed over: what to call it, or its number, which its field then has (flightNamed). */
function nameFlight(i: number, id: string, e: Event) {
  const field = e.target as HTMLTextAreaElement;
  const flight = rowsFor(i, id).find((x) => x.id === id);
  if (!flight) return;
  const named = { ...flight, ...flightNamed(field.value, flight) };
  field.value = nameShown(named);
  editEntry(i, id, () => named);
}
/** a flight's name in its field, which asks for one while there's nothing to call it by */
const nameShown = (f: DayEntry) => (flightName(f) === FLIGHT_LABEL ? "" : flightName(f));
/** When a flight lands, typed. What isn't a time goes back to what was there. */
function landingEntry(i: number, id: string, e: Event) {
  const field = e.target as HTMLInputElement;
  const flight = rowsFor(i, id).find((x) => x.id === id);
  if (!flight) return;
  const read = parseClockSpan(field.value);
  const next = read === null ? flight : withLandingDay({ ...flight, landTime: read ? read.time : undefined }, flightClock(i));
  field.value = typedLanding(next);
  if (next !== flight) editEntry(i, id, () => next);
}
/** The hike off a day, with its figures and its say in the route, whose line stays on the map.
 *  Where the day would still be read as walking some of it, it's marked as not. */
function removeHike(i: number, id: string) {
  const d = days.value[i] ?? null;
  const entries = (d?.entries ?? []).filter((e) => e.id !== id);
  if (entries.some(isWalk)) return setEntries(i, entries);
  const bare = { ...d, entries, distanceM: undefined, pieces: undefined, rest: undefined };
  const left = tripDayRanges(days.value.map((x, k) => (k === i ? bare : x)), routePoints.value, props.snapshot.trailDistanceM)[i];
  // a night named by its trail end goes with it
  const named = d?.label && sameText(d.label, d.entries?.find((e) => e.id === id)?.to?.label ?? "") ? { label: "" } : {};
  patchDay(d, i, { entries, distanceM: "", ascentM: "", descentM: "", pieces: [], rest: !!left && left.toM > left.fromM, ...named });
}
/** a typed zero, with or without its unit: "0", "0.0", "0 mi" */
const isZero = (raw: string) => /^0+(?:[.,]0*)?(?:\s*[a-z]+)?$/i.test(raw);
/**
 * A day's distance, which is also how a day says whether it walks. 0 takes its hike away: a
 * zero distance can't be stored (ops clears it, a zero reads as a claim), so the day's
 * `rest` says it. A distance on a day marked so takes the mark off. Clearing it leaves
 * the mark as it was.
 */
function commitDayDistance(d: TripDay | null, i: number, e: Event) {
  if (isZero(typed(e))) {
    patchDay(d, i, { distanceM: "", rest: true });
    return;
  }
  const distanceM = typedMetres(e, distanceUnit.value);
  patchDay(d, i, { distanceM, ...(d?.rest && distanceM ? { rest: false } : {}) });
}
// A day's climb: a HEIGHT, read in metres or feet, never the km/mi beside it.
function commitDayClimb(d: TripDay | null, i: number, e: Event) {
  patchDay(d, i, { ascentM: typedMetres(e, ascentUnit.value) });
}
// What kind of night a day ends in: a hut or a hotel, or a camp.
function pickNight(d: TripDay | null, i: number, night: NightKind) {
  patchDay(d, i, { night }, night === "camp");
}

/**
 * Each day's last row, where it ends: the night, or on the last day the finish, with how
 * far into the day it is. Null where the day ends nowhere a row says (endsWithRow): the day you
 * leave on, a routed day whose finish an end pin already marks in its own row, or one whose
 * night is its flight (nightIsFlight).
 */
const dayEndRows = computed(() =>
  days.value.map((d, i) => {
    if (nightIsFlight(d)) return null;
    // a night away from the day's places is at no distance along the route, and no finish
    const away = nightAway(i);
    // a day with no hike asks no night of its own: a place added to it says where you sleep
    if (!away && (!endsWithRow(i) || (walksNowhere(i) && !days.value[i]?.label && !days.value[i]?.night))) return null;
    return { finish: !away && finishesOn(i), dist: rowDistance(nightM(i) ?? 0, distanceUnit.value) };
  }),
);

// ---- a day's places off the route (TripDay.entries) ----
// The whole list goes back on every change, as DayPatch takes it.
/**
 * THE PLACE BEING ADDED: a whole row at the end of its day, its location, time and note
 * already there and the add links still under it, as a blank gear row stands over "Add an
 * item" (Ryan, 2026-12-22: "on packing we don't hide content areas and we show the next
 * thing underneath immediately"). It's the screen's alone until Enter or the focus leaving
 * it adds it to the day (addDraft), which is when it goes where its words put it: put there
 * as it was named, the row would leave from under the field being typed in. `picked` is the
 * place its name was picked as, while nothing about it has been changed since (pinOnRoute).
 */
interface Draft {
  day: number;
  entry: DayEntry;
  picked?: PickedPlace;
}
const draft = shallowRef<Draft | null>(null);
/** Leaves the field being typed in, which keeps what it holds: the add buttons take no focus
 *  of their own, so a blank row isn't gone from over one before its click lands. */
const leaveField = () => (document.activeElement as HTMLElement | null)?.blur();
/** the blank row on its way back into the link, while it is */
let folding: Animation[] | null = null;
/** its row is going now, or another opening: what the fold held on the links is let go of,
 *  or it would hold them where it left them */
function dropFold() {
  for (const a of folding ?? []) a.cancel();
  folding = null;
}
const draftRow = () => document.querySelector<HTMLElement>("[data-draft]");
/** a day with nothing listed yet, a blank row aside: its links stand at the page's margin,
 *  not under the names (.plan__wpadd below, which asks the same) */
const listsNothing = (day: Element | null | undefined) => !day?.querySelector(".plan__wplist > li:not([data-draft])");
const linksUnder = (row: Element | null) => row?.closest(".tripday__list")?.querySelector<HTMLElement>(".plan__wpadd");
function openDraft(i: number) {
  leaveField();
  // still there, so it's blank: on this day, it's the row asked for
  if (draft.value?.day === i) return draftRow()?.querySelector<HTMLElement>("input, textarea")?.focus();
  dropFold();
  draft.value = { day: i, entry: { id: newId(), label: "" } };
  void nextTick(() => {
    const row = draftRow();
    if (row) revealRows([row], linksUnder(row), { apart: listsNothing(row.closest(".tripday__list")), linksStay: true });
  });
}
function editDraft(patch: Partial<DayEntry>, picked?: PickedPlace) {
  if (draft.value) draft.value = { ...draft.value, entry: { ...draft.value.entry, ...patch }, picked };
}
/** Its name, typed or picked, as any row's is (nameRow). Picked on a blank row, it's the map's word
 *  for what it is ("Hotel") that goes under it, and so it is when another is picked instead. */
function nameDraft(p: PickedPlace) {
  const d = draft.value;
  if (!d) return;
  const picked = p.lat != null && p.lon != null;
  // one picked over another starts from what the row was before it
  const from = picked && d.picked ? { ...unplaced(d.entry), label: "", kind: undefined } : d.entry;
  draft.value = { ...d, entry: nameRow(from, p) ?? { ...unplaced(d.entry), label: "" }, picked: picked && !from.label ? p : undefined };
  // named as what it is, it's that, as if its icon had been picked
  if (picked) return;
  if (/^flight$/i.test(p.label)) kindDraft(d.day, DAY_FLIGHT);
  else if (/^hike$/i.test(p.label) && takesHike(d.day)) kindDraft(d.day, DAY_WALK);
}
function timeDraft(e: Event) {
  const d = draft.value;
  if (!d) return;
  const entry = readTime(d.day, e.target as HTMLInputElement, d.entry);
  if (entry) draft.value = { ...d, entry, picked: undefined };
}
/** what was typed on the row being added and goes with the hike it turned out to be: its time and
 *  note, and with that a name that says more than "Hike", since a hike's is where it starts */
function carried(e: DayEntry): Partial<DayEntry> {
  const name = e.label.toLowerCase() === "hike" ? "" : e.label;
  const note = [name, e.note].filter(Boolean).join(", ");
  return { ...(e.time ? { time: e.time } : {}), ...(note ? { note } : {}) };
}
/** a day that can be given a hike: it has none, and the trip's hikes don't carry routes of their own */
const takesHike = (i: number) => walksNowhere(i) && !perHike.value;
/** What the row being added is, by its icon: a kind of place, or a hike or a flight, whose own
 *  rows take its place. */
function kindDraft(i: number, kind: DayRowKind) {
  const d = draft.value;
  if (!d) return;
  if (kind === DAY_WALK) becomes(i, d, (typed) => addHike(i, typed), 'input[aria-label^="Distance on day"]');
  else if (kind === DAY_FLIGHT) becomes(i, d, (typed) => addFlight(i, typed), "textarea");
  else editDraft({ kind });
}
const isBlank = (e: DayEntry) => !e.label && !e.time && !e.note;
/** Into the day, unless it's blank. Given a time or a note and no name, it's named by its
 *  kind ("Place"), so what was typed isn't lost. */
function addDraft() {
  const d = draft.value;
  draft.value = null;
  if (!d) return;
  const { entry } = d;
  if (isBlank(entry)) return;
  addEntry(d.day, entry.label ? entry : { ...entry, label: PLACE_KIND_META[placeKindOf(entry)].label }, d.picked);
}
/** Enter: the row is added and the next one opens, as in a gear list; on a blank one, done. */
function onDraftEnter() {
  const d = draft.value;
  if (!d) return;
  addDraft();
  if (d.entry.label) openDraft(d.day);
}
function onDraftFocusOut(e: FocusEvent) {
  const row = e.currentTarget as HTMLElement;
  const d = draft.value;
  if (!d || folding || row.contains(e.relatedTarget as Node | null)) return;
  if (!isBlank(d.entry)) return addDraft();
  // the window left, not the row: a blank one waits to be come back to, as a gear row does
  if (!e.relatedTarget && !document.hasFocus()) return;
  foldDraft(row);
}
/** The row goes unadded, back into the link: left blank, or by its own bin. */
function foldDraft(row: HTMLElement) {
  const runs = foldRow(row, linksUnder(row), listsNothing(row.closest(".tripday__list")));
  if (!runs) {
    draft.value = null;
    return;
  }
  folding = runs;
  Promise.all(runs.map((a) => a.finished)).then(
    () => {
      if (folding !== runs) return; // come back to, or another row opened
      folding = null;
      draft.value = null;
      void nextTick(() => runs.forEach((a) => a.cancel()));
    },
    () => {},
  );
}
function binDraft() {
  const row = draftRow();
  if (row && !folding) foldDraft(row);
}
/** Come back to while it folds: it opens again from where it is. */
function onDraftFocusIn() {
  const runs = folding;
  folding = null;
  for (const a of runs ?? []) a.reverse();
  if (runs) void Promise.all(runs.map((a) => a.finished)).then(() => folding !== runs && runs.forEach((a) => a.cancel()), () => {});
}
/** A press on one of its buttons keeps the focus in its field, where the browser would
 *  otherwise drop it and take the row with it (ItemRow's action buttons say why). */
function onDraftPress(e: MouseEvent) {
  if ((e.target as HTMLElement).closest("button, [role^=menuitem]")) e.preventDefault();
}
function setEntries(i: number, entries: DayEntry[]) {
  patchDay(days.value[i] ?? null, i, { entries });
}
/** Each day's rows in the order they happen, the walk among them (shared/tripDay's
 *  dayTimeline): the list the day shows. The walk is there on any day that has a
 *  hike (walksNowhere). The walk nobody has touched takes its id from the day's row key, not the
 *  day's id, so a blank day made real by its first distance keeps the row, and the field,
 *  that distance was typed into (dayKey says why). */
const timelines = computed(() => days.value.map((d, i) => dayTimeline(d?.entries, dayKey(d, i), !walksNowhere(i))));
/** each day's ends in the rows that say them (useTrailPlanRoute foldDays), a night set apart
 *  from its trail end on this screen among them */
const { folds, guessTimes, hikePins, mapPlaces, trailEndOf, trailEndHeight } = foldDays(timelines, (i) => nightApart.value.has(dayKey(days.value[i] ?? null, i)));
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
function setHikeEnd(i: number, id: string, end: "from" | "to", place: HikeEnd, handed = false) {
  const at = endOf(place);
  const rows = rowsFor(i, id);
  const was = rows.find((x) => x.id === id)?.[end];
  const entries = rows.map((x) => {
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
  // the day's walking stops at its last hike's trail end, and where the night is there
  // (folds' night), it's named with it: the map's night, the share page and anything
  // reading the day's night say the place the row does
  const last = end === "to" && folds.value[i]?.lastWalkId === id;
  const named = at?.label ?? "";
  const night = last && folds.value[i]!.night && named !== (d?.label ?? "") ? { label: named } : {};
  // a day marked as not walking walks once its hike is given an end, as it does given a distance
  const walks = at && d?.rest && !handed ? { rest: false } : {};
  patchDay(d, i, placed?.placed ? { entries, distanceM: Math.round(placed.toM - placed.fromM), ...night, ...walks } : { entries, ...night, ...walks });
  // The next day starts there, until it's told otherwise: the bus or the cable car between
  // them is its trailhead to change. A trailhead that was the last trail end follows it; one
  // typed itself stays.
  if (!last || !at || i + 1 >= days.value.length) return;
  const next = timelines.value[i + 1]?.find(isWalk);
  if (next && (!next.from || (!!was?.label.trim() && sameText(next.from.label, was.label)))) setHikeEnd(i + 1, next.id, "from", at, true);
}
/**
 * A new place joins the day where its time puts it, or with none where its
 * words do (shared/tripDay placeNewRow): breakfast above the hike, the hotel after it, a bus
 * with no word for when after the rest. It's placed among the rows as they read, the walk among them; a
 * walk nobody has put anywhere stays unstored, and stands where the rows then put it
 * (defaultWalkIndex), which reads the same words. A walk kept out of sight on a day that
 * walks nowhere stays in the list.
 */
function addEntry(i: number, entry: DayEntry, picked?: PickedPlace) {
  if (picked && pinOnRoute(i, picked)) return;
  const next = placeNewRow(editRows(i), entry, estimates.value[i]?.hours, hikePins(i));
  setEntries(i, days.value[i]?.entries?.some(isWalk) ? next : next.filter((e) => !isWalk(e)));
}
/**
 * A SIGHT OR WATER THE HIKE PASSES, ON THE ROUTE (2026-12-20 walkthrough: a lighthouse three
 * miles into the day was listed after the trail end, at "~11:30 AM", as if visited after
 * arriving). One picked from the search (routePinKind) within END_OFF_ROUTE_M of the day's
 * own stretch is a pin at its distance, named as the map names it. True where it was.
 */
function pinOnRoute(i: number, p: PickedPlace): boolean {
  const kind = routePinKind(p.category);
  const hit = kind && p.lat != null && p.lon != null ? snapOnDay(i, { lat: p.lat, lon: p.lon }) : null;
  if (!kind || !hit || hit.offM > END_OFF_ROUTE_M) return false;
  c.addWaypoint(hit.alongM, kind, p.label);
  return true;
}
/** the days whose night was set apart from the trail end on this screen ("Sleep somewhere
 *  else"), by row key, until its name is emptied again: only the screen's, never stored */
const nightApart = ref(new Set<string>());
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
const nightFieldId = useId();
/** each untimed row's guessed time, in its empty field (useTrailPlanRoute guessTimes) */
const dayGuesses = guessTimes(dayHours);
/** how far a day with no distance typed walks on a route in separate pieces: the piece it's on
 *  (shared/tripDay), said in the field a distance can still be typed into; "" on any other */
const pieceDistance = (i: number) => (ranges.value[i]?.piece ? distanceValue(dayDistancesM.value[i]) : "");
/** a row's guessed time as it reads, "~7:30 AM", or "" where it has one or there's none */
const guessText = (i: number, id: string) => {
  const t = guessedTime(dayGuesses.value[i], id);
  return t && `~${t}`;
};
/**
 * The hike's end time, typed. A hike with no start of its own takes the one its trailhead
 * shows, since an end is kept only after a start. What isn't a time after it goes back to
 * what was there.
 */
function endTimeEntry(i: number, id: string, e: Event) {
  const field = e.target as HTMLInputElement;
  const walk = rowsFor(i, id).find((x) => x.id === id);
  if (!walk) return;
  const start = walk.time ?? dayGuesses.value[i]?.get(id)?.time ?? "08:00";
  const end = parseClockEnd(field.value, start);
  if (end === null) {
    field.value = typedEnd(walk);
    return;
  }
  const { until: _until, ...rest } = walk;
  const next: DayEntry = end ? { ...rest, time: start, until: end } : rest;
  field.value = typedEnd(next);
  editEntry(i, id, () => next);
}
/**
 * A row's time, typed: a time or a span, and the row goes where it puts it among the
 * day's other timed rows (placeByTime). Cleared, the row keeps its place. What isn't a
 * time goes back to what was there rather than storing a guess.
 */
function timeEntry(i: number, id: string, e: Event) {
  const rows = rowsFor(i, id);
  const row = rows.find((x) => x.id === id);
  const next = row && readTime(i, e.target as HTMLInputElement, row);
  if (next) setEntries(i, placeByTime(rows.map((x) => (x.id === id ? next : x)), id));
}
/** A row with the time typed in its field, which then reads as it's kept; null where what was
 *  typed isn't a time. */
function readTime(i: number, field: HTMLInputElement, row: DayEntry): DayEntry | null {
  const read = parseClockSpan(field.value);
  if (read === null) {
    field.value = typedTime(row);
    return null;
  }
  const { time: _time, until: _until, ...rest } = row;
  // a hike's end stands while its start moves, unless the start passes it
  const end = read && isWalk(row) && row.until && row.until > read.time ? { until: row.until } : {};
  // a flight typed as a span, "1:05 to 4:20 PM", is when it leaves and when it lands
  const next: DayEntry = !read
    ? rest
    : isFlightRow(row)
      ? withLandingDay({ ...rest, time: read.time, ...(read.until ? { landTime: read.until } : {}) }, flightClock(i))
      : { ...rest, ...end, ...read };
  field.value = typedTime(next);
  return next;
}
/**
 * Where each day's place search leans: where the day ends, or on a day with no ground,
 * where the nearest day that has some ends (the inn for a rest day is in the town the
 * walk stopped in). Null on a list with no route, which searches everywhere.
 */
const placeBias = computed(() => {
  const ends = dayPlaces.value;
  // with no route, where the day's own places are: its trail end, its hotel, its trailhead
  // (Ryan, 2026-12-06: "stress test this UX"; "Breakfast" found a creek in Australia)
  const places = locatedPlaces(days.value);
  const own = days.value.map((_, i) => places.findLast((p) => p.day === i + 1) ?? null);
  const near = (k: number) => ends[k]?.end ?? own[k] ?? null;
  return days.value.map((_, i) => {
    for (let k = 0; k < days.value.length; k++) {
      const at = near(i - k) ?? near(i + k);
      if (at) return { lat: at.lat, lon: at.lon };
    }
    return null;
  });
});
/** Row `id` of day `i` as `edit` leaves it, among the rows it's edited in. */
function editEntry(i: number, id: string, edit: (x: DayEntry) => DayEntry) {
  setEntries(i, rowsFor(i, id).map((x) => (x.id === id ? edit(x) : x)));
}
/** what a place's row asks under it, while nothing says what it is */
const WHAT_PROMPT = "What it is";
/** …and what one called by anything else asks, while nothing says where */
const WHERE_PROMPT = "Location";
/** The line under a row's name, typed. What's typed can change which of its two names leads, and
 *  the field with it: the cursor goes to the name, or the row would close as if it had been left. */
function underEntry(i: number, id: string, change: (e: DayEntry) => DayEntry) {
  keepCursor(() => editEntry(i, id, change));
}
function underDraft(change: (e: DayEntry) => DayEntry) {
  keepCursor(() => {
    if (draft.value) draft.value = { ...draft.value, entry: change(draft.value.entry), picked: undefined };
  });
}
function keepCursor(edit: () => void) {
  const field = document.activeElement;
  const row = field?.closest("li");
  edit();
  void nextTick(() => {
    if (row && field && !field.isConnected) row.querySelector<HTMLElement>(".wprow__name textarea")?.focus({ preventScroll: true });
  });
}
/** A row's name, typed or picked (nameRow). Emptied of the last of it, the row goes, as a blank one
 *  is never kept. */
function nameEntry(i: number, id: string, p: PickedPlace) {
  const row = rowsFor(i, id).find((x) => x.id === id);
  const named = row && nameRow(row, p);
  if (named) editEntry(i, id, () => named);
  else removeEntry(i, id);
}
function removeEntry(i: number, id: string) {
  setEntries(i, rowsFor(i, id).filter((x) => x.id !== id));
}

// ---- a day's places, moved by hand ----
// A grip on each place, dragged or stepped with the arrow keys, as a gear row's is (Ryan,
// 2026-12-07: "in trip view I think I should be able to reorder items easily. same way as
// gear packing view"). The hike, its trail end and the night are the day's own, so they
// have no grip; a place goes above or below the hike instead. A place
// can be dragged to another day, as gear goes to another folder; the keys keep to its day,
// as a gear row's do to its folder. A time stays on the row it's on: it says when, and the
// drag only where (shared/tripDay moveDayRow).

/**
 * A day's rows as a move edits them: as they read, the walk where it stands, so a day
 * reordered round a walk nobody had put anywhere keeps it there; or on a day that walks
 * nowhere, what's stored, a hidden walk kept for the day it walks again.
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

// the grip's drag, and where it would land (useDayRowDrag)
const { liftedRowId, startRowDrag, dropsBefore, dropsLast } = useDayRowDrag(moveRow);
/** whether a row's other end is listed under it: the hike's trail end, a flight's landing */
const endsBelow = (e: DayEntry, i: number) => isWalk(e) || (isFlightRow(e) && landsUnder(e, i));
/** a landing's row while it's edited, by where it stands */
const landingKey = (f: DayEntry, from: number, day: number) => (from === day ? landingIdOf(f.id) : `${landingIdOf(f.id)}.${day}`);
/** whether a flight's landing is under it: it's down the same day, or its row there is still being
 *  filled in, which would otherwise leave for its day from under the field */
const landsUnder = (f: DayEntry, i: number) => !landsApart(f, i, days.value.length) || notingPlace.value === landingIdOf(f.id);
const [DefineLanding, LandingRow] = reusableTemplate<Landing & { day: number }>();
const [DefineLandingDay, LandingDay] = reusableTemplate<Landing>();
const LANDING_DAYS = LANDS_ON.map((label, k) => ({ key: String(k), label }));
const lastRowId = (i: number) => timelines.value[i]?.at(-1)?.id;
/** A place's kind, as picked: stored even when it's what the name already said, so a
 *  rename can't change it. */
function kindEntry(i: number, id: string, kind: PlaceKind) {
  editEntry(i, id, (x) => ({ ...x, kind }));
}
/** A place's note, "" to clear it; on the walk, the trailhead's, or the trail end's
 *  (`endNote`, its row of its own) */
function noteEntry(i: number, id: string, e: Event, key: "note" | "endNote" = "note") {
  const note = typed(e) || undefined;
  editEntry(i, id, (x) => ({ ...x, [key]: note }));
}
/** The hike's trail link (HikeTrail), {} to take it off. */
function linkEntry(i: number, id: string, link: Pick<DayEntry, "trailUrl" | "trailLabel">) {
  editEntry(i, id, (x) => ({ ...x, trailUrl: link.trailUrl, trailLabel: link.trailLabel }));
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

// A height, typed or read, grouped ("3,930") like every other number on the panel, feet
// to the nearest 10 (heightValue at heightStepFor). The climb's field showed it bare so
// it would parse back, beside a grouped drop, and the pair read as two kinds of number
// (Ryan, 2026-12-06: "why do some get comma but not the other"). The parser reads a
// comma before three digits as a thousands mark (shared/typedNumber), so "3,930" goes
// back in as it came out, as a gear row's grouped weight does.
const ascentReadout = (m: number | undefined) =>
  m == null ? "" : heightValue(m, distanceUnit.value, heightStepFor(distanceUnit.value));
// A distance padded to at least one decimal so the column holds its width
// (distanceFieldValue's `pad`, which says why).
const distanceValue = (m: number | undefined) => distanceFieldValue(m, distanceUnit.value, { pad: true });
</script>

<template>
  <!-- the day a flight lands, picked: with its landing under it, or beside its travel time -->
  <DefineLandingDay v-slot="{ flight, from }">
    <OptionMenu
      :options="LANDING_DAYS"
      :current="String(landsLater(flight))"
      :label="`Day the flight on day ${from + 1} lands`"
      :trigger-label="`Lands ${LANDS_ON[landsLater(flight)]!.toLowerCase()}, change the day`"
      @pick="(k) => editEntry(from, flight.id, (x) => ({ ...x, landsOn: Number(k) }))"
    >
      <template #trigger="{ active }"><span :class="landsLater(flight) ? 'tripday__fig' : 'foreground-quiet'">{{ landsUnder(flight, from) ? active?.label : landsWords(flight, from) }}</span></template>
    </OptionMenu>
  </DefineLandingDay>
  <!-- A FLIGHT'S LANDING: its other end, under it as the hike's trail end is, or at the top of
       the day you arrive where that's a later one, saying which flight it is. It's the flight's,
       so the flight's bin takes it. -->
  <DefineLanding v-slot="{ flight, from, day }">
    <li
      class="wprow plan__entry"
      :class="{ tripday__trailend: from === day, 'is-drop-after': from === day && flight.id === lastRowId(day) && dropsLast(day) }"
      :data-entry-end="from === day ? flight.id : undefined"
      @focusin="onPlaceFocusIn(landingKey(flight, from, day), $event)"
      @focusout="onPlaceFocusOut(landingKey(flight, from, day), $event)"
    >
      <span class="wprow__rail" role="img" aria-label="The landing">
        <SvgIcon :icon="PLACE_KIND_META.arrival.icon" aria-hidden="true" />
      </span>
      <span class="wprow__name plan__called tripday__parts"><span class="tripday__part" :class="{ plan__unsaid: !flight.to?.label }">{{ landingName(flight) }}</span><span v-if="from !== day && flight.flightNo" class="tripday__part tripday__fig">{{ flight.flightNo }}</span></span>
      <div class="wprow__sub plan__placesub tripday__parts">
        <span class="tripday__part plan__at">
          <RowPlaceField air :day="day + 1" :near="null" :place="flight.to" :prompt="WHERE_PROMPT" :label="`Where the flight on day ${from + 1} lands`" @add="(p) => setFlightEnd(from, flight.id, 'to', p)" />
        </span>
        <span v-if="flight.landTime || notingPlace === landingKey(flight, from, day)" class="tripday__part">
          <RowTimeField :value="typedLanding(flight)" :aria-label="`Time the flight on day ${from + 1} lands`" @change="landingEntry(from, flight.id, $event)" />
        </span>
        <!-- the same day goes without saying, and is there to change while the landing is edited -->
        <span v-if="from === day && (landsLater(flight) || (flight.landTime && notingPlace === landingKey(flight, from, day)))" class="tripday__part"><LandingDay :flight="flight" :from="from" /></span>
        <Transition name="reveal">
          <div v-if="flight.endNote || notingPlace === landingKey(flight, from, day)" class="reveal tripday__part wprow__note">
            <NoteField :value="flight.endNote" voice="item__note" :label="`Note for the landing on day ${day + 1}`" @change="noteEntry(from, flight.id, $event, 'endNote')" />
          </div>
        </Transition>
      </div>
    </li>
  </DefineLanding>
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
    <TripFigures :list="snapshot" :days="days" :load="load" :hours="tripHours" :burn-kcal="roundKcal(tripKcal)" pickable />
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
      :total-distance-m="profileM"
      :jumps-m="jumpsM"
      :ascent-m="snapshot.trailAscentM"
      :descent-m="snapshot.trailDescentM"
      :focus-day="focusDay"
      :here-m="here.fix?.kind === 'on' ? here.fix.alongM : null"
      @trace="traceM = $event"
    />
    <!-- Where that shape actually is. Directly under the profile, which fades around
         the day picked here, so the two marks read as one answer rather than two charts.

         With no route yet it is here too, on the trip's places or asking where it's going, and
         the line is drawn on it (Ryan, 2026-12-21: "what if we have a map initially without the
         'Draw the route on the map' bit"). `Lazy`, and this tab only mounted once it's opened, is
         the cost control: a list nobody plans on never downloads MapLibre (~380 KB brotli with
         its worker, utils/mapKit.ts). -->
    <!-- a file goes in at the trail's own panel in the header, or here on a trip of several,
         whose header has none; with a route in, it's replaced from the map (mapFile) -->
    <div v-if="takesFile" class="plan__file">
      <RouteFileField :state="routeFile" :has-route="false" :unit="distanceUnit" />
    </div>
    <LazyRouteMap
      ref="routeMap"
      :geometry="snapshot.routeGeometry ?? ''"
      :trail-name="trailName"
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
      :segment-days="segmentDays"
      :file="perHike ? undefined : routeFile"
      @file="mapFile"
      @locate="toggleHere"
      @place="(alongM) => c.addWaypoint(alongM)"
      @move="(m) => c.updateWaypoint(m.id, { alongM: m.alongM })"
      @boundary="onBoundary"
      @rename="(m) => c.updateWaypoint(m.id, { label: m.label })"
      @remove="(id) => c.removeWaypoint(id)"
    >
      <!-- what became of a file, on the map it went into (Ryan, 2026-12-22, of it over the map:
           "this seems oddly out of place too") -->
      <template v-if="routeFile.said && !takesFile" #filenote>
        <RouteFileField :state="routeFile" notices card :has-route="false" :unit="distanceUnit" />
      </template>
    </LazyRouteMap>
    <!-- A first route drawn on a list that had a typed distance: its length is the list's
         now, and that is said, as an imported file's is in the trail panel (useRouteSave). -->
    <p v-if="drawnReplaced" class="plan__replaced" role="status">
      Distance changed from {{ distanceAsTyped(drawnReplaced.wasM, distanceUnit) }} to the route’s
      {{ distanceAsTyped(drawnReplaced.nowM, distanceUnit) }}.
      <button type="button" class="plan__replacedok foreground-quiet" @click="drawnReplaced = null">OK</button>
    </p>
    <!-- THE DAY COLOURS, keyed — the same treatment the folder colours get under the weight
         bar in Gear, because it is the same problem: a mark carries colour, and colour that
         has to be learned from the mark itself is decoration. The map draws a coloured leg,
         and until now nothing said which day was which except hovering one. -->
    <DayKey
      v-if="snapshot.routeGeometry && days.length"
      :days="days"
      :colors="dayColors"
      :distances-m="dayDistancesM"
      :walks-nowhere="walksNowhere"
      :unit="distanceUnit"
      :format="(m) => `${distanceValue(m)} ${distanceUnit}`"
      :selected="focusDay"
      @pick="focusDay = $event"
    />
    <!-- A day arrives and leaves the way a gear row does: its box unfolds on the step
         spring (one grid track, hence the single inner wrapper) and folds away when
         removed, so "Add a day" and the day's delete move the days under them rather
         than dropping them a row in one frame (measured 2026-10-17). -->
    <!-- A day picked in the chips above narrows the days to it, as the people chips narrow
         the gear (Ryan, 2026-12-07: "Should the date chips also filter out the days in the
         list below?"). Shown and hidden rather than dropped, so a folded day, a half-typed
         place and the fold's own spring all stay theirs: the others fold away on the
         spring a removed day leaves on, and unfold on it coming back. -->
    <TransitionGroup v-if="days.length" name="dayin" tag="ol" class="plan__days tripday__days">
      <li v-for="(d, i) in days" v-show="focusDay == null || focusDay === i" :key="dayKey(d, i)" class="plan__day tripday__day" :data-plan-day="i" :class="{ 'is-drop-into': dropsLast(i) && !!collapsed[d?.id ?? ''] }">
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
        <!-- The chevron only on a day that EXISTS. A fold is remembered against the day's id,
             and a ghost (a day the dates imply that nothing has been typed into) has none:
             its chevron took the press and did nothing. It arrives with the day's first
             figure, note or title. -->
        <FolderHeading noun="day" :collapsed="d ? !!collapsed[d.id] : undefined" :name="dayOrdinal(i)" @toggle="d && toggleDay(d.id)">
          <FolderNameField
            :value="d?.title ?? ''"
            placeholder="Add a title"
            :maxlength="MAX_LABEL_LEN"
            :aria-label="`Title for day ${i + 1}`"
            spellcheck="true"
            @change="commitDayTitle(d, i, $event)"
          />
          <template #actions>
            <button
              type="button"
              class="btn btn--icon btn--ghost foreground-quiet folder__bin"
              :title="`Remove day ${i + 1}`"
              :aria-label="`Remove day ${i + 1}`"
              @click="removeDay(i)"
            >
              <SvgIcon :icon="IconTrashCan" />
            </button>
          </template>
        </FolderHeading>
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
          <NoteField :value="d?.note" voice="plan__daynote" :label="`Note for day ${i + 1}`" @change="commitDayNote(d, i, $event)" />
        </div>
        <!-- THE DAY'S OWN FIGURES, what isn't the hike's: the light there is to walk in, and
             what the whole day burns, walking and resting. How far, how long, the climb and
             the ground are the hike's, and sit under its row in the list (Ryan, 2026-12-06:
             "relevant data there instead of the day top"). -->
        <div v-if="!walksNowhere(i) && (daySunTimes[i] || estimates[i] || dayWeather[i])" class="plan__data tripday__data">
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
                  <span class="tripday__drop">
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

          <!-- What the day's date is usually like where it ends, from past years' weather
               at the camp's height (shared/conditions.ts): the list is packed against it
               months before any forecast exists. Once the day is close enough (a week out in
               the US, nine days elsewhere), the forecast there takes its place
               (shared/forecastDays.ts). Its glyph is the forecast's own look, thunder,
               rain, snow, sun or cloud, and a thermometer where there's no sky to show
               (useRouteReadings), and the line leaves out what the glyph shows. "Usually"
               marks a typical line; a forecast is its bare figures, underlined as the link
               (Ryan, 2026-12-20: "do we need the word "forecast"?"). A typical line's tip
               says the years and the cold night it's read from.
               On a day close enough to have a forecast the line IS the link to the full one,
               on weather.gov inside the US and yr.no elsewhere, for the hour by hour, the
               wind and any warning, underlined as the legal and about pages' links are
               (.prose-link; Ryan, 2026-12-20: "Shouldn't the weather itself just be
               underlined?"), and has no tip: whose forecast it is, the link already says, and
               the usual range beside it wasn't worth a hover (Ryan, 2026-12-20: "I don't know
               if the tooltip is really helpful"). Until the line comes back, that link is the
               word "Forecast".
               Once the day is over, what it had there takes the place of both
               (shared/pastWeather.ts), in the forecast's figures and glyph, plain, with no
               link or tip (Ryan, 2026-12-20: "I'd like to keep that weather listed on a trip
               after the fact"). -->
          <span v-if="dayWeather[i]" class="plan__cell tripday__cell">
            <a
              v-if="dayWeather[i]!.href"
              class="tripday__forecast"
              :href="dayWeather[i]!.href!"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="dayWeather[i]!.label"
            >
              <SvgIcon v-if="dayWeather[i]!.icon" :icon="dayWeather[i]!.icon!" class="tripday__gl" aria-hidden="true" />
              <span class="t-num prose-link">{{ dayWeather[i]!.line }}</span>
            </a>
            <Tooltip v-else-if="dayWeather[i]!.tip" :text="dayWeather[i]!.tip!" preferred-placement="top">
              <button type="button" class="plan__est" :aria-label="dayWeather[i]!.label">
                <SvgIcon :icon="dayWeather[i]!.icon!" class="tripday__gl" aria-hidden="true" />
                <span class="t-num">{{ dayWeather[i]!.line }}</span>
              </button>
            </Tooltip>
            <!-- a day that's over: what it had there, its words in full for a screen reader -->
            <template v-else>
              <SvgIcon :icon="dayWeather[i]!.icon!" class="tripday__gl" aria-hidden="true" />
              <span class="visually-hidden">{{ dayWeather[i]!.label }}</span>
              <span class="t-num" aria-hidden="true">{{ dayWeather[i]!.line }}</span>
            </template>
          </span>
          <!-- A warning in force where the day ends, weather.gov's severe ones inside the US
               (Ryan, 2026-12-20: "can we pull in significant weather events?"): its own
               name, and on the day it ends, when. Stepped forward to full foreground, glyph
               and words, the same move as a walk that runs past the light: the chrome is
               monochrome, and --danger is spent on destruction alone. No tip and no link of
               its own: the forecast link beside it opens a page that leads with it. -->
          <span v-if="dayWeather[i]?.alert" class="plan__cell tripday__cell tripday__alert">
            <SvgIcon :icon="IconExclamationTriangle" class="tripday__gl" aria-hidden="true" />
            <span class="t-num">{{ dayWeather[i]!.alert }}</span>
          </span>
        </div>

        <!-- THE DAY'S LIST, and ONE list, because the hairlines between its rows are what
             make it read as the day's contents rather than as stacked blocks, and a rule
             only runs between siblings. In the order you meet them: the morning's places,
             the walk and the pins along it, the evening's, then the night it ends in.

             Pins are dropped by tapping the route on the map (RouteMap); this list names
             them. What isn't on the route (the dinner booking, the bus, the bakery in town)
             is typed under "Add something", the gear list's own add row: the link becomes the
             field you type into, and what's typed joins this list. -->
        <div class="plan__wps plan__wps--day tripday__list">
          <ol class="plan__wplist tripday__rail folder__items" data-day-rows>
            <!-- THE DAY IN THE ORDER IT HAPPENS (Ryan, 2026-12-06: "hike is after
                 breakfast or hotel", and Macs Adventure's dotted line down the day): its
                 places, and its walk as a row among them, with the pins it passes right
                 under it, each row's glyph on a dotted line down the left. A time is a
                 detail of its row, under its name (Ryan, 2026-12-06: "time should be a
                 detail of the row"), and a row given one goes where it says among the other
                 timed rows (placeByTime); untimed rows keep their place. -->
            <!-- the flights that land today having left on an earlier day, first: nothing else
                 happens until you're down -->
            <template v-for="l in landings[i]" :key="landingIdOf(l.flight.id)"><LandingRow v-if="!landsUnder(l.flight, l.from)" v-bind="l" :day="i" /></template>
            <template v-for="e in timelines[i]" :key="e.id">
            <li
              class="wprow plan__entry"
              :class="{
                'plan__entry--walk': isWalk(e),
                'tripday__onhike': endsBelow(e, i),
                'is-dragging': liftedRowId === e.id,
                'is-drop-before': dropsBefore(i, e.id),
                'is-drop-after': !endsBelow(e, i) && e.id === lastRowId(i) && dropsLast(i),
              }"
              :data-entry="e.id"
              @focusin="onPlaceFocusIn(e.id, $event)"
              @focusout="onPlaceFocusOut(e.id, $event)"
            >
              <!-- the hike's own mark is a boot (Ryan, 2026-12-06: "use the boot for the
                   main hike icon"); the footsteps stay on its distance -->
              <span v-if="isWalk(e)" class="wprow__rail" role="img" aria-label="The hike, from its trailhead">
                <SvgIcon :icon="HIKE_END_ICON.trailhead" aria-hidden="true" />
              </span>
              <span v-else-if="isFlightRow(e)" class="wprow__rail" role="img" aria-label="The flight, from its departure">
                <SvgIcon :icon="PLACE_KIND_META.departure.icon" aria-hidden="true" />
              </span>
              <PlaceKindPicker v-else :kind="placeKindOf(e)" :options="PLACE_KIND_OPTIONS" :label="rowName(e)" @pick="(k) => kindEntry(i, e.id, k)" />
              <!-- THE MORE SPECIFIC NAME LEADS (placeLeads): the hotel, then "Breakfast" first on
                   the line under it, as a gear row reads its product, then its type (Ryan,
                   2026-12-23: "I think we might want to invert it"), and "Meet Sam", then the
                   café. One field finds the place or takes any words, and the line under it is
                   nobody's duty (rowPlace nameRow). The hike's two rows (Ryan, 2026-12-06: "trail head
                   and trail end as two rows") are named by where they are, the boot and the
                   flag saying which end is which (Ryan, 2026-12-21: "should we just use name
                   of those places? imo the icon is clear"): Trailhead and Trail end are what
                   each asks for while it's empty. -->
              <span v-if="isWalk(e)" class="wprow__name plan__at">
                <!-- the hike's start: with its trail end it puts the day on the route
                     (shared/tripDay tripDayRanges), so the map's colour, the profile, the
                     distance and the climb follow -->
                <RowPlaceField :day="i + 1" :near="placeBias[i] ?? null" :place="e.from" :prompt="TRAILHEAD" :label="`Where the hike on day ${i + 1} starts`" @add="(p) => setHikeEnd(i, e.id, 'from', p)" />
              </span>
              <!-- a flight's is where it goes, by the cities of the airports typed under it, until
                   it's called something else, and its number (flightNamed) -->
              <span v-else-if="isFlightRow(e)" class="wprow__name plan__called tripday__parts">
                <span class="tripday__part">
                  <!-- a textarea, as a folder's name is (FolderNameField): an input cut a long one off -->
                  <textarea
                    v-fit
                    class="wprow__time plan__flightname"
                    :value="nameShown(e)"
                    rows="1"
                    :placeholder="FLIGHT_LABEL"
                    :maxlength="MAX_LABEL_LEN"
                    :aria-label="`Name of the flight on day ${i + 1}`"
                    autocomplete="off"
                    @input="typeOneLine"
                    @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
                    @change="nameFlight(i, e.id, $event)"
                  />
                </span>
                <!-- not everybody wants one: asked for while the row is edited, as its note is -->
                <span v-if="e.flightNo || notingPlace === e.id" class="tripday__part"><RowWordField :value="e.flightNo" prompt="Flight number" :tidy="tidyFlightNo" :maxlength="MAX_FLIGHT_NO_LEN" autocapitalize="characters" spellcheck="false" :aria-label="`Flight number on day ${i + 1}`" @change="(no) => editEntry(i, e.id, (x) => ({ ...x, flightNo: no || undefined }))" /></span>
              </span>
              <span v-else class="wprow__name plan__at">
                <RowPlaceField
                  :day="i + 1"
                  :near="placeBias[i] ?? null"
                  :place="placeLeads(e) ? placeOf(e) : { label: e.label }"
                  prompt="Name of place"
                  :label="`Name for a place on day ${i + 1}`"
                  @add="(p) => nameEntry(i, e.id, p)"
                />
              </span>
              <!-- not on a trip whose hikes carry routes of their own, which would go with it -->
              <RowActs
                v-if="!isWalk(e) || !perHike"
                :label="isWalk(e) || isFlightRow(e) ? `Remove the ${isWalk(e) ? 'hike' : 'flight'} from day ${i + 1}` : `Remove ${rowName(e)} from day ${i + 1}`"
                @remove="isWalk(e) ? removeHike(i, e.id) : removeEntry(i, e.id)"
              >
                <!-- dragged, or stepped with the arrow keys (a drag needs a pointer), as a gear
                     row's grip is; the hike has none: places go above or below it -->
                <button
                  v-if="!isWalk(e)"
                  type="button"
                  class="btn btn--icon btn--ghost grip foreground-quiet"
                  title="Drag to reorder"
                  :aria-label="`Reorder ${rowName(e) || 'place'} on day ${i + 1}`"
                  @pointerdown="startRowDrag(i, e.id, $event)"
                  @keydown="onRowGripKey(i, e.id, $event)"
                >
                  <SvgIcon :icon="IconDotGrid2x3" />
                </button>
              </RowActs>
              <!-- THE PLACE'S SUB-LINE, a gear row's (ItemRow's .item__subfields; Ryan,
                   2026-12-06: "be sure to match gear packing list design"): what it is,
                   upright in the gear type's quiet voice, its time, then its note in the
                   aside voice, each after the last where it fits and under it where it
                   doesn't. What it is: under a place, whose name it isn't already. The
                   time: there when it has one, a span with its two ends ("8:00 to 8:20
                   AM"), else a guess at one in its empty field (dayGuesses), and offered
                   while the row is being edited. The walk's figures follow, a block of
                   their own (plan__hikefigs).
                   The note: there when it holds something and offered while the row is
                   being edited, with no control of its own to add one (ItemRow's
                   noteShown), for what a name shouldn't carry: the booking, "no signal
                   there" (Ryan, 2026-12-06: "probably good for details like time"). -->
              <div class="wprow__sub plan__placesub tripday__parts">
                <!-- a flight's name says both its ends, so where it leaves from is said here -->
                <span v-if="isFlightRow(e)" class="tripday__part plan__at">
                  <RowPlaceField air :day="i + 1" :near="placeBias[i] ?? null" :place="e.from" :prompt="WHERE_PROMPT" :label="`Where the flight on day ${i + 1} departs from`" @add="(p) => setFlightEnd(i, e.id, 'from', p)" />
                </span>
                <!-- the other of its two names, for whoever wants one (placeLeads) -->
                <span v-else-if="placeLeads(e) && (rowWhat(e) || notingPlace === e.id)" class="tripday__part">
                  <RowWordField :value="rowWhat(e)" :prompt="WHAT_PROMPT" :maxlength="MAX_LABEL_LEN" :aria-label="`What ${rowName(e)} is, on day ${i + 1}`" @change="(what) => underEntry(i, e.id, (x) => tellRow(x, what))" />
                </span>
                <span v-else-if="!isWalk(e) && !placeLeads(e) && (placeOf(e) || notingPlace === e.id)" class="tripday__part plan__at">
                  <RowPlaceField :day="i + 1" :near="placeBias[i] ?? null" :place="placeOf(e)" :prompt="WHERE_PROMPT" :label="`Where ${rowName(e)} is, on day ${i + 1}`" @add="(p) => underEntry(i, e.id, (x) => placeRow(x, p))" />
                </span>
                <span v-if="e.time || notingPlace === e.id || guessText(i, e.id)" class="tripday__part">
                  <RowTimeField
                    :value="typedTime(e)"
                    :guess="guessText(i, e.id)"
                    :aria-label="isFlightRow(e) ? `Time the flight on day ${i + 1} departs` : `Time for ${rowName(e)} on day ${i + 1}`"
                    @change="timeEntry(i, e.id, $event)"
                  />
                </span>
                <Transition name="reveal">
                  <div v-if="e.note || notingPlace === e.id" class="reveal tripday__part wprow__note">
                    <NoteField :value="e.note" voice="item__note" :label="isWalk(e) ? `Note for the trailhead on day ${i + 1}` : `Note for ${rowName(e)}`" @change="noteEntry(i, e.id, $event)" />
                  </div>
                </Transition>
              </div>
              <div v-if="isFlightRow(e) && (travels.has(e.id) || !landsUnder(e, i))" class="wprow__sub tripday__flightfigs tripday__hikefigsrow">
                <span v-if="travels.has(e.id)" class="tripday__flightfig"><SvgIcon :icon="clockIcon(travels.get(e.id)!.hours)" class="tripday__gl" aria-hidden="true" /><span class="visually-hidden">Travel time </span>{{ travels.get(e.id)!.text }}</span>
                <span v-if="!landsUnder(e, i)" class="tripday__flightfig"><SvgIcon :icon="PLACE_KIND_META.arrival.icon" class="tripday__gl" aria-hidden="true" /><LandingDay :flight="e" :from="i" /></span>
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
              <div v-if="isWalk(e)" class="wprow__sub plan__hikefigs tripday__hikefigs">
                <div class="plan__hikeline tripday__hikeline tripday__hikeline--figs">
                  <!-- the walk's page, first (Ryan, 2026-12-21), its own on a trip
                       of several -->
                  <HikeTrail :day="i + 1" :hike="e" @change="(l) => linkEntry(i, e.id, l)" />
                  <RouteStart
                    v-if="e.trailUrl"
                    :offer="hikeLinkOnly(i, e)"
                    :tip="routeTipDay === i"
                    :day="i + 1"
                    :unit="distanceUnit"
                    :into="(line) => addForDay(line, i, segmentDays().of)"
                    @draw="routeMap?.draw(i)"
                    @dismiss="closeRouteTip"
                  />
                  <!-- together, so they drop under the link as one where they don't fit beside it -->
                  <span class="tripday__hikefigsrow">
                    <!-- not where the day's chart is drawn under it, whose scale ends at the
                         same figure (distanceOnChart); typed, it stays, as the field it's set in -->
                    <span v-if="!distanceOnChart(i)" class="tripday__hikepart plan__hikepart">
                      <SvgIcon :icon="IconFootsteps" class="tripday__gl" aria-hidden="true" />
                      <!-- placed by its ends, the day walks its stretch's length, not a figure
                           to type -->
                      <span v-if="ranges[i]?.placed"><span class="visually-hidden">Distance </span><span class="plan__fig tripday__fig">{{ distanceValue(dayDistancesM[i]) }}</span></span>
                      <input
                        v-else
                        class="wprow__time"
                        inputmode="decimal"
                        :value="distanceValue(d?.distanceM)"
                        :size="Math.max(1, (distanceValue(d?.distanceM) || pieceDistance(i)).length)"
                        :aria-label="`Distance on day ${i + 1}, in ${distanceUnit}`"
                        :placeholder="pieceDistance(i) || '—'"
                        @change="commitDayDistance(d, i, $event)"
                      />
                      <span>{{ distanceUnit }}</span>
                    </span>
                    <!-- no `~` on this one: the RANGE is the hedge -->
                    <span class="tripday__hikepart plan__hikepart">
                      <Tooltip v-if="estimates[i]" text="Includes about 10 minutes of breaks an hour. The slope and your pack’s weight set the pace." preferred-placement="top">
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
                        class="wprow__time"
                        inputmode="decimal"
                        :value="ascentReadout(climbFor(i))"
                        :size="Math.max(1, ascentReadout(climbFor(i)).length)"
                        :aria-label="`Climb on day ${i + 1}, in ${ascentUnit}`"
                        placeholder="—"
                        @change="commitDayClimb(d, i, $event)"
                      />
                      <span>{{ ascentUnit }}</span>
                    </span>
                    <span v-if="descentFor(i) != null" class="tripday__hikepart plan__hikepart plan__descent">
                      <SvgIcon :icon="StairsGlyph" class="tripday__gl tripday__gl--down" aria-hidden="true" />
                      <span><span class="visually-hidden">Descent </span><span class="plan__fig tripday__fig">{{ ascentReadout(descentFor(i)) }}</span> {{ ascentUnit }}</span>
                    </span>
                  </span>
                </div>
                <p v-if="dayDistancesM[i] && dayFactLines[i]?.length" class="plan__facts tripday__hikeline">
                  <span v-for="line in dayFactLines[i]" :key="line.key" class="tripday__hikepart plan__hikepart plan__fact">
                    <SvgIcon :icon="line.icon" class="tripday__gl" :class="{ 'tripday__gl--down': line.down }" aria-hidden="true" />
                    <span><template v-for="(part, pi) in line.parts" :key="pi"><span v-if="part.fig" class="plan__fig tripday__fig">{{ part.t }}</span><template v-else>{{ part.t }}</template></template></span>
                  </span>
                </p>
                <!-- THE DAY'S PROFILE, its stretch of the route's (Ryan, 2026-12-06: "put the
                     trail profile view of the day in the hike field"): the route's chart cut
                     to the day, read from the trailhead, and scrubbing
                     it moves the map's cursor along the same ground -->
                <DayProfile
                  v-if="dayProfiles[i]"
                  :stretch="dayProfiles[i]!"
                  :distance-unit="distanceUnit"
                  @trace="traceM = $event"
                />
              </div>
            </li>
            <LandingRow v-if="isFlightRow(e) && landsUnder(e, i)" :flight="e" :from="i" :day="i" />
            <!-- the pins along the day's stretch of the route, in the order you pass them:
                 they're on the walk, so they follow it -->
            <template v-if="isWalk(e)">
              <template v-if="snapshot.routeGeometry">
                <WaypointRow
                  v-for="w in folds[i]!.pins"
                  :key="w.id"
                  class="plan__onhike tripday__onhike"
                  :waypoint="w"
                  :at-m="pinM(w, i)"
                  :pin-at="pinAt"
                  :guess="guessText(i, w.id)"
                  :distance-unit="distanceUnit"
                />
              </template>
              <!-- the hike's other end, its own row: where the trail ends, and its height
                   there where no night's row says it.
                   Where the day's walking stops, the night it ends in or the route's end
                   (trailEndOf): its kind in the glyph's place, pickable, or the flag,
                   and how far into the day. -->
              <li
                class="wprow plan__entry plan__entry--trailend tripday__trailend"
                :class="{ 'is-drop-after': e.id === lastRowId(i) && dropsLast(i) }"
                :data-entry-end="e.id"
                @focusin="onPlaceFocusIn(trailEndIdOf(e.id), $event)"
                @focusout="onPlaceFocusOut(trailEndIdOf(e.id), $event)"
              >
                <NightKindPicker v-if="trailEndOf(i, e.id)?.night && !trailEndOf(i, e.id)!.finish" :kind="nightKindOf(d)" :day="i + 1" @pick="(k) => pickNight(d, i, k)" />
                <span v-else class="wprow__rail" role="img" :aria-label="trailEndOf(i, e.id)?.finish ? 'The finish' : 'The trail end'">
                  <SvgIcon :icon="HIKE_END_ICON.trailend" aria-hidden="true" />
                </span>
                <span class="wprow__name plan__at">
                  <RowPlaceField :day="i + 1" :near="placeBias[i] ?? null" :place="e.to" :prompt="TRAIL_END" :label="`Where the hike on day ${i + 1} ends`" @add="(p) => setHikeEnd(i, e.id, 'to', p)" />
                </span>
                <div class="wprow__sub plan__placesub tripday__parts">
                  <span v-if="trailEndOf(i, e.id)?.trailEndM != null" class="tripday__part tripday__fig">{{ rowDistance(trailEndOf(i, e.id)!.trailEndM!, distanceUnit) }}</span>
                  <!-- when it's reached, typed, or a guess from the trailhead's time and the
                       walking time in its empty field, as a row's time is -->
                  <span v-if="typedEnd(e) || notingPlace === trailEndIdOf(e.id) || guessText(i, trailEndIdOf(e.id))" class="tripday__part">
                    <RowTimeField
                      :value="typedEnd(e)"
                      :guess="guessText(i, trailEndIdOf(e.id))"
                      :aria-label="`Time the hike on day ${i + 1} ends`"
                      @change="endTimeEntry(i, e.id, $event)"
                    />
                  </span>
                  <span v-if="trailEndHeight(i, e.id)" class="tripday__part"><span class="visually-hidden">Height </span><span class="plan__fig tripday__fig">{{ trailEndHeight(i, e.id) }}</span></span>
                  <!-- the night somewhere other than the trail end: its own row back, to name
                       it. Offered while the row is being edited, as its note is, and pressed
                       without taking focus (ItemRow's action buttons say why): on macOS
                       Safari and Firefox the press blurred the field first, and the button
                       went with the edit before the click landed. -->
                  <span v-if="trailEndOf(i, e.id)?.night && !trailEndOf(i, e.id)!.finish && notingPlace === trailEndIdOf(e.id)" class="tripday__part">
                    <button type="button" class="plan__apart foreground-quiet" @mousedown.prevent @click="setNightApart(i)">Sleep somewhere else</button>
                  </span>
                  <!-- its note, as any row's (Ryan, 2026-12-06: "trailhead and trail end can
                       take notes too"): there when it holds something, offered while the
                       row is being edited -->
                  <Transition name="reveal">
                    <div v-if="e.endNote || notingPlace === trailEndIdOf(e.id)" class="reveal tripday__part wprow__note">
                      <NoteField :value="e.endNote" voice="item__note" :label="`Note for the trail end on day ${i + 1}`" @change="noteEntry(i, e.id, $event, 'endNote')" />
                    </div>
                  </Transition>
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
                 name (the hut is often the first thing known about a trip). Not on a
                 day whose hotel has a row of its own (nightFolded). -->
            <li v-if="dayEndRows[i] && !nightFolded(i) && !folds[i]!.night" class="wprow">
              <input
                :id="`${nightFieldId}-${i}`"
                class="field wprow__name"
                :value="d?.label ?? ''"
                :placeholder="dayEndRows[i]!.finish ? 'Where you end up' : d?.night === 'transit' ? 'Overnight flight or train' : 'Where you sleep'"
                :maxlength="MAX_LABEL_LEN"
                :aria-label="`Name for the ${dayEndRows[i]!.finish ? 'finish' : 'night'} at the end of day ${i + 1}`"
                @change="commitNightName(d, i, $event)"
              />
              <span v-if="dayEndRows[i]!.finish" class="wprow__rail" role="img" aria-label="The finish">
                <SvgIcon :icon="HIKE_END_ICON.trailend" aria-hidden="true" />
              </span>
              <NightKindPicker v-else :kind="nightKindOf(d)" :day="i + 1" @pick="(k) => pickNight(d, i, k)" />
              <div v-if="dayEndRows[i]!.dist || (campHeights[i] && !nightAway(i))" class="wprow__sub tripday__parts">
                <span v-if="dayEndRows[i]!.dist" class="tripday__part tripday__fig">{{ dayEndRows[i]!.dist }}</span>
                <span v-if="campHeights[i] && !nightAway(i)" class="tripday__part"><span class="visually-hidden">Height </span><span class="plan__fig tripday__fig">{{ campHeights[i] }}</span></span>
              </div>
            </li>
            <!-- THE PLACE BEING ADDED (Draft): THE ADD LINK BECOMES THE ROW, its name where
                 the link was, as a folder's does, so it's last, under the night: opened
                 above it, the field you were about to type in jumped up over the row before
                 it (Ryan, 2026-12-06). Its parts are a place row's, all of them shown, and
                 the links slide down under it. -->
            <li
              v-if="draft?.day === i"
              :key="draft.entry.id"
              class="wprow plan__entry"
              data-draft
              @mousedown="onDraftPress"
              @focusin="onDraftFocusIn"
              @focusout="onDraftFocusOut"
            >
              <PlaceKindPicker :kind="placeKindOf(draft.entry)" :options="newRowOptions(takesHike(i))" :label="rowName(draft.entry) || 'the new row'" @pick="(kind) => kindDraft(i, kind)" />
              <span class="wprow__name plan__at">
                <DayPlaceInput
                  autofocus
                  :day="i + 1"
                  :near="placeBias[i] ?? null"
                  :value="rowName(draft.entry)"
                  placeholder="Add something"
                  :label="`What to add to day ${i + 1}`"
                  @add="nameDraft"
                  @enter="onDraftEnter"
                  @escape="addDraft"
                />
              </span>
              <RowActs :label="`Remove the new place from day ${i + 1}`" @remove="binDraft" />
              <div class="wprow__sub plan__placesub tripday__parts">
                <span v-if="placeLeads(draft.entry)" class="tripday__part">
                  <RowWordField :value="rowWhat(draft.entry)" :prompt="WHAT_PROMPT" :maxlength="MAX_LABEL_LEN" :aria-label="`What the new place is, on day ${i + 1}`" @change="(what) => underDraft((x) => tellRow(x, what))" />
                </span>
                <span v-else-if="draft.entry.label" class="tripday__part plan__at">
                  <RowPlaceField :day="i + 1" :near="placeBias[i] ?? null" :place="placeOf(draft.entry)" :prompt="WHERE_PROMPT" :label="`Where the new row is, on day ${i + 1}`" @add="(p) => underDraft((x) => placeRow(x, p))" />
                </span>
                <span class="tripday__part">
                  <RowTimeField :value="typedTime(draft.entry)" :aria-label="`Time for the new place on day ${i + 1}`" @change="timeDraft" />
                </span>
                <div class="tripday__part wprow__note">
                  <NoteField :value="draft.entry.note" voice="item__note" :label="`Note for the new place on day ${i + 1}`" @change="(e) => editDraft({ note: typed(e) || undefined })" />
                </div>
              </div>
            </li>
          </ol>
          <div class="plan__wpadd">
            <button type="button" class="folder__addbtn" :aria-label="`Add something to day ${i + 1}`" @mousedown.prevent @click="openDraft(i)">Add something</button>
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
      <h2 class="folder__name plan__restname">{{ restFromM > 0 ? "Rest of the route" : "The route" }}</h2>
      <div class="plan__wps tripday__list">
        <ol class="plan__wplist tripday__rail tripday__rail--bare folder__items">
          <WaypointRow
            v-for="w in grouped.rest"
            :key="w.id"
            :waypoint="w"
            :at-m="pinM(w)"
            :pin-at="pinAt"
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
@use "~/assets/styles/atoms/tripparts";
@use "~/assets/styles/foundations/drag";

.plan {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  /* no padding at the TOP: the headline above already carries the gap, and two of them
     stacked is what put the chart a whole 48px clear of the number it belongs to */
  padding-block: 0 var(--space-4);
}
.plan__replaced {
  color: var(--foreground-secondary);
}
/* a text button in a row's sub-line or inside the sentence, as the trail panel's answers
   to a file's notice are (RouteFileField .routefile__no) */
.plan__apart,
.plan__replacedok {
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
.plan__replacedok {
  margin-inline-start: var(--space-1);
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
  /* Off screen it isn't rendered (.tripday__day). The days are nine tenths of the panel,
     4,100 of its 4,600 elements on a twelve-day walk, and every one of them starts below
     the map: arriving at Trip styled and laid them all out inside the press that switched
     (24ms of a first frame, 96ms on a phone a quarter as fast), for a screen that shows
     none of them.
     What its box has to reach past. Measured: a row's kind button stands 6px into the left
     gutter (12px on a phone) and its focus ring 10px (16px), a ring on the right 4px, one
     at the top 1px. The page's gutter is --space-4, so the reach stops at the screen's edge
     on a phone. Lifting containment for a focused control instead, as the gear rows do, is
     not free here: a day's contents are placed on the pixel grid from the day's own corner
     while it is contained, so every lift and return moved some of its rows by a device
     pixel, on each Tab. */
  --day-guess: 900;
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
/* (a day is a folder-shaped thing, and its header IS the folder's: the atom's row,
   title and chevron, with its remove opposite) */
/* A DAY IS FOUR GROUPS, the heading (title and date), the note, the figures and the
   list, and the steps between them, the date's line, the note's type, the figures' cells
   and the hike's two lines are the share page's too, so they live in one place:
   atoms/tripday.scss. What stays here is about editing a day. */
/* The day's note: the item note's caption voice, at day scale — the lightest foreground,
   italic, no box and no handle, one line until the text wraps. That is the shared caption
   field (atoms/item.scss, one rule with ItemRow's .item__note); its box in this column and
   its size are set here: --text-lead, a step over body and under the heading (see the
   token). Over 16px, so a phone still never zooms on focus; the snug leading because an
   18px line at the body's 1.5 opens wide gaps between a note's lines. */
.plan__daynoteline :deep(.plan__daynote) {
  font-size: var(--text-lead);
  line-height: var(--leading-snug);
}
/* The same wrapping line at every width: the light, the burn and the forecast, the
   forecast on the burn's line wherever there is room for it (Ryan, 2026-12-06: "back into
   the row columns with kcal"). The line, its cells, a pair in one cell and how a cell
   breaks on a phone are the share page's too: atoms/tripday.scss. */
/* The fold (.reveal) clips a day's body so it can slide, and it only needs to while it
   slides. At rest the body is its full height, so nothing it holds is cut, except what is
   MEANT to hang outside it: the night's kind menu, which opened behind its own clip. */
.reveal:not(.reveal-enter-active, .reveal-leave-active) > .plan__body {
  overflow: visible;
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
 * same weight wherever it appears. A unit never breaks from its figure, or in two, at any
 * width. */
.plan__cell .t-muted {
  white-space: nowrap;
  color: var(--foreground-tertiary);
}
/* Literally the "Add folder" treatment — same type, same foregrounds, same distance from the
   run of things above it. .editor__addfolder reaches --space-7 from a --space-4 parent
   gap and this has the identical arithmetic to do, so it does it the identical way. */
.plan__addwrap {
  align-self: flex-start;
  margin-top: calc(var(--space-7) - var(--space-4));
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
  display: flex;
  column-gap: var(--space-5);
  padding-block: var(--space-2);
  border-top: 1px solid var(--border-primary);
}
/* …and when the list is empty, the add row IS the first row, so it drops its rule, the same
   exception .folder__add--first makes for an empty folder */
.plan__wplist:empty + .plan__wpadd {
  border-top: 0;
}
/* On a phone a row's sub-line sits right under its name, as a gear row's does. */
@media (max-width: $bp-stack) {
  .plan__wplist > .wprow {
    row-gap: 0;
  }
}
/* what the trail link's card and panel hang from, and as wide as they get (HikeTrail) */
.plan__hikeline {
  position: relative;
}
/* a row's sub-line (atoms/tripparts.scss) with nothing in it, a place typed by
   name and no note, takes no line at all */
.plan__placesub:empty {
  display: none;
}
/* a flight's name and its landing's, each with its number after it: a name field's line */
.plan__called {
  display: flex;
  align-items: center;
  min-height: var(--field-h);
  color: var(--foreground-primary);
}
/* a landing nowhere yet, as quiet as the flight's empty name over it */
.plan__unsaid {
  color: var(--foreground-tertiary);
}
/* a flight's name, a field as wide as what's in it (WaypointRow .wprow__time), in a name's ink */
.plan__called .plan__flightname.wprow__time {
  display: block;
  resize: none;
  max-width: 100%;
  color: inherit;
  font-variant-numeric: normal;
}
/* on more than one line, its glyph, bin and grip stay on the first: each as tall as that line */
.plan__entry:has(> .plan__called, > .plan__at) {
  --called-line: var(--field-h);
}
.plan__entry:has(> .plan__called, > .plan__at) > :deep(.wprow__rail),
.plan__entry:has(> .plan__called, > .plan__at) > :deep(.wprow__acts) {
  align-self: start;
  height: var(--called-line);
  margin-block: 0;
}
@media (max-width: $bp-stack) {
  .plan__entry:has(> .plan__called, > .plan__at) {
    --called-line: calc(var(--text-input) * var(--leading-snug) + 2 * var(--space-half));
  }
  .plan__called {
    min-height: 0;
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
}
/* WHERE A ROW IS, the place search (DayPlaceInput) as wide as what it holds, its arrow out
   to Google Maps after it: drawn as a row's name, a name field's box and line, or a flight's airport on the
   sub-line, as a row's time is (wprow__time), upright and quiet */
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
  .plan__at :deep(.field) {
    field-sizing: content;
    width: auto;
    min-width: 2ch;
    max-width: 100%;
  }
}
.plan__at :deep(.placein__menu) {
  width: min(24rem, 85vw);
}
/* the way out to Maps from a sub-line: down into the row's padding rather than up over the name,
   and as far as the time after it. Only the line's left edge clips, which is where a wrapped
   part's dot hides, so the reach below isn't cut off. */
.plan__placesub:has(.mapslink) {
  --maps-up: var(--space-1);
  --maps-down: var(--space-4);
  --maps-after: var(--space-3);
  overflow: visible;
  clip-path: inset(0 0 calc(-1 * var(--space-4)) 0);
}
/* over the strip the next part's dot rides, which is the gap after it */
.plan__placesub :deep(.placein__after) {
  z-index: 1;
}
/* the suggestions hang below the sub-line, which clips what hangs off it (the dot's strip,
   above): while they're open, nothing is clipped. After the rule for Maps, which it beats */
.plan__placesub:has(.placein__menu) {
  overflow: visible;
  clip-path: none;
}
/* A DAY AS A TIMELINE (Ryan, 2026-12-06: "the dotted line connecting showing timeline",
   and "I prefer the icons on the left"): each row's glyph, a place's kind, the walk's boot,
   a pin's kind, the night's bed, leads the row and stands on a line that runs from the
   first row to the last. A row's time is under its name, in its sub-line. */
.plan__wplist {
  /* a row's glyph's middle, down from its top: the middle of its first line */
  --rail-mid: calc(var(--space-2) + var(--field-h) / 2);
  /* ONE COLUMN SET for every row in the day, at every width, declared here rather than in
     any row so none can drift from the others: the glyph, the name, then the right edge,
     where every row's bin and grip stand (Ryan, 2026-12-22: "i fear the trailing side of
     things is a bit inconsistent"). NO COORDINATE on any row
     (Ryan, 2026-12-06: "thought we got rid of lat/long").
     Custom properties pierce scoped styles, so WaypointRow reads these from its own file. */
  --wprow-cols: var(--rail-w) minmax(0, 1fr) auto;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  /* no gap — the rows' own padding-block is the rhythm, so the rule lines land between
     two rows rather than floating in the middle of a space */
}
@media (max-width: $bp-stack) {
  .plan__wplist {
    --rail-mid: calc(var(--space-2) + var(--space-half) + var(--leading-snug) * 0.5rem);
  }
}
.plan__wplist :deep(.wprow__rail) {
  margin-left: calc((var(--icon) - var(--wprow-btn)) / 2);
}
/* the line down the left and the hairlines are the share page's too (atoms/tripday.scss
   .tripday__rail), so the folder's own rules between rows stand down */
.plan__wplist > * + * {
  border-top: 0;
}
/* "Add something" stands under the names, its rule with theirs, which take no room: nor does
   its own, so its words are where the row it becomes says the same ones */
.plan__wps--day > .plan__wpadd {
  margin-left: var(--name-x);
  padding-top: calc(var(--space-2) - 1px);
  transition: margin-left var(--spring-step-dur) var(--spring-step);
}
/* …and with no names to stand under, at the page's margin with the day's title and note,
   where the indent read as a mistake. A blank row being added isn't one yet: the links hold
   still beside it, and go back where they were if it's left blank. */
.plan__wps--day > .plan__wplist:not(:has(> li:not([data-draft]))) + .plan__wpadd {
  margin-left: 0;
  border-top: 0;
  padding-top: var(--space-2);
}
/* PICKED UP, a gear row's lift (ItemRow's .item-wrap.is-dragging): off the page, following
   the pointer, its own line and hairline left behind. */
.plan__wplist > li.is-dragging {
  @include drag.lifted;
}
.plan__wplist > li.is-dragging::before,
.plan__wplist > li.is-dragging::after {
  content: none;
}
/* where it will land: a line over the row it goes before, or under the day's last row
   (its trail end's, where the hike is last). An inset shadow, since both of a row's
   pseudo-elements already draw its line down the left and its hairline. */
.plan__wplist > li.is-drop-before {
  box-shadow: inset 0 var(--space-half) 0 var(--foreground-primary);
}
.plan__wplist > li.is-drop-after {
  box-shadow: inset 0 calc(-1 * var(--space-half)) 0 var(--foreground-primary);
}
/* a folded day takes it last: its heading says so, as a gear row's nest target does */
.plan__day.is-drop-into .folder__title {
  @include drag.takes-it;
}
/* The unclaimed stretch is a day-shaped thing without being a day, so it takes the day's
   spacing and its heading size but never its figures — there is nothing to estimate about
   ground nobody has planned. */
.plan__rest {
  /* over the panel's own gap, the arithmetic .plan__days does */
  margin-top: calc(var(--folder-gap, var(--space-6)) - var(--space-4));
}
.plan__file {
  margin: var(--space-4) 0 0;
}
.plan__restname {
  /* a step back from a day's heading: this names the ground left over, not a plan */
  color: var(--foreground-tertiary);
}
</style>
