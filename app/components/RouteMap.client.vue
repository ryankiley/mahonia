<script setup lang="ts">
import type {
  ExpressionSpecification,
  GeoJSONSource,
  LayerSpecification,
  LngLatLike,
  Map as GlMap,
  MapLayerMouseEvent,
  MapMouseEvent,
  MapSourceDataEvent,
  Marker,
  Popup,
  StyleSpecification,
} from "maplibre-gl";
import {
  IconArrowsRightLeft,
  IconCompassPointer,
  IconCursor1,
  IconDraw,
  IconEraser,
  IconExpandSimple,
  IconFileArrowLeftIn,
  IconMinusMedium,
  IconPencil2,
  IconPlusMedium,
  IconStepBack,
  IconStepForwards,
} from "~/icons/central";
import { RouteGlyph, StraightLineGlyph } from "~/icons/mahonia";
import type { LatLon } from "~~/shared/routeCodec";
import type { EditDays } from "~~/shared/routeDaysEdit";
import { inDayOrder } from "~~/shared/routeSegments";
import type { SaveRoute } from "~~/shared/routeEdit";
import { useRouteMapEdit } from "~/composables/useRouteMapEdit";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import { mapStops, type MapPlace } from "~~/shared/places";
import { FLY_MS, trailHit, TRAILS_ZOOM } from "~/utils/mapOpening";
import type { PlaceHit } from "~~/shared/places";
import { findPlaces } from "~/utils/findPlaces";
import { isLoneRouteEnd, isRouteEnd } from "~~/shared/ops";
import { cumulativeM, intoPiece, nearestAlongM, pointAlong } from "~~/shared/polyline";
import { between } from "~~/shared/wayBack";
import { SvgIcon, type IconNode } from "~/utils/icon";
import { formatDistance, heightUnitFor, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import type { PinHue } from "~/utils/pinHues";
import { roomImage } from "~/utils/mapRoom";
import { arrowLayer, arrowsAlong } from "~/utils/routeArrows";
import { routeStrokes } from "~/utils/routeInk";
import { nightKindMeta } from "~/utils/nightKinds";
import type { NightKind } from "~~/shared/types";
import type { TripDayRange } from "~~/shared/tripDay";
import { useRouteMapGeometry } from "~/composables/useRouteMapGeometry";
import type { Here } from "~/composables/useHere";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { namesToShow, pinsToDot, type Box, type MapMark } from "~/utils/mapDeclutter";
import { daysAlong, inFocus } from "~/utils/mapFocus";
import { loadMapKit, type MapKit } from "~/utils/mapKit";
import { bareStyle, GROUND_SOURCE, groundColour, routeUnder, topoStyle, VEIL, veiled, type Held, type MapScheme } from "~/utils/topoStyle";
import { aroundSpot, boxHas, boxOf, boxWith, circleRing, collection, lineFeature, padBox, screenAt, type LngLatBox } from "~/utils/mapGeo";
import { resolveColour } from "~/utils/cssColour";
import { routeOutline } from "~/utils/routeOutline";
import { springCss } from "~/utils/spring";
import { dayColorSequence } from "~~/shared/categories";
import { placeCard, pinCard } from "~/utils/mapCards";
import { moveMs, reshapeMs, springTo } from "~/utils/mapMotion";
import { DOT_PX, dropEl, MARK, NAME_REACH_PX, nameBox, nameTag, PIN_BOX_PX, PIN_SHAPE, PIN_TIP_PX, pinEl, POPUP_OFFSET } from "~/utils/mapPins";
import { watchTrackpad } from "~/utils/mapTrackpad";
import { MAX_PITCH, useMapTilt } from "~/composables/useMapTilt";
import { useMapCredit } from "~/composables/useMapCredit";
import { useMapPinLift } from "~/composables/useMapPinLift";

// Where the route actually goes — the other half of the elevation profile's answer.
//
// The profile says what the walking is like; this says where it is. They're deliberately
// the same drawing twice: one line per day, in the same colours, so reading "day 2 is the
// climb" off the chart and finding day 2 on the map is one glance rather than two.
//
// A TOPOGRAPHIC MAP DRAWN ON THE PHONE (MapLibre, from vector tiles), in the device's light
// or dark mode: crisp at any screen density, zoomed smoothly rather than a whole step at a
// time. Its ground is utils/topoStyle's, from two free hosts, OpenFreeMap and Mapterhorn, which
// are the only things this component fetches from anyone else: `connect-src` names those two
// and nothing more, and `script-src` stays 'self', so MapLibre is bundled rather than linked — a
// CDN <script> could read `location.hash`, where a list's edit token lives. See
// config/security.ts and tests/csp.test.ts.
//
// `.client`, and everything MapLibre is loaded on mount (utils/mapKit): it needs a browser, and
// its ~375 KB belong to the people who open a map. The parent renders this only when a route
// exists, so no GPX means none of it is ever requested.
//
// What's ours and what's MapLibre's: the route, its ground and the circle round you are lines
// and a fill MapLibre draws, in colours read off the app's tokens (paint, below). Everything you
// press, the pins, the nights, the places, the trace and you, are elements of ours that MapLibre
// only moves (Marker), so they keep the app's own CSS, glyphs and gestures.
const props = defineProps<{
  /** the stored encoded polyline; empty on a trip with no route yet, whose map shows its
   *  places, or asks where it's going */
  geometry: string;
  /** each day's distance in metres, in order; the same cuts the elevation profile makes */
  dayDistancesM: number[];
  /** each day's stretch, where its walk's ends place it (shared/tripDay tripDayRanges) */
  ranges?: TripDayRange[];
  /**
   * The trail's own length. A day's metres, the chart's trace and the finish are the
   * trail's, measured on the full track; the line drawn here is simplified and measures
   * short of it, so they are put on the line by the two lengths' ratio. A pin's distance
   * is already the line's: it was placed on it.
   */
  trailM?: number;
  /** the pins on this route */
  waypoints?: { id: string; kind: string; alongM: number; label?: string }[];
  /** how a pin's distance reads in its popup — the reader's own choice, not the file's — and
   *  so the heights on the map: feet on a trip in miles */
  distanceUnit?: DisplayDistanceUnit;
  /**
   * Where the elevation chart's cursor is, as a distance along this route. Null when
   * nothing is being traced.
   *
   * A distance rather than a coordinate because that is all the chart has — it holds
   * elevations and has never seen a latitude. Walking the polyline to a point is this
   * component's job, and it is the same walk a waypoint's own position takes. Read
   * through a getter, by this component's own watcher, so the page holding it doesn't
   * re-render with every pointer move over a chart.
   */
  traceAt?: () => number | null;
  /**
   * Where the walk ENDS, when the itinerary reaches the end of the route and no end pin
   * is standing there — the same derived fact the last day's row carries (dayEnds in
   * shared/tripPlan), not a stored pin. Null whenever the end pin marks the spot itself.
   *
   * So the flag this draws is for a route whose end pin was moved somewhere else. On a
   * LOOP it draws nothing: the finish is the trailhead, one coordinate, and the pin
   * already there is the one mark that place needs (see renderFinish).
   */
  finishM?: number | null;
  /** what kind of night each day ends in, by day index, so a day's pin wears its tent,
   *  hut or bed as the day's own row does; absent is a camp */
  nightKinds?: (NightKind | undefined)[];
  /** a day's places picked from the place search, which know where they are: the hotel,
   *  the bus stop. Off the route as often as on it, so drawn at their own coordinate. */
  places?: MapPlace[];
  /**
   * A reader's map, on a share link: the same route, legs, nights and pins, with nothing
   * to move or rename. No pin or day boundary answers a hold, and a pin's popup names it
   * rather than offering a field and a Remove.
   */
  readonly?: boolean;
  /**
   * The day picked in the chips under the map (DayKey), by index; null or absent for every
   * day (Ryan, 2026-12-07: "have the map only show that one day"). The map frames that day,
   * leaves the rest of the route as the grey ground line so the day still reads as part of
   * the walk, and hides every other day's marks.
   */
  focusDay?: number | null;
  /**
   * Where the phone is, once "Show my location" is pressed (app/composables/useHere): the
   * button's state, the fix and the line to read. The page holds it, since the profile and
   * the day chips answer it too; this draws the dot and says the line. Absent, no button.
   */
  here?: Here | null;
  /**
   * Where a reshaped route goes (useRouteMapEdit): the line before the edit and what the edit
   * made of it, resolving once the list holds it. Absent, the route can't be edited here: a
   * share link's map, or a trip whose hikes each walk their own trail.
   */
  saveRoute?: SaveRoute;
  /** the days that walk each of the route's segments as an edit begins, and whether the list
   *  says so itself (useRouteMapEdit) */
  segmentDays?: () => EditDays;
  /** what a map with no route and no located place looks for, to open where the trail is
   *  (findTrail): the trail's name, or the list's */
  trailName?: string | null;
  /** a route's file can go in here, dropped on the map or picked in its tools (`file`), and how
   *  the reading of one is getting on. Absent, the map takes none. */
  file?: { busy: boolean; snapping: boolean; said?: boolean };
}>();
const slots = useSlots();

const emit = defineEmits<{
  /** the location button pressed: on, or off again */
  locate: [];
  /** a file given for the route */
  file: [file: File];
  /** a tap on the route: drop a pin here, at this many metres along it */
  place: [alongM: number];
  /** a pin dropped somewhere new, as one op at the end of the gesture */
  move: [at: { id: string; alongM: number }];
  /** a pin named from its own popup, rather than from its row */
  rename: [at: { id: string; label: string }];
  /** a pin deleted from its own popup */
  remove: [id: string];
  /**
   * A day boundary dropped somewhere new: day `index` now ends here, and whichever day
   * follows it starts here. The panel owns the arithmetic — it is the one that knows what
   * a day is — this only says where the handle came to rest.
   */
  boundary: [at: { index: number; alongM: number }];
}>();

const host = useTemplateRef<HTMLElement>("host");
/**
 * How much of the map there is. "ground": all of it. "bare": the map's own ground couldn't be
 * had (offline, or the provider down), so the route is drawn on plain ground, which is the
 * honest failure: the geometry is ours, only the ground is theirs. "unloaded": MapLibre itself
 * didn't arrive, which offline means this device has never opened a map (config/pwa.ts keeps it
 * from the first open on). "none": this browser can't draw one at all, no WebGL.
 */
const shown = ref<"ground" | "bare" | "unloaded" | "none">("ground");
/** a map is up, on its own ground or on plain */
const drawn = computed(() => shown.value === "ground" || shown.value === "bare");
// Read synchronously, at setup, NOT inside draw(): draw() awaits the kit, and a Nuxt
// composable called after an await has lost the instance context and returns an empty config.
const config = useRuntimeConfig().public;
const origins = { style: config.mapStyleOrigin, elevation: config.mapElevationOrigin };
// Open the connections to both hosts while MapLibre is still downloading: DNS and TLS to a
// third-party origin are a couple of hundred milliseconds the style and the first tiles
// otherwise wait on. `crossorigin`: MapLibre fetches with CORS, and only a CORS connection is
// reused for that.
useHead({
  link: [
    { rel: "preconnect", href: origins.style, crossorigin: "anonymous" },
    { rel: "preconnect", href: origins.elevation, crossorigin: "anonymous" },
  ],
});

let kit: MapKit | null = null;
let map: GlMap | null = null;
/** the route's layers are on the map's current style (addOurLayers); a style swap takes them */
let styled = false;
/** the waypoints' pins by id, so one can be renamed in place (nameTag) and a redraw can tell
 *  which is new */
const pins = new Map<string, Marker>();
let placeMarks: Marker[] = [];
let bounds: Marker[] = [];
// ONE marker, kept and moved rather than a list rebuilt — see renderTrace.
let trace: Marker | null = null;
/** you; kept and moved, as the trace is. The circle of the phone's doubt is a layer (HALO). */
let me: Marker | null = null;
let finish: Marker | null = null;
/** What each mark is: its tier for declutter (pinsToDot: 0 a night, 1 a hike end, 2 a waypoint,
 *  3 a place), and the days it belongs to, by index, for the day picked under the map (applyFocus). */
const facts = new WeakMap<Marker, { tier: number; days: number[]; end?: MapMark["end"] }>();
/** whether a mark is one the picked day keeps, or no day is picked */
const kept = (mark: Marker) => inFocus(facts.get(mark)!.days, props.focusDay ?? null);
/** the days whose legs are drawn, by index, each its own pair of layers so a pick can fade it */
let legDays: number[] = [];
let ro: ResizeObserver | null = null;
// draw() reaches MapLibre through a lazy load. The panel can close, or the editor move to
// another list, before it arrives — and a map built then would sit on a detached host with
// its observer and listeners nobody unmounts.
let disposed = false;

const { boundaries, cum, dayLegs, jumpsM, onLine, onTrail, points, ranges, routeLengthM } = useRouteMapGeometry({
  geometry: toRef(props, "geometry"),
  dayDistancesM: toRef(props, "dayDistancesM"),
  ranges: toRef(props, "ranges"),
  trailM: toRef(props, "trailM"),
});
/** the leg of the day picked under the map, if one is and it has ground */
const focusLeg = computed(() => dayLegs.value.find((l) => l.day - 1 === props.focusDay));

/** what the contours and the peaks are measured in: the trip's own system */
const heights = computed(() => heightUnitFor(props.distanceUnit ?? "km"));

/**
 * The device's light or dark mode, which the map follows: its ground, and every mark on it
 * through the --map-* tokens. The app has no theme switch of its own; the device is the theme.
 */
const schemeQuery: MediaQueryList | null = window.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
// read here, not when the map is drawn: the map's box wears the scheme's ground from its first
// paint (--routemap-ground), and a tick in the day's cream is a flash on a phone at night
const scheme = ref<MapScheme>(schemeQuery?.matches ? "dark" : "light");
const readScheme = () => (scheme.value = schemeQuery?.matches ? "dark" : "light");

/**
 * A colour as the map can draw it: a token or a mix of them, resolved where the map's tokens
 * resolve (utils/cssColour). MapLibre parses colours itself and knows nothing of var() or
 * color-mix(), and the route has to wear the app's own palette all the same.
 */
const paint = (css: string) => (frameEl.value ? resolveColour(frameEl.value, css) : css);

/**
 * A leg's two strokes, its line and the edge under it, from its day's colour: by day an edge
 * darker than the line, by night the line deepened and its edge lighter, as a phone's own map
 * draws a route (utils/routeInk). The day's token, resolved where the map's tokens resolve, so
 * a change to the day palette carries here for free.
 */
const strokesOf = (color: string) => routeStrokes(paint(color), scheme.value);
/** The same with the rim of what sits on the line, the pins' own: an arrow, an edit's dot. */
const inkOf = (color: string) => ({ ...strokesOf(color), rim: paint("var(--map-pin-rim)") });

/**
 * THE ROUTE'S OUTLINE, WHERE NO MAP CAME: MapLibre itself not arriving (a first map opened
 * with no signal) or a browser with no WebGL to draw one. Both used to be an empty box over a
 * line saying why. The route is ours, though, and needs no map to be drawn: the whole track as
 * the neutral ground and each day's leg over its stretch, in the same two strokes and the same
 * inks as the map draws them (addOurLayers, renderLegs), fitted to the box.
 *
 * Only there. While a map is on its way this would be a second drawing of the route, framed a
 * little differently from the one about to replace it (the map's fit works round its buttons
 * and its pins' names, fitClear), and the line would jump as the map took over.
 */
const outline = computed(() => {
  if (drawn.value) return null;
  const box = routeOutline(points.value);
  if (!box) return null;
  const twoStrokes = (line: readonly LatLon[], ink: { line: string; edge: string }) => {
    const d = box.path(line);
    return { edge: { d, color: ink.edge, width: 7 }, line: { d, color: ink.line, width: 4 } };
  };
  const ground = twoStrokes(points.value, strokesOf(GROUND));
  const legs = dayLegs.value.map((l) => twoStrokes(l.points, strokesOf(l.color)));
  // every edge under every line, as the map lays them: the ground's two, then the days'
  return { viewBox: box.viewBox, strokes: [ground.edge, ground.line, ...legs.map((l) => l.edge), ...legs.map((l) => l.line)] };
});

/** The route reshaped in the expanded map (useRouteMapEdit), where it can be. */
const canEdit = computed(() => !!props.saveRoute && !props.readonly);
/** The line an edit has just saved, until the list hands it back as the route's. */
let ownLine: string | null = null;
/** the route's line as the edit began, which undoing it all puts back */
let began = "";
const edit = useRouteMapEdit({
  map: () => map,
  styled: () => styled,
  line: () => points.value,
  trailM: () => props.trailM,
  origin: config.mapStyleOrigin,
  reachPx: () => TAP_REACH_PX(),
  mapPoint,
  ink: () => inkOf("var(--map-route-edit)"),
  dayInk: (day) => inkOf(dayColorSequence(day + 1)[day]!),
  days: () => props.segmentDays?.() ?? { of: [], said: false },
  save: (oldLine, r, days, trip) => {
    // as the list will hold it: its segments in the order they're walked (useRouteSave)
    ownLine =
      r === "none" ? "" : r === "before" ? began : inDayOrder({ routeGeometry: r.geometry }, days ?? [], []).route.routeGeometry;
    return props.saveRoute!(oldLine, r, days, trip);
  },
  redraw: () => {
    renderLegs();
    closePopup();
  },
  // back in the page: shrinking the map is how an edit is left (Ryan, 2026-12-21)
  stopped: () => void setExpanded(false),
});
const editing = edit.editing;
/**
 * THE EDIT'S BAR CHANGES SHAPE between its list of days and the path selected in it, and as either
 * grows or shrinks (Ryan, 2026-12-22: "a nice motion shapeshifting between the two states"): one
 * bar, its width and height run from what they were on the step spring, while what was in it fades
 * out under what comes in (the "swap" transition). A change that lands mid-run starts from the
 * size it had got to.
 */
const editBar = useTemplateRef<HTMLElement>("editBar");
let barRun: Animation | null = null;
const barSays = () => `${edit.path.value?.line} ${edit.path.value?.days.length} ${edit.dayCount.value} ${edit.dayList.value.length} ${edit.note.value}`;
watch(barSays, async () => {
  const bar = editBar.value;
  if (!bar?.animate || motionIsInstant()) return;
  const was = bar.getBoundingClientRect();
  await nextTick();
  barRun?.cancel();
  if (editBar.value !== bar) return;
  const now = bar.getBoundingClientRect();
  if (Math.abs(now.width - was.width) < 1 && Math.abs(now.height - was.height) < 1) return;
  const size = (r: DOMRect) => ({ width: `${r.width}px`, height: `${r.height}px`, overflow: "clip" });
  const { duration, easing } = springCss("step");
  barRun = bar.animate([size(was), size(now)], { duration, easing });
});
/** What the Double back tag is drawn in: a marker's element, at the end of the last line drawn.
 *  The marker outlasts the offer by the tag's way out. */
const backTag = shallowRef<{ el: HTMLElement; at: string } | null>(null);
/** under its dot, where the line comes down to it or the map's top edge is too near, else over it */
const backUnder = ref(false);
const backShown = ref(false);
let backMark: Marker | null = null;
watch(edit.backAt, (at) => {
  // every change to the line says its end again; only one that moved comes in afresh
  const where = at && `${at.lat},${at.lon},${at.fromAbove}`;
  if (!at || !map || !kit) return void (backShown.value = false);
  if (backShown.value && backTag.value?.at === where) return;
  backMark?.remove();
  const el = document.createElement("div");
  // the map would start a stroke from a press on it
  for (const t of ["mousedown", "touchstart", "click"]) el.addEventListener(t, (e) => e.stopPropagation());
  backMark = new kit.gl.Marker({ element: el, ...UNROUNDED }).setLngLat([at.lon, at.lat]).addTo(map);
  backTag.value = { el, at: where! };
  backShown.value = true;
  map.off("move", seatBack);
  map.on("move", seatBack);
  void nextTick(seatBack);
});
/** The tag kept inside the map's sides, its point staying on the dot as far as its corners let it. */
function seatBack() {
  const at = edit.backAt.value;
  if (at && map) backUnder.value = at.fromAbove || map.project([at.lon, at.lat]).y < 72;
  const el = backTag.value?.el;
  const wide = (el?.firstElementChild as HTMLElement | null)?.offsetWidth;
  if (!el || !wide || !map || !backMark) return;
  const { x } = map.project(backMark.getLngLat());
  const half = wide / 2;
  const [most, room] = [half - 20, half + 8];
  const inside = Math.min(Math.max(x, room), map.getContainer().clientWidth - room) - x;
  el.style.setProperty("--shift", `${Math.max(-most, Math.min(most, inside))}px`);
}
function backGone() {
  if (backShown.value) return;
  map?.off("move", seatBack);
  backMark?.remove();
  backMark = backTag.value = null;
}
/** Whether the empty map's pen has been pressed in this browser. Its tip has then said what it
 *  has to, and stays away (Ryan, 2026-12-22: "perhaps this should dismiss if i open it once"). */
const PEN_KNOWN_KEY = "gear.mapPen.v1";
const penKnown = ref(recall(PEN_KNOWN_KEY) === "1");
const drawName = computed(() => (props.file ? "Draw route or add a map file" : "Draw route"));

/** Edit pressed: the map opens out first, since the editing is done full size. On a list with
 *  no route, `fresh`: drawing it. */
async function startEdit(fresh = false) {
  if (fresh) {
    penKnown.value = true;
    remember(PEN_KNOWN_KEY, "1");
  }
  creditOpen.value = false;
  // pressed while the map is still going back into the page, it lets that land and opens again:
  // begun mid-close, the edit was left in the page's small map
  if (!headedOpen.value) await moving;
  await setExpanded(true);
  // A leaning map is laid flat for the edit (useMapTilt), which would cut the opening's glide short
  // wherever it had got to: the reader's view is gone on to as the map lies down.
  const theirs = map?.getPitch() ? heading : null;
  began = props.geometry ?? "";
  edit.start(fresh);
  await nextTick();
  if (!editing.value) return;
  // The edit's own bar takes the location line's place along the foot, and stands there only from
  // here: the glide to our own view is turned to a frame clear of it, or a route in two areas
  // opened with the lower one under the bar.
  const to = touched ? theirs : points.value.length >= 2 ? fitCamera() : null;
  if (to) glide({ ...to, pitch: 0 }, moveMs());
}

/** Drawing, asked for from outside the map: the pen out, for day `i`'s line where one is given. */
async function drawFor(i?: number) {
  if (editing.value) return;
  // no map to draw on: it says why itself
  if (!drawn.value) return void host.value?.scrollIntoView({ block: "center" });
  await startEdit(points.value.length < 2);
  if (!editing.value) return;
  if (i != null && edit.dayList.value.length) edit.drawDay(i);
  else edit.setTool("draw");
}
/** Out of an edit, saved, for a line that isn't its own to come in. False where it couldn't be
 *  saved, and it stays. */
async function leaveEdit(): Promise<boolean> {
  if (!editing.value) return true;
  await edit.leave();
  if (editing.value) return false;
  await moving;
  return true;
}
defineExpose({ draw: drawFor, leave: leaveEdit });

// A MAP FILE DROPPED ON THE MAP is the route's (Ryan, 2026-12-22: "just dragging a map file onto
// the map itself"). While one is over the page the map says where it goes, and anywhere else it's
// let go does nothing, where the browser would have opened the file in place of the trip.
// A file field takes its own.
const dropping = useFileDrop((file) => emit("file", file), {
  takes: (e) => !!props.file && !!host.value && host.value.checkVisibility?.() !== false && !(e.target as Element | null)?.closest?.("input, dialog, [role='dialog']"),
  over: (e) => !!frameEl.value?.contains(e.target as Node | null),
});
const fileInput = useTemplateRef<HTMLInputElement>("fileInput");
function pickFile(e: Event) {
  const file = pickedFile(e);
  if (file) emit("file", file);
}
const fileLabel = computed(() => (points.value.length >= 2 ? "Replace the route with a map file" : "Import a map file"));
/** the line at the map's foot: a file being read, else where the phone is */
const footLine = computed(() => {
  if (editing.value) return "";
  if (props.file?.busy) return props.file.snapping ? "Snapping to trails…" : "Reading…";
  return props.here?.message ?? "";
});

/**
 * Whether the person looking at this has moved the map themselves.
 *
 * Until they have, the view is ours to manage and the whole route should stay in frame.
 * The moment they pan or zoom, it is theirs and we stop touching it — re-framing under
 * somebody who has just zoomed in on a col is the rudest thing a map can do.
 *
 * Told apart by the move's own event: every move this file makes carries OURS (MapLibre hands
 * a camera call's last argument to the events it fires), and every other move — a drag, a
 * pinch, the +/− buttons, a keyboard arrow — doesn't. Watching the outcome rather than the
 * input is what makes that list complete without enumerating it. A move that left the camera
 * where it was is nobody's (cameraNow, in draw).
 */
let touched = false;
const OURS = { ours: true };
/** where the camera stands, as two are compared: its middle, zoom, bearing and lean */
const cameraNow = (m: GlMap) => [m.getCenter().lng, m.getCenter().lat, m.getZoom(), m.getBearing(), m.getPitch()];
/** Where an animated move of ours still under way is taking the map, until it lands or is cut short.
 *  Set once the move has begun: beginning it lands the one before, which clears this. */
let heading: Camera | null = null;

/** The map's deepest zoom: past it the vector tiles are only stretched. */
const MAX_ZOOM = 17;
/** a picked day, or you, framed no closer than a valley: a day can be one hotel, a point */
const NEAR_ZOOM = 14;

/**
 * Put the whole TRACK in view — not the legs, which would crop the ground no day claims —
 * or, with a day picked under the map, that day: its leg and its places near it, or its
 * places alone on a day that walks nowhere (dayView). With no route, what else it has (framing),
 * and with nothing at all, the whole world.
 *
 * `animate`, for a pick: the map flies there rather than cutting. A map the reader has turned
 * stays turned: the fit is made at its bearing (fitTo).
 */
function frame(animate = false) {
  if (!map) return;
  if (!framing()) return void map.jumpTo({ center: [0, 0], zoom: 1 }, OURS);
  const cam = fitCamera();
  if (cam) goTo(cam, animate);
}
/** a move of ours to a fit, flown there or, not animated, cut */
function goTo(cam: Camera, animate: boolean) {
  if (!animate || motionIsInstant()) return void map?.jumpTo(cam, OURS);
  map?.flyTo({ ...cam, duration: FLY_MS }, OURS);
  heading = cam;
}

/**
 * What the map frames, first that it has: the route or the picked day, the places that know where
 * they are, the place looked for on it (seekPlace), the trail found by its name (findTrail); null
 * for none, which is the whole world.
 */
function framing(): Framing | null {
  const route = dayView() ?? trackView();
  if (route) return { box: route, maxZoom: props.focusDay == null ? MAX_ZOOM : NEAR_ZOOM };
  const placed = boxOf(props.places ?? []);
  if (placed) return { box: placed, maxZoom: NEAR_ZOOM };
  const at = sought ?? trailAt.value;
  return at && { box: boxOf(aroundSpot(at))!, maxZoom: TRAILS_ZOOM };
}

type Framing = { box: LngLatBox; maxZoom: number };

/** THE TRAIL, FOUND BY ITS NAME (trailName) in our own place search, for a map with no route and no
 *  located place: framed if the answer can only be the trail (trailHit), on a map still ours and still. */
const trailAt = shallowRef<Spot | null>(null);
/** the trail's been looked for, so an empty map can ask where it's going */
const looked = ref(false);
async function findTrail() {
  const q = props.trailName?.trim();
  if (q && points.value.length < 2 && !props.places?.length) {
    const hits = await findPlaces(q).catch(() => null);
    trailAt.value = hits && trailHit(q, hits);
    if (trailAt.value && map && !disposed && !touched && !map.isMoving()) frame();
  }
  looked.value = true;
}
/** A MAP WITH NOTHING ON IT ASKS WHERE IT'S GOING (Ryan, 2026-12-21: "Map with search"), and goes
 *  there: until the trip has a place or a line of its own to open on. */
type Spot = Pick<PlaceHit, "lat" | "lon" | "box">;
const asks = computed(
  () => !props.readonly && looked.value && !trailAt.value && points.value.length < 2 && !props.places?.length && !(editing.value && edit.segmentCount.value),
);
let sought: Spot | null = null;
function seekPlace(hit: PlaceHit) {
  sought = hit;
  // asked for, so the view is ours again
  touched = false;
  frame(true);
}

/**
 * How far in from the map's edges a fit puts what it frames: `m` all round, and at the foot
 * clear of the location line while it shows, which sits along the bottom in the middle, or of
 * an edit's bar in its place. Without it, the day the first fix flies to could put the blue
 * dot and the day's last pin under the line about them. A pin stands above its point, so only
 * its dot has to clear it. Measured rather than known, as the line wraps to two on a narrow
 * phone.
 */
function fitPadding(m: number) {
  const under = readoutHeight();
  return { top: m, right: m, bottom: under ? Math.max(m, under + DOT_PX) : m, left: m };
}
/** how far up from the map's foot the location line reaches, or an edit's bar, or 0 with neither */
function readoutHeight(): number {
  const line = floating(editing.value || slots.filenote ? ".routemap__editbar" : ".routemap__here")[0];
  return map && line ? map.getContainer().clientHeight - line.y : 0;
}

type Pad = { top: number; right: number; bottom: number; left: number };
const NO_PAD: Pad = { top: 0, right: 0, bottom: 0, left: 0 };
const addPad = (a: Pad, b: Pad): Pad => ({ top: a.top + b.top, right: a.right + b.right, bottom: a.bottom + b.bottom, left: a.left + b.left });
type Camera = { center: LngLatLike; zoom: number; bearing?: number; pitch?: number };
/** The camera that frames `view` inside `padding`, facing the way the map faces now. MapLibre's
 *  own turns a fit back to north unless it's told the bearing, so every fit is made here. Its type
 *  leaves the middle and the zoom out; a fit has both, or there is none. */
function fitTo(view: LngLatBox, padding: Pad, maxZoom: number): Camera | undefined {
  return map?.cameraForBounds(view, { padding, maxZoom, bearing: map.getBearing() }) as Camera | undefined;
}

/**
 * The camera that frames `view`, `m` in from the map's edges at the least and
 * CLEAR OF THE MAP'S BUTTONS (Ryan, 2026-12-08: "clicking on some things like day 4 don't avoid
 * the map controls"). Padded the same all round, a fit put a day's far end under the zoom bar,
 * the bar and compass, or the credit's (i), which stand in three of the map's corners. Each
 * corner's can be cleared from the side, keeping what's framed out of the strip beside the map's
 * edge there, or from above or below, keeping it level with none of it; of the ways to clear all
 * three the fit takes the one that frames the view largest, so a tall day stands between the bars
 * and a wide one under them. Then room for the pins' names (nameSpill). `outer` is a box inside
 * the map the fit is for (the page's map, as an expanded one closes into it).
 */
function fitClear(view: LngLatBox, maxZoom: number, { m = 16, outer = NO_PAD }: { m?: number; outer?: Pad } = {}): Camera | undefined {
  const base = fitPadding(m);
  const corners = cornersTaken();
  let best: { pad: Pad; cam: Camera } | null = null;
  // every way of clearing each corner, from the side (bit off) or from its end (bit on); all from
  // the side first, which keeps a view centred when every way fits it as large
  for (let ways = 0; ways < 1 << corners.length; ways++) {
    const pad = { ...base };
    corners.forEach((c, i) => {
      const fromEnd = (ways >> i) & 1;
      if (!fromEnd) pad[c.side] = Math.max(pad[c.side], c.across + m);
      else pad[c.end] = Math.max(pad[c.end], c.along + m);
    });
    const cam = fitTo(view, addPad(pad, outer), maxZoom);
    if (cam && (!best || cam.zoom > best.cam.zoom + 1e-6)) best = { pad, cam };
  }
  let pad = addPad(best?.pad ?? base, outer);
  let cam = best?.cam ?? fitTo(view, pad, maxZoom);
  // A refit for the names moves the pins in. Twice what spills over: where the other way across
  // sets the zoom, more padding on one side only slides the view by half of it. A third catches
  // whatever the zoom left over.
  for (let i = 0; cam && i < 3; i++) {
    const more = nameSpill(view, cam, outer);
    if (!more) break;
    const next = addPad(pad, addPad(more, more));
    // a name longer than the map leaves no fit at all, and then it goes without its name
    const nextCam = fitTo(view, next, maxZoom);
    if (!nextCam) break;
    [pad, cam] = [next, nextCam];
  }
  return cam;
}
/** What floats over the map's corners, as how far it reaches in from the side (`across`) and from
 *  the top or the foot (`along`): the zoom bar, the bars with the compass under them, the credit's
 *  (i). The (i), not the credit open beside it: the credit opens as the map does and folds away a
 *  moment later, and the first fit kept a band of empty map under the route for it after (Ryan,
 *  2026-12-08: "inital map doesn't feel like the content is centered"). */
type Corner = { side: "left" | "right"; end: "top" | "bottom"; across: number; along: number };
function cornersTaken(): Corner[] {
  const host = map?.getContainer();
  if (!host) return [];
  const corners: Corner[] = [];
  const take = (sel: string, side: Corner["side"], end: Corner["end"]) => {
    const bs = floating(sel);
    if (!bs.length) return;
    const across = Math.max(...bs.map((b) => (side === "left" ? b.x + b.w : host.clientWidth - b.x)));
    const along = Math.max(...bs.map((b) => (end === "top" ? b.y + b.h : host.clientHeight - b.y)));
    if (across > 0 && along > 0) corners.push({ side, end, across, along });
  };
  take(".routemap__zoom, .routemap__edit", "left", "top");
  take(".routemap__controls, .routemap__tilt, .routemap__compass", "right", "top");
  take(".routemap__credit-toggle", "right", "bottom");
  return corners;
}
/** What floats over the map: the bars along its top, and the credit and the location line along
 *  its foot. A fit clears them, a name keeps out from under them, a card opens clear of them. */
const BARS = ".routemap__bar, .routemap__compass";
const FOOT = ".routemap__attribution, .routemap__here, .routemap__editbar";
/** the boxes of what matches `sel` and shows (the compass folds away facing north), in
 *  the map's own pixels from its top left */
function floating(sel: string): Box[] {
  const at = map?.getContainer().getBoundingClientRect();
  if (!at || !frameEl.value) return [];
  return [...frameEl.value.querySelectorAll<HTMLElement>(sel)]
    .filter((el) => el.checkVisibility?.({ visibilityProperty: true }) ?? true)
    .map((el) => inMap(el.getBoundingClientRect(), at))
    .filter((b) => b.w > 0 && b.h > 0);
}
/** a box on the page, in the map's own pixels */
function inMap(r: DOMRect, at = map!.getContainer().getBoundingClientRect()): Box {
  return { x: r.left - at.left, y: r.top - at.top, w: r.width, h: r.height };
}

/**
 * ROOM FOR THE NAMES (Ryan, 2026-12-08: "fit won't always fit names inside"). A fit frames the
 * pins' points, and a name stands beside its pin, so the day's last hotel landed at the map's edge
 * with its name off it. Where neither side of a pin has room for its name on the map as `cam`
 * would frame it, the fit is padded by what the nearer side lacks. Worked out where the camera
 * would put each pin, without moving it (screenAt). Null when every name has a side.
 */
const NAME_EDGE_PX = 4;
function nameSpill(view: LngLatBox, cam: Camera, outer: Pad): Pad | null {
  if (!map) return null;
  const host = map.getContainer();
  if (!host.clientWidth) return null;
  const size = { w: host.clientWidth, h: host.clientHeight };
  const at = { at: atOf(cam.center), zoom: cam.zoom, bearing: cam.bearing ?? 0 };
  const lo = outer.left + NAME_EDGE_PX;
  const hi = size.w - outer.right - NAME_EDGE_PX;
  const top = outer.top + NAME_EDGE_PX;
  const foot = size.h - outer.bottom - NAME_EDGE_PX;
  const more = { ...NO_PAD };
  for (const mark of allMarks().filter(kept)) {
    const ll = mark.getLngLat();
    const p = { lat: ll.lat, lon: ll.lng };
    const name = nameBox(mark);
    if (!name?.w || !boxHas(view, p)) continue;
    const { x, y } = screenAt(at, p, size);
    const right = Math.max(0, x + NAME_REACH_PX + name.w - hi);
    const left = Math.max(0, lo - (x - NAME_REACH_PX - name.w));
    if (right > 0 && left > 0) {
      if (right <= left) more.right = Math.max(more.right, right);
      else more.left = Math.max(more.left, left);
    }
    more.top = Math.max(more.top, top - (y - name.h / 2));
    more.bottom = Math.max(more.bottom, y + name.h / 2 - foot);
  }
  return more.top || more.right || more.bottom || more.left ? more : null;
}
/** a camera's centre, in the app's own `lon` */
function atOf(c: LngLatLike): { lat: number; lon: number } {
  if (Array.isArray(c)) return { lon: c[0], lat: c[1] };
  return "lng" in c ? { lon: c.lng, lat: c.lat } : { lon: c.lon, lat: c.lat };
}

function trackView(): LngLatBox | null {
  const view = boxOf(points.value);
  // A day's places too, the hotel in the valley below the night's col, but only those
  // near the walk: the airport a trip flies home from would zoom the route down to a
  // squiggle. Near is within a quarter of the track's own extent of it.
  return view && withNear(view, props.places ?? [], 0.25);
}
/** the box, taken out to hold those of `places` within `ratio` of its own extent of it */
function withNear(box: LngLatBox, places: readonly MapPlace[], ratio: number): LngLatBox {
  const near = padBox(box, ratio);
  return places.filter((p) => boxHas(near, p)).reduce(boxWith, box);
}

/** the picked day's places, none with no pick */
const focusPlaces = computed(() => (props.focusDay == null ? [] : (props.places ?? []).filter((p) => p.day === props.focusDay! + 1)));
/** whether a day is picked and has something to show, so it's what the map frames */
const framesDay = computed(() => !!focusLeg.value?.points.length || focusPlaces.value.length > 0);

/** The picked day's ground: its leg and the places of that day near it (half the leg's
 *  extent, so the airport still stays out), or its places alone; null for no pick, or a
 *  day with nothing to show, which keeps the whole track. */
function dayView(): LngLatBox | null {
  const view = boxOf(focusLeg.value?.points ?? []);
  return view ? withNear(view, focusPlaces.value, 0.5) : boxOf(focusPlaces.value);
}

/**
 * LOST: the reader has moved the map so far off what it frames, the route, the picked day or the
 * trip's places, that they'd have to hunt for it: more of it off the map than on, or zoomed out
 * until it is half the size it was. Then a button under the bar's others frames it again
 * (reframe), and goes once it has (Ryan, 2026-12-22: "I want a way on the map if I zoom too far
 * away to center the content again"). Zoomed IN, a stretch of the route is what they came for,
 * so there it waits until none of it is in sight.
 */
const lost = ref(false);
/** zoomed out this many levels from its frame, what's framed is half the size it was */
const LOST_ZOOMS = 1;
function checkLost() {
  const f = touched ? framing() : null;
  const fit = f && fitClear(f.box, f.maxZoom);
  if (!map || !f || !fit) return void (lost.value = false);
  const bounds = map.getBounds();
  // seen by any of its longitude's names, since a view over the date line runs past 180
  const seen = (p: LatLon) => [0, 360, -360].some((turn) => bounds.contains([p.lon + turn, p.lat]));
  const zoom = map.getZoom();
  const on = framedPoints(f);
  const share = on.filter(seen).length / on.length;
  lost.value = zoom < fit.zoom - LOST_ZOOMS || (zoom > fit.zoom ? share === 0 : share < 0.5);
}
/** how finely a line is read for how much of it is in view: evenly along it, since a long straight
 *  stretch has no point of its own to be seen by. Worked out once a line: every pan asks */
const SIGHT_STEPS = { min: 1000, max: 5000, everyM: 50 };
const sightline = computed<readonly LatLon[]>(() => {
  const line = framesDay.value ? (focusLeg.value?.points ?? []) : points.value;
  if (line.length < 2) return [];
  const along = line === points.value ? cum.value : cumulativeM(line);
  const total = along.at(-1)!;
  // closer than a phone's width of ground at the nearest zoom, or a long route could slip between two
  const steps = Math.min(SIGHT_STEPS.max, Math.max(SIGHT_STEPS.min, Math.ceil(total / SIGHT_STEPS.everyM)));
  return Array.from({ length: steps + 1 }, (_, k) => pointAlong(line, (total * k) / steps, along)!);
});
/** what the map frames, as points: the picked day's line or the route's, else its places, else
 *  the middle of the spot it opened on */
function framedPoints(f: Framing): readonly LatLon[] {
  if (sightline.value.length) return sightline.value;
  const spots = framesDay.value ? focusPlaces.value : (props.places ?? []);
  if (spots.length) return spots;
  const [[w, south], [e, n]] = f.box;
  return [{ lat: (south + n) / 2, lon: (w + e) / 2 }];
}
const lostTitle = computed(() => (framesDay.value ? "Show the day" : points.value.length > 1 ? "Show the whole route" : "Show the whole trip"));
function reframe(e: MouseEvent) {
  const keyed = document.activeElement === e.currentTarget;
  touched = false;
  lost.value = false;
  frame(true);
  // the button goes, so the keyboard's focus goes to the bar over it
  if (keyed) void nextTick(() => frameEl.value?.querySelector<HTMLElement>(".routemap__expand")?.focus());
}

/** Tell the map its box changed, as OUR move: holding the centre is a move nobody made. */
function resize() {
  map?.resize(OURS);
}
/**
 * THE MAP PAINTED NOW, in the frame its box changed. A canvas given a new size is wiped, and
 * MapLibre paints it again on its next frame: one frame of nothing for every step of a window
 * dragged wider (Ryan, 2026-12-08: "resizing the viewport makes the map flicker"). MapLibre's
 * own resize tracking paints at once for the same reason; it is off here (trackResize), the
 * observer in draw being ours. Called after the camera for the new size is set, so the one
 * paint is of the picture as it will stand.
 */
function paintNow() {
  map?.redraw();
}

/**
 * A MARK STAYS ON ITS PLACE TO THE FRACTION OF A PIXEL. MapLibre rounds a marker to a whole
 * pixel once the map comes to rest, and not while it moves, so every pin stepped up to half a
 * pixel off the line under it as a pan was let go, and back as the next began (Ryan,
 * 2026-12-08: "the map pins might pixel shift from grab and release"). The line is drawn where
 * it is, to the fraction; so are the marks on it.
 */
const UNROUNDED = { subpixelPositioning: true };
/** The traced dot. Smaller than a pin: it is a reading, not a thing somebody placed. */
const TRACE_PX = 12;
/** You. Bigger than the trace, which is a reading of the chart, and drawn as every map
 *  draws a phone's position, so it needs no key. */
const ME_PX = 22;
/**
 * A pin on the map, anchored at ITS POINT: the marker's middle at rest, the balloon's dot when
 * raised. The point is the claim: it lands on the metre of route the pin stores, and a raised
 * balloon floats above it out of the way of the line it is marking (PIN_TIP_PX).
 */
function addDrop(el: HTMLElement, at: { lat: number; lon: number }, tier: number, days: number[], end?: MapMark["end"]): Marker {
  const marker = new kit!.gl.Marker({ element: el, anchor: "bottom", offset: [0, PIN_BOX_PX - PIN_TIP_PX], ...UNROUNDED })
    .setLngLat([at.lon, at.lat])
    .addTo(map!);
  facts.set(marker, { tier, days, end });
  return marker;
}
/** A round mark centred on its point: the trace, and you. Takes no presses (see the CSS). */
function addDot(className: string, px: number, at: { lat: number; lon: number }): Marker {
  const el = document.createElement("div");
  el.className = className;
  el.style.width = el.style.height = `${px}px`;
  return new kit!.gl.Marker({ element: el, ...UNROUNDED }).setLngLat([at.lon, at.lat]).addTo(map!);
}

/**
 * How far from the line a tap can land and still be ON it, in screen pixels: a fingertip
 * under a thumb, a cursor's slop under a mouse. Wider than the 4px stroke because nobody
 * hits a 4px stroke; narrow enough that a tap on the valley beside the route stays a tap on
 * the valley.
 */
const TAP_REACH_PX = () => (coarsePointer() ? 24 : 12);
/**
 * Where the last tap dropped a pin, until that pin is drawn: renderPins opens its popup so
 * it can be named where it was placed, rather than in a row below the map.
 */
let openPlacedAt: number | null = null;
const lift = useMapPinLift({ map: () => map, points, cum, changed: queueDeclutter, released: syncGestures });

/**
 * A mark you press: it opens what it is (`popup`), and takes the press for itself. MapLibre
 * hears a click that reaches the map as a click ON the map, which would drop a second pin
 * under the one you asked about and close the popup it had just opened.
 */
function pressable(marker: Marker, popup: () => HTMLElement) {
  const el = marker.getElement();
  el.classList.add("is-pressable");
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (lift.suppressed()) return;
    openPopup(marker, popup());
  });
}

/** The day-boundary handles. Same lift gesture as a pin, a different thing to commit. */
function renderBounds() {
  if (!map || !kit) return;
  for (const m of bounds) m.remove();
  bounds = [];
  const line = points.value;
  for (const b of boundaries.value) {
    const at = pointAlong(line, b.alongM, cum.value);
    if (!at) continue;
    // THE SAME DROP AS A WAYPOINT, because on the map it is one: the end of a day is a camp,
    // and a reader shouldn't have to know which of these the itinerary drew and which
    // somebody placed. It takes the inverted pin's recipe wholesale (see the CSS) — the
    // itinerary talking, in foreground rather than a category's hue — in the night's own
    // glyph: a tent, a hut or a bed. No popup and no tooltip: which day it ends is in the
    // row below, beside the distance and the coordinate.
    // Its days: the night between two, where one ends and the next starts.
    const marker = addDrop(pinEl("camp", " routemap__pin--dark", nightKindMeta(props.nightKinds?.[b.index]).icon), at, 0, [b.index, b.index + 1]);
    const el = marker.getElement();
    if (!props.readonly) {
      el.classList.add("is-pressable");
      el.addEventListener("pointerdown", (e) =>
        lift.onGrab(e, {
          marker,
          alongM: b.alongM,
          minM: b.minM,
          maxM: b.maxM,
          commit: (alongM) => emit("boundary", { index: b.index, alongM: Math.round(onTrail(alongM)) }),
        }),
      );
      // a press on a night is about the night, and drops nothing on the route under it
      el.addEventListener("click", (e) => e.stopPropagation());
    }
    bounds.push(marker);
  }
  applyFocus();
}

/**
 * The chart's cursor, shown on the ground.
 *
 * MOVED, not rebuilt. Every other mark here is torn down and re-added when its data
 * changes, which is fine for things that change when you edit them — this one changes on
 * every pointermove, and re-creating a marker sixty times a second thrashes the DOM and
 * makes the dot flicker. setLngLat moves the element that is already there.
 *
 * It takes no presses (the CSS), and that is load-bearing rather than tidy. This dot sits ON
 * the route line, which is the tap target for placing a pin, and it follows a pointer that is
 * somewhere else entirely — over the chart. A dot that took presses would swallow taps meant
 * for the route at whatever spot the reader last hovered.
 */
function renderTrace() {
  if (!map || !kit) return;
  const traceM = props.traceAt?.() ?? null;
  const at = traceM == null ? null : pointAlong(points.value, onLine(traceM), cum.value);
  if (!at) {
    trace?.remove();
    trace = null;
    return;
  }
  if (trace) trace.setLngLat([at.lon, at.lat]);
  else trace = addDot("routemap__trace", TRACE_PX, at);
}

/** The circle of the phone's doubt, drawn as ground: it grows and shrinks with the zoom. */
const HALO = "here-halo";
const HALO_EDGE = "here-halo-edge";
const source = (id: string) => map?.getSource<GeoJSONSource>(id);

/** The circle is there only once it stands clear of the dot: at the dot's own size its edge
 *  reads as an outline drawn round it. There or not, never faded between (Ryan, 2026-12-22). */
function showHaloFrom(f: { lat: number; accuracyM: number }) {
  if (!map?.getLayer(HALO)) return; // the style is still on its way, and renderHere runs again with it
  // the zoom at which the circle's radius is one and a half dots, on 512px tiles
  const from = Math.log2((ME_PX * 1.5 * 78_271.517 * Math.cos((f.lat * Math.PI) / 180)) / Math.max(f.accuracyM, 1));
  const opacity: ExpressionSpecification = ["step", ["zoom"], 0, from, 1];
  map.setPaintProperty(HALO, "fill-opacity", opacity);
  map.setPaintProperty(HALO_EDGE, "line-opacity", opacity);
}

/**
 * You on the map, where the phone says, with its circle of doubt: on the route or off it,
 * the dot is where you are, never snapped to the line. The profile is the one that puts you
 * on the route, at the distance the readout counts from.
 *
 * Moved, not rebuilt, as the trace is: a phone reports every second or so as you walk. Not
 * drawn when you're far away: a dot in Portland on a map of the Alps is off the edge, and
 * the line above the map says so instead. It takes no presses, for the trace's reason.
 */
function renderHere() {
  if (!map || !kit) return;
  const f = props.here?.fix;
  if (!f || f.kind === "far") {
    me?.remove();
    me = null;
    source(HALO)?.setData(collection());
    return;
  }
  if (me) me.setLngLat([f.lon, f.lat]);
  else me = addDot("routemap__me", ME_PX, f);
  showHaloFrom(f);
  source(HALO)?.setData(
    collection([{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circleRing(f, f.accuracyM)] } }]),
  );
}

/** the location button is on: a fix, or one being asked for */
const locating = computed(() => props.here?.state === "on" || props.here?.state === "asking");

/** in the map's view and not under the readout */
function inSight(at: { lat: number; lon: number }): boolean {
  if (!map) return false;
  const { x, y } = map.project([at.lon, at.lat]);
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  return x >= 0 && x <= w && y >= 0 && y <= h - readoutHeight();
}

/**
 * Bring you into view on the first fix after the button is pressed that isn't far away,
 * and never again: from there the map is the walker's to move.
 *
 * Far away, nothing moves (the line says how far). On the route, the page has put the map
 * on your day (useHere), whose frame takes in its leg and you on it, so there is only
 * something to do when no day walks that ground, or when the map was already on that day
 * and has been moved off you, or has you under the readout. Near it, the view takes in you
 * and the nearest point of the route, so you can see which way it is.
 */
function showHere() {
  const f = props.here?.fix;
  if (!map || !f || f.kind === "far") return;
  if (f.kind === "on" && f.day != null && (heading || inSight(f))) return;
  const on = f.kind === "near" ? pointAlong(points.value, f.lineM, cum.value) : null;
  // the view is the walker's from here, so a resize keeps it rather than framing the route
  touched = true;
  const cam = fitClear(boxOf(on ? [f, on] : [f])!, NEAR_ZOOM, { m: 48 });
  if (cam) goTo(cam, true);
}

/** The finish, wearing the same flag its row does. Not draggable: nobody put it
 *  there, the itinerary did, and it moves when the days do. */
function renderFinish() {
  if (!map || !kit) return;
  finish?.remove();
  finish = null;
  const at = props.finishM == null ? null : pointAlong(points.value, onLine(props.finishM), cum.value);
  if (!at) return;
  // ON A LOOP THERE IS ONE MARK, not two on one spot. The finish of a loop IS its
  // trailhead — the same coordinate — and that pin is already standing there, so a second
  // marker would only stack a flag on the boot.
  //
  // Read off seedRouteEnds' own answer rather than re-deciding it: that function is the one
  // place that judges whether a route closes, and it records the verdict by seeding a start
  // and NO end. Measuring the two points again here would mean a second threshold, and two
  // thresholds eventually disagree.
  const wps = props.waypoints ?? [];
  if (wps.some((w) => w.kind === "trailhead") && !wps.some((w) => w.kind === "end")) return;
  finish = addDrop(pinEl("end", " routemap__pin--dark"), at, 1, daysAlong(ranges.value, props.finishM!), "route");
  applyFocus();
}

/**
 * Draw the pins.
 *
 * A waypoint stores only a DISTANCE, so its position is walked out of the polyline here —
 * which is the whole reason no coordinate is ever stored for one.
 *
 * The label goes on with textContent, never into the drop's html. That html is set as
 * innerHTML, and a label is text somebody typed on a list anyone with the link can open.
 */
function renderPins() {
  if (!map || !kit) return;
  const known = new Set(pins.keys());
  for (const m of pins.values()) m.remove();
  pins.clear();
  const line = points.value;
  const placedAt = openPlacedAt;
  openPlacedAt = null;
  for (const w of props.waypoints ?? []) {
    const at = pointAlong(line, w.alongM, cum.value);
    if (!at) continue;
    // The route's own two ends invert — see the CSS. They are not a category of thing
    // found along the walk, they are where it starts and stops, and a solid mark says
    // that without needing a fifth hue.
    const end = isRouteEnd(w);
    const el = pinEl(w.kind, end ? " routemap__pin--dark" : "", undefined, w.label);
    // a pin's distance is the line's, the days' the trail's
    const marker = addDrop(el, at, end ? 1 : 2, daysAlong(ranges.value, onTrail(w.alongM)), end ? "route" : undefined);
    pins.set(w.id, marker);
    keyPin(el, `pin:${w.id}`);
    // NO TOOLTIP. It said what the pin's own glyph already says and what its row says
    // again, and it did so by covering the terrain around the thing you were pointing at.
    // Hovering grows the drop instead (see the CSS): enough to answer "am I on it", which is
    // the only question a hover on a 30px target actually has. A name the pin was given
    // stands beside it (nameTag), where it fits; the popup on CLICK carries the name, the
    // distance and the coordinate.
    if (!props.readonly)
      el.addEventListener("pointerdown", (e) =>
        lift.onGrab(e, {
          marker,
          alongM: w.alongM,
          minM: 0,
          maxM: routeLengthM.value,
          commit: (alongM) => emit("move", { id: w.id, alongM }),
        }),
      );
    // The popup is built per OPEN, not once here: it has to show the pin's current name and
    // distance, and both change under it — a pin dragged to a new mile, or renamed in its
    // row, would otherwise open a popup still describing where it used to be.
    pressable(marker, () => pinPopup(w));
    // the pin a tap just dropped: open, to be named on the spot (see onMapClick)
    if (placedAt === w.alongM && !known.has(w.id)) openPopup(marker, pinPopup(w));
  }
  applyFocus();
}

/**
 * The one popup open, if any. No close button, as no popover in the app has one: a press on
 * the map, Escape, or Enter in the name closes it.
 */
let popup: Popup | null = null;
/** what each pin is, so the one a popup is open on stays raised when its marks are redrawn */
const pinWho = new WeakMap<HTMLElement, string>();
let raisedKey: string | null = null;
/**
 * The pin a popup is open on RISES into its balloon (is-open; the CSS), as a phone's own map
 * raises the place it is telling you about, and settles back into a marker when it closes.
 */
function raise(el: HTMLElement | null) {
  for (const up of frameEl.value?.querySelectorAll(".routemap__pin.is-open") ?? []) if (up !== el) up.classList.remove("is-open");
  el?.classList.add("is-open");
  raisedKey = el ? (pinWho.get(el) ?? null) : null;
  queueDeclutter();
}
/** a pin just drawn: named, and raised again if its popup is open */
function keyPin(el: HTMLElement, key: string) {
  pinWho.set(el, key);
  if (popup && key === raisedKey) el.classList.add("is-open");
}
/** Room for a name to be typed, so the card doesn't change size from one pin to the next. */
const POPUP_MIN_PX = 220;

function openPopup(marker: Marker, content: HTMLElement) {
  if (!map || !kit) return;
  closePopup();
  content.style.minWidth = `${POPUP_MIN_PX}px`;
  const p = new kit.gl.Popup({
    closeButton: false,
    closeOnClick: true,
    offset: POPUP_OFFSET,
    maxWidth: "none",
    focusAfterOpen: false,
    className: "routemap__popup",
  })
    .setLngLat(marker.getLngLat())
    .setDOMContent(content)
    .addTo(map);
  popup = p;
  raise(marker.getElement());
  p.on("close", () => {
    if (popup !== p) return;
    popup = null;
    raise(null);
  });
  keepClear(p);
  // a popup you have to click into before typing is a popup that wasted the tap
  content.querySelector("input")?.focus({ preventScroll: true });
}
function closePopup() {
  const p = popup;
  popup = null;
  p?.remove();
  if (p) raise(null);
}
/**
 * Clear of what floats over the map. MapLibre keeps a popup inside the map, not clear of the
 * zoom bar at its top left or the bar at its top right, and a place near the frame's corner
 * opened with its first letters under the +/− (2026-12-06); at the foot, a card opened over the
 * line about your location (Ryan, 2026-12-08: "some map pin popovers openings collide with
 * 'location isn't allowed' message"); and on a map too short for a card above its pin or below
 * it, the card hung off the map's foot, its way out to Google Maps cut off. So the map pans the
 * card down by however far it reaches up into the bars, or else up by however far it reaches down
 * into the line, the credit or past the foot, as far as the bars leave it room.
 * And sideways, off the map's edge: a card MapLibre opens from its corner steps out past the
 * pin by its point's inset (the .pointed atom), and a pin at the edge, where a fitted route's
 * two ends sit, took the card's side off the map with it (2026-12-09).
 */
const CLEAR_PX = 8;
function keepClear(p: Popup) {
  const el = p.getElement();
  const rect = el?.getBoundingClientRect();
  if (!map || !el || !rect) return;
  const card = inMap(rect);
  const across = (b: Box) => card.x < b.x + b.w && card.x + card.w > b.x;
  const top = Math.max(card.y < 0 ? CLEAR_PX : 0, ...floating(BARS).filter(across).map((b) => b.y + b.h + CLEAR_PX));
  const h = map.getContainer().clientHeight;
  const foot = Math.min(card.y + card.h > h ? h - CLEAR_PX : Infinity, ...floating(FOOT).filter(across).map((b) => b.y - CLEAR_PX));
  const by = card.y < top ? card.y - top : Math.max(0, Math.min(card.y + card.h - foot, card.y - top));
  // the card's face, not the popup's box: the corner's step out is a margin on the face
  const face = inMap((el.querySelector(".maplibregl-popup-content") ?? el).getBoundingClientRect());
  const w = map.getContainer().clientWidth;
  const side = face.x < CLEAR_PX ? face.x - CLEAR_PX : Math.max(0, face.x + face.w - (w - CLEAR_PX));
  if (by || side) map.panBy([side, by], { animate: !motionIsInstant() }, OURS);
}

/**
 * A day's places that know where they are (Ryan, 2026-12-06: "show located places on the
 * map too"): the hotel, the bus stop, the dinner booking, picked from the place search.
 *
 * In its own kind's glyph and family (placeGlyph, placeHue), and not the itinerary's inverted
 * drop, since the route didn't put it there. Standing at its OWN coordinate, unlike everything else here, which is walked
 * out of the route: a place is as often off the route as on it.
 *
 * Not movable. Where it is came from the search, and a hotel dragged across a valley
 * would be a hotel somewhere it isn't; its row is where it's renamed or removed. A press
 * opens it: what it is, which day, where, and the way out to Google Maps that its row
 * has. The name goes in with textContent, as a pin's does.
 */
function renderPlaces() {
  if (!map || !kit) return;
  for (const m of placeMarks) m.remove();
  // ONE PIN A SPOT (mapStops): a hotel slept in, breakfasted at and sent a bag from on
  // three days was seven drops on one coordinate, the top one hiding the rest
  placeMarks = mapStops(props.places ?? []).map((s) => {
    const el = dropEl(placeHue(s.kind), placeGlyph(s), " routemap__pin--place", s.label);
    const tier = NIGHTS.has(s.kind) ? 0 : s.kind === "trailhead" || s.kind === "trailend" ? 1 : 3;
    // each day it's on, and a night's next day too, which starts from it
    const days = [...new Set(s.visits.flatMap((v) => (NIGHTS.has(v.kind) ? [v.day - 1, v.day] : [v.day - 1])))];
    const marker = addDrop(el, s, tier, days, s.end === "finish" ? "finish" : undefined);
    keyPin(el, `place:${s.lat},${s.lon}`);
    pressable(marker, () => placeCard(s));
    return marker;
  });
  applyFocus();
}
/** the places a night is spent at */
const NIGHTS = new Set<MapPlace["kind"]>(["stay", "hut", "camp"]);

/** every mark on the map but the chart's cursor, which follows the chart and no day */
const allMarks = () => [...bounds, ...(finish ? [finish] : []), ...pins.values(), ...placeMarks];

/**
 * THE DAY PICKED UNDER THE MAP (focusDay): the other days' marks go and their legs fade
 * to the ground line under them, so the picked day is the one thing in colour and still
 * sits in the walk it belongs to. A class on each mark and an opacity on each leg, so both
 * fade (the CSS, and legPaint's transition), and then the declutter again, since a hidden
 * pin no longer crowds anything.
 */
function applyFocus() {
  const focus = props.focusDay ?? null;
  for (const mark of allMarks()) mark.getElement().classList.toggle("is-away", !kept(mark));
  if (map && styled)
    for (const day of legDays) {
      const shown = focus == null || day === focus ? 1 : 0;
      for (const id of [legId(day), casingId(day)]) if (map.getLayer(id)) map.setPaintProperty(id, "line-opacity", shown);
    }
  declutter();
}

/**
 * FEWER PINS WHERE THEY CROWD (Ryan, 2026-12-07, agreeing to: "always show nights and hike
 * ends, then your waypoints, then places, and shrink a lower-priority pin to a dot when it
 * would overlap another"). Zoomed out over a long walk, a town's hotel, bakery, bus stop and
 * the spring outside it were drops stacked on one another. Nights always stand; a hike end
 * gives way to a night it lands on ("night wins"), and a waypoint or a place to any pin
 * standing (pinsToDot). One that gives way is a dot at its point, still pressed open like a
 * pin, and stands again once a zoom gives it room. Rerun on every redraw and on every frame
 * of a zoom, so a pin shrinks to its dot (or stands back up) while the map zooms rather than
 * after it has landed (Ryan, 2026-12-07: "doesn't seem to animate when changing zoom").
 */
function declutter() {
  if (!map) return;
  const m = map;
  // only the marks the picked day keeps: a hidden pin crowds nothing
  const marks = allMarks().filter(kept);
  const at = marks.map((mark) => {
    const p = m.project(mark.getLngLat());
    return { tier: facts.get(mark)!.tier, end: facts.get(mark)!.end, x: p.x, y: p.y };
  });
  const dots = pinsToDot(at, MARK.px);
  // and then the names, which give way to every pin left standing and every dot
  const host = m.getContainer();
  const names = marks.map((mark, k) => (dots[k] ? undefined : nameBox(mark)));
  const named = namesToShow(
    at.map((a, k) => ({ ...a, name: names[k] })),
    dots,
    PIN_SHAPE,
    // on the map and out from under its buttons, read before anything below writes; a map not
    // laid out yet has no edges to keep to
    host.clientWidth ? { w: host.clientWidth, h: host.clientHeight, keepOut: floating(`${BARS}, ${FOOT}`) } : undefined,
  );
  const rooms: Room[] = [];
  marks.forEach((mark, k) => {
    const el = mark.getElement();
    el.classList.toggle("is-dot", dots[k]!);
    const tag = el.querySelector(".routemap__pinname");
    tag?.classList.toggle("is-crowded", !named[k]);
    tag?.classList.toggle("is-left", named[k] === "left");
    // a dot sits under the pins it gave way to, and a raised balloon over all of them
    el.style.zIndex = el.matches(".is-open, .is-lifted") ? "3" : dots[k] ? "1" : "2";
    const at = mark.getLngLat();
    const px = dots[k] ? DOT_PX : MARK.px;
    rooms.push({ at, w: px, h: px });
    const name = names[k];
    if (name && named[k]) rooms.push({ at, ...name, side: named[k] });
  });
  renderRoom(rooms);
}
/**
 * The names keep out from under what floats over the map (floating), so they're laid out again
 * once any of it has moved: the credit folding to its (i) a moment after the map opens, which had
 * left the names along the map's foot hidden under a credit no longer there; the compass fading
 * out at north; the location line stepping up over the open credit. Not a pin's own name fading,
 * or the declutter that faded it would only run again.
 */
function onFloatMoved(e: Event) {
  if ((e.target as Element).closest?.(`${BARS}, ${FOOT}`)) queueDeclutter();
}
/** one declutter a frame, however many zoom events the frame had */
let declutterFrame = 0;
function queueDeclutter() {
  if (declutterFrame) return;
  declutterFrame = requestAnimationFrame(() => {
    declutterFrame = 0;
    declutter();
  });
}

/** a pin's card (utils/mapCards), with what this map lets a reader or an editor do to it */
function pinPopup(w: { id: string; kind: string; alongM: number; label?: string }): HTMLElement {
  const along = props.distanceUnit ? formatDistance(intoPiece(jumpsM.value, onTrail(w.alongM)), props.distanceUnit) : "";
  if (props.readonly) return pinCard(w, along);
  return pinCard(w, along, {
    rename: (label) => emit("rename", { id: w.id, label }),
    remove: isLoneRouteEnd(w, props.waypoints ?? []) ? undefined : () => emit("remove", w.id),
    close: closePopup,
  });
}
/** a place's glyph, or a walk end's, as their rows have them: a trail end that is also the
 *  night wears the night's */
function placeGlyph({ kind, end }: Pick<MapPlace, "kind" | "end">): IconNode {
  if (end && end !== "finish") return nightKindMeta(end).icon;
  return kind === "trailhead" || kind === "trailend" ? HIKE_END_ICON[kind] : PLACE_KIND_META[kind].icon;
}
/** a place's pin family, or a walk end's: the trail's green, as a phone's map colours a trail */
function placeHue(kind: MapPlace["kind"]): PinHue {
  return kind === "trailhead" || kind === "trailend" ? "outdoors" : PLACE_KIND_META[kind].hue;
}
/**
 * The ground no day has claimed, in its own map token.
 *
 * The route is drawn in full BEFORE any day colours it — see renderLegs — and the stretch
 * outside the itinerary wears this. Grey rather than a category colour, for the reason the
 * elevation chart gives its unassigned tail the same token: it is precisely the part of
 * the route that has no day to belong to yet.
 */
const GROUND = "var(--map-route-ground)";
/** the ground's one line, and the days' lines (each feature's `day` its index) */
const ROUTE = "route";
const LEGS = "route-legs";
/** the way the walk goes, on both */
const ARROWS = "route-arrows";
const legId = (day: number) => `route-leg-${day}`;
const casingId = (day: number) => `route-leg-casing-${day}`;

/** a stroke of the route: round at its joins and ends, as a line drawn by hand is */
function stroke(id: string, src: string, color: string, width: number, day?: number): LayerSpecification {
  return {
    id,
    type: "line",
    source: src,
    ...(day == null ? {} : { filter: ["==", ["get", "day"], day] }),
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": color,
      "line-width": width,
      // a picked day's others fade off rather than vanish (applyFocus)
      "line-opacity-transition": { duration: motionIsInstant() ? 0 : springCss("fade").duration, delay: 0 },
    },
  };
}

/**
 * The route's sources and its ground, put on the map's style whenever one loads: at first,
 * and again after a change of scheme or unit swaps the style and everything on it.
 *
 * THE WHOLE TRACK, FIRST, as ground. The legs are cut from the itinerary, so a route with no
 * days planned yet had no legs — and the map drew nothing but its two end pins on a sheet of
 * contours. A file imported a minute ago, the one moment a person most wants to see where the
 * line goes, was the moment the map had the least to show. The ground is one line of the full
 * geometry in the neutral above; each day's leg then lands exactly over its stretch of it
 * (renderLegs), so what stays visible is what nobody has claimed. Casing under fill, the same
 * two strokes a leg is made of, so the unclaimed stretch reads as a leg that has no day rather
 * than as a different kind of line.
 *
 * Over the ground, its roads and its buildings, and UNDER ITS NAMES (namesFrom), as a phone's
 * own map draws a route (Ryan, 2026-12-08: "should we allow names to draw over the map line?").
 * It was over them all, as the loudest mark here, and cut through the name of every village the
 * walk passes; the names' halos keep both readable. The circle round you over the route, faint
 * enough to read it through.
 */
function addOurLayers() {
  if (!map) return;
  for (const id of [ROUTE, LEGS, HALO, ARROWS, ROOM]) map.addSource(id, { type: "geojson", data: collection() });
  const ground = strokesOf(GROUND);
  map.addLayer(stroke("route-ground-casing", ROUTE, ground.edge, 7), namesFrom);
  map.addLayer(stroke("route-ground", ROUTE, ground.line, 4), namesFrom);
  map.addLayer({ id: HALO, type: "fill", source: HALO, paint: { "fill-color": paint("var(--map-here-halo)") } }, namesFrom);
  map.addLayer(
    {
      id: HALO_EDGE,
      type: "line",
      source: HALO,
      paint: { "line-color": paint("var(--map-here-halo-edge)"), "line-width": 1 },
    },
    namesFrom,
  );
  map.addLayer(arrowLayer(ARROWS), namesFrom);
  // last, so it is the top of the style, whose labels are placed first (renderRoom)
  map.addLayer({
    id: ROOM,
    type: "symbol",
    source: ROOM,
    layout: {
      "icon-image": ["get", "img"],
      "icon-anchor": ["get", "anchor"],
      "icon-offset": ["get", "offset"],
      "icon-allow-overlap": true,
      "icon-ignore-placement": false,
      "icon-rotation-alignment": "viewport",
      "icon-pitch-alignment": "viewport",
    },
  });
  roomKey = "";
  styled = true;
  // the edit's line and anchors, over everything, on every style the map loads while editing
  edit.addLayers(map);
  legDays = [];
  renderLegs();
  renderHere();
  declutter();
  onStyle();
  if (veilDue) liftVeil();
}

/**
 * ROOM FOR OUR MARKS AMONG THE MAP'S OWN NAMES (Ryan, 2026-12-08, of a hotel's name across a
 * town's: "some unfortunate collisions"). The pins and their names are DOM over the map, and the
 * map's labels can't see them, so a town's name printed straight through a hotel's. So each pin
 * standing, each dot and each name shown keeps a box of its size at its place in an invisible
 * layer at the top of the style: MapLibre places the labels of the top layer first and fits the
 * rest around them, so the ground's names give way to ours, as a phone's own map's do to its pins.
 * The boxes are blank images of their size (one per size, made as needed), and the layer is only
 * rewritten when one of them changes, not on every frame of a zoom.
 */
const ROOM = "pin-room";
type Room = { at: { lng: number; lat: number }; w: number; h: number; side?: "left" | "right" };
let roomKey = "";
function renderRoom(rooms: Room[]) {
  if (!map || !styled) return;
  const size = (r: Room) => [Math.max(1, Math.ceil(r.w)), Math.max(1, Math.ceil(r.h))] as const;
  const key = rooms.map((r) => `${r.at.lng},${r.at.lat},${size(r).join("x")},${r.side ?? ""}`).join(";");
  if (key === roomKey) return;
  roomKey = key;
  const m = map;
  const features = rooms.map((r) => {
    const [w, h] = size(r);
    const img = roomImage(m, w, h);
    // a name's box stands off the pin's middle by half the pin and the gap, on its side
    const dir = r.side === "right" ? 1 : r.side === "left" ? -1 : 0;
    return {
      type: "Feature" as const,
      properties: { img, anchor: (["right", "center", "left"] as const)[dir + 1], offset: [dir * NAME_REACH_PX, 0] },
      geometry: { type: "Point" as const, coordinates: [r.at.lng, r.at.lat] },
    };
  });
  source(ROOM)?.setData(collection(features));
}

/**
 * Draw (or redraw) the route: the whole track as ground, then one coloured line per day
 * over it, each its own pair of layers (casing, then line) so a picked day can fade the rest.
 *
 * The CASING first, so every coloured leg is drawn on top of it.
 *
 * Standard cartography, and here it is load-bearing rather than decorative: the ground under
 * the route has its own contours, streams and paths, and the route has to stay findable exactly
 * where the map is most detailed, which is the ground you most wanted to look at.
 *
 * THE DAY'S OWN COLOUR, AT ANOTHER VALUE, not white. White separated the route from the
 * sheet and cost the day its edge: the leg read as a coloured line laid inside a white
 * one, two marks where there is one thing. The same hue at another value keeps the whole
 * stroke belonging to its day, and it separates just as well, because what a contour line
 * needs distinguishing from is a VALUE, not a colour: darker by day, lighter by night, on
 * the mid-grey night ground where a dark edge reads as a shadow (strokesOf).
 */
function renderLegs() {
  if (!map || !styled) return;
  const m = map;
  // while the route is being edited, the edit's line is the route (useRouteMapEdit)
  const track = editing.value ? [] : points.value;
  source(ROUTE)?.setData(collection(track.length >= 2 ? [lineFeature(track)] : []));
  for (const day of legDays) for (const id of [legId(day), casingId(day)]) if (m.getLayer(id)) m.removeLayer(id);
  const legs = editing.value ? [] : dayLegs.value;
  source(LEGS)?.setData(collection(legs.map((l) => lineFeature(l.points, { day: l.day - 1 }))));
  legDays = legs.map((l) => l.day - 1);
  // under the circle round you, over the ground
  const ink = legs.map((l) => strokesOf(l.color));
  legs.forEach((l, i) => m.addLayer(stroke(casingId(l.day - 1), LEGS, ink[i]!.edge, 7, l.day - 1), "here-halo"));
  legs.forEach((l, i) => m.addLayer(stroke(legId(l.day - 1), LEGS, ink[i]!.line, 4, l.day - 1), "here-halo"));
  renderArrows();
  applyFocus();
}

/**
 * WHICH WAY THE WALK GOES (utils/routeArrows): arrows along each day's leg in its own colour, and
 * along the ground no day has claimed in the ground's. A picked day (focusDay) is drawn as a walk
 * of its own, so its arrows are too: the way back it shares with another day is one way that day.
 * Only on the map filling the window, where the route is being read closely: on the page's small
 * one they were more marks than line (Ryan, 2026-12-21).
 */
function renderArrows() {
  if (!map || !styled) return;
  const leg = focusLeg.value;
  // the edit's line has its own (useRouteMapEdit), and a picked day with no walking has none
  if (!headedOpen.value || editing.value || (props.focusDay != null && !leg)) return void source(ARROWS)?.setData(collection());
  if (leg) return void source(ARROWS)?.setData(arrowsAlong(map, leg.points, [{ fromM: 0, toM: Infinity, ink: inkOf(leg.color) }]));
  const days = dayLegs.value.map((l) => ({ fromM: onLine(l.fromM), toM: onLine(l.toM), ink: inkOf(l.color) }));
  const unclaimed = between(days).map((s) => ({ ...s, ink: inkOf(GROUND) }));
  source(ARROWS)?.setData(arrowsAlong(map, points.value, [...days, ...unclaimed]));
}

/** the credit's line, open or folded to its (i): MapCredit draws it, and any move of the reader's folds it */
const { open: creditOpen, foldOnceSeen } = useMapCredit();

/**
 * The route's own pointer, on a plan you can edit: a tap on any of it, claimed or not, drops a
 * pin (onMapClick), and it has to say so. Nothing else: a day's name used to follow the mouse
 * along its leg ("Day 2"), and went (Ryan, 2026-12-08: "seems like we can delete the day
 * hover"); the day's colour is the chips' under the map, and it said nothing on a phone.
 */
function onHover(e: MapMouseEvent) {
  if (edit.hover(e)) return;
  if (!map || !styled || props.readonly || coarsePointer()) return;
  const focus = props.focusDay ?? null;
  const shownDays = legDays.filter((d) => focus == null || d === focus);
  const layers = [...shownDays.map(legId), "route-ground"].filter((id) => map!.getLayer(id));
  const { x, y } = e.point;
  const hits = layers.length
    ? map.queryRenderedFeatures(
        [
          [x - 4, y - 4],
          [x + 4, y + 4],
        ],
        { layers },
      )
    : [];
  map.getCanvas().style.cursor = hits.length ? "pointer" : "";
}

/**
 * PLACING: a tap on the route drops a pin there. No mode to switch on first: "Add a
 * waypoint" used to arm one day's stretch and dim the rest, two presses and a dimmed map
 * for what is one gesture on the thing itself (Ryan, 2026-12-06: "I should be able to just
 * do it directly on the map"). A pin's day is read off where it sits, so a tap needs no
 * day to belong to.
 *
 * Bound to the map rather than to the route's layers, because a 4px stroke is a poor target
 * on a phone: the tap is projected onto the line, and it counts if it landed within a
 * fingertip of it (TAP_REACH_PX). Anywhere further off is a tap on the terrain, which places
 * nothing. A drag never reaches here (MapLibre makes no click of a pan), a press on a mark
 * stops at the mark (pressable), and a mis-tap costs one press: the new pin opens its popup,
 * Remove and all.
 */
function onMapClick(e: MapLayerMouseEvent | MapMouseEvent) {
  if (editing.value) return edit.onTap(e);
  if (props.readonly || lift.suppressed() || !map) return;
  // `lon`, not MapLibre's `lng` — the app's own LatLon shape
  const at = nearestAlongM(points.value, { lat: e.lngLat.lat, lon: e.lngLat.lng }, cum.value);
  const on = pointAlong(points.value, at, cum.value);
  if (!on) return;
  const p = map.project([on.lon, on.lat]);
  if (Math.hypot(p.x - e.point.x, p.y - e.point.y) > TAP_REACH_PX()) return;
  openPlacedAt = Math.round(at);
  emit("place", openPlacedAt);
}

/** The +/− at the top left, ours (MapLibre's own control is its icons in its dress), and
 *  which of them has anywhere left to go. */
const zoomRoom = ref({ in: true, out: true });
function syncZoom() {
  if (!map) return;
  const z = map.getZoom();
  zoomRoom.value = { in: z < map.getMaxZoom() - 0.01, out: z > map.getMinZoom() + 0.01 };
}
/** a press of + or −: a move of the reader's, so the view is theirs from here */
function zoomBy(step: 1 | -1) {
  if (!map) return;
  const opts = { animate: !motionIsInstant() };
  if (step > 0) map.zoomIn(opts);
  else map.zoomOut(opts);
}

/**
 * THE COMPASS, under the bar at the top right (Ryan, 2026-12-08: "can the user rotate the map
 * view? if not, we need to allow this"). The map turns with two fingers, a right-button or ⌘/Ctrl
 * drag, Shift and the arrow keys, or a drag round the compass's own dial; the dial turns with it,
 * its red mark on north, and the letter in its middle says which way is up. A press turns the
 * map back to north. Turned, it shows everywhere; facing north, only where a pointer can find
 * it by dragging it (the CSS), as a phone's own map keeps it out of the way until the map turns.
 */
const bearing = ref(0);
function turnNorth() {
  if (map) springTo(map, { bearing: 0 }, moveMs());
}
const trackpad = new AbortController();

const { tilted, setTilt, warmRelief, queueSettle, newMap, onPitch, onStyle } = useMapTilt({ map: () => map, styled: () => styled, editing });

/**
 * The map filling the window.
 *
 * A 320px strip is fine for reading the shape of a walk and poor for PLACING on it: at
 * whole-route zoom a day's leg is a couple of centimetres of switchbacks, and a fingertip
 * covers a mile of it. Expanding is what makes the tap accurate, so it belongs next to the
 * gesture rather than in a menu.
 *
 * A FIXED OVERLAY, not the Fullscreen API. Real fullscreen takes over the display and
 * leaves the page behind it unreachable — including the day rows the pins it drops are
 * listed in — and it's the one browser mode where an escape hatch can be genuinely hard to
 * find on a laptop. A fixed panel keeps the app's own chrome available and the app's own
 * Escape working.
 */
const expanded = ref(false);
/** Which way the last press went: open from the moment the map starts to grow, closed from the
 *  moment it starts back, where `expanded` (the layout) stays open until the map has landed in
 *  the page. The expand button follows this, so its arrows turn as the map does, not after. */
const headedOpen = ref(false);
watch(headedOpen, renderArrows);
/** How many expands or closes are carrying the map between the page and the window. While one
 *  is, the camera is its own, and the resizes it causes are no reader's to re-frame for (the
 *  ResizeObserver in draw). */
let reshaping = 0;
/** The frame's element, so the animation can measure where the map actually is. */
const frameEl = useTemplateRef<HTMLElement>("frameEl");
/** The hole the frame leaves in the page while it is fixed, so nothing below it jumps. */
const parkedH = ref(0);

/**
 * WHO A GESTURE BELONGS TO, the page or the map.
 *
 * A finger is the map's, inline or expanded: one pans it and two pinch and turn it, as on a
 * phone's own map (Ryan, 2026-12-08: "On mobile I can't pan the map without two fingers"). It
 * was the page's while the map sat in the page (MapLibre's cooperative gestures), so a swipe
 * down to the days could cross the map's strip; now a swipe that starts on the map moves it.
 *
 * A wheel zooms the map (Ryan, 2026-12-21: "can you allow scroll zoom on map"). Inline, that's
 * once the cursor has been moved on it: a page scrolled with a wheel, or two fingers on a
 * trackpad, doesn't stop to zoom the map that passes under a cursor nobody moved (onWheel).
 * With ⌘ or Ctrl held, which is also how a trackpad reports a pinch, it always does. Expanded,
 * the map IS the page, and the wheel zooms it. A mouse drags the map either way: a drag is the only way a mouse
 * pans, and it takes no scroll from anyone.
 *
 * Every place that hands the map its gestures goes through here, so a pin's lift (which
 * stills the map while it moves) can't leave the map without its drag, or give it one back
 * while the pin is still moving.
 */
function syncGestures() {
  if (!map || lift.lifting()) return;
  map.dragPan.enable();
  map.scrollZoom.enable();
}
/** where the cursor was first seen on the map since the page last scrolled, and whether it has
 *  been moved on it since: a page scrolling under a still cursor sends its moves too, all from the
 *  one place */
let cursorAt: { x: number; y: number } | null = null;
let aimed = false;
function onCursor(e: PointerEvent) {
  if (e.pointerType === "touch" || aimed) return;
  cursorAt ??= { x: e.clientX, y: e.clientY };
  aimed = Math.hypot(e.clientX - cursorAt.x, e.clientY - cursorAt.y) > AIM_PX;
}
function unaim() {
  cursorAt = null;
  aimed = false;
}
useWindowEvent("scroll", unaim, { passive: true });
/** a cursor nudged by less than this hasn't been moved */
const AIM_PX = 4;
/** wheel events closer than this are one turn of it, a trackpad's glide included */
const WHEEL_TURN_MS = 200;
let wheelAt = -Infinity;
let wheelIsMaps = false;
/** Whose a wheel over the inline map is, decided as the turn starts and kept until it ends. One
 *  that would zoom out a map already all the way out is the page's, or there'd be no scrolling
 *  past it. Set as it passes the frame on its way down (a capture), before MapLibre's own handler
 *  on the canvas reads it. */
function onWheel(e: WheelEvent) {
  if (!map || expanded.value) return;
  if (e.timeStamp - wheelAt > WHEEL_TURN_MS) wheelIsMaps = aimed && (e.deltaY < 0 || zoomRoom.value.out);
  wheelAt = e.timeStamp;
  if (wheelIsMaps || e.ctrlKey || e.metaKey) map.scrollZoom.enable();
  else map.scrollZoom.disable();
}
/**
 * The animated clip, as its four insets and its corner (the --clip-* properties, registered in
 * main.scss so they move as lengths). Null at rest, so nothing is clipped. The bars over the
 * map read the same insets, so they ride the window's edges as it opens and closes (Ryan,
 * 2026-12-08: "make sure zoom controls and expand contract etc move with the expand collapse
 * animation"), where they had jumped to the window's corners and waited for it to arrive.
 */
const clip = ref<Record<string, string> | null>(null);
/** the clip's first frame, put where the map stands with no transition, so it starts there */
const clipStart = ref(false);

// On the WINDOW, not the figure: Escape has to work wherever the focus happens to be, the
// map's own canvas included, because it is the way out.
function onKeydown(e: KeyboardEvent) {
  // a dialog over the map has its own keys (a file's "Replace the route?")
  if ((e.target as Element | null)?.closest?.("[role='dialog']")) return;
  if (editing.value) return onEditKey(e);
  if (e.key === "Escape") setExpanded(false);
}
/** While the route is being edited: ⌘Z and ⇧⌘Z (or Ctrl), and Escape leaves it, as shrinking the
 *  map does: every change is already saved. */
function onEditKey(e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey;
  // out of the path selected first, and then of the edit
  if (e.key === "Escape") return edit.selected.value != null ? edit.select(null) : void edit.leave();
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) edit.redo();
    else edit.undo();
  } else if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    edit.redo();
  }
}

/** Two frames, so the browser paints the starting value before the transition begins. */
const twoFrames = () =>
  new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** a length on the page as the browser paints it: on a whole pixel of the screen. A box can lie
 *  between two (a centred column, a height in svh) and its map is still drawn on one. Handed over
 *  at the box's own fraction, the picture hopped by the difference as the map opened and landed. */
const painted = (px: number) => Math.round(px * devicePixelRatio) / devicePixelRatio;
/** how far in from each of the window's edges a box on the page stands. clientWidth, not innerWidth:
 *  the expanded frame is fixed to the LAYOUT viewport, and innerWidth also counts a classic
 *  scrollbar's column (Windows, Linux) — the clip then started 15px short of the parked map's
 *  right edge. */
const windowInsets = (r: DOMRect): Pad => ({
  top: painted(r.top),
  right: document.documentElement.clientWidth - painted(r.right),
  bottom: window.innerHeight - painted(r.bottom),
  left: painted(r.left),
});
/** Where a given box sits, written as the clip that would reveal exactly it; none, the whole
 *  window, square. */
function insetOf(r?: DOMRect): Record<string, string> {
  if (!r) return { "--clip-t": "0px", "--clip-r": "0px", "--clip-b": "0px", "--clip-l": "0px", "--clip-round": "0px" };
  const at = windowInsets(r);
  return {
    "--clip-t": `${at.top}px`,
    "--clip-r": `${at.right}px`,
    "--clip-b": `${at.bottom}px`,
    "--clip-l": `${at.left}px`,
    "--clip-round": "var(--routemap-corner)",
  };
}

/**
 * THE PICTURE MOVES WITH ITS WINDOW. The map is full size the moment it opens, so on its own the
 * route jumped on the first frame to where the whole window frames it, inside a window still the
 * size of the page's map (Ryan, 2026-12-08: "the continuity of the map between collapsed and
 * expanded could use some work"). So the camera first stands the picture exactly where it stood
 * in the page, then glides to where it is going on the clip's own spring, and closing runs the
 * same the other way.
 */
/** a window point (the middle of a box on the page) as the map's own, inside its border */
function mapPoint(x: number, y: number): [number, number] {
  const host = map!.getContainer();
  const r = host.getBoundingClientRect();
  return [x - r.left - host.clientLeft, y - r.top - host.clientTop];
}
/** The middle of the page's map standing in the box `r`, as a window point: where MapLibre draws
 *  its centre, on a canvas of whole CSS pixels. */
const pageMiddle = (r: DOMRect) => ({
  x: painted(r.left) + Math.round(r.width) / 2,
  y: painted(r.top) + Math.round(r.height) / 2,
});
/** The camera that puts `c` at the window point x, y rather than in the map's middle. MapLibre
 *  works it out (an ease of no length, by its offset): on a leaning map the middle can't be
 *  mirrored across the glass, where the far side runs off to the horizon. */
function cameraAt(c: Camera, x: number, y: number): Camera {
  const m = map!;
  const host = m.getContainer();
  const [px, py] = mapPoint(x, y);
  m.easeTo({ ...c, offset: [px - host.clientWidth / 2, py - host.clientHeight / 2], duration: 0 }, OURS);
  const center = m.getCenter();
  m.jumpTo(c, OURS);
  return { center, zoom: c.zoom };
}
/** what the map frames (framing), as frame() would, inside a box `outer` in from the map's
 *  edges (the page's map, as a closing map lands in it) */
function fitCamera(outer?: Pad): Camera | undefined {
  const f = framing();
  return f ? fitClear(f.box, f.maxZoom, { outer }) : undefined;
}
/** a camera move of ours on the clip's beat and curve */
function glide(to: Camera, ms: number) {
  if (!map) return;
  springTo(map, to, ms, OURS);
  heading = ms > 0 ? to : null;
}
/**
 * Open and close, as the map GROWING OUT OF ITS OWN PLACE on the page.
 *
 * Animated with a clip, not with width and height, and that is what makes it affordable:
 * the frame jumps to full size in one step, so the map is told its new size exactly once,
 * and what moves is only the window we see it through. Animating the box instead would
 * mean re-measuring the map every frame — a burst of tile requests for a quarter-second of
 * motion, at tile servers we are a guest of.
 *
 * It also just reads better. The map is revealed rather than stretched, so the terrain
 * never distorts and the route never slides; it is the same picture, more of it.
 */
async function setExpanded(on: boolean) {
  // a second press while the map is still going back is the same press
  if (on === expanded.value || on === headedOpen.value || !frameEl.value) return;
  // an edit is left first, which shrinks the map in its turn (stopped)
  if (!on && editing.value) return;
  headedOpen.value = on;
  await (moving = move(on, frameEl.value));
}
/** the last open or close, until it lands, for an edit pressed during a close (startEdit) */
let moving: Promise<void> | undefined;
async function move(on: boolean, frameBox: HTMLElement) {
  reshaping++;
  try {
    await reshape(on, frameBox);
    // the observer reports the size this left the map at in the frame after, and that report
    // is still this move's
    await twoFrames();
  } finally {
    reshaping--;
  }
}
async function reshape(on: boolean, frameBox: HTMLElement) {
  const from = frameBox.getBoundingClientRect();
  const ms = reshapeMs();

  if (on) {
    parkedH.value = from.height;
    // where the picture stands in the page: its middle on the ground, and on the page
    const was = map ? { cam: { center: map.getCenter(), zoom: map.getZoom() }, ...pageMiddle(from) } : null;
    // The page lock is CSS: `html:has(.routemap.is-expanded)` (foundations/reset.scss)
    // holds the viewport still for exactly as long as the class is on.
    window.addEventListener("keydown", onKeydown);
    expanded.value = true;
    syncGestures(); // the map's gestures now that the map is the page
    await nextTick();
    // full size FIRST, and told about it once
    resize();
    // Where the picture is going, measured with the window open: the route framed while the view
    // is still ours, and once it is the reader's (someone who has zoomed into a col wants that col
    // bigger, not the whole route back), their own view brought to the window's middle.
    const to = touched ? was?.cam : fitCamera();
    // ...from where it stood in the page, and the window there with it
    if (was && to) map!.jumpTo(cameraAt(was.cam, was.x, was.y), OURS);
    else if (!touched) frame();
    paintNow();
    clipStart.value = true;
    clip.value = insetOf(from);
    await twoFrames();
    clipStart.value = false;
    clip.value = insetOf();
    if (was && to) glide(to, ms);
    return;
  }

  // CLOSING: the target is where the placeholder is standing NOW, not where the map was
  // when it opened. The page can be scrolled while the map is over it, and animating back
  // to a remembered rectangle would fly off to somewhere the map isn't. With no beat to
  // wait out (reduced motion) there's no slide to aim either: the map just goes back.
  const back = ms > 0 ? parkedEl.value?.getBoundingClientRect() : undefined;
  let settle: Camera | null = null;
  if (back) {
    const { x: bx, y: by } = pageMiddle(back);
    // The picture goes into the page's map as it will stand there: the route framed in it while
    // the view is ours, or what the reader has in the window's middle carried to its middle. A
    // page's map partly off the window has no frame to fit, and only closes.
    const outer = windowInsets(back);
    const inWindow = Object.values(outer).every((px) => px >= 0);
    let to: Camera | undefined;
    if (map && inWindow) {
      const now = { center: map.getCenter(), zoom: map.getZoom() };
      to = touched ? cameraAt(now, bx, by) : fitCamera(outer);
      if (to) glide(to, ms);
    }
    clip.value = insetOf(back);
    await new Promise<void>((r) => setTimeout(r, ms));
    // this timer can beat the glide's last frame, so the glide is landed here, unless the reader
    // has taken the map from it
    if (to && heading === to) map?.jumpTo(to, OURS);
    // where the window closed onto, on the ground: the parked map's middle
    if (map && inWindow) settle = { center: map.unproject(mapPoint(bx, by)), zoom: map.getZoom() };
  }
  expanded.value = false;
  clip.value = null;
  window.removeEventListener("keydown", onKeydown);
  await nextTick();
  resize();
  if (settle) map!.jumpTo(settle, OURS);
  else if (!touched) frame();
  paintNow();
}

const parkedEl = useTemplateRef<HTMLElement>("parkedEl");

/** The map's ground for the scheme: OpenFreeMap's style made a topographic one, or plain
 *  ground when it couldn't be had, with the route drawn either way. */
async function groundFor(s: MapScheme, first = false): Promise<StyleSpecification> {
  const base = await kit!.baseStyle(s);
  shown.value = base ? "ground" : "bare";
  namesFrom = undefined;
  dropVeil();
  if (!base) return bareStyle(paint("var(--map-bare)"));
  const style = topoStyle(base, { scheme: s, heights: heights.value, demTiles: kit!.demTiles, contourTiles: kit!.contourTiles(heights.value) });
  namesFrom = routeUnder(style.layers);
  // only the map's first ground is held back: a change of scheme or unit swaps one already there
  veilFadeMs = motionIsInstant() ? 0 : springCss("fade").duration;
  const under = first ? veiled(style, namesFrom, veilFadeMs) : null;
  held = under?.held ?? null;
  return under?.style ?? style;
}
/** The label the route is drawn under, over the ground's roads and buildings (routeUnder, addOurLayers). */
let namesFrom: string | undefined;

/**
 * THE GROUND COMES IN UNDER THE ROUTE, IN ONE PIECE. A map used to fill in a square of tiles at
 * a time, each as it arrived, with the names landing among them. Now it opens as the route and
 * its pins on plain ground in the ground's own colour (the box wears it before there is a map,
 * --routemap-ground), and the land, the roads and the names fade in together once the ground's
 * tiles are all in: the style's own layers under a veil and its names held clear, both let go
 * here (topoStyle's veiled).
 *
 * "All in" is MapLibre's own answer for the ground's source, asked each time one of its tiles
 * lands. The relief and the contours aren't waited for: they are a second host and a worker's
 * tracing, and they come in over a map already there. And NOT FOR EVER: past three seconds the
 * tiles show as they arrive, as they always did. Three, because the wait is for the signal this
 * is for: on a throttled 1.6 Mbps the ground of a route round Mount Hood took 2.3 s, and a wait
 * of one second had run out by then, so the squares came back exactly where they show most
 * (2026-12-09). A lift asked for before the style has loaded (a tab in the background runs no
 * frames) is made as it loads (addOurLayers).
 */
const GROUND_WAIT_MS = 3000;
/** the opacities the veil's style holds at nothing, to set back as it lifts; null with no veil up */
let held: Held[] | null = null;
/** how long the veil takes to fade: the app's fade, or no time at all where motion is off */
let veilFadeMs = 0;
let veilDue = false;
let veilTimer: ReturnType<typeof setTimeout> | undefined;
let stopVeilWatch: (() => void) | undefined;
function holdGround(m: GlMap) {
  const landed = (e: MapSourceDataEvent) => {
    if (e.sourceId === GROUND_SOURCE && m.isSourceLoaded(GROUND_SOURCE)) liftVeil();
  };
  m.on("sourcedata", landed);
  stopVeilWatch = () => m.off("sourcedata", landed);
  veilTimer = setTimeout(liftVeil, GROUND_WAIT_MS);
}
function liftVeil() {
  if (!held) return;
  if (!map || !styled) {
    veilDue = true;
    return;
  }
  const m = map;
  const was = dropVeil()!;
  // (a name MapLibre's types list by layer kind, and veiled took from that same list)
  for (const [layer, property, value] of was) m.setPaintProperty(layer, property as Parameters<GlMap["setPaintProperty"]>[1], value);
  m.setPaintProperty(VEIL, "background-opacity", 0);
  // taken off once it has faded, which leaves the style the one a restyle builds
  veilTimer = setTimeout(() => {
    if (map === m && m.getLayer(VEIL)) m.removeLayer(VEIL);
  }, veilFadeMs + 100);
}
/** The veil forgotten, lifted or not: its wait, its watch, and what it held. */
function dropVeil(): Held[] | null {
  clearTimeout(veilTimer);
  stopVeilWatch?.();
  stopVeilWatch = undefined;
  veilDue = false;
  const was = held;
  held = null;
  return was;
}

/**
 * The tiles not coming, once the style did: offline after the style was cached, or the
 * provider having a bad day. A few misses of the map's own tiles, not one (a single tile can
 * fail and the next arrive), and not the contours' (Mapterhorn is finer in some countries
 * than others, and a missing patch of contours is still a map).
 */
let misses = 0;
function onMapError(e: object) {
  // a tile's failure carries the source it was for; MapLibre's type for the event doesn't say so
  if ((e as { sourceId?: string }).sourceId !== GROUND_SOURCE || shown.value !== "ground") return;
  if (++misses >= 4) shown.value = "bare";
}

async function draw() {
  const mapHost = host.value;
  if (!mapHost) return;
  // MapLibre reads the container's size at construction. TrailPlanPanel lives behind a
  // v-if, so on the tick this mounts the element can still be zero-height. nextTick, then
  // resize, then watch the box for good.
  await nextTick();
  if (disposed || host.value !== mapHost) return;

  readScheme();
  schemeQuery?.addEventListener?.("change", readScheme);

  try {
    // with the ground's style for this scheme, asked for beside MapLibre and not after it
    kit = await loadMapKit(origins, scheme.value);
  } catch {
    if (!disposed) shown.value = "unloaded";
    return;
  }
  if (disposed || host.value !== mapHost) return;
  let style: StyleSpecification;
  try {
    style = await groundFor(scheme.value, true);
    // the two awaits above are where an unmount can slip in; past this line the map is real
    if (disposed || host.value !== mapHost) return;
    newMap();
    map = new kit.gl.Map({
      container: mapHost,
      style,
      maxZoom: MAX_ZOOM,
      minZoom: 1,
      // the credit is ours (the template): what the ground's licences ask for and no more
      attributionControl: false,
      // it turns (the compass, turnNorth) and it leans back (setTilt): two fingers drawn up or
      // down the glass, or the turning drag's own up and down
      pitchWithRotate: true,
      touchPitch: true,
      maxPitch: MAX_PITCH,
      // the ResizeObserver below sees every size the map's box takes, as one of ours
      trackResize: false,
    });
  } catch {
    // No WebGL: nothing can be drawn here, and the caption says so rather than leaving a grey box
    if (!disposed) shown.value = "none";
    return;
  }
  const m = map;
  // asked as the style starts to load, so an answer that beats it is where the map first stands
  void findTrail();
  // the dial follows the map round, and the pins' names look again, as a turn moves them past
  // one another
  m.on("rotate", () => {
    bearing.value = m.getBearing();
    queueDeclutter();
  });
  m.on("pitch", () => {
    onPitch();
    queueDeclutter();
  });
  // come to rest, by the lean's own end or the move's it was part of (queueSettle)
  m.on("pitchend", queueSettle);
  m.on("moveend", queueSettle);
  watchTrackpad(m, mapHost, trackpad.signal, turnNorth);
  // whenever a style loads, at first and after every swap: the route's layers go back on it
  m.on("style.load", addOurLayers);
  m.on("error", onMapError);
  if (held) holdGround(m);
  // A move not ours that moved the camera is the reader's. MapLibre's jump to each style's camera,
  // on a map left on the world, goes nowhere: OpenFreeMap's styles have none.
  let rested = cameraNow(m);
  m.on("moveend", (e) => {
    const was = rested;
    rested = cameraNow(m);
    if ((e as { ours?: boolean }).ours) heading = null;
    else if (rested.some((v, i) => v !== was[i])) touched = true;
    checkLost();
  });
  m.on("zoom", queueDeclutter);
  m.on("zoomend", syncZoom);
  // and the edit's bar says what the pen does at the zoom it has come to (useRouteMapEdit)
  m.on("zoomend", edit.onZoomEnd);
  m.on("click", onMapClick);
  m.on("mousemove", onHover);
  // a press while the route is being edited takes hold of it (useRouteMapEdit)
  m.on("mousedown", edit.onDown);
  m.on("touchstart", edit.onDown);
  m.on("movestart", (e) => {
    // the reader's own pan or zoom folds the credit (creditOpen); ours don't
    if (!(e as { ours?: boolean }).ours) creditOpen.value = false;
  });
  // and so does a tap on the map
  m.on("click", () => (creditOpen.value = false));
  if (frameEl.value) foldOnceSeen(frameEl.value);

  // Days don't have to cover the whole route, so this frames the TRACK rather than the
  // legs — fitting to the legs would crop the ground nobody has planned yet.
  frame();
  syncZoom();

  renderPins();
  renderPlaces();
  // AFTER the pins, so a pin standing on the route's last metre can't cover the flag
  renderFinish();
  // in case the pointer was already on the chart while the map was still loading
  renderTrace();
  renderBounds();
  // and in case the phone answered first
  renderHere();

  resize();
  ro = new ResizeObserver(([entry]) => {
    if (!map) return;
    // PUT AWAY, NOT RESIZED: the editor keeps its Trip tab mounted and hides it, and a
    // hidden map's box is 0×0. Framed to that, the route zoomed to nothing, every pin
    // stood up from its dot, and the next look at the tab framed it back — the zoom, the
    // tiles and seventeen pins shrinking to dots, replayed on every switch to Trip. The
    // box it comes back to is the one it left, so there is nothing to do either way.
    if (!entry?.contentRect.width || !entry.contentRect.height) return;
    resize();
    // A map framed at one height is cropped at another, and this one is inside a panel
    // that opens, a page that reflows and a window that resizes. A resize keeps the centre
    // and the zoom, so the route quietly loses its ends — re-frame while the view is still
    // ours. Not while the map is opening or closing: that move already knows where its
    // camera is going (setExpanded), and a re-frame here jumped the picture to its end on the
    // first frame of an open and snapped it again once a close had landed (Ryan, 2026-12-08:
    // "make sure the map fully resizes smoothly. Especially when settling from expanded").
    if (!touched && !reshaping) frame();
    paintNow();
  });
  ro.observe(mapHost);
}

/** The ground again in a new scheme or unit: the style swapped whole, the route put back on
 *  it as it loads (addOurLayers), and the marks' colours following the tokens by themselves. */
async function restyle() {
  if (!map || !kit) return;
  const style = await groundFor(scheme.value);
  if (!map) return;
  styled = false;
  misses = 0;
  map.setStyle(style, { diff: false });
}

onMounted(draw);

// Recut the legs when the itinerary changes. Only the lines are rebuilt, never the map —
// re-creating it would throw away the pan and zoom, which is the one piece of state here
// that belongs to the person looking at it.
watch(() => props.traceAt?.(), renderTrace);
watch(() => props.finishM, renderFinish);
watch(() => props.here?.fix, renderHere);
// A line about where you are lands at the map's foot, where the open credit runs: it folds
// the credit to its (i), as any other press on the map does (the locate button was one).
watch(
  () => props.here?.message,
  (message) => {
    if (message) creditOpen.value = false;
    // and the names keep out from under the line, wherever it now reaches (onFloatMoved), and a
    // card open as it arrives steps up off it (keepClear)
    queueDeclutter();
    void nextTick(() => popup && keepClear(popup));
  },
);
// the first fix since the button was pressed that isn't a continent away: from none to
// one. A rough first answer from the network can land far off; the next is the real one.
watch(
  () => props.here?.fix != null && props.here.fix.kind !== "far",
  (found, was) => {
    if (found && !was) showHere();
  },
);
// The finish redraws with them: whether it draws at all is read off the pins (a loop has
// a trailhead and no end), and redrawn after them it stays on top of any pin at its spot.
//
// Keyed on what a MARKER is made of — id, kind, position — and not on the array, nor
// deeply on its objects. The reducer edits a waypoint in place (ops.ts's updateWaypoint
// is an Object.assign on the stored row), so the panel's sorted copy keeps its identity
// across a rename and a shallow watch would miss a kind change; a deep one caught
// everything, a label edit included, and tore down and rebuilt every marker to redraw a
// word nothing on the map shows. The popup reads `w.label` live when it opens, so a
// rename needs no redraw at all — and a kind or a move changes this key and gets one.
const pinKey = computed(() => (props.waypoints ?? []).map((w) => `${w.id}:${w.kind}:${w.alongM}`).join("|"));
watch(pinKey, () => {
  renderPins();
  renderFinish();
});
// A pin renamed: its name beside it changes in place, and the declutter looks again, since a
// longer name may no longer fit. Not in pinKey, which would rebuild every marker, the open
// popup's included, for one word.
watch(
  () => (props.waypoints ?? []).map((w) => `${w.id}:${w.label ?? ""}`).join("|"),
  () => {
    for (const w of props.waypoints ?? []) {
      const marker = pins.get(w.id);
      if (marker) nameTag(marker.getElement(), w.label);
    }
    declutter();
  },
);

// A place added, moved by a new pick, renamed, given a kind or removed. Its name is in the
// key, unlike a pin's, because the popup's name is read when the marker is made, and so is
// its kind, which is its glyph. A new place in view is framed in, while the view is still
// ours.
const placeKey = computed(() => (props.places ?? []).map((p) => `${p.id}:${p.day}:${p.lat},${p.lon}:${p.kind}:${p.what}:${p.label}`).join("|"));
watch(placeKey, () => {
  renderPlaces();
  if (!touched) frame();
});

// a computed that returns a fresh array whenever its inputs change — nothing to watch
// deeply, the identity is the signal; and a night's kind is its marker's glyph. One
// watcher, so a change to both in one tick redraws the markers once.
watch([boundaries, () => props.nightKinds?.join("|")], renderBounds);

watch(dayLegs, renderLegs);

// The device turning dark at sunset, or the trip read in other units: the same map, its
// ground drawn again.
watch([scheme, heights], restyle);

// A day picked under the map is a request to see it, so the view is ours again: the map
// flies to it, or back out to the whole route. An open popup closes, on any pick: its
// pin has mostly faded with the other days, and one the day keeps is flown past with no
// room made for its card, which could land off the map's edge (Ryan, 2026-12-07). A name
// half-typed in it isn't lost: the press on the chip left the field first, which saved it.
watch(
  () => props.focusDay,
  () => {
    closePopup();
    renderArrows();
    applyFocus();
    touched = false;
    frame(true);
  },
);

// A route swapped for another (a new file imported while the plan is open) is a new view:
// the pan and zoom were onto ground the new route may not touch, so the view is ours
// again and the new route goes in frame.
//
// THE EDIT'S OWN LINE, saved as it's drawn, is the same route reshaped where the reader was looking,
// so the view stays whose it was (Ryan, 2026-12-08: "clicking done shouldn't zoom me out to the
// whole route map"): theirs is left where the editing was done, and one never moved by hand
// still keeps the whole route in frame.
watch(
  () => props.geometry,
  (geometry) => {
    const own = editing.value || (geometry ?? "") === ownLine;
    ownLine = null;
    if (!own) touched = false;
    // nor is it moved mid-edit, a stroke at a time
    if (!touched && !editing.value) frame();
  },
);

// what's said about a file stands along the foot, and the route it brought is framed clear of it
watch(
  () => props.file?.said,
  () => {
    if (!touched && !editing.value) frame();
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener("keydown", onKeydown);
  schemeQuery?.removeEventListener?.("change", readScheme);
  lift.cancel();
  edit.dispose();
  trackpad.abort();
  ro?.disconnect();
  dropVeil();
  if (declutterFrame) cancelAnimationFrame(declutterFrame);
  closePopup();
  map?.remove();
  map = null;
  pins.clear();
  bounds = [];
  placeMarks = [];
  me = trace = finish = null;
});
</script>

<template>
  <!--
    THE STATE CLASSES GO ON THE FIGURE, NEVER ON THE MAP CONTAINER. Vue patches a `:class`
    binding by writing the element's whole class attribute from what the template declares,
    and MapLibre adds classes of its own to the container it initialises (`maplibregl-map`,
    the touch and gesture ones) with its stylesheet scoped under them. A `:class` on that same
    element would wipe them the moment it changed.
  -->
  <figure
    class="routemap"
    :class="{ 'is-bare': shown === 'bare', 'is-expanded': expanded, 'is-readonly': readonly, 'is-night': scheme === 'dark', 'is-credit-open': creditOpen, 'is-editing': editing }"
    :style="{ '--routemap-ground': drawn ? groundColour(scheme) : 'var(--map-bare)' }"
  >
    <!-- The frame is what anything floating over the map is positioned against. It has to
         be its own element: the FIGURE also contains the caption below, so a control
         anchored to the figure's bottom edge landed under the map rather than on it. -->
    <!-- The hole the frame leaves behind while it is fixed. Without it the page below
         jumps up the moment the map opens and drops back when it closes, which is the
         one motion the animation is trying not to have. -->
    <div v-if="expanded" class="routemap__parked" ref="parkedEl" :style="{ height: `${parkedH}px` }" aria-hidden="true" />
    <div
      ref="frameEl"
      class="routemap__frame"
      :class="{ 'is-clipped': clip, 'is-clip-start': clipStart }"
      :style="clip ?? undefined"
      @transitionend="onFloatMoved"
      @wheel.capture="onWheel"
      @pointermove.passive="onCursor"
      @pointerleave="unaim"
    >
      <div ref="host" class="routemap__canvas" />
      <!-- no map to draw the route on: the route alone (the script's outline) -->
      <svg v-if="outline" class="routemap__outline" :viewBox="outline.viewBox" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <path v-for="(stroke, i) in outline.strokes" :key="i" :d="stroke.d" :stroke="stroke.color" :stroke-width="stroke.width" vector-effect="non-scaling-stroke" />
      </svg>
      <template v-if="drawn">
        <!-- TOP LEFT, a column as the right is. The zoom: + over −, in the bars' one dress (the
             CSS). Under it the pencil, and in its place while the route is being edited
             (useRouteMapEdit) the tools and then undo and redo, as a phone's own map keeps its
             controls at the edges. -->
        <div class="routemap__left">
          <div class="routemap__bar routemap__zoom">
            <button type="button" aria-label="Zoom in" title="Zoom in" :disabled="!zoomRoom.in" @click="zoomBy(1)">
              <SvgIcon :icon="IconPlusMedium" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out" :disabled="!zoomRoom.out" @click="zoomBy(-1)">
              <SvgIcon :icon="IconMinusMedium" aria-hidden="true" />
            </button>
          </div>
          <!-- Edit the route, which opens the map out to do it in. Where its tools then stand, so
               they arrive under the press. A bar of its own: the zoom is how the map is looked
               at, and this changes the route (Ryan, 2026-12-08: "can we make edit detached"). -->
          <div v-if="canEdit || editing" class="routemap__editing">
            <Transition name="unfold">
              <div v-if="canEdit && !editing" key="edit" class="routemap__bar routemap__edit">
                <!-- with a pointed tip while there's nothing to edit, out without a hover since a phone
                     has none: the glyph alone doesn't say a route can be drawn (Ryan, 2026-12-21). Until
                     it has been pressed once in this browser; then the name is the button's own, as the
                     other controls' are. No links in it: a file goes in from the tools it opens, or
                     dropped on the map -->
                <button
                  v-if="points.length < 2"
                  type="button"
                  class="routemap__draw"
                  :aria-label="drawName"
                  :title="penKnown ? drawName : undefined"
                  @click="startEdit(true)"
                >
                  <SvgIcon :icon="IconPencil2" aria-hidden="true" />
                  <span v-if="!penKnown" class="popover pointed" data-pointer="left">{{ drawName }}</span>
                </button>
                <button v-else type="button" aria-label="Edit the route" title="Edit the route" @click="startEdit()">
                  <SvgIcon :icon="IconPencil2" aria-hidden="true" />
                </button>
              </div>
              <div v-else-if="editing" key="tools" class="routemap__toolbars">
                <div class="routemap__bar routemap__tools" role="toolbar" aria-label="Route editing">
                  <Tooltip text="Drag the line onto a trail. Tap it to select it, or a point to take it out." preferred-placement="right">
                    <button type="button" :aria-pressed="edit.tool.value === 'drag'" aria-label="Drag the line" @click="edit.setTool('drag')">
                      <SvgIcon :icon="IconCursor1" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip :text="edit.segmentCount.value ? 'Draw from the route back onto it, or on from an end.' : 'Draw the hike along the trails.'" preferred-placement="right">
                    <button type="button" :aria-pressed="edit.tool.value === 'draw' || edit.tool.value === 'day'" aria-label="Draw a line" @click="edit.setTool('draw')">
                      <SvgIcon :icon="IconDraw" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip text="Draw straight, off the trails (or hold ⌥)" preferred-placement="right">
                    <button
                      type="button"
                      :aria-pressed="edit.free.value"
                      aria-label="Draw straight, off the trails"
                      @click="edit.free.value = !edit.free.value"
                    >
                      <SvgIcon :icon="StraightLineGlyph" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip text="Drag along the line to erase it." preferred-placement="right">
                    <button type="button" :aria-pressed="edit.tool.value === 'erase'" aria-label="Erase part of the line" @click="edit.setTool('erase')">
                      <SvgIcon :icon="IconEraser" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                <div class="routemap__bar">
                  <Tooltip text="Undo (⌘Z)" preferred-placement="right">
                    <button type="button" aria-label="Undo" :disabled="!edit.canUndo.value" @click="edit.undo()">
                      <SvgIcon :icon="IconStepBack" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip text="Redo (⇧⌘Z)" preferred-placement="right">
                    <button type="button" aria-label="Redo" :disabled="!edit.canRedo.value" @click="edit.redo()">
                      <SvgIcon :icon="IconStepForwards" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                <!-- the whole route from a file, apart from the tools that shape it by hand -->
                <div v-if="file" class="routemap__bar">
                  <Tooltip :text="`${fileLabel}, or drop one on the map.`" preferred-placement="right">
                    <button type="button" :aria-label="fileLabel" @click="fileInput?.click()">
                      <SvgIcon :icon="IconFileArrowLeftIn" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <input ref="fileInput" type="file" hidden :accept="ROUTE_FILE_ACCEPT" @change="pickFile" />
                </div>
              </div>
            </Transition>
          </div>
        </div>
        <Transition name="lift">
          <DayPlaceInput v-if="asks" class="routemap__search" seek value="" :near="null" placeholder="Search map" label="Search map" @found="seekPlace" />
        </Transition>
        <MapCredit v-model:open="creditOpen" />
      </template>
      <!-- TOP RIGHT: the expand button, and under it the location button. One bar, as the
           zoom is in the other corner; under it the tilt, and the compass. -->
      <div class="routemap__right">
        <div class="routemap__bar routemap__controls">
          <!-- The way out of drawing too, with every change already saved (Ryan, 2026-12-21: "I don't
               love done … I like shrink though"). -->
          <button
            type="button"
            class="routemap__expand"
            :class="{ 'is-in': headedOpen }"
            :aria-pressed="headedOpen"
            :aria-label="headedOpen ? 'Shrink the map back into the page' : 'Expand the map to fill the window'"
            :title="headedOpen ? 'Shrink the map' : 'Expand the map'"
            @click="editing ? edit.leave() : setExpanded(!headedOpen)"
          >
            <SvgIcon :icon="IconExpandSimple" aria-hidden="true" />
          </button>
          <!-- Under the expand button, the corner's other control. Pressed, it asks the browser
               where the phone is, and pressed again it forgets (app/composables/useHere). -->
          <button
            v-if="here"
            type="button"
            class="routemap__locate"
            :aria-pressed="locating"
            :aria-label="locating ? 'Stop showing where you are' : 'Show where you are on the map'"
            :title="locating ? 'Hide my location' : 'Show my location'"
            @click="emit('locate')"
          >
            <SvgIcon :icon="IconCompassPointer" aria-hidden="true" />
          </button>
        </div>
        <!-- The tilt (setTilt), over the compass, the two that turn and lean the camera: 3D leans
             the map back, and it reads 2D while it leans. It trades sides with the pencil, so
             neither column is the longer (Ryan, 2026-12-09: "the right side of icons is a little
             long vs the left"). Away while the route is being edited. -->
        <div v-if="drawn && shown === 'ground' && !editing" class="routemap__bar routemap__tilt">
          <button
            type="button"
            :aria-pressed="tilted"
            :aria-label="tilted ? 'Look straight down on the map' : 'Tilt the map to see the terrain'"
            :title="tilted ? 'Flat map' : 'Tilt the map'"
            @pointerenter="warmRelief()"
            @pointerdown="warmRelief()"
            @focus="warmRelief()"
            @click="setTilt(!tilted)"
          >
            <!-- both words, one over the other, the button's edges their window: the strip
                 slides up to show 2D and back down to show 3D (the CSS) -->
            <span class="routemap__tilt-word" :class="{ 'is-tilted': tilted }" aria-hidden="true">
              <span class="routemap__tilt-strip"><span>3D</span><span>2D</span></span>
            </span>
          </button>
        </div>
        <!-- The way back to the route (checkLost), over the compass, whose place is empty while
             the map faces north -->
        <Transition name="regain">
          <div v-if="lost" class="routemap__bar">
            <button type="button" class="routemap__reframe" :aria-label="lostTitle" :title="lostTitle" @click="reframe">
              <SvgIcon :icon="RouteGlyph" aria-hidden="true" />
            </button>
          </div>
        </Transition>
        <MapCompass v-if="drawn" :bearing="bearing" @turn="(to) => map?.setBearing(to)" @north="turnNorth" />
      </div>
      <!-- What the position means for the plan, over the map rather than under it, so it
           stays in sight with the map filling the window, which is how it's read on a
           phone on the trail. At the foot, in the middle, clear of the credit's corner. -->
      <p v-if="footLine && !$slots.filenote" class="routemap__here" role="status">{{ footLine }}</p>
      <Transition name="dropin">
        <div v-if="dropping" class="routemap__drop" :class="{ 'is-over': dropping === 'target' }" aria-hidden="true"><span>Drop a map file here</span></div>
      </Transition>
      <Teleport v-if="backTag" :key="backTag.at" :to="backTag.el">
        <Transition name="sprout" appear @after-leave="backGone">
          <button v-if="backShown" type="button" class="popover pointed routemap__back" :data-pointer="backUnder ? 'top' : 'bottom'" :disabled="edit.busy.value" @click="edit.doubleBack()">
            <SvgIcon :icon="IconArrowsRightLeft" aria-hidden="true" />
            Double back?
          </button>
        </Transition>
      </Teleport>
      <!-- EDITING THE ROUTE (useRouteMapEdit): at the foot, its days and their lines. Its
           tools are in the left column, under the zoom. -->
      <Transition name="rise">
        <div v-if="editing && (edit.note.value || edit.dayList.value.length || edit.path.value)" ref="editBar" class="routemap__editbar">
          <!-- Nothing here says a route is being found: the line says so itself, straight and
               dashed to the finger until its way along the trails comes, and words flashed in and
               out on every move of a drag (Ryan, 2026-12-08: "the finding a trail state can flash
               in too much"). -->
          <Transition name="swap">
            <RoutePathPanel
              v-if="edit.path.value"
              :path="edit.path.value"
              :days="edit.dayCount.value"
              :unit="distanceUnit ?? 'km'"
              @split="edit.split"
              @remove="edit.removePath"
              @back="edit.select(null)"
            />
            <RouteDayLines
              v-else-if="edit.dayList.value.length"
              :rows="edit.dayList.value"
              :lengths-m="edit.segments.value.map((s) => s.lengthM)"
              :picked="edit.picked.value"
              :unit="distanceUnit ?? 'km'"
              @draw="edit.drawDay"
              @select="edit.select"
              @light="edit.light"
            />
          </Transition>
          <!-- only what the edit has to say: how a tool works is its tooltip's -->
          <p class="routemap__editnote" role="status">{{ edit.note.value }}</p>
        </div>
        <!-- in the same place and dress, what became of a file -->
        <div v-else-if="!editing && $slots.filenote" class="routemap__editbar routemap__filenote">
          <slot name="filenote" />
        </div>
      </Transition>
    </div>
    <!-- The FAILURE, and only that: it is the reason the picture above looks wrong, and it
         has to arrive unasked. The gestures sat here behind a (?) and went (Ryan,
         2026-12-06: "remove this"); tapping the route and holding a pin are found by
         doing them. -->
    <figcaption v-if="shown === 'bare'" class="routemap__note">Map tiles couldn’t load.{{ points.length >= 2 ? " The route is still drawn." : "" }}</figcaption>
    <figcaption v-else-if="shown === 'unloaded'" class="routemap__note">The map couldn’t load. It needs a connection the first time it opens.</figcaption>
    <figcaption v-else-if="shown === 'none'" class="routemap__note">This browser couldn’t draw the map.</figcaption>
  </figure>
</template>

<style lang="scss" src="~/assets/styles/routemap/popup.scss"></style>
<style lang="scss" src="~/assets/styles/routemap/pins.scss"></style>
<style lang="scss">
// NOT scoped: MapLibre builds its own DOM (the canvas, the markers' wrappers, the popups), and
// scoped styles can't reach elements Vue didn't render.

// THE MAP FOLLOWS THE THEME. Its ground is drawn in the device's light or dark mode
// (utils/topoStyle), so everything drawn over it — the pins, the cards, the bars — takes the
// page's own tokens, and the --map-* roles (foundations/tokens.scss) have a value for each
// scheme. Until the vector map (2026-12-07) the ground was a raster that stayed light, and the
// figure carried `scheme-light` to hold every mark over it light too.

.routemap__canvas {
  // Near half the window, so a tall one isn't given a strip its controls cover (Ryan,
  // 2026-12-21: "perhaps it needs some viewport sizing"). The small viewport's height, which
  // holds still as a phone's bars come and go.
  height: clamp(calc(320 * var(--px)), 45svh, calc(560 * var(--px)));
  width: 100%;
  // Concentric with the bars in its corners (--routemap-corner, below), so the map's
  // edge runs round them at one distance.
  border-radius: var(--routemap-corner);
  overflow: hidden;
  // THE GROUND'S OWN COLOUR, before there is a map (the figure's --routemap-ground, from the
  // style's palette): the map opens as its route on plain ground in this colour and the land
  // fades in under it (liftVeil), so a box in any other colour was a flash between the two.
  // Where no map came it is the plain ground a map without tiles is drawn on (--map-bare), under
  // the route's outline: one look for "the route, and no land".
  background: var(--routemap-ground, var(--background-secondary));
  // Its own stacking context, under the app's own popovers and dialogs, and under the bars
  // drawn over it (z-index 1, below), whatever MapLibre stacks inside it.
  z-index: 0;
  isolation: isolate;
  // the frame is a flex row (below) and the map is the whole of it
  flex: 1;
}

// THE ROUTE WHERE NO MAP CAME (the script's outline): over the box, whole and centred in it,
// with the room a map's fit leaves round a route. Its strokes are in screen pixels
// (non-scaling), round at their joins and ends as the map's are.
.routemap__outline {
  position: absolute;
  inset: var(--space-4);
  width: calc(100% - 2 * var(--space-4));
  height: calc(100% - 2 * var(--space-4));
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

// the anchor for anything drawn OVER the map — never the figure, which is taller
.routemap__frame {
  position: relative;
  // A STACKING CONTEXT OF ITS OWN, so the bars' z-index orders them over the map and not
  // against the whole page: scrolled up under the sticky top bar, the expand button once drew
  // on top of it. Isolated, the frame is one layer to everything outside it. (Expanded, the
  // frame takes its own z-index below, which still stands.)
  isolation: isolate;
  display: flex;
}
// The clip is what animates, as its insets and corner (the --clip-* lengths). See setExpanded:
// the frame is full size from the first frame, so the map is measured once and only the window
// onto it moves; the bars ride the same insets (below). Only while it is open or closing: back in
// the page the insets go to nothing at once. (reduced-motion is handled by the global duration
// kill-switch, main.scss)
//
// AN EXCEPTION TO THE KEYBOARD RULE (atoms/modality.scss), as the weight bar is: Escape eases the
// map home rather than cutting it away (reshapeMs). So its beat is the spring's true length,
// which that rule leaves alone, and the zeroed one only under reduced motion.
.routemap {
  --routemap-move-dur: var(--spring-move-dur);

  @media (prefers-reduced-motion: no-preference) {
    --routemap-move-dur: var(--spring-move-len);
  }
}
.routemap.is-expanded .routemap__frame {
  transition:
    --clip-t var(--routemap-move-dur) var(--spring-move),
    --clip-r var(--routemap-move-dur) var(--spring-move),
    --clip-b var(--routemap-move-dur) var(--spring-move),
    --clip-l var(--routemap-move-dur) var(--spring-move),
    --clip-round var(--routemap-move-dur) var(--spring-move);
}
.routemap .routemap__frame.is-clip-start {
  transition: none;
}
.routemap__frame.is-clipped {
  clip-path: inset(var(--clip-t) var(--clip-r) var(--clip-b) var(--clip-l) round var(--clip-round));
}

/* EXPANDED: the FRAME takes the window, and the figure stays exactly where it was.
   Fixing the figure instead pulled it out of flow and the whole page reflowed around it —
   see .routemap__parked. Fixed rather than the Fullscreen API; see `expanded`. The
   z-index sits above the page and below nothing else the app puts up, because while
   this is open it IS the page.

   NO GROUND, on the frame or on the box the map fills (.routemap__canvas, below). iOS Safari
   paints its status bar and toolbar solid in the colour of whatever fixed layer reaches the
   edge of its window, and keeps that colour after the layer has gone, until the page reloads
   (Ryan, 2026-12-08: the map opening turned the bottom bar opaque). The box's grey was that
   colour: open the map once, and a grey band sat under the toolbar over the page from then
   on. A map's canvas is no colour Safari reads, so with nothing solid behind it the bars stay
   glass. Under the toolbar is the page, not the map: Safari cuts a fixed layer off where its
   toolbar starts, however far down the layer is set to run (measured, iOS 27). */
.routemap.is-expanded .routemap__frame {
  position: fixed;
  inset: 0;
  z-index: var(--z-fullscreen);
}
/* EDGE TO EDGE: the map is the whole window, with no margin, no rule and no corner (Ryan,
   2026-12-07: "yes make the map edge to edge"). A 12px band of page round a map you
   opened to see more of was a frame around a picture that had asked for the wall. The
   corners go too, so the clip lands square on the window's own (setExpanded ends at
   `round 0px`). What still has to keep clear of the screen's edge is the controls, and
   they take the safe-area insets below: viewport-fit=cover lets the ground run under a
   notch, never a button. */
.routemap.is-expanded .routemap__canvas {
  height: auto;
  border-radius: 0;
  // the ground a map shows before its first tiles, and the colour Safari's bars took (above)
  background: none;
}
/* the caption is a footnote at strip size and a distraction at window size */
.routemap.is-expanded .routemap__note {
  display: none;
}

/* THE CONTROLS: the zoom bar top left, ours top right (the template says why that corner),
   and the line at the foot (Ryan, 2026-12-07, on his phone: "Alignment of objects in the
   map look bad"). They share ONE INSET from the map's edge, ONE BUTTON SIZE and ONE DRESS,
   and both corners are a bar of buttons, as a phone's own map groups the controls in its
   corner. */
.routemap {
  // A button: 36 for a mouse, as a phone's own map sizes its controls on a desktop (Ryan,
  // 2026-12-08: "make these [its] width, too?"), and a finger's on touch (below), its size on a
  // phone. It was the compact 32 and then the page's 40 (Ryan, 2026-12-07: "map controls seem a
  // little small in size").
  --routemap-button: calc(36 * var(--px));
  // every control's distance from the map's edge
  --routemap-inset: var(--space-2);
  // a bar's width, and one row's height: its buttons fill it, with no border of its own
  --routemap-bar: var(--routemap-button);
  // A bar's corner, and the line's: a rounded square, not a pill (Ryan, 2026-12-07: "the
  // shape of B but filled", of the frosted-glass mockup at 14).
  --routemap-radius: var(--radius-3);
  // the credit's chip, as tall as its (i) is wide: the corner the line at the foot keeps clear of
  --routemap-credit-h: calc(20 * var(--px));
  // THE MAP'S CORNER, CONCENTRIC WITH THE BARS' (Ryan, 2026-12-07: "can the map shape be
  // concentric around the buttons?"). A bar's corner plus its distance from the map's
  // edge, so the two curves share a centre and the gap between them is the same all the way
  // round. No rule round it: its own colour marks its edge on the page. Expanded, this
  // stays: the clip that opens the map (insetOf) is drawn with this corner on the expanded
  // frame, and has to start on the parked map's.
  --routemap-corner: calc(var(--routemap-radius) + var(--routemap-inset));
}
// WHERE WHAT FLOATS OVER THE MAP STANDS, in from each side of the frame: an inset from the map's
// edge. Expanded, the map runs to the window's edge, so a bar keeps its inset from the map's corner plus whatever the screen
// keeps for itself there (a notch, the status bar of an installed app). While the map opens and
// closes it keeps its inset from the clip's edge instead (--clip-*, setExpanded), so it travels
// with the window.
.routemap__frame > * {
  --routemap-top: var(--routemap-inset);
  --routemap-right: var(--routemap-inset);
  --routemap-bottom: var(--routemap-inset);
  --routemap-left: var(--routemap-inset);
}
.routemap.is-expanded .routemap__frame > * {
  --routemap-top: max(var(--clip-t) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-top));
  --routemap-right: max(var(--clip-r) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-right));
  --routemap-bottom: max(var(--clip-b) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-bottom));
  --routemap-left: max(var(--clip-l) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-left));
}
// A finger's size on touch, as every icon button is (--touch-target): at 32px the one
// control that gets you to a map you can pan was the smallest target on it.
@media (pointer: coarse) {
  .routemap {
    --routemap-button: var(--touch-target);
  }
}

// THE GLASS everything floating on the map is made of, over the ground and blurring it, in a
// phone's own map's colours (the --map-control tokens): the bars, the compass, the location line,
// the credit and the edit's foot, one material.
.routemap__bar,
.routemap__compass,
.routemap__here,
.routemap__attribution,
.routemap__editbar {
  background: var(--map-control-ground);
  -webkit-backdrop-filter: blur(15px);
  backdrop-filter: blur(15px);
}
// THE BARS (.routemap__bar: the zoom, ours, and an edit's tools and its undo), one shape, and the
// compass and the edit's foot, lifted off the map by a shadow. No border, and the transparent
// outline is the popover recipe's, for forced colours, which strip the shadow and repaint an
// outline (.popover, atoms/controls.scss).
.routemap__bar,
.routemap__compass,
.routemap__editbar {
  outline: 1px solid transparent;
  box-shadow: var(--map-control-shadow);
}
.routemap__bar {
  display: flex;
  flex-direction: column;
  border-radius: var(--routemap-radius);
}
// The corners they stand in, each a column of bars a phone's own map's gap apart: at the top
// left the zoom, with the pencil or an edit's tools under it, and at the top right our bar, the
// tilt and the compass under it. A column is the map's between its bars, so it takes no presses.
.routemap__right,
.routemap__left {
  position: absolute;
  z-index: 1;
  top: var(--routemap-top);
  display: flex;
  flex-direction: column;
  gap: calc(10 * var(--px));
  pointer-events: none;

  > * {
    pointer-events: auto;
  }
}
.routemap__right {
  right: var(--routemap-right);
  align-items: flex-end;
}
.routemap__left {
  left: var(--routemap-left);
  align-items: flex-start;
}

.routemap__bar button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--routemap-button);
  height: var(--routemap-button);
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--map-control-glyph);
  // the hover's ground fades in and out, as a .btn's does (atoms/controls.scss)
  transition: background var(--spring-fade-dur) var(--spring-fade);
}
// The pencil and an edit's tools take turns in one place. The press turns one into the other:
// the tools unfold down out of the button, and fold back up into it.
.routemap__editing {
  display: grid;
  justify-items: start;
  align-items: start;
  pointer-events: none;

  > * {
    grid-area: 1 / 1;
    pointer-events: auto;
  }
}
.routemap__toolbars {
  display: flex;
  flex-direction: column;
  gap: calc(10 * var(--px));

  // a phone on its side hasn't the height for all of them in a column
  @media (max-height: 480px) {
    flex-direction: row;
  }
}
.unfold-enter-active,
.unfold-leave-active {
  // past the bars' own edges by as much as their shadow reaches
  --unfold-reach: calc(-1 * var(--space-5));

  clip-path: inset(var(--unfold-reach));
  transition:
    clip-path var(--spring-step-dur) var(--spring-step),
    opacity var(--spring-fade-dur) var(--spring-fade);
}
.unfold-leave-active {
  pointer-events: none;
}
.unfold-enter-from,
.unfold-leave-to {
  opacity: 0;

  &.routemap__toolbars {
    clip-path: inset(var(--unfold-reach) var(--unfold-reach) calc(100% - var(--routemap-button)));
  }
}
// The tip beside the pen, part of its button so a press on either draws
.routemap__draw {
  position: relative;

  > .pointed {
    position: absolute;
    left: calc(100% + var(--pointer-rise) + var(--space-1));
  }
}
// Double back, pointing at the end of the line it would return along
.routemap__back {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  position: absolute;
  bottom: calc(22 * var(--px));
  left: 0;
  width: max-content;
  // moved in from the map's side by --shift (seatBack), its point left on the dot
  --pointer-at: calc(50% - var(--shift, 0px));
  translate: calc(-50% + var(--shift, 0px)) 0;
  transform-origin: var(--pointer-at) calc(100% + var(--pointer-rise));
  border: 0;
  font-weight: var(--font-weight-semibold);
}
// The map's two tags of one line: a tooltip's corners and a smaller point, since a popover's round
// ends leave the point no straight edge to run into. On the popover's solid ground: through the map
// controls' glass the point's join showed as a line.
.routemap__draw > .pointed,
.routemap__back {
  --pointer-width: calc(15 * var(--px));
  --pointer-rise: calc(7 * var(--px));

  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-2);
  color: var(--foreground-primary);
  font-size: var(--text-chrome);
  white-space: nowrap;
}
.routemap__back[data-pointer="top"] {
  top: calc(22 * var(--px));
  bottom: auto;
  transform-origin: var(--pointer-at) calc(-1 * var(--pointer-rise));
}
// it grows out of its point, on the line's end, and goes back into it
.sprout-enter-active,
.sprout-leave-active {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    scale var(--spring-pop-dur) var(--spring-pop);
}
.sprout-leave-active {
  transition-duration: var(--spring-fade-dur);
  pointer-events: none;
}
.sprout-enter-from,
.sprout-leave-to {
  opacity: 0;
  scale: 0.6;
}
// "Search map", over an empty map's top edge between its two columns of bars
.routemap__frame > .routemap__search {
  --search-side: calc(var(--routemap-button) + var(--space-2));

  position: absolute;
  z-index: 1;
  top: var(--routemap-top);
  left: calc(var(--routemap-left) + var(--search-side));
  right: calc(var(--routemap-right) + var(--search-side));
  max-width: calc(360 * var(--px));
  margin-inline: auto;

  > .field {
    height: var(--routemap-button);
    min-height: 0;
    // its glass, as far in as the bars' glyphs, and the words after it
    padding: 0 var(--space-3) 0 calc(var(--space-3) + var(--icon) + var(--space-2));
    // a pill, where the bars of buttons are rounded squares: this one is typed in
    border-radius: calc(var(--routemap-button) / 2);
    background: var(--map-control-ground);
    -webkit-backdrop-filter: blur(15px);
    backdrop-filter: blur(15px);
    box-shadow: var(--map-control-shadow);
  }
}
// it leaves up off the map's edge as a line is drawn, and comes back down if that's undone
.lift-enter-active,
.lift-leave-active,
.rise-enter-active,
.rise-leave-active {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    translate var(--spring-step-dur) var(--spring-step);
}
.lift-leave-active,
.rise-leave-active {
  pointer-events: none;
}
.lift-enter-from,
.lift-leave-to {
  opacity: 0;
  translate: 0 calc(-1 * var(--space-2));
}
// THE GLYPH'S GREY is its ink faded as one piece (tokens.scss has the why): a glyph and the
// compass's letter. A button wearing a colour of its own, the tool in use or the location while it
// shows, wears it whole.
:is(.routemap__bar button, .routemap__credit-toggle) > svg,
.routemap__tilt-word,
.routemap__facing {
  opacity: var(--map-control-glyph-opacity);
}
// A hairline between the buttons of one bar, held in from the bar's sides (Ryan, 2026-12-07:
// "make the hairline between the buttons not go full width"): it parts two buttons inside one
// bar, rather than cutting the bar in two. Drawn over the lower button's top edge, so it takes
// no height and the glyphs stay centred in their squares.
.routemap__bar > * + * {
  position: relative;

  &::before {
    content: "";
    position: absolute;
    top: 0;
    // 4: at 8 and then 6 it read short of the glyphs it parts (Ryan, 2026-12-07: "4px inset")
    inset-inline: var(--space-1);
    border-top: 1px solid var(--map-control-divider);
  }
}
// the bar's corners, so a hovered button's ground stays inside them
.routemap__bar > :first-child {
  border-top-left-radius: var(--routemap-radius);
  border-top-right-radius: var(--routemap-radius);
}
.routemap__bar > :last-child {
  border-bottom-left-radius: var(--routemap-radius);
  border-bottom-right-radius: var(--routemap-radius);
}
.routemap__bar > .tooltip-trigger > button {
  border-radius: inherit;
}
// a button with nothing to do is faded: zoomed all the way in or out, nothing to undo, the
// expand button while the route is being edited
.routemap__bar button:disabled {
  cursor: default;

  svg {
    opacity: calc(var(--map-control-glyph-opacity) * var(--opacity-disabled));
  }
}
// THE ARROWS TURN, rather than one glyph swapped for another (Ryan, 2026-12-08: "improve the map
// expand arrows changing state between expanded and collapsed"). Shrinking's corners are
// expanding's, each turned half round on its own middle, so each corner spins in place, pointing
// out and then in, on the clip's own beat and curve as the map grows or goes back. Turned by the
// press (headedOpen), so a close turns them as the map starts back, not when it lands.
.routemap__expand path {
  transform-box: view-box;
  transition: transform var(--routemap-move-dur) var(--spring-move);

  // ExpandSimple's two corners, in its own 24-unit box: the lower left's middle, then the upper
  // right's
  &:first-child {
    transform-origin: 8px 16px;
  }
  &:last-child {
    transform-origin: 16px 8px;
  }
}
.routemap__expand.is-in path {
  transform: rotate(180deg);
}
// The button that frames the route again grows in where it stands, and shrinks away
.regain-enter-active,
.regain-leave-active {
  transition:
    scale var(--spring-pop-dur) var(--spring-pop),
    opacity var(--spring-fade-dur) var(--spring-fade);
}
.regain-enter-from,
.regain-leave-to {
  scale: 0.6;
  opacity: 0;
}
// on, the location button wears the dot's blue, as a map's does while it's showing you
.routemap__locate[aria-pressed="true"] {
  color: var(--map-here);

  svg {
    opacity: 1;
  }
}
// Pointer-gated — it paints (see the note on .btn:hover, controls.scss). The control
// sits ON the map, so a latched grey square stayed visible over the ground for the
// whole time you then spent panning around.
@media (hover: hover) and (pointer: fine) {
  .routemap__bar button:not(:disabled):hover {
    background: var(--map-control-hover);
  }
}

.routemap__tilt-word,
.routemap__facing {
  font-size: var(--text-chrome);
  font-weight: var(--font-weight-semibold);
  line-height: var(--leading-none);
}
// THE TILT'S WORD SLIDES (Ryan, 2026-12-09, of the reference's own button: "I like how [it]
// moves the button text in y position for the 2D/3D change"). 3D over 2D on one strip, each in
// a cell the button's own size, and THE BUTTON'S EDGES ARE THE MASK (Ryan, of a window only a
// word tall, which cut the words off in the middle of the button and faded them: "Close but
// not quite. I want the text ... to mask at the button edges"). Leaning back, the strip slides
// up a button's height: 3D leaves under the top edge as 2D comes up from under the bottom one;
// laid flat, it slides back down. Nothing fades, the edge is what hides a word. On the map's
// own move spring, so the word and the ground it names arrive together.
.routemap__tilt-word {
  display: block;
  align-self: stretch;
  width: 100%;
  overflow: clip;
  // the button's corners (the bar's, it being the bar's only button)
  border-radius: inherit;
}
.routemap__tilt-strip {
  display: flex;
  flex-direction: column;
  height: 200%;
  transition: translate var(--spring-move-dur) var(--spring-move);

  > span {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
  }
}
.routemap__tilt-word.is-tilted .routemap__tilt-strip {
  translate: 0 -50%;
}

// WHERE A DRAGGED FILE GOES: a rule just inside the map's edge and what to do in its middle, over
// everything on it, and the ground tinted once the file is over it.
.routemap__drop {
  position: absolute;
  z-index: 3;
  inset: 0;
  display: grid;
  place-items: center;
  border: 2px solid var(--map-route-edit);
  border-radius: var(--routemap-corner);
  pointer-events: none;
  transition: background-color var(--spring-fade-dur) var(--spring-fade);

  // the window's own edges, with the map filling it
  .is-expanded & {
    border-radius: 0;
  }
  &.is-over {
    background: color-mix(in srgb, var(--map-route-edit) 16%, transparent);
  }
  > span {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-2);
    background: var(--map-control-ground);
    box-shadow: var(--map-control-shadow);
    color: var(--map-foreground-primary);
    font-size: var(--text-chrome);
  }
}

.dropin-enter-active,
.dropin-leave-active {
  transition: opacity var(--spring-fade-dur) var(--spring-fade);
}
.dropin-enter-from,
.dropin-leave-to {
  opacity: 0;
}

// THE LINE: where the position puts you in the plan. At the foot of the map, in the middle
// (Ryan, 2026-12-08: "I think we should put these on the bottom center"): across the top it
// sat between the two bars and pressed against both, a third control where the reader looks
// for the map. It keeps clear of the credit's (i) in the corner by as much on the other side,
// so it stays centred; a long line wraps to a second. In the credit's dress rather than the
// bars' (Ryan, 2026-12-08: "use smaller styles for this, like you did for the `i` contents"):
// a small line on the credit's pill, as tall as the (i) beside it, a note on the map and not
// a control. The open credit runs along the same foot, so a line arriving folds it (here).
//
// As wide as its words and centred in that run, not the run's whole width (Ryan,
// 2026-12-07, of a desktop map with the line stretched 1,600px from bar to bar: "Why so
// wide"). On a phone the words fill the run anyway, so nothing changes there. Both
// offsets set, a fit-content width and auto margins is how an absolute box centres.
.routemap__here {
  // the credit's (i), and an inset past it
  --routemap-here-clear: calc(var(--routemap-credit-h) + var(--routemap-inset));

  position: absolute;
  z-index: 1;
  bottom: var(--routemap-bottom);
  left: calc(var(--routemap-left) + var(--routemap-here-clear));
  right: calc(var(--routemap-right) + var(--routemap-here-clear));
  display: flex;
  align-items: center;
  width: fit-content;
  min-height: var(--routemap-credit-h);
  margin: 0 auto;
  padding: var(--space-half) var(--space-2);
  outline: 1px solid transparent;
  border-radius: calc(var(--routemap-credit-h) / 2);
  color: var(--map-foreground-primary);
  font-size: var(--text-micro);
  line-height: var(--leading-snug);
  text-wrap: pretty;
  transition: translate calc(var(--spring-step-dur) * 0.6) var(--spring-step);
}
// Over the credit while it's open (Ryan, 2026-12-08: "'location isn't allowed' and other notifs
// shouldn't collide with the `i` button expanded"): the open names run along the map's foot, where
// this line stands, so it steps up a chip's height and comes back down as they fold, on the
// credit's own beat.
.routemap.is-credit-open .routemap__here {
  translate: 0 calc(-1 * (var(--routemap-credit-h) + var(--space-1)));
  transition-duration: var(--spring-step-dur);
}

.routemap .maplibregl-map {
  font: inherit;
}
// THE ARROW OVER THE GROUND, even mid-drag, as a phone's own map has on a desktop, and the hand
// only over what a click does something to: the route, where it drops a pin (onHover), and a pin,
// which opens (Ryan, 2026-12-08: "hovering over the map seems to be confused if grabber or
// pointer"). MapLibre's grab hand over the whole ground made the route's hand and the pins' read as
// the cursor flickering between two hands, and a held pin is the one thing that grabs.
.routemap .maplibregl-canvas-container.maplibregl-interactive,
.routemap .maplibregl-canvas-container.maplibregl-interactive:active {
  cursor: default;
}

// You: the blue dot in a pale ring, light on the dark map too, as every map draws a phone. The circle of
// its doubt round it is a layer of the map's own (here-halo), faint enough to read the
// contours through.
.routemap__me {
  z-index: 3;
  border-radius: var(--radius-round);
  background: var(--map-here-ring);
  box-shadow: var(--map-here-shadow);
  pointer-events: none;

  // the blue breathes in and out inside its ring, the one mark here that is live: its size,
  // its beat and the ring's shadow are the ones on Apple's own map, measured there (Ryan,
  // 2026-12-22: "can you look at apple maps' exactly"). Its own box, since the marker's
  // transform is what places it
  &::before {
    content: "";
    position: absolute;
    inset: 3px;
    border-radius: inherit;
    background: var(--map-here);
  }
  @media (prefers-reduced-motion: no-preference) {
    &::before {
      animation: me-breathe var(--breathe-dur) ease-in-out infinite alternate;
    }
  }
}
@keyframes me-breathe {
  to {
    transform: scale(0.81);
  }
}

/* …and it does want the smaller step — the design call #289 left open when it removed
   the dead `var(--fs-xs)` (a --fs-* scale this app has never had, so the declaration was
   invalid and the caption had always rendered at the inherited --text-base).
   --text-chrome, not --text-micro: this is a caption under a figure, the register a
   popover's own text is set in (the pin popup's, routemap/popup.scss) — where --text-micro is for a
   label sitting above a field, as that popup's head line is. The only text it ever holds is
   a failure line, and reporting that the map didn't load at the same size as an item name
   overstates it. */
.routemap__note {
  margin-top: var(--space-1);
  font-size: var(--text-chrome);
  color: var(--foreground-tertiary);
}

@media print {
  // A map is the one mark here that can't survive losing its canvas, and a page of grey
  // boxes is worse than a page without them.
  .routemap {
    display: none;
  }
}

// EDITING THE ROUTE (useRouteMapEdit), in the expanded map only. Its tools are bars in the left
// column, under the zoom (.routemap__bar); the one in use wears the edit's colour. At the foot,
// its days and their lines, where the location line would stand (it gives way while editing).
.routemap__tools button[aria-pressed="true"] {
  background: var(--map-control-selected);
  color: var(--map-route-edit);

  svg {
    opacity: 1;
  }
}
.routemap__editbar {
  position: absolute;
  z-index: 1;
  bottom: var(--routemap-bottom);
  left: var(--routemap-left);
  // to the right edge, over the credit's (i) on a phone (Ryan, 2026-12-21), which is back once
  // the edit is left
  right: var(--routemap-right);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: fit-content;
  max-width: min(calc(100% - 2 * var(--routemap-inset)), calc(560 * var(--px)));
  margin: 0 auto;
  // what's in it stands on its foot, which holds still as its top moves: a bar changing size
  // uncovers its contents from the bottom up, rather than cutting through the last row of them
  // (Ryan, 2026-12-22: "a motion blip at the bottom")
  justify-content: flex-end;
  // one more of the map's controls, at their size, while it holds only its buttons (Ryan,
  // 2026-12-21: "done and cancel seem like a different density than the map controls")
  --editbar-pad: var(--space-1);
  padding: var(--editbar-pad);
  // a button's round end, and the padding round it
  border-radius: calc(var(--routemap-button) / 2 + var(--editbar-pad));
  color: var(--map-foreground-primary);
}
// With something to say or days to list it's a panel: a popover's padding, its words a step
// further in (LinkPanel; Ryan, 2026-12-21), and a phone's is the map's width, inset as the tools
// over it are.
.routemap__editbar:has(> .routemap__editnote:not(:empty), > .daylines, > .pathpanel) {
  --editbar-pad: var(--space-3);

  @media (max-width: 480px) {
    width: auto;
  }
}
// wide enough for what it says to run on, where two buttons alone left it a narrow stack (Ryan,
// 2026-12-21: "too narrow")
.routemap__editbar:has(> .routemap__editnote:not(:empty)) {
  min-width: min(calc(100% - 2 * var(--routemap-inset)), calc(376 * var(--px)));
}
// what it says takes the bar's width, never widens it
.routemap__editnote {
  width: 0;
  min-width: 100%;
  margin: 0;
  padding: 0 var(--space-2);
  color: var(--foreground-secondary);
  font-size: var(--text-chrome);
  line-height: var(--leading-snug);
  text-wrap: pretty;

  &:empty {
    display: none;
  }
  // under the days, as much room below it as the first day has above it in its row
  .daylines + &,
  .pathpanel + & {
    padding-bottom: var(--space-2);
  }
}
// the bar's two contents, one fading in over where the other was as the bar changes shape round
// them; the one going holds its size and no room
.swap-enter-active,
.swap-leave-active {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    filter var(--spring-fade-dur) var(--spring-fade);
}
.swap-enter-from,
.swap-leave-to {
  opacity: 0;
  filter: blur(4px);
}
.routemap__editbar > .swap-leave-active {
  position: absolute;
  inset: auto var(--editbar-pad) var(--editbar-pad);
  margin: 0;
  padding: 0;
  pointer-events: none;
}
// what became of a file (RouteFileField): as wide as it and its answers need
.routemap__filenote {
  --editbar-pad: var(--space-2);
  padding-left: var(--space-4);
  font-size: var(--text-chrome);
  line-height: var(--leading-snug);
}
// an edit's bar comes up from the map's foot, and drops away when it's over
.rise-enter-from,
.rise-leave-to {
  opacity: 0;
  translate: 0 var(--space-2);
}
// The days scroll to the panel's own edges, and its round corners cut them, not its padding
// (Ryan, 2026-12-21: "clips too soon"). A trip's days all stand in it (Ryan, 2026-12-21: "does this need to scroll?"),
// until they'd take two fifths of the window from the map; then half a row shows there are more.
.routemap__editbar > .daylines {
  // its own height through the bar's change of size, not squeezed into it
  flex: none;
  max-height: calc(round(down, 40dvh, var(--control-h)) + var(--control-h) / 2 + var(--editbar-pad));
  margin: calc(-1 * var(--editbar-pad));
  padding: var(--editbar-pad);
  border-radius: inherit;
  scroll-padding-block: var(--editbar-pad);

  // what the edit has to say stands under them
  &:has(+ .routemap__editnote:not(:empty)) {
    margin-bottom: 0;
    padding-bottom: 0;
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
  }
}
// While editing, the pins stand aside: leaving puts them back, where they belong on the new line.
.routemap.is-editing .routemap__pin {
  visibility: hidden;
}</style>
