<script setup lang="ts">
import type { FeatureCollection } from "geojson";
import type {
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
  IconArrowUpRight,
  IconCompassPointer,
  IconCursor1,
  IconDraw,
  IconEraser,
  IconExpandSimple,
  IconInfoSimple,
  IconMap,
  IconMinusMedium,
  IconPencil2,
  IconPlusMedium,
  IconRuler,
  IconStepBack,
  IconStepForwards,
} from "~/icons/central";
import type { LatLon } from "~~/shared/routeCodec";
import type { Reshaped } from "~~/shared/routeEdit";
import { useRouteMapEdit } from "~/composables/useRouteMapEdit";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import { mapsHref, mapStops, type MapPlace, type MapStop } from "~~/shared/places";
import { FLY_MS, trailHit, TRAILS_ZOOM } from "~/utils/mapOpening";
import { findPlaces } from "~/utils/findPlaces";
import { isLoneRouteEnd, isRouteEnd, MAX_LABEL_LEN } from "~~/shared/ops";
import { nearestAlongM, pointAlong, sliceAlong } from "~~/shared/polyline";
import { between } from "~~/shared/wayBack";
import { SvgIcon, type IconNode } from "~/utils/icon";
import { formatDistance, heightUnitFor, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { PIN_HUES, type PinHue } from "~/utils/pinHues";
import { roomImage } from "~/utils/mapRoom";
import { arrowLayer, arrowsAlong } from "~/utils/routeArrows";
import { routeStrokes } from "~/utils/routeInk";
import { nightKindMeta } from "~/utils/nightKinds";
import type { NightKind } from "~~/shared/types";
import type { TripDayRange } from "~~/shared/tripDay";
import { useRouteMapGeometry } from "~/composables/useRouteMapGeometry";
import type { Here } from "~/composables/useHere";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { namesToShow, pinsToDot, type Box } from "~/utils/mapDeclutter";
import { daysAlong, inFocus } from "~/utils/mapFocus";
import { loadMapKit, type MapKit } from "~/utils/mapKit";
import { bareStyle, BLOCKS, GROUND_SOURCE, groundColour, routeUnder, TERRAIN, topoStyle, VEIL, veiled, type Held, type MapScheme } from "~/utils/topoStyle";
import { boxHas, boxOf, boxWith, circleRing, lineFeature, padBox, screenAt, type LngLatBox } from "~/utils/mapGeo";
import { resolveColour } from "~/utils/cssColour";
import { routeOutline } from "~/utils/routeOutline";
import { spring, springAt, springCss } from "~/utils/spring";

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
  /** the stored encoded polyline — this component is only mounted when there is one */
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
  saveRoute?: (oldLine: LatLon[], r: Reshaped) => Promise<void>;
  /** A list with no route yet, its walk to be drawn: the map opens out, drawing, as it loads.
   *  Left without a line, it says `closed`. */
  drawFirst?: boolean;
  /** what a map with no route and no located place looks for, to open where the trail is
   *  (findTrail): the trail's name, or the list's */
  trailName?: string | null;
}>();

const emit = defineEmits<{
  /** the location button pressed: on, or off again */
  locate: [];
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
  /** a first route's drawing left with nothing drawn: the map has nothing to show */
  closed: [];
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
let pins: Marker[] = [];
/** the waypoints' pins by id, to rename one in place (nameTag) */
const pinById = new Map<string, Marker>();
let placeMarks: Marker[] = [];
/** The ids those markers were drawn for, so a redraw can tell which pin is new. */
let pinIds: string[] = [];
let bounds: Marker[] = [];
// ONE marker, kept and moved rather than a list rebuilt — see renderTrace.
let trace: Marker | null = null;
/** you; kept and moved, as the trace is. The circle of the phone's doubt is a layer (HALO). */
let me: Marker | null = null;
let finish: Marker | null = null;
/** Each pin's tier for declutter (pinsToDot): 0 a night, 1 a hike end, 2 a waypoint, 3 a place. */
const tierOf = new WeakMap<Marker, number>();
/** the days each mark belongs to, by index, for the day picked under the map (applyFocus) */
const dayOf = new WeakMap<Marker, number[]>();
/** the days whose legs are drawn, by index, each its own pair of layers so a pick can fade it */
let legDays: number[] = [];
let ro: ResizeObserver | null = null;
// draw() reaches MapLibre through a lazy load. The panel can close, or the editor move to
// another list, before it arrives — and a map built then would sit on a detached host with
// its observer and listeners nobody unmounts.
let disposed = false;

const { boundaries, cum, dayLegs, onLine, onTrail, points, ranges, routeLengthM } = useRouteMapGeometry({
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
 * and its pins' names, clearPadding), and the line would jump as the map took over.
 */
const outline = computed(() => {
  if (shown.value !== "unloaded" && shown.value !== "none") return null;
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
const edit = useRouteMapEdit({
  map: () => map,
  styled: () => styled,
  line: () => points.value,
  trailM: () => props.trailM,
  origin: config.mapStyleOrigin,
  reachPx: () => TAP_REACH_PX(),
  mapPoint,
  ink: () => inkOf("var(--map-route-edit)"),
  save: (oldLine, r) => {
    ownLine = r.geometry;
    return props.saveRoute!(oldLine, r);
  },
  redraw: () => {
    renderLegs();
    closePopup();
  },
  stopped: (saved) => {
    if (saved || points.value.length >= 2) return;
    void setExpanded(false).then(() => emit("closed"));
  },
});
const editing = edit.editing;
/** Edit pressed: the map opens out first, since the editing is done full size. On a list with
 *  no route, `fresh`: drawing it. */
async function startEdit(fresh = false) {
  creditOpen.value = false;
  if (!expanded.value) await setExpanded(true);
  edit.start(fresh);
  // The edit's own bar takes the location line's place along the foot, and stands there only from
  // here: the opening's glide, just begun, is turned to a frame clear of it, or a route in two
  // areas opened with the lower one under the bar.
  if (!editing.value || touched || points.value.length < 2) return;
  await nextTick();
  const to = editing.value && !touched ? fitCamera() : null;
  if (to) glide(to, moveMs());
}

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
/** An animated move of ours still under way (frame, showHere), until it lands. */
let flying = false;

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
  const f = framing();
  if (!f) return void map.jumpTo({ center: [0, 0], zoom: 1 }, OURS);
  const cam = fitTo(f.box, clearPadding(f.box, 16, f.maxZoom), f.maxZoom);
  if (!cam) return;
  if (animate && !motionIsInstant()) {
    flying = true;
    map.flyTo({ ...cam, duration: FLY_MS }, OURS);
    return;
  }
  map.jumpTo(cam, OURS);
}

/**
 * What the map frames, first that it has: the route or the picked day, the places that know where
 * they are, the trail found by its name (findTrail); null for none, which is the whole world.
 */
function framing(): { box: LngLatBox; maxZoom: number } | null {
  const route = dayView() ?? trackView();
  if (route) return { box: route, maxZoom: props.focusDay == null ? MAX_ZOOM : NEAR_ZOOM };
  const placed = boxOf(props.places ?? []);
  if (placed) return { box: placed, maxZoom: NEAR_ZOOM };
  return trailAt ? { box: boxOf([trailAt])!, maxZoom: TRAILS_ZOOM } : null;
}

/** THE TRAIL, FOUND BY ITS NAME (trailName) in our own place search, for a map with no route and no
 *  located place: framed if the answer can only be the trail (trailHit), on a map still ours and still. */
let trailAt: { lat: number; lon: number } | null = null;
async function findTrail() {
  const q = props.trailName?.trim();
  if (!q || points.value.length >= 2 || props.places?.length) return;
  const hits = await findPlaces(q).catch(() => null);
  trailAt = hits && trailHit(q, hits);
  if (trailAt && map && !disposed && !touched && !map.isMoving()) frame();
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
  const line = floating(editing.value ? ".routemap__editbar" : ".routemap__here")[0];
  return map && line ? map.getContainer().clientHeight - line.y : 0;
}

type Pad = { top: number; right: number; bottom: number; left: number };
const NO_PAD: Pad = { top: 0, right: 0, bottom: 0, left: 0 };
const addPad = (a: Pad, b: Pad): Pad => ({ top: a.top + b.top, right: a.right + b.right, bottom: a.bottom + b.bottom, left: a.left + b.left });
type Fit = NonNullable<ReturnType<GlMap["cameraForBounds"]>>;
/** The camera that frames `view` inside `padding`, facing the way the map faces now. MapLibre's
 *  own turns a fit back to north unless it's told the bearing, so every fit is made here. */
function fitTo(view: LngLatBox, padding: Pad, maxZoom: number): Fit | undefined {
  return map?.cameraForBounds(view, { padding, maxZoom, bearing: map.getBearing() });
}

/**
 * CLEAR OF THE MAP'S BUTTONS (Ryan, 2026-12-08: "clicking on some things like day 4 don't avoid
 * the map controls"). Padded the same all round, a fit put a day's far end under the zoom bar,
 * the bar and compass, or the credit's (i), which stand in three of the map's corners. Each
 * corner's can be cleared from the side, keeping what's framed out of the strip beside the map's
 * edge there, or from above or below, keeping it level with none of it; of the ways to clear all
 * three the fit takes the one that frames the view largest, so a tall day stands between the bars
 * and a wide one under them. Then room for the pins' names (nameSpill). `outer` is a box inside
 * the map the fit is for (the page's map, as an expanded one closes into it).
 */
function clearPadding(view: LngLatBox, m: number, maxZoom: number, outer: Pad = NO_PAD): Pad {
  const base = fitPadding(m);
  if (!map) return addPad(base, outer);
  const corners = cornersTaken();
  let best: { pad: Pad; cam: Fit } | null = null;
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
    if (cam?.zoom != null && (!best || cam.zoom > best.cam.zoom! + 1e-6)) best = { pad, cam };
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
    if (nextCam?.zoom == null) break;
    [pad, cam] = [next, nextCam];
  }
  return pad;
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
  take(".routemap__zoom, .routemap__tilt", "left", "top");
  take(".routemap__controls, .routemap__edit, .routemap__compass", "right", "top");
  take(".routemap__credit-toggle", "right", "bottom");
  return corners;
}
/** What floats over the map: the bars along its top, and the credit and the location line along
 *  its foot. A fit clears them, a name keeps out from under them, a card opens clear of them. */
const BARS = ".routemap__bar, .routemap__compass";
const FOOT = ".routemap__attribution, .routemap__here, .routemap__editbar";
/** the boxes of what matches `sel` and shows (the compass folds away facing north on a phone), in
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
function nameSpill(view: LngLatBox, cam: Fit, outer: Pad): Pad | null {
  if (!map || !cam.center || cam.zoom == null) return null;
  const host = map.getContainer();
  if (!host.clientWidth) return null;
  const size = { w: host.clientWidth, h: host.clientHeight };
  const at = { at: atOf(cam.center), zoom: cam.zoom, bearing: cam.bearing ?? 0 };
  const lo = outer.left + NAME_EDGE_PX;
  const hi = size.w - outer.right - NAME_EDGE_PX;
  const top = outer.top + NAME_EDGE_PX;
  const foot = size.h - outer.bottom - NAME_EDGE_PX;
  const more = { ...NO_PAD };
  for (const mark of allMarks()) {
    const ll = mark.getLngLat();
    const p = { lat: ll.lat, lon: ll.lng };
    const name = nameBox(mark);
    if (!name?.w || !inFocus(dayOf.get(mark) ?? [], props.focusDay ?? null) || !boxHas(view, p)) continue;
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
  let view = boxOf(points.value);
  if (!view) return null;
  // A day's places too, the hotel in the valley below the night's col, but only those
  // near the walk: the airport a trip flies home from would zoom the route down to a
  // squiggle. Near is within a quarter of the track's own extent of it.
  const near = padBox(view, 0.25);
  for (const p of props.places ?? []) if (boxHas(near, p)) view = boxWith(view, p);
  return view;
}

/** The picked day's ground: its leg and the places of that day near it (half the leg's
 *  extent, so the airport still stays out), or its places alone; null for no pick, or a
 *  day with nothing to show, which keeps the whole track. */
function dayView(): LngLatBox | null {
  const focus = props.focusDay;
  if (focus == null) return null;
  const own = (props.places ?? []).filter((p) => p.day === focus + 1);
  const leg = focusLeg.value;
  if (!leg) return boxOf(own);
  let view = boxOf(leg.points);
  if (!view) return boxOf(own);
  const near = padBox(view, 0.5);
  for (const at of own) if (boxHas(near, at)) view = boxWith(view, at);
  return view;
}

/**
 * LOST: the reader has moved the map so far off what it frames, the route or the picked day,
 * that they'd have to hunt for it: none of its line in sight, or zoomed out until it is a
 * squiggle (Ryan, 2026-12-08: "if we zoom out too far maybe the icon to locate needs to be a
 * map icon to fix the map into view again?"). Then the location button gives its place to one
 * that frames it again (reframe), and comes back once it has.
 */
const lost = ref(false);
/** zoomed out this many levels from its frame, the route is a quarter of the size it was */
const LOST_ZOOMS = 2;
function checkLost() {
  const view = map && touched ? (dayView() ?? trackView()) : null;
  if (!map || !view) return void (lost.value = false);
  const maxZoom = props.focusDay == null ? MAX_ZOOM : NEAR_ZOOM;
  const fit = fitTo(view, clearPadding(view, 16, maxZoom), maxZoom);
  const bounds = map.getBounds();
  const inSight = (focusLeg.value?.points ?? points.value).some((p) => bounds.contains([p.lon, p.lat]));
  lost.value = !inSight || (fit?.zoom != null && map.getZoom() < fit.zoom - LOST_ZOOMS);
}
function reframe(e: MouseEvent) {
  const keyed = document.activeElement === e.currentTarget;
  touched = false;
  lost.value = false;
  frame(true);
  // the location button takes its place under the pointer, and under the keyboard's focus
  if (keyed) void nextTick(() => frameEl.value?.querySelector<HTMLElement>(".routemap__locate")?.focus());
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
 * THE PIN'S SHAPE, measured off a reference map's own pin at 3× (Ryan, 2026-12-07: "really
 * measure and replicate their map pin. even the 'point' of it has a small rounding"), in that
 * pin's own points with the disc's centre at 0,0. A disc in a rim, the rim running on below it
 * into a short point whose sides curve in and whose tip is rounded, and under that a ringed dot
 * on the exact spot. The point's two sides are cubics fitted to the measured outline row by
 * row, to within a fifth of a device pixel.
 */
const BALLOON = {
  /** the disc's outer radius, and its rim */
  r: 29.833,
  rim: 3,
  /** how far below the centre the point's rounded tip reaches */
  tip: 35.933,
  /** the outline: the disc, then down the right side to the tip, round it, and back up */
  path:
    "M9.341 28.333C5.225 29.69 2.683 31.074 0.699 35.481A0.767 0.767 0 0 1 -0.699 35.481" +
    "C-2.683 31.074 -5.225 29.69 -9.341 28.333A29.833 29.833 0 1 1 9.341 28.333Z",
  /** the glyph's 24-unit box, centred on the disc */
  glyph: 36,
  /** the dot: its centre below the disc's, its radius and its ring */
  pointY: 41,
  pointR: 3.667,
  ring: 1.333,
};
/**
 * The SQUARE HEAD, for getting about: a phone's own map draws an airport as a rounded square
 * where its other points are round (Ryan, 2026-12-08: "[it] seems to use shape for things like
 * airports. we should too"), and here every way of getting about wears one, bus, train, lift
 * and plane, so the shape says "a way on" before the glyph says which. The same width as the
 * disc, its fill's corner 27% of its side as measured off that map at 3x, the rim round it as
 * wide as the disc's, and the same point under it, its sides starting from the flat foot and
 * its tip where the disc's is, so the pin stands on its point exactly as a round one does.
 */
const SQUARE = (() => {
  const { r, rim } = BALLOON;
  const inner = r - rim;
  const k = 0.27 * 2 * inner;
  const K = k + rim;
  const n = (v: number) => Number(v.toFixed(3));
  return {
    /** the fill's corner radius */
    corner: n(k),
    path:
      `M9.341 ${r}C5.225 30.922 2.683 32.033 0.699 35.481A0.767 0.767 0 0 1 -0.699 35.481` +
      `C-2.683 32.033 -5.225 30.922 -9.341 ${r}L${n(-r + K)} ${r}A${n(K)} ${n(K)} 0 0 1 ${-r} ${n(r - K)}` +
      `L${-r} ${n(-r + K)}A${n(K)} ${n(K)} 0 0 1 ${n(-r + K)} ${-r}L${n(r - K)} ${-r}` +
      `A${n(K)} ${n(K)} 0 0 1 ${r} ${n(-r + K)}L${r} ${n(r - K)}A${n(K)} ${n(K)} 0 0 1 ${n(r - K)} ${r}Z`,
  };
})();
/**
 * TWO SIZES, as a phone's own map draws its places (Ryan, 2026-12-08, of matching its sizes:
 * "Match it exactly"). At rest a place is a MARKER, a round badge centred on its spot, its
 * glyph inside; the one picked (its card open) or picked up (dragged) rises into the BALLOON,
 * the drop pin with its point on the spot. That map never stands a field of balloons: they
 * are its way of saying "this one".
 *
 * The balloon's disc, across: 60, as that map draws it.
 */
const PIN_PX = 60;
const PIN_SCALE = PIN_PX / (2 * BALLOON.r);
/**
 * The marker, measured off that map's search results at 3x (2026-12-08): a 19.7 disc in a
 * 1.3 rim, so 22.3 across, its glyph's box 14. The same family colours, top to foot.
 */
const MARK = { px: 22.333, rim: 1.333, glyph: 14 };
/** the disc and its point, the gap under it, and the dot */
const BALLOON_PX = (BALLOON.r + BALLOON.tip) * PIN_SCALE;
const PIN_GAP_PX = (BALLOON.pointY - BALLOON.pointR - BALLOON.tip) * PIN_SCALE;
const POINT_PX = 2 * BALLOON.pointR * PIN_SCALE;
/** A marker given way to a pin (declutter) folds to a dot this big. */
const DOT_PX = 10;
/** The pin's whole box: the disc and its point, the gap, the dot. */
const PIN_BOX_PX = BALLOON_PX + PIN_GAP_PX + POINT_PX;
/** The traced dot. Smaller than a pin: it is a reading, not a thing somebody placed. */
const TRACE_PX = 12;
/** You. Bigger than the trace, which is a reading of the chart, and drawn as every map
 *  draws a phone's position, so it needs no key. */
const ME_PX = 16;
/**
 * How far down the box the pin's POINT falls: the middle of the balloon's dot, not the box's
 * bottom edge, which would put every balloon half a dot below the metre of route it marks. The
 * marker is centred there. Also how far a raised balloon stands above its point, which its card
 * keeps clear of.
 */
const PIN_TIP_PX = (BALLOON.r + BALLOON.pointY) * PIN_SCALE;
/** From a marker to its name beside it (nameTag): 5, as measured off that map. */
const NAME_GAP_PX = 5;
/** how far a name's near edge stands from its pin's middle: half the disc and the gap */
const NAME_REACH_PX = MARK.px / 2 + NAME_GAP_PX;
/** What a marker covers, for whether a name fits beside it (namesToShow): centred on its spot. */
const PIN_SHAPE = { disc: MARK.px, rise: 0, gap: NAME_GAP_PX, dot: DOT_PX };
const PIN_GLYPH_PX = 17;
const PIN_GLYPH_STROKE = 2;
/**
 * A glyph as an SVG STRING, for a pin built as DOM rather than by <SvgIcon>: the icon data is
 * a plain `[tag, attrs][]` array (app/utils/icon.ts), which is why this is a dozen lines
 * rather than a dependency.
 *
 * The stroke width is set once on the <svg>, as <SvgIcon> does, and the paths inherit a
 * weight chosen for the size they're actually drawn at; a part that carries its own (a
 * filled dot's hairline) keeps it.
 */
function iconSvg(icon: IconNode): string {
  return `<svg viewBox="0 0 24 24" width="${PIN_GLYPH_PX}" height="${PIN_GLYPH_PX}" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconParts(icon)}</svg>`;
}
function iconParts(icon: IconNode): string {
  return icon
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v).replace(/[<>&"]/g, "")}"`)
        .join(" ");
      return `<${tag} ${a}/>`;
    })
    .join("");
}

/**
 * The pin every mark on the map wears: a waypoint, a day boundary, the finish and a place
 * alike, so none can be cut to a different size or anchored at a different point.
 *
 * The GLYPH inside the disc, not a bare dot. Colours alone asked the reader to hold a
 * legend in their head that the map has nowhere to print; a droplet says "water" without
 * one, and it still says it to somebody who can't separate the blue from the violet. The
 * kind's family fills the disc and its dot.
 *
 * INVERTED (the `--dark` variant): the itinerary's own marks, and the route's two ends, wear
 * ink whatever their kind. A disc in a kind's colour says "one of the things you will pass":
 * water, a landmark. A camp is where the plan puts you and the ends are where the route begins
 * and stops, statements the ROUTE makes rather than categories of thing, and ink says so at a
 * glance. A DAY BOUNDARY wears exactly this (renderBounds): a tent, because that is what the end
 * of a day is, and the same disc, hover, lift and grab as a waypoint; on the map it IS one. (A
 * place, off the route, wears its own kind's family: renderPlaces.)
 */
function pinEl(kind: string, variant = "", icon?: IconNode, name?: string): HTMLElement {
  const meta = waypointKindMeta(kind);
  return dropEl(variant.includes("routemap__pin--dark") ? "ink" : meta.hue, icon ?? meta.icon, variant, name);
}
/** Each pin's own gradient needs its own id: an SVG id is the document's, and a second pin's
 *  `url(#…)` would otherwise paint with the first pin's colours. */
let pinSeq = 0;
/**
 * The pin itself, in a glyph and a family: pinEl's, and a place's (renderPlaces). The BALLOON is
 * the <i>, one SVG drawn in BALLOON's own units: the outline in the rim's colour, the disc's fill
 * over it as a gradient from its family's top down to its foot, and the glyph; the dot under it
 * is the <b>, in the foot's colour. The MARKER is the .routemap__pinmark, centred on the spot: a rim, the same
 * gradient in a disc, the glyph. Which one shows is the CSS's (is-open, is-lifted). Getting
 * about wears a rounded square in both (SQUARE). Its name, if it has one, beside it (nameTag).
 */
function dropEl(hue: PinHue, icon: IconNode, variant = "", name?: string): HTMLElement {
  const el = document.createElement("div");
  el.className = `routemap__pin${variant}`;
  el.style.width = `${PIN_PX}px`;
  el.style.height = `${PIN_BOX_PX}px`;
  el.style.setProperty("--pin-top", PIN_HUES[hue].top);
  el.style.setProperty("--pin-bottom", PIN_HUES[hue].base);
  el.style.setProperty("--pin-name", PIN_HUES[hue].name);
  el.style.setProperty("--pin-balloon", `${BALLOON_PX}px`);
  el.style.setProperty("--pin-point-px", `${POINT_PX}px`);
  el.style.setProperty("--pin-ring", `${BALLOON.ring * PIN_SCALE}px`);
  el.style.setProperty("--pin-tip", `${PIN_TIP_PX}px`);
  el.style.setProperty("--pin-mark", `${MARK.px}px`);
  el.style.setProperty("--pin-fold", String(MARK.px / PIN_PX));
  el.style.setProperty("--pin-dot-scale", String(DOT_PX / MARK.px));
  el.style.setProperty("--pin-name-gap", `${NAME_GAP_PX}px`);
  const { r, rim, tip, glyph: g } = BALLOON;
  const id = `routemap-pin-${++pinSeq}`;
  const square = hue === "transit";
  el.innerHTML =
    `<i><svg viewBox="${-r} ${-r} ${2 * r} ${r + tip}" aria-hidden="true">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" style="stop-color:var(--pin-top)"/><stop offset="1" style="stop-color:var(--pin-bottom)"/>` +
    `</linearGradient></defs>` +
    `<path d="${square ? SQUARE.path : BALLOON.path}" style="fill:var(--map-pin-rim)"/>` +
    (square
      ? `<rect x="${rim - r}" y="${rim - r}" width="${2 * (r - rim)}" height="${2 * (r - rim)}" rx="${SQUARE.corner}" fill="url(#${id})"/>`
      : `<circle r="${r - rim}" fill="url(#${id})"/>`) +
    `<svg x="${-g / 2}" y="${-g / 2}" width="${g}" height="${g}" viewBox="0 0 24 24" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round">${iconParts(icon)}</svg>` +
    `</svg></i><b></b>` +
    markEl(id, square, icon);
  nameTag(el, name);
  return el;
}
/** The marker, in MARK's own pixels: the rim, the family's gradient over it, and the glyph. */
function markEl(id: string, square: boolean, icon: IconNode): string {
  const { px, rim, glyph: g } = MARK;
  const h = px / 2;
  const fill = h - rim;
  const shape = (half: number, extra: string) =>
    square
      ? `<rect x="${-half}" y="${-half}" width="${2 * half}" height="${2 * half}" rx="${0.27 * 2 * fill + (half - fill)}" ${extra}/>`
      : `<circle r="${half}" ${extra}/>`;
  return (
    `<span class="routemap__pinmark"><svg viewBox="${-h} ${-h} ${px} ${px}" aria-hidden="true">` +
    `<defs><linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" style="stop-color:var(--pin-top)"/><stop offset="1" style="stop-color:var(--pin-bottom)"/>` +
    `</linearGradient></defs>` +
    shape(h, `style="fill:var(--map-pin-rim)"`) +
    shape(fill, `fill="url(#${id}m)"`) +
    `<svg x="${-g / 2}" y="${-g / 2}" width="${g}" height="${g}" viewBox="0 0 24 24" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round">${iconParts(icon)}</svg>` +
    `</svg></span>`
  );
}
/**
 * A PIN'S NAME, beside it: to the right of its disc and level with it, in its family's colour
 * over a halo of the ground, as a phone's own map names its points (Ryan, 2026-12-08: "don't
 * [they] put the label off of the icon, too?"). Only a name somebody gave it: a waypoint left
 * unnamed is said by its glyph, and a night by its tent. It gives way to every pin, dot and
 * name it would cover (declutter, namesToShow), and to the pin's own dot.
 *
 * Text, never html: a name is typed by whoever holds the list's link (see pressable).
 */
function nameTag(el: HTMLElement, name: string | undefined) {
  let tag = el.querySelector<HTMLElement>(".routemap__pinname");
  if (!name?.trim()) return tag?.remove();
  if (!tag) {
    tag = document.createElement("span");
    tag.className = "routemap__pinname";
    tag.setAttribute("aria-hidden", "true");
    el.append(tag);
  }
  if (tag.textContent === name) return;
  tag.textContent = name;
  // the halo is the same words drawn under them (the CSS), read from here: still text
  tag.dataset.name = name;
  nameSize.delete(tag);
}
/** a name's size, read once it is on the map; its words change only through nameTag */
const nameSize = new WeakMap<HTMLElement, { w: number; h: number }>();
function nameBox(mark: Marker): { w: number; h: number } | undefined {
  const tag = mark.getElement().querySelector<HTMLElement>(".routemap__pinname");
  if (!tag) return undefined;
  let size = nameSize.get(tag);
  if (!size) {
    size = { w: tag.offsetWidth, h: tag.offsetHeight };
    if (size.w) nameSize.set(tag, size);
  }
  return size;
}
/**
 * A MARK STAYS ON ITS PLACE TO THE FRACTION OF A PIXEL. MapLibre rounds a marker to a whole
 * pixel once the map comes to rest, and not while it moves, so every pin stepped up to half a
 * pixel off the line under it as a pan was let go, and back as the next began (Ryan,
 * 2026-12-08: "the map pins might pixel shift from grab and release"). The line is drawn where
 * it is, to the fraction; so are the marks on it.
 */
const UNROUNDED = { subpixelPositioning: true };
/**
 * A pin on the map, anchored at ITS POINT: the marker's middle at rest, the balloon's dot when
 * raised. The point is the claim: it lands on the metre of route the pin stores, and a raised
 * balloon floats above it out of the way of the line it is marking (PIN_TIP_PX).
 */
function addDrop(el: HTMLElement, at: { lat: number; lon: number }): Marker {
  return new kit!.gl.Marker({ element: el, anchor: "bottom", offset: [0, PIN_BOX_PX - PIN_TIP_PX], ...UNROUNDED })
    .setLngLat([at.lon, at.lat])
    .addTo(map!);
}
/** A round mark centred on its point: the trace, and you. Takes no presses (see the CSS). */
function addDot(className: string, px: number, at: { lat: number; lon: number }): Marker {
  const el = document.createElement("div");
  el.className = className;
  el.style.width = el.style.height = `${px}px`;
  return new kit!.gl.Marker({ element: el, ...UNROUNDED }).setLngLat([at.lon, at.lat]).addTo(map!);
}

/**
 * MOVING A PIN: press and hold, then slide.
 *
 * Not a plain drag, and not MapLibre's own `draggable` marker, because this map is also a pan
 * surface: a plain drag beginning on a 30px drop is far more often somebody moving the MAP than
 * somebody moving the pin, and getting that wrong silently relocates a water source. The hold
 * is the statement of intent — the same gesture that means "pick this up" everywhere else on a
 * touchscreen. Doing the move here also buys the thing that makes it feel right — the pin
 * follows the ROUTE, not the finger.
 */
/** How long a press has to hold still before the pin lifts. */
const LIFT_MS = 400;
/** How far it may wander in that time before it counts as a pan instead of a hold. */
const LIFT_SLOP_PX = 10;
/** How much of the route either side of the pin a single move step may reach. */
const LIFT_WINDOW_M = 3000;

type Lift = {
  el: HTMLElement;
  marker: Marker;
  alongM: number;
  /** the stretch of route this thing is allowed to occupy */
  minM: number;
  maxM: number;
  /** one op, or two, at the end of the gesture — never during it */
  commit: (alongM: number) => void;
};
let lift: Lift | null = null;
// The pre-lift hold's window listeners, so an unmount mid-press can release them —
// map.remove() unbinds only what MapLibre itself attached.
let stopGrab: (() => void) | undefined;
/**
 * Set through the click that ends a move, so it can't also open the pin's popup or place a
 * pin on the route under it: the gesture had already said what it meant.
 */
let suppressClick = false;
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
/** Suppress through the end of this event turn — long enough for the click that follows. */
function suppressClickOnce() {
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
}

function onGrab(e: PointerEvent, spec: Omit<Lift, "el">) {
  if (e.button > 0 || lift) return;
  stopGrab?.(); // a second finger's press supersedes a hold still counting down
  const el = e.currentTarget as HTMLElement;
  const x0 = e.clientX;
  const y0 = e.clientY;

  // On the WINDOW rather than the pin, and deliberately not captured yet: a pan that
  // happens to start on a pin has to keep working, and capturing here would take the
  // moves away from MapLibre before we know which gesture this is.
  const watch = (m: PointerEvent) => {
    if (Math.hypot(m.clientX - x0, m.clientY - y0) > LIFT_SLOP_PX) stop();
  };
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener("pointermove", watch);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    if (stopGrab === stop) stopGrab = undefined;
  };
  stopGrab = stop;
  const timer = setTimeout(() => {
    stop();
    beginLift(el, spec, e.pointerId);
  }, LIFT_MS);

  window.addEventListener("pointermove", watch);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

function beginLift(el: HTMLElement, spec: Omit<Lift, "el">, pointerId: number) {
  if (!map) return;
  lift = { ...spec, el };
  el.classList.add("is-lifted");
  queueDeclutter();
  // the map must hold still while the pin moves, or both travel at once
  map.dragPan.disable();
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* the pointer may already be gone; the window listeners below still finish the job */
  }
  // the small confirmation that the hold registered, where the hardware offers one
  navigator.vibrate?.(10);
  window.addEventListener("pointermove", onLiftMove);
  window.addEventListener("pointerup", endLift);
  window.addEventListener("pointercancel", endLift);
}

/**
 * The pin follows the ROUTE, not the pointer.
 *
 * A waypoint's position is a distance along the line and cannot be anything else, so the
 * drag projects onto the line at every step rather than letting the pin off it and
 * snapping back at the end. What you see while moving is what gets stored — no jump on
 * release, and no way to ask for a position the model can't hold.
 */
function onLiftMove(e: PointerEvent) {
  if (!lift || !map) return;
  e.preventDefault();
  const box = map.getContainer().getBoundingClientRect();
  const p = map.unproject([e.clientX - box.left, e.clientY - box.top]);
  // ONLY THE STRETCH NEAR WHERE THE PIN ALREADY IS, and on a loop this is the whole
  // difference between a drag and a teleport. "Nearest point on the route" is genuinely
  // ambiguous at a loop's seam — the first mile and the last one are the same ground — so
  // nudging a pin at mile 3 could snap it to mile 36. Measured on the real Timberline: a
  // 70px drag moved a pin 33 miles.
  //
  // The window travels WITH the pin, because lift.alongM updates on every move. So a
  // continuous drag can still walk a pin the length of the route; what it can't do is
  // jump there, which is the only thing that was ever a mistake.
  const from = Math.max(0, lift.alongM - LIFT_WINDOW_M);
  const near = sliceAlong(points.value, from, lift.alongM + LIFT_WINDOW_M, cum.value);
  if (near.length < 2) return;
  // CLAMPED to what this thing may occupy. A pin may go anywhere on the route; a day
  // boundary may not cross its neighbours, because a day it dragged past would end before
  // it began. The window above keeps the drag continuous, this keeps it legal.
  const raw = from + nearestAlongM(near, { lat: p.lat, lon: p.lng });
  const alongM = Math.min(lift.maxM, Math.max(lift.minM, raw));
  const at = pointAlong(points.value, alongM, cum.value);
  if (!at) return;
  lift.alongM = alongM;
  lift.marker.setLngLat([at.lon, at.lat]);
}

function resetLift(commit: boolean) {
  const l = lift;
  lift = null;
  window.removeEventListener("pointermove", onLiftMove);
  window.removeEventListener("pointerup", endLift);
  window.removeEventListener("pointercancel", endLift);
  // the map pans again, as far as it does where it is (syncGestures)
  syncGestures();
  if (!l) return;
  l.el.classList.remove("is-lifted");
  queueDeclutter();
  if (!commit) return;
  suppressClickOnce();
  // ONE op for the whole gesture, committed on the drop — the codebase's own rule for
  // anything continuous. Live commits would be a hundred ops and a hundred autosaves for
  // one drag, and every one of them a separate undo.
  l.commit(l.alongM);
}
function endLift() {
  resetLift(true);
}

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
    if (suppressClick) return;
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
    const marker = addDrop(pinEl("camp", " routemap__pin--dark", nightKindMeta(props.nightKinds?.[b.index]).icon), at);
    const el = marker.getElement();
    if (!props.readonly) {
      el.classList.add("is-pressable");
      el.addEventListener("pointerdown", (e) =>
        onGrab(e, {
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
    tierOf.set(marker, 0);
    // the night between two days: where one ends and the next starts
    dayOf.set(marker, [b.index, b.index + 1]);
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
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const source = (id: string) => map?.getSource<GeoJSONSource>(id);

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
    source(HALO)?.setData(EMPTY);
    return;
  }
  if (me) me.setLngLat([f.lon, f.lat]);
  else {
    me = addDot("routemap__me", ME_PX, f);
  }
  source(HALO)?.setData({
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [circleRing(f, f.accuracyM)] } }],
  });
}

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
  if (f.kind === "on" && f.day != null && (flying || inSight(f))) return;
  let view: LngLatBox = [
    [f.lon, f.lat],
    [f.lon, f.lat],
  ];
  const on = f.kind === "near" ? pointAlong(points.value, f.lineM, cum.value) : null;
  if (on) view = boxWith(view, on);
  // the view is the walker's from here, so a resize keeps it rather than framing the route
  touched = true;
  const cam = fitTo(view, clearPadding(view, 48, NEAR_ZOOM), NEAR_ZOOM);
  if (!cam) return;
  if (motionIsInstant()) map.jumpTo(cam, OURS);
  else {
    flying = true;
    map.flyTo({ ...cam, duration: FLY_MS }, OURS);
  }
}

/** The finish, wearing the same chequered flag its row does. Not draggable: nobody put it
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
  finish = addDrop(pinEl("end", " routemap__pin--dark"), at);
  tierOf.set(finish, 1);
  dayOf.set(finish, daysAlong(ranges.value, props.finishM!));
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
  const known = new Set(pinIds);
  for (const m of pins) m.remove();
  pinById.clear();
  const line = points.value;
  const placedAt = openPlacedAt;
  openPlacedAt = null;
  pinIds = (props.waypoints ?? []).map((w) => w.id);
  pins = (props.waypoints ?? []).flatMap((w) => {
    const at = pointAlong(line, w.alongM, cum.value);
    if (!at) return [];
    // The route's own two ends invert — see the CSS. They are not a category of thing
    // found along the walk, they are where it starts and stops, and a solid mark says
    // that without needing a fifth hue.
    const marker = addDrop(pinEl(w.kind, isRouteEnd(w) ? " routemap__pin--dark" : "", undefined, w.label), at);
    pinById.set(w.id, marker);
    keyPin(marker.getElement(), `pin:${w.id}`);
    // NO TOOLTIP. It said what the pin's own glyph already says and what its row says
    // again, and it did so by covering the terrain around the thing you were pointing at.
    // Hovering grows the drop instead (see the CSS): enough to answer "am I on it", which is
    // the only question a hover on a 30px target actually has. A name the pin was given
    // stands beside it (nameTag), where it fits; the popup on CLICK carries the name, the
    // distance and the coordinate.
    if (!props.readonly)
      marker.getElement().addEventListener("pointerdown", (e) =>
        onGrab(e, {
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
    tierOf.set(marker, isRouteEnd(w) ? 1 : 2);
    // a pin's distance is the line's, the days' the trail's
    dayOf.set(marker, daysAlong(ranges.value, onTrail(w.alongM)));
    return [marker];
  });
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
/**
 * Where a popup's tip goes from the point it's about, by the side MapLibre opens it on: above
 * the raised balloon rather than on its tip, or its card sat over the very pin it was about (Ryan,
 * 2026-12-06: "can you not cover the map icon when popover arrives"), and under its dot when the
 * card opens below.
 */
const POPUP_OFFSET = {
  center: [0, -PIN_TIP_PX / 2],
  top: [0, POINT_PX / 2],
  "top-left": [0, POINT_PX / 2],
  "top-right": [0, POINT_PX / 2],
  bottom: [0, -PIN_TIP_PX],
  "bottom-left": [0, -PIN_TIP_PX],
  "bottom-right": [0, -PIN_TIP_PX],
  left: [PIN_PX / 2, -PIN_TIP_PX / 2],
  right: [-PIN_PX / 2, -PIN_TIP_PX / 2],
} satisfies Record<string, [number, number]>;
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
 * A STAR, in a white drop with the map's ink: the mark a map puts on a place somebody
 * saved, which is what these are. Not a waypoint's hue, since it isn't one of the things
 * found along the walk, and not the itinerary's inverted drop, since the route didn't put
 * it there. Standing at its OWN coordinate, unlike everything else here, which is walked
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
    const marker = addDrop(dropEl(placeHue(s.kind), placeGlyph(s.kind), " routemap__pin--place", s.label), s);
    keyPin(marker.getElement(), `place:${s.lat},${s.lon}`);
    pressable(marker, () => placePopup(s));
    tierOf.set(marker, NIGHTS.has(s.kind) ? 0 : s.kind === "trailhead" || s.kind === "trailend" ? 1 : 3);
    // each day it's on, and a night's next day too, which starts from it
    dayOf.set(marker, [...new Set(s.visits.flatMap((v) => (NIGHTS.has(v.kind) ? [v.day - 1, v.day] : [v.day - 1])))]);
    return marker;
  });
  applyFocus();
}
/** the places a night is spent at */
const NIGHTS = new Set<MapPlace["kind"]>(["stay", "hut", "camp"]);

/** every mark on the map but the chart's cursor, which follows the chart and no day */
const allMarks = () => [...bounds, ...(finish ? [finish] : []), ...pins, ...placeMarks];

/**
 * THE DAY PICKED UNDER THE MAP (focusDay): the other days' marks go and their legs fade
 * to the ground line under them, so the picked day is the one thing in colour and still
 * sits in the walk it belongs to. A class on each mark and an opacity on each leg, so both
 * fade (the CSS, and legPaint's transition), and then the declutter again, since a hidden
 * pin no longer crowds anything.
 */
function applyFocus() {
  const focus = props.focusDay ?? null;
  for (const mark of allMarks()) mark.getElement().classList.toggle("is-away", !inFocus(dayOf.get(mark) ?? [], focus));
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
  const marks = allMarks().filter((mark) => inFocus(dayOf.get(mark) ?? [], props.focusDay ?? null));
  const at = marks.map((mark) => {
    const p = m.project(mark.getLngLat());
    return { tier: tierOf.get(mark) ?? 0, x: p.x, y: p.y };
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

/** a place's glyph, or a walk end's, as their rows have them */
function placeGlyph(kind: MapPlace["kind"]): IconNode {
  return kind === "trailhead" || kind === "trailend" ? HIKE_END_ICON[kind] : PLACE_KIND_META[kind].icon;
}
/** a place's pin family, or a walk end's: the trail's green, as a phone's map colours a trail */
function placeHue(kind: MapPlace["kind"]): PinHue {
  return kind === "trailhead" || kind === "trailend" ? "outdoors" : PLACE_KIND_META[kind].hue;
}
/** a line of a popup's text, set as text: every one of them can hold what somebody typed */
function popupLine(cls: string, text: string): HTMLParagraphElement {
  const p = document.createElement("p");
  p.className = cls;
  p.textContent = text;
  return p;
}
/**
 * A place's card: its name, then every visit to it a line a day ("Day 9 · Check in,
 * Luggage return"), a visit to a differently named place at the same spot saying where
 * ("Dinner at BC7"), then the way out to Google Maps that its row has. No coordinate (Ryan,
 * 2026-12-08: "remove lat long"): the way out is where a place's position is wanted.
 */
function placePopup(s: MapStop): HTMLElement {
  const root = document.createElement("div");
  root.className = "routemap__wp routemap__wp--read";
  const text = document.createElement("div");
  text.className = "routemap__wptext";
  text.append(popupLine("routemap__wptitle", s.label));
  const days = new Map<number, string[]>();
  for (const v of s.visits) {
    const what = v.label === s.label ? v.what : `${v.what} at ${v.label}`;
    days.set(v.day, [...(days.get(v.day) ?? []), what]);
  }
  for (const [day, whats] of days) text.append(popupLine("routemap__wpfact", `Day ${day} · ${whats.join(", ")}`));
  const out = document.createElement("a");
  out.className = "link routemap__wplink";
  out.href = mapsHref(s);
  out.target = "_blank";
  out.rel = "noopener noreferrer";
  out.textContent = "Open in Google Maps";
  // the arrow every link out wears; ours, not typed by anyone
  out.insertAdjacentHTML("beforeend", iconSvg(IconArrowUpRight));
  root.append(text, out);
  return root;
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
  map.addSource(ROUTE, { type: "geojson", data: EMPTY });
  map.addSource(LEGS, { type: "geojson", data: EMPTY });
  map.addSource(HALO, { type: "geojson", data: EMPTY });
  const ground = strokesOf(GROUND);
  map.addLayer(stroke("route-ground-casing", ROUTE, ground.edge, 7), namesFrom);
  map.addLayer(stroke("route-ground", ROUTE, ground.line, 4), namesFrom);
  map.addLayer({ id: "here-halo", type: "fill", source: HALO, paint: { "fill-color": paint("var(--map-here-halo)") } }, namesFrom);
  map.addLayer(
    {
      id: "here-halo-edge",
      type: "line",
      source: HALO,
      paint: { "line-color": paint("var(--map-here-halo-edge)"), "line-width": 1 },
    },
    namesFrom,
  );
  map.addSource(ARROWS, { type: "geojson", data: EMPTY });
  map.addLayer(arrowLayer(ARROWS), namesFrom);
  // last, so it is the top of the style, whose labels are placed first (renderRoom)
  map.addSource(ROOM, { type: "geojson", data: EMPTY });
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
  // a new style has no raised ground and its blocks lie down: put back what the tilt asks for
  raised = 0;
  blocksUp = false;
  syncRelief();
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
  source(ROOM)?.setData({ type: "FeatureCollection", features });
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
  source(ROUTE)?.setData({
    type: "FeatureCollection",
    features: track.length >= 2 ? [lineFeature(track)] : [],
  });
  for (const day of legDays) for (const id of [legId(day), casingId(day)]) if (m.getLayer(id)) m.removeLayer(id);
  const legs = editing.value ? [] : dayLegs.value;
  source(LEGS)?.setData({ type: "FeatureCollection", features: legs.map((l) => lineFeature(l.points, { day: l.day - 1 })) });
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
  if (!headedOpen.value || editing.value || (props.focusDay != null && !leg)) return void source(ARROWS)?.setData(EMPTY);
  if (leg) return void source(ARROWS)?.setData(arrowsAlong(map, leg.points, [{ fromM: 0, toM: Infinity, ink: inkOf(leg.color) }]));
  const days = dayLegs.value.map((l) => ({ fromM: onLine(l.fromM), toM: onLine(l.toM), ink: inkOf(l.color) }));
  const unclaimed = between(days).map((s) => ({ ...s, ink: inkOf(GROUND) }));
  source(ARROWS)?.setData(arrowsAlong(map, points.value, [...days, ...unclaimed]));
}

/**
 * THE CREDIT, open as the map first shows and then folded to an (i) that opens it again
 * (Ryan, 2026-12-07, of the full line: "can any of these be hidden more"). OpenStreetMap's
 * attribution guidelines allow exactly this: the credit may collapse on the reader's first
 * interaction with the map, or five seconds after it appears, as long as an (i) keeps it a
 * tap away. It is also what MapLibre's own credit does on a map this narrow, which is how
 * OpenFreeMap's and Mapterhorn's own examples show theirs. Five seconds of the map ON
 * SCREEN, not since it was drawn: the inline map can draw below the fold, and a credit that
 * folded before anyone saw it would have been shown to no one.
 *
 * And only on the first map this browser shows: every map after that starts as the (i)
 * (Ryan, 2026-12-09, having asked for it closed always: "can it show first time only?").
 * The same guidelines say attribution shown at startup "does not need to be presented to the
 * user every time"; a credit that never opened on its own at all is outside them. It counts
 * as shown once it has been on screen open, which is when the five seconds start.
 */
const CREDIT_SHOWN = "gear.map.credit.v1";
const creditOpen = ref(recall(CREDIT_SHOWN) === null);
const creditId = useId();
const CREDIT_MS = 5000;
let creditTimer: ReturnType<typeof setTimeout> | undefined;
let creditSeen: IntersectionObserver | undefined;
function foldCreditOnceSeen(el: HTMLElement) {
  if (!creditOpen.value || typeof IntersectionObserver === "undefined") return;
  creditSeen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      creditSeen?.disconnect();
      remember(CREDIT_SHOWN, String(Date.now()));
      creditTimer = setTimeout(() => (creditOpen.value = false), CREDIT_MS);
    },
    { threshold: 0.5 },
  );
  creditSeen.observe(el);
}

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
  if (props.readonly || suppressClick || !map || editing.value) return;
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
/** which way is up, as a letter: the nearest of the four */
const facing = computed(() => (["N", "E", "S", "W"] as const)[(((Math.round(bearing.value / 90) % 4) + 4) % 4)]!);
const FACING_NAME = { N: "north", E: "east", S: "south", W: "west" } as const;
/** facing north, give or take what a finger can't help */
const north = computed(() => Math.abs(bearing.value) < 0.5);
/** a bearing this close to north is north, as MapLibre snaps a drag (its bearingSnap) */
const NORTH_SNAP = 7;
function turnNorth() {
  if (!map) return;
  const ms = moveMs();
  if (ms <= 0) return void map.jumpTo({ bearing: 0 });
  map.easeTo({ bearing: 0, duration: ms, easing: springEase(ms) });
}
/** A drag round the dial turns the map with it; a press that never turns it is a press. */
let dialDragged = false;
function onDialDown(e: PointerEvent) {
  if (!map || e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const angle = (ev: PointerEvent) => (Math.atan2(ev.clientX - cx, cy - ev.clientY) * 180) / Math.PI;
  const from = angle(e);
  const start = map.getBearing();
  dialDragged = false;
  el.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const by = (((angle(ev) - from + 540) % 360) + 360) % 360 - 180;
    if (!dialDragged && Math.abs(by) < 3) return;
    dialDragged = true;
    // the dial follows the pointer round, and the map turns the other way under it
    map?.setBearing(start - by);
  };
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    const b = map?.getBearing() ?? 0;
    if (dialDragged && Math.abs(b) < NORTH_SNAP) turnNorth();
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}
function onDialClick() {
  if (dialDragged) return void (dialDragged = false);
  turnNorth();
}

/**
 * TWO FINGERS ON A TRACKPAD turn the map and pinch it (Ryan, 2026-12-09: "an apple trackpad can
 * do rotate with two fingers ... can we too?"). WebKit hands a page the trackpad's two fingers
 * as gesture events of its own: how far they have turned since they came down, in degrees
 * clockwise, and how far they have spread, as a scale. MapLibre listens for neither, so in
 * Safari the fingers did nothing to the map and pinched the whole page instead. Chromium and
 * Firefox keep the turn to themselves and send the pinch as a wheel, which MapLibre has always
 * read; there the map turns by the Ctrl drag and the dial, as before.
 *
 * The ground follows the fingers round, which is the bearing going the other way, about the
 * spot under the pointer. A pinch's fingers wobble, so nothing turns until they have turned
 * TURN_SLOP, and the turn is counted from there, without a jump. Let go nearly north, it goes
 * north, as the dial does. NOT A PHONE'S FINGERS: a touch screen sends these events beside its
 * touches, which MapLibre already turns and pinches by, so a gesture begun with a finger down
 * is left to it.
 */
interface TrackpadGesture extends Event {
  rotation: number;
  scale: number;
  clientX: number;
  clientY: number;
}
const TURN_SLOP = 5;
function watchTrackpad(el: HTMLElement, signal: AbortSignal) {
  let touching = false;
  let from: { bearing: number; zoom: number; around: ReturnType<GlMap["unproject"]>; slop: number | null } | null = null;
  const touches = (e: Event) => (touching = ((e as TouchEvent).touches?.length ?? (e.type === "touchstart" ? 1 : 0)) > 0);
  for (const type of ["touchstart", "touchend", "touchcancel"]) el.addEventListener(type, touches, { signal, passive: true });
  el.addEventListener(
    "gesturestart",
    (e) => {
      if (!map || touching) return;
      // the page's own pinch, which would zoom everything but the map
      e.preventDefault();
      const g = e as TrackpadGesture;
      const box = el.getBoundingClientRect();
      from = { bearing: map.getBearing(), zoom: map.getZoom(), around: map.unproject([g.clientX - box.left, g.clientY - box.top]), slop: null };
    },
    { signal },
  );
  el.addEventListener(
    "gesturechange",
    (e) => {
      if (!map || !from) return;
      e.preventDefault();
      const g = e as TrackpadGesture;
      if (from.slop == null && Math.abs(g.rotation) >= TURN_SLOP) from.slop = Math.sign(g.rotation) * TURN_SLOP;
      const turn = from.slop == null ? 0 : g.rotation - from.slop;
      // an ease of no length: MapLibre takes the spot to turn and pinch about only on an ease
      map.easeTo({ bearing: from.bearing - turn, zoom: from.zoom + Math.log2(g.scale || 1), around: from.around, duration: 0 });
    },
    { signal },
  );
  el.addEventListener(
    "gestureend",
    (e) => {
      if (!map || !from) return;
      e.preventDefault();
      const turned = from.slop != null;
      from = null;
      if (turned && Math.abs(map.getBearing()) < NORTH_SNAP) turnNorth();
    },
    { signal },
  );
}
const trackpad = new AbortController();

/**
 * THE TILT (Ryan, 2026-12-09: "can we 3D tilt the map?"). The map leans back to look along the
 * ground, and the ground then stands up: raised from the same elevation the shading reads, with
 * the route laid over its ridges, the buildings as blocks and a sky past the horizon. Looked
 * straight down on it is the flat sheet it always was, and nothing is raised: every fit, every
 * tap and the whole of route editing are worked out on that sheet.
 *
 * The reference's map on the web never tilts; this follows its app. Two fingers drawn up or
 * down lean it, as does the turning drag's own up and down (the right button, or Ctrl), and
 * Shift with the up and down arrows. The 3D button under the zoom leans it to TILT_PITCH and
 * reads 2D while it leans, when a press lays it flat again. A lean let go nearly flat goes
 * flat (FLAT_SNAP), as a turn let go near north goes north.
 *
 * NOT WHILE THE ROUTE IS EDITED: the map lies flat for it and stays flat (the watch below), so
 * a drag of the line is a drag over the sheet the trails were snapped on.
 */
const MAX_PITCH = 60;
const TILT_PITCH = 50;
/** a lean let go under this many degrees is let go flat */
const FLAT_SNAP = 8;
/** the buildings stand up from here: lower, a block is still a roof and slivers of wall */
const BLOCKS_FROM_PITCH = 15;
const BLOCKS_OPACITY = 0.85;
const pitch = ref(0);
/**
 * Where a press of the button is taking the lean, until the map is at rest there. The button's
 * word follows the press: read off the lean alone, 2D stayed up for the whole of the map's way
 * back down (it leans, a little, until the move's last frames) and slid away as it landed,
 * where 3D left at once on the way up. Seen in frames of the two, 2026-12-09. A lean made by
 * hand has no press behind it, and the word reads the lean.
 */
const aim = ref<boolean | null>(null);
const tilted = computed(() => aim.value ?? pitch.value > 0.5);
/** the press a lean waiting on its frame (warmRelief) belongs to: a later press overtakes it */
let tiltAsk = 0;
function setTilt(on: boolean) {
  if (!map) return;
  aim.value = on;
  const m = map;
  const ask = ++tiltAsk;
  const to = on ? TILT_PITCH : 0;
  const ms = moveMs();
  const go = () => {
    if (map !== m || ask !== tiltAsk) return;
    if (ms <= 0) return void m.jumpTo({ pitch: to });
    m.easeTo({ pitch: to, duration: ms, easing: springEase(ms) });
  };
  if (on) warmRelief(go);
  else go();
}
/**
 * THE FIRST LEAN'S FRAME IS PAID BEFORE THE MAP MOVES (Ryan, 2026-12-09, of the first lean
 * dropping frames: "see if it's something to fix"). Raised ground draws every layer through
 * programs of its own, and the first frame to need them stops to compile and link the lot:
 * measured, 46 ms in the link alone and twice the main thread's work of a later lean, two
 * frames dropped on a desktop with nothing else to do. The lean runs by the clock, so the frames
 * lost are its first and fastest, and on a busy machine the map next drew already leaning. The
 * programs are kept for the map's life: every lean after the first was whole.
 *
 * So a ground of no height (RAISE_LEAST) is laid as the reader reaches for the button, the
 * pointer over it, the focus on it, a finger down: once for a map, in a frame where nothing
 * moves. A press that gets there first lays it and leans once it is drawn, the button's
 * word already on its way. The ground is let go again at rest, as any flat map's is.
 */
let warm: "cold" | "warming" | "warm" = "cold";
function warmRelief(then?: () => void) {
  if (!map || !styled || warm === "warm" || !map.getSource(TERRAIN)) return void then?.();
  const m = map;
  if (warm === "cold") {
    warm = "warming";
    if (!raised) m.setTerrain({ source: TERRAIN, exaggeration: (raised = RAISE_LEAST) });
    afterFrames(m, WARM_FRAMES, () => {
      if (map !== m) return;
      warm = "warm";
      queueSettle();
    });
  }
  if (then) afterFrames(m, WARM_FRAMES, then);
}
/** two: the programs are built over the ground's first two frames (measured: leaning after
 *  one, the second was still 43 ms long and the lean began a tenth of the way in) */
const WARM_FRAMES = 2;
/** `then`, once the map has drawn this many more frames */
function afterFrames(m: GlMap, frames: number, then: () => void) {
  m.once("render", () => (frames > 1 ? afterFrames(m, frames - 1, then) : then()));
  m.triggerRepaint();
}
/**
 * The lean come to rest: let go nearly flat it goes flat, an edit's map is held flat, and a map
 * lying flat lets go of its raised ground (syncRelief), here and only here. A BEAT AFTER the
 * map says a move has ended, never inside its saying so: the map says it from the middle of
 * its own camera work (an ease cut short by the next one, a finger's inertia), and a move or a
 * change of ground begun from in there is begun inside the one being ended. And not while
 * anything still moves: the end of that move comes here again.
 */
let settleTimer: ReturnType<typeof setTimeout> | undefined;
function queueSettle() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(settleTilt, 0);
}
function settleTilt() {
  // nor before the first ground has been drawn (warmRelief), which this would take away
  if (!map || map.isMoving() || warm === "warming") return;
  aim.value = null;
  const p = map.getPitch();
  if (editing.value) {
    // laid flat as the edit began (the watch below), and held there once it is
    if (p > 0.5) map.jumpTo({ pitch: 0 });
    map.setMaxPitch(0);
  } else if (p > 0.5 && p < FLAT_SNAP) return void setTilt(false);
  syncRelief(true);
}
/**
 * How far the ground stands up at a lean, from nothing to its true height (1). IT RISES WITH
 * THE LEAN: raised whole on the first degree, every peak jumped outward in one frame as the
 * lean began and back in one as it ended (Ryan, 2026-12-09: "there's a noticeable snap between
 * them"). A camera looking straight down still sees a summit nearer than its valley, so a
 * flat map and the same map raised are two different pictures however little it leans. Eased
 * in from flat, and at its true height from RAISE_FULL_PITCH, short of where the button leans to.
 *
 * And the ground is LET GO ONLY AT REST. MapLibre eases the camera's own height to the ground
 * under its middle over a move, a little behind the ground itself; taken away mid-move, the
 * ground went and left the camera wherever it had got to, which was the same jump at the other
 * end (measured: a summit 10 px in one frame, 2.5 degrees short of flat). So a map on its way
 * flat keeps a ground of next to no height (RAISE_LEAST) until the move is over.
 */
const RAISE_FULL_PITCH = 40;
/** 2 m in a thousand: a ground that is there for the camera and flat to the eye */
const RAISE_LEAST = 0.002;
function raiseAt(p: number): number {
  const t = Math.min(1, Math.max(0, p / RAISE_FULL_PITCH));
  return t * t * (3 - 2 * t);
}
/** the height the ground is raised to on the style now on the map (0: not raised), and whether
 *  the blocks are up */
let raised = 0;
let blocksUp = false;
let blocksDown: ReturnType<typeof setTimeout> | undefined;
/** The ground raised as far as the lean asks (raiseAt) and laid flat when it doesn't lean, and
 *  the buildings stood up past BLOCKS_FROM_PITCH, faded in and out. On the bare ground there
 *  is neither. */
function syncRelief(atRest = false) {
  if (!map || !styled) return;
  const p = map.getPitch();
  // leaning, or on its way flat with the ground still under it
  const leaning = p > 0.01 || (raised > 0 && !atRest);
  // in fiftieths of its height: a step too small to see, and a lean held still asks once
  const raise = leaning && map.getSource(TERRAIN) ? Math.max(RAISE_LEAST, Math.round(raiseAt(p) * 50) / 50) : 0;
  if (raise !== raised) {
    raised = raise;
    map.setTerrain(raise ? { source: TERRAIN, exaggeration: raise } : null);
  }
  const up = p >= BLOCKS_FROM_PITCH && !!map.getLayer(BLOCKS);
  if (up === blocksUp) return;
  blocksUp = up;
  clearTimeout(blocksDown);
  if (!map.getLayer(BLOCKS)) return;
  const m = map;
  if (up) m.setLayoutProperty(BLOCKS, "visibility", "visible");
  m.setPaintProperty(BLOCKS, "fill-extrusion-opacity", up ? BLOCKS_OPACITY : 0);
  // down, they are put away once they have faded, so a flat map lays out no blocks
  if (!up)
    blocksDown = setTimeout(() => {
      if (map === m && !blocksUp && m.getLayer(BLOCKS)) m.setLayoutProperty(BLOCKS, "visibility", "none");
    }, 400);
}
// flat for an edit: eased flat as it begins, then held flat (settleTilt) until it is done
watch(editing, (on) => {
  if (!map) return;
  if (!on) return void map.setMaxPitch(MAX_PITCH);
  if (map.getPitch() > 0.5) setTilt(false);
  else map.setMaxPitch(0);
});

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
 * A wheel is the page's while the map is inline, so a page scrolled with a wheel, or two
 * fingers on a trackpad, doesn't stop to zoom the map it passes: it zooms only with ⌘ or Ctrl
 * held, which is also how a trackpad reports a pinch (onWheel). Expanded, the map IS the page,
 * and the wheel zooms it. A mouse drags the map either way: a drag is the only way a mouse
 * pans, and it takes no scroll from anyone.
 *
 * Every place that hands the map its gestures goes through here, so a pin's lift (which
 * stills the map while it moves) can't leave the map without its drag, or give it one back
 * while the pin is still moving.
 */
function syncGestures() {
  if (!map || lift) return;
  map.dragPan.enable();
  map.scrollZoom.enable();
}
/** A wheel over the inline map, the map's only with ⌘ or Ctrl held. Set as it passes the frame
 *  on its way down (a capture), before MapLibre's own handler on the canvas reads it. */
function onWheel(e: WheelEvent) {
  if (!map || expanded.value) return;
  if (e.ctrlKey || e.metaKey) map.scrollZoom.enable();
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
  if (editing.value) return onEditKey(e);
  if (e.key === "Escape") setExpanded(false);
}
/** While the route is being edited: ⌘Z and ⇧⌘Z (or Ctrl), and Escape leaves an edit that has
 *  changed nothing. One that has asks for Cancel or Done, so a stray key loses no work. */
function onEditKey(e: KeyboardEvent) {
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "Escape" && !edit.edited.value) edit.cancel();
  else if (mod && e.key.toLowerCase() === "z") {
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

/** Where a given box sits, written as the clip that would reveal exactly it; none, the whole
 *  window, square. */
function insetOf(r?: DOMRect): Record<string, string> {
  if (!r) return { "--clip-t": "0px", "--clip-r": "0px", "--clip-b": "0px", "--clip-l": "0px", "--clip-round": "0px" };
  // clientWidth, not innerWidth: the expanded frame is fixed to the LAYOUT viewport,
  // and innerWidth also counts a classic scrollbar's column (Windows, Linux) — the
  // clip then started 15px short of the parked map's right edge.
  return {
    "--clip-t": `${Math.round(r.top)}px`,
    "--clip-r": `${Math.round(document.documentElement.clientWidth - r.right)}px`,
    "--clip-b": `${Math.round(window.innerHeight - r.bottom)}px`,
    "--clip-l": `${Math.round(r.left)}px`,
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
type Camera = { center: LngLatLike; zoom: number };
/** a window point (the middle of a box on the page) as the map's own, inside its border */
function mapPoint(x: number, y: number): [number, number] {
  const host = map!.getContainer();
  const r = host.getBoundingClientRect();
  return [x - r.left - host.clientLeft, y - r.top - host.clientTop];
}
/** the camera that puts `c` at the window point x, y rather than in the map's middle */
function cameraAt(c: Camera, x: number, y: number): Camera {
  const m = map!;
  const host = m.getContainer();
  m.jumpTo(c, OURS);
  const [px, py] = mapPoint(x, y);
  return { center: m.unproject([host.clientWidth - px, host.clientHeight - py]), zoom: c.zoom };
}
/** what the map frames (framing), as frame() would, inside a box `outer` in from the map's
 *  edges (the page's map, as a closing map lands in it) */
function fitCamera(outer: Pad = NO_PAD): Camera | null {
  const f = framing();
  const cam = f ? fitTo(f.box, clearPadding(f.box, 16, f.maxZoom, outer), f.maxZoom) : undefined;
  return cam?.center && cam.zoom != null ? { center: cam.center, zoom: cam.zoom } : null;
}
/** a camera move on the clip's beat and curve */
function glide(to: Camera, ms: number) {
  if (!map) return;
  if (ms <= 0) return void map.jumpTo(to, OURS);
  flying = true;
  map.easeTo({ ...to, duration: ms, easing: springEase(ms) }, OURS);
}
/** the move spring as an easing over `ms` for MapLibre's camera, run in JS (utils/spring) */
function springEase(ms: number): (t: number) => number {
  const sp = spring("move");
  return (t) => (t >= 1 ? 1 : 1 + springAt((t * ms) / 1000, sp, -1, 0));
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
  // an edit is left by its own Cancel or Done
  if (!on && editing.value) return;
  headedOpen.value = on;
  reshaping++;
  try {
    await reshape(on, frameEl.value);
    // the observer reports the size this left the map at in the frame after, and that report
    // is still this move's
    await twoFrames();
  } finally {
    reshaping--;
  }
}
async function reshape(on: boolean, frameBox: HTMLElement) {
  const from = frameBox.getBoundingClientRect();
  const ms = moveMs();

  if (on) {
    parkedH.value = Math.round(from.height);
    // where the picture stands in the page: its middle on the ground, and on the page
    const host = map?.getContainer();
    const hr = host?.getBoundingClientRect();
    const was =
      map && host && hr
        ? {
            cam: { center: map.getCenter(), zoom: map.getZoom() },
            x: hr.left + host.clientLeft + host.clientWidth / 2,
            y: hr.top + host.clientTop + host.clientHeight / 2,
          }
        : null;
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
    const to = touched ? (was?.cam ?? null) : fitCamera();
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
  // wait out (moveMs is 0) there's no slide to aim either: the map just goes back.
  const back = ms > 0 ? parkedEl.value?.getBoundingClientRect() : undefined;
  let settle: Camera | null = null;
  if (back) {
    const bx = back.left + back.width / 2;
    const by = back.top + back.height / 2;
    // The picture goes into the page's map as it will stand there: the route framed in it while
    // the view is ours, or what the reader has in the window's middle carried to its middle. A
    // page's map partly off the window has no frame to fit, and only closes.
    const inWindow = back.top >= 0 && back.left >= 0 && back.bottom <= window.innerHeight && back.right <= document.documentElement.clientWidth;
    if (map && inWindow) {
      const W = document.documentElement.clientWidth;
      const H = window.innerHeight;
      const now = { center: map.getCenter(), zoom: map.getZoom() };
      const to = touched
        ? cameraAt(now, bx, by)
        : fitCamera({ top: back.top, right: W - back.right, bottom: H - back.bottom, left: back.left });
      if (to) glide(to, ms);
    }
    clip.value = insetOf(back);
    await new Promise<void>((r) => setTimeout(r, ms));
    // where the window closed onto, on the ground: the parked map's middle
    if (map && inWindow) settle = { center: map.unproject(mapPoint(bx, by)), zoom: map.getZoom() };
  }
  expanded.value = false;
  syncGestures(); // back in the page, where a finger and a wheel are the page's
  clip.value = null;
  window.removeEventListener("keydown", onKeydown);
  await nextTick();
  resize();
  if (settle) map!.jumpTo(settle, OURS);
  else if (!touched) frame();
  paintNow();
}

/** How long the clip slides, and so how long the close waits before re-parking the map: the
 *  clip's beat, read off the token the CSS below runs on (--spring-move-dur), so a retune
 *  can't leave this waiting the wrong length and re-parking the map mid-slide. Falls back
 *  to the token's value if the read fails (SSR, a test).
 *
 *  ZERO when there is no slide to wait for, which a fixed wait couldn't tell: under
 *  reduced motion the global kill-switch (main.scss) makes the transition instant, and
 *  closing from the KEYBOARD (Escape — <html data-input="keyboard"> is set on keydown and
 *  cleared by pointer input) answers at once rather than leaving the map parked over the
 *  page for 630ms after you asked it to go. A transitionend would have missed the first
 *  case, where the transition never runs and so never ends. */
function moveMs(): number {
  return motionIsInstant() ? 0 : springCss("move").duration;
}
const parkedEl = useTemplateRef<HTMLElement>("parkedEl");

/**
 * One pin's own controls, for when the rows are out of reach.
 *
 * Which is most of the time that matters: the map fills the window for placing, and the
 * day rows are behind it. Even on the page, going from a pin you can see to the row that
 * describes it means finding the right day first. Clicking the thing itself is the shorter
 * question, and it is the one everybody tries.
 *
 * Built as DOM rather than markup because a waypoint's name is text somebody typed —
 * `textContent` and `input.value` can't be anything but text, where a template string is
 * one missed escape from being markup on a page anyone with the link can open.
 */
function pinPopup(w: { id: string; kind: string; alongM: number; label?: string }): HTMLElement {
  const meta = waypointKindMeta(w.kind);
  const root = document.createElement("div");
  root.className = "routemap__wp";

  const along = props.distanceUnit ? formatDistance(onTrail(w.alongM), props.distanceUnit) : "";
  // A reader's card is a place's: the pin's name (its kind's, unnamed), then what it is and
  // how far along. No coordinate, as a place's card has none (placePopup).
  if (props.readonly) {
    root.classList.add("routemap__wp--read");
    const text = document.createElement("div");
    text.className = "routemap__wptext";
    text.append(popupLine("routemap__wptitle", w.label || meta.label));
    const fact = [w.label ? meta.label : "", along].filter(Boolean).join(" · ");
    if (fact) text.append(popupLine("routemap__wpfact", fact));
    root.append(text);
    return root;
  }

  // An editor's card is the reader's with its title made a field: the name (unnamed, its kind
  // as the placeholder), then what it is and how far along, said as the reader's says it. It had
  // a field label's line over the field, small and bold, with the coordinate on it (Ryan,
  // 2026-12-08: "remove the lat long", and the card "might be inconsistent with other popovers
  // on map").
  const input = document.createElement("input");
  // .well and .well--compact are the app's typing well (atoms/controls.scss): its ground,
  // placeholder, focus and box
  input.className = "well well--compact routemap__wpname";
  input.type = "text";
  input.maxLength = MAX_LABEL_LEN;
  input.value = w.label ?? "";
  input.placeholder = meta.label;
  input.setAttribute("aria-label", `Name for the ${meta.label.toLowerCase()}`);
  const text = document.createElement("div");
  text.className = "routemap__wptext";
  const fact = popupLine("routemap__wpfact", "");
  text.append(fact);
  // the kind is said once: by the empty field, or under a name as it is typed
  const say = () => {
    fact.textContent = [input.value.trim() ? meta.label : "", along].filter(Boolean).join(" · ");
    text.hidden = !fact.textContent;
  };
  say();
  input.addEventListener("input", say);
  // on change, like every other name field in the app — never per keystroke, so a
  // half-typed word is not an op
  input.addEventListener("change", () => emit("rename", { id: w.id, label: input.value.trim() }));
  // The map treats keys as shortcuts; typing must not reach it, or a name containing "-"
  // starts zooming out. Stopping them stops every other key's meaning too, so both ways out
  // are answered here: with no close button they are the keyboard's only ones.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") closePopup();
  });

  root.append(input, text);
  // The route's only trailhead or finish has no Remove: it comes with the route and only
  // a new route seeds it again, so a removed end would be gone for good. It still moves,
  // by the hold every pin answers to.
  if (isLoneRouteEnd(w, props.waypoints ?? [])) return root;

  const del = document.createElement("button");
  del.type = "button";
  del.className = "routemap__wpdel";
  del.textContent = "Remove";
  del.addEventListener("click", () => {
    closePopup();
    emit("remove", w.id);
  });
  root.append(del);
  return root;
}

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
  if ((e as { sourceId?: string }).sourceId !== "openmaptiles" || shown.value !== "ground") return;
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
    // a new map has built none of the raised ground's programs (warmRelief)
    warm = "cold";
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
  // leant back or stood up again: the ground and the buildings rise or lie down with it
  m.on("pitch", () => {
    pitch.value = m.getPitch();
    syncRelief();
    queueDeclutter();
  });
  // come to rest, by the lean's own end or the move's it was part of (queueSettle)
  m.on("pitchend", queueSettle);
  m.on("moveend", queueSettle);
  watchTrackpad(mapHost, trackpad.signal);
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
    if ((e as { ours?: boolean }).ours) flying = false;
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
  if (frameEl.value) foldCreditOnceSeen(frameEl.value);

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
  if (props.drawFirst && canEdit.value && points.value.length < 2) void startEdit(true);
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
      const marker = pinById.get(w.id);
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
// THE EDIT'S OWN LINE, saved by Done, is the same route reshaped where the reader was looking,
// so the view stays whose it was (Ryan, 2026-12-08: "clicking done shouldn't zoom me out to the
// whole route map"): theirs is left where the editing was done, and one never moved by hand
// still keeps the whole route in frame.
watch(
  () => props.geometry,
  (geometry) => {
    const own = geometry === ownLine;
    ownLine = null;
    if (!own) touched = false;
    if (!touched) frame();
  },
);

onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener("keydown", onKeydown);
  schemeQuery?.removeEventListener?.("change", readScheme);
  // a press or a lift still in progress ends here without committing: unmounting is
  // a cancel, not a drop, and the list may already be a different one
  stopGrab?.();
  resetLift(false);
  edit.dispose();
  trackpad.abort();
  clearTimeout(settleTimer);
  clearTimeout(blocksDown);
  ro?.disconnect();
  dropVeil();
  creditSeen?.disconnect();
  clearTimeout(creditTimer);
  if (declutterFrame) cancelAnimationFrame(declutterFrame);
  closePopup();
  map?.remove();
  map = null;
  pins = [];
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
    :style="{ '--routemap-ground': shown === 'unloaded' || shown === 'none' ? 'var(--map-bare)' : groundColour(scheme) }"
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
    >
      <div ref="host" class="routemap__canvas" />
      <!-- no map to draw the route on: the route alone (the script's outline) -->
      <svg v-if="outline" class="routemap__outline" :viewBox="outline.viewBox" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <path v-for="(stroke, i) in outline.strokes" :key="i" :d="stroke.d" :stroke="stroke.color" :stroke-width="stroke.width" vector-effect="non-scaling-stroke" />
      </svg>
      <template v-if="drawn">
        <!-- TOP LEFT, a column as the right is. The zoom: + over −, in the bars' one dress (the
             CSS). Under it, while the route is being edited (useRouteMapEdit), its tools and
             then undo and redo, as a phone's own map keeps its controls at the edges. -->
        <div class="routemap__left">
          <div class="routemap__bar routemap__zoom">
            <button type="button" aria-label="Zoom in" title="Zoom in" :disabled="!zoomRoom.in" @click="zoomBy(1)">
              <SvgIcon :icon="IconPlusMedium" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out" :disabled="!zoomRoom.out" @click="zoomBy(-1)">
              <SvgIcon :icon="IconMinusMedium" aria-hidden="true" />
            </button>
          </div>
          <!-- The tilt (setTilt), under the zoom: 3D leans the map back, and it reads 2D while it
               leans. On this side with the zoom, the camera's other control, so the right-hand
               column isn't twice the left's length (Ryan, 2026-12-09: "the right side of icons
               is a little long vs the left"). An edit's tools take its place. -->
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
          <template v-if="editing">
            <div class="routemap__bar routemap__tools" role="toolbar" aria-label="Route editing">
              <button type="button" :aria-pressed="edit.tool.value === 'drag'" aria-label="Drag the line" title="Drag the line" @click="edit.setTool('drag')">
                <SvgIcon :icon="IconCursor1" aria-hidden="true" />
              </button>
              <button type="button" :aria-pressed="edit.tool.value === 'draw'" aria-label="Draw a line" title="Draw a line" @click="edit.setTool('draw')">
                <SvgIcon :icon="IconDraw" aria-hidden="true" />
              </button>
              <button type="button" :aria-pressed="edit.tool.value === 'erase'" aria-label="Erase part of the line" title="Erase part of the line" @click="edit.setTool('erase')">
                <SvgIcon :icon="IconEraser" aria-hidden="true" />
              </button>
              <button
                type="button"
                :aria-pressed="edit.free.value"
                aria-label="Draw straight, off the trails"
                title="Straight, off the trails (or hold ⌥)"
                @click="edit.free.value = !edit.free.value"
              >
                <SvgIcon :icon="IconRuler" aria-hidden="true" />
              </button>
            </div>
            <div class="routemap__bar">
              <button type="button" aria-label="Undo" title="Undo (⌘Z)" :disabled="!edit.canUndo.value" @click="edit.undo()">
                <SvgIcon :icon="IconStepBack" aria-hidden="true" />
              </button>
              <button type="button" aria-label="Redo" title="Redo (⇧⌘Z)" :disabled="!edit.canRedo.value" @click="edit.redo()">
                <SvgIcon :icon="IconStepForwards" aria-hidden="true" />
              </button>
            </div>
          </template>
        </div>
        <!-- THE CREDIT, bottom right, and the corner is not a free choice: it is a licence
             requirement — OpenStreetMap's data, OpenMapTiles' schema, OpenFreeMap's tiles and
             Mapterhorn's elevation — so it is the one thing on this map that must never be
             covered. Open on this browser's first map, then folded to its (i) (creditOpen says
             when). Every name links to its terms. The breaks fall inside the tags: Vue drops
             whitespace between two elements when it holds a line break, so a name ending one
             line ran into the next ("OpenFreeMap© OpenMapTiles"). -->
        <div class="routemap__attribution" :class="{ 'is-open': creditOpen }">
          <!-- Folded, the line is still there at no width, so it can slide open and shut: out of
               reach of a tab and of a screen reader while it is (inert, aria-hidden). -->
          <p :id="creditId" class="routemap__credit" :aria-hidden="!creditOpen" :inert="!creditOpen">
            <span class="routemap__credit-text"
              ><span
                ><a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer"
                >OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer"
                >© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
                >© OpenStreetMap</a> | <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener noreferrer"
                >© Mapterhorn</a></span
              ></span
            >
          </p>
          <button
            type="button"
            class="routemap__credit-toggle"
            :aria-expanded="creditOpen"
            :aria-controls="creditId"
            aria-label="Map credits"
            title="Map credits"
            @click="creditOpen = !creditOpen"
          >
            <SvgIcon :icon="IconInfoSimple" size="xs" aria-hidden="true" />
          </button>
        </div>
      </template>
      <!-- TOP RIGHT: the expand button, and under it the location button. One bar, as the
           zoom is in the other corner; under it the edit's own bar, and the compass. -->
      <div class="routemap__right">
        <div class="routemap__bar routemap__controls">
          <button
            type="button"
            class="routemap__expand"
            :class="{ 'is-in': headedOpen }"
            :aria-pressed="headedOpen"
            :aria-label="headedOpen ? 'Shrink the map back into the page' : 'Expand the map to fill the window'"
            :title="headedOpen ? 'Shrink the map' : 'Expand the map'"
            :disabled="editing"
            @click="setExpanded(!headedOpen)"
          >
            <SvgIcon :icon="IconExpandSimple" aria-hidden="true" />
          </button>
          <!-- Under the expand button, the corner's other control. Pressed, it asks the browser
               where the phone is, and pressed again it forgets (app/composables/useHere). With
               the route lost off the map (checkLost), it frames the route again instead. -->
          <button
            v-if="lost"
            type="button"
            class="routemap__reframe"
            :aria-label="focusDay == null ? 'Show the whole route' : 'Show the day'"
            :title="focusDay == null ? 'Show the whole route' : 'Show the day'"
            @click="reframe"
          >
            <SvgIcon :icon="IconMap" aria-hidden="true" />
          </button>
          <button
            v-else-if="here"
            type="button"
            class="routemap__locate"
            :aria-pressed="here.state === 'on' || here.state === 'asking'"
            :aria-label="here.state === 'on' || here.state === 'asking' ? 'Stop showing where you are' : 'Show where you are on the map'"
            :title="here.state === 'on' || here.state === 'asking' ? 'Hide my location' : 'Show my location'"
            @click="emit('locate')"
          >
            <SvgIcon :icon="IconCompassPointer" aria-hidden="true" />
          </button>
        </div>
        <!-- Edit the route, which opens the map out to do it in. A bar of its own under the
             other (Ryan, 2026-12-08: "can we make edit detached and below expand and location"):
             those two are how the map is looked at, and this changes the route. -->
        <div v-if="canEdit && drawn && !editing && points.length >= 2" class="routemap__bar routemap__edit">
          <button type="button" aria-label="Edit the route" title="Edit the route" @click="startEdit()">
            <SvgIcon :icon="IconPencil2" aria-hidden="true" />
          </button>
        </div>
        <button
          v-if="drawn"
          type="button"
          class="routemap__compass"
          :class="{ 'is-north': north }"
          :aria-label="`Facing ${FACING_NAME[facing]}. Turn the map to face north`"
          title="Face north"
          @pointerdown="onDialDown"
          @click="onDialClick"
        >
          <svg class="routemap__dial" viewBox="-24 -24 48 48" aria-hidden="true" :style="{ rotate: `${-bearing}deg` }">
            <!-- a tick every sixteenth of the way round but north's, which wears the red mark;
                 east, south and west longer and darker -->
            <line
              v-for="k in 15"
              :key="k"
              :class="{ 'is-cardinal': k % 4 === 0 }"
              x1="0"
              :y1="k % 4 === 0 ? -15.5 : -16.5"
              x2="0"
              y2="-20"
              :transform="`rotate(${k * 22.5})`"
            />
            <path class="routemap__north" d="M0 -20.6 L2.7 -15.6 Q0 -16.2 -2.7 -15.6 Z" />
          </svg>
          <span class="routemap__facing" aria-hidden="true">{{ facing }}</span>
        </button>
      </div>
      <!-- What the position means for the plan, over the map rather than under it, so it
           stays in sight with the map filling the window, which is how it's read on a
           phone on the trail. At the foot, in the middle, clear of the credit's corner. -->
      <p v-if="here?.message && !editing" class="routemap__here" role="status">{{ here.message }}</p>
      <!-- EDITING THE ROUTE (useRouteMapEdit): at the foot, what to do and the way out. Its
           tools are in the left column, under the zoom. -->
      <div v-if="editing" class="routemap__editbar">
        <!-- Nothing here says a route is being found: the line says so itself, straight and
             dashed to the finger until its way along the trails comes, and words or a dimmed
             Done flashed in and out on every move of a drag (Ryan, 2026-12-08: "the finding a
             trail state can flash in too much"). Done pressed meanwhile waits for it. -->
        <p class="routemap__editnote" role="status">{{ edit.note.value }}</p>
        <button type="button" class="btn btn--ghost" :disabled="edit.saving.value" @click="edit.cancel()">Cancel</button>
        <button type="button" class="btn btn--primary" :disabled="edit.saving.value" @click="edit.done()">Done</button>
      </div>
    </div>
    <!-- The FAILURE, and only that: it is the reason the picture above looks wrong, and it
         has to arrive unasked. The gestures sat here behind a (?) and went (Ryan,
         2026-12-06: "remove this"); tapping the route and holding a pin are found by
         doing them. -->
    <figcaption v-if="shown === 'bare'" class="routemap__note">Map tiles couldn’t load. The route is still drawn.</figcaption>
    <figcaption v-else-if="shown === 'unloaded'" class="routemap__note">The map couldn’t load. It needs a connection the first time it opens.</figcaption>
    <figcaption v-else-if="shown === 'none'" class="routemap__note">This browser couldn’t draw the map.</figcaption>
  </figure>
</template>

<style lang="scss">
// NOT scoped: MapLibre builds its own DOM (the canvas, the markers' wrappers, the popups), and
// scoped styles can't reach elements Vue didn't render.

// THE MAP FOLLOWS THE THEME. Its ground is drawn in the device's light or dark mode
// (utils/topoStyle), so everything drawn over it — the pins, the cards, the bars — takes the
// page's own tokens, and the --map-* roles (foundations/tokens.scss) have a value for each
// scheme. Until the vector map (2026-12-07) the ground was a raster that stayed light, and the
// figure carried `scheme-light` to hold every mark over it light too.

.routemap__canvas {
  height: calc(320 * var(--px));
  width: 100%;
  // Concentric with the bars in its corners (--routemap-corner, below), so the map's
  // edge runs round them at one distance.
  border-radius: var(--routemap-corner);
  border: 1px solid var(--border-strong);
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
.routemap.is-expanded .routemap__frame {
  transition:
    --clip-t var(--spring-move-dur) var(--spring-move),
    --clip-r var(--spring-move-dur) var(--spring-move),
    --clip-b var(--spring-move-dur) var(--spring-move),
    --clip-l var(--spring-move-dur) var(--spring-move),
    --clip-round var(--spring-move-dur) var(--spring-move);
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
  border: 0;
  border-radius: 0;
  // the ground a map shows before its first tiles, and the colour Safari's bars took (above)
  background: none;
}
/* the caption is a footnote at strip size and a distraction at window size */
.routemap.is-expanded .routemap__note {
  display: none;
}

/* A PIN'S POPUP, drawn as the app's own popover and not as MapLibre's. The card's corner,
   ground, shadow and forced-colors edge are the popover recipe's (.popover in
   atoms/controls.scss lists this card beside .dlg); the rest is restated here from the tokens
   the other popovers read. In the device's scheme, like everything over the map.

   OVER EVERY MARK. MapLibre puts the card in among the pins, unordered, and the pins carry a
   z-index (declutter's 1 and 2, you at 3), so any pin near the card drew across it (Ryan,
   2026-12-08: "also seeing some z order collisions"). The card you opened is what you're
   reading: it goes over them all. */
.routemap .maplibregl-popup {
  /* toward its pin: under the card when it opens above (the default), and so on round */
  --pop-from: 0 4px;
  --pop-origin: 50% 100%;

  z-index: 4;
  transition: opacity var(--spring-fade-dur) var(--spring-fade);
}
.routemap .maplibregl-popup-anchor-bottom-left {
  --pop-origin: 0 100%;
}
.routemap .maplibregl-popup-anchor-bottom-right {
  --pop-origin: 100% 100%;
}
.routemap .maplibregl-popup-anchor-top {
  --pop-from: 0 -4px;
  --pop-origin: 50% 0;
}
.routemap .maplibregl-popup-anchor-top-left {
  --pop-from: 0 -4px;
  --pop-origin: 0 0;
}
.routemap .maplibregl-popup-anchor-top-right {
  --pop-from: 0 -4px;
  --pop-origin: 100% 0;
}
.routemap .maplibregl-popup-anchor-left {
  --pop-from: -4px 0;
  --pop-origin: 0 50%;
}
.routemap .maplibregl-popup-anchor-right {
  --pop-from: 4px 0;
  --pop-origin: 100% 50%;
}
/* IT ARRIVES as every popover in the app does, the menu family's entrance (atoms/controls.scss):
   a quick fade, and a short rise out of the pin on the pop spring, growing a touch from the
   edge that faces it (Ryan, 2026-12-08: "can the map popovers use a nice entrance motion?").
   MapLibre places the card with a transform of its own on .maplibregl-popup, so the move rides
   on the card and its point inside it, in `translate` and `scale`, which compose with a
   transform where a second transform would replace it. The card scales from the edge its point
   hangs off, so the point, which only rises, stays on it. A starting style rather than Vue's
   <Transition>, since MapLibre inserts the card itself. No exit: MapLibre takes a closed card
   out at once. */
.routemap .maplibregl-popup :is(.maplibregl-popup-content, .maplibregl-popup-tip) {
  transition:
    translate var(--spring-pop-dur) var(--spring-pop),
    scale var(--spring-pop-dur) var(--spring-pop);
}
.routemap .maplibregl-popup-content {
  transform-origin: var(--pop-origin);
}
@starting-style {
  .routemap .maplibregl-popup {
    opacity: 0;
  }
  .routemap .maplibregl-popup :is(.maplibregl-popup-content, .maplibregl-popup-tip) {
    translate: var(--pop-from);
  }
  .routemap .maplibregl-popup-content {
    scale: 0.98;
  }
}
.routemap .maplibregl-popup-content {
  /* the card's padding: its fields stand 12 in and its words 20, as the trail panel's
     do (ListHead), the 8 between them being each control's own inset */
  padding: var(--space-3);
  color: var(--foreground-primary);
  font-size: var(--text-chrome);
  line-height: var(--leading-normal);

  p {
    margin: 0;
  }
}
/* THE CARD'S POINT is the app's own (.pointed in atoms/controls.scss, which lists this card),
   tapered and soft-tipped like the tips' and the "Your packs" hint's, not MapLibre's sharp border triangle.
   MapLibre's tip stays only as a spacer the point's height, so the card stands where it did
   and the point's tip lands on the pin. Which edge is MapLibre's anchor class: it opens the
   card on whichever side has room, and re-picks as the map moves. */
.routemap .maplibregl-popup-tip {
  width: var(--pointer-rise);
  height: var(--pointer-rise);
  border: 0;
}
.routemap :is(.maplibregl-popup-anchor-bottom, .maplibregl-popup-anchor-bottom-left, .maplibregl-popup-anchor-bottom-right) .maplibregl-popup-content {
  --pointer-y: 100%;
  --pointer-turn: 180deg;
}
.routemap .maplibregl-popup-anchor-left .maplibregl-popup-content {
  --pointer-y: 50%;
  --pointer-x: 0;
  --pointer-turn: -90deg;
}
.routemap .maplibregl-popup-anchor-right .maplibregl-popup-content {
  --pointer-y: 50%;
  --pointer-x: 100%;
  --pointer-turn: 90deg;
}
/* At a corner MapLibre puts the card's corner on the pin, and squares it off there. The card
   keeps its rounding, its point moves in off the curve, and the card shifts out by the same
   amount so the point still lands on the pin. */
.routemap .maplibregl-popup .maplibregl-popup-content {
  border-radius: var(--radius-4);
}
.routemap :is(.maplibregl-popup-anchor-top-left, .maplibregl-popup-anchor-bottom-left) .maplibregl-popup-content {
  --pointer-at: var(--pointer-inset);
  margin-left: calc(-1 * var(--pointer-inset));
}
.routemap :is(.maplibregl-popup-anchor-top-right, .maplibregl-popup-anchor-bottom-right) .maplibregl-popup-content {
  --pointer-at: calc(100% - var(--pointer-inset));
  margin-right: calc(-1 * var(--pointer-inset));
}
.routemap__wp {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* the ground, placeholder, focus and box are .well and .well--compact's (in the markup);
   the corner is this card's, concentric with it, one padding in */
.routemap__wpname {
  width: 100%;
  border-radius: calc(var(--radius-4) - var(--space-3));
}
/* A CARD TO READ: a place's, or a reader's pin. Its name is the title, at an item name's
   size and ink; what it is and when under it, a step back.
   Every line stands one inset in from the card's padding, where an editor's card has the
   words in its field and its Remove (the 20 the card's comment above describes). They sat
   flush at 12 under a head line at 20, so the card read as two columns (Ryan, 2026-12-07:
   "fix some of the popover text styling"). Selectable, every line: a name or a
   coordinate is what gets copied out of here. */
.routemap__wptext {
  display: flex;
  flex-direction: column;
  padding-inline: var(--space-2);
  overflow-wrap: anywhere;
  user-select: text;
}
/* A card to read stands its words as far in from the top and bottom as from the sides
   (Ryan, 2026-12-07: "is the padding even?"). The card's 12 is measured to the line boxes,
   and the ink sits inside them: the title's capitals start about 7 under its line's top,
   the last line's baseline about 5 over its line's foot. With the sides at 20 to the
   letters, the capitals stood 18.7 from the top and the last baseline 17 from the bottom.
   These two put both at about 21. */
.routemap__wp--read {
  padding-block: var(--space-half) var(--space-1);
}
/* an editor's card that ends on its line of words (a route's own end has no Remove) keeps the
   same foot under them */
.routemap__wp > .routemap__wptext:last-child {
  padding-block-end: var(--space-1);
}
.routemap__wptitle {
  font-size: var(--text-base);
  color: var(--foreground-primary);
}
.routemap__wpfact {
  color: var(--foreground-secondary);
}
/* a place's way out to Google Maps, its arrow after it as on the place's row, on the
   text's inset. In the title's ink, brighter than the lines it follows (Ryan, 2026-12-08:
   "this should use the brighter tone"): the one thing on the card that does something. */
.routemap__wplink {
  color: var(--foreground-primary);
  display: inline-flex;
  align-items: center;
  gap: var(--space-half);
  align-self: flex-start;
  margin-inline-start: var(--space-2);
}
.routemap__wplink > svg {
  width: var(--icon-sm);
  height: var(--icon-sm);
}
/* A menu's destructive row: the one red on the map, and under the pointer a wash of that
   red, the menus' amount, with the word left alone (EditorMenu says why the state is the
   wash and not a deeper red). */
.routemap__wpdel {
  min-height: var(--control-compact);
  padding-inline: var(--space-2);
  border-radius: calc(var(--radius-4) - var(--space-3));
  color: var(--danger);
  text-align: start;
  transition: background var(--spring-fade-dur) var(--spring-fade);
}
@media (hover: hover) and (pointer: fine) {
  .routemap__wpdel:hover {
    background: color-mix(in oklab, var(--danger) var(--background-hover-opacity), transparent);
  }
}
@media (pointer: coarse) {
  .routemap__wpdel {
    min-height: var(--touch-target);
  }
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
  // outer edge, the inset and the canvas's 1px rule, so the two curves share a centre and
  // the gap between them is the same all the way round. A constant and not the sum with
  // --routemap-edge, which goes to 0 expanded: the clip that opens the map (insetOf) is
  // drawn with this corner on the expanded frame, and has to start on the parked map's.
  --routemap-corner: calc(var(--routemap-radius) + var(--routemap-inset) + 1px);
  // The map's own 1px rule (.routemap__canvas). The bars are placed on the frame outside it,
  // so they add it to stand an inset in from the map's inner edge. Expanded, the rule goes,
  // and so does this.
  --routemap-edge: 1px;
}
.routemap.is-expanded {
  --routemap-edge: 0px;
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
// left the zoom, with an edit's tools under it, and at the top right our bar, the edit's own
// and the compass under it. A column is the map's between its bars, so it takes no presses.
.routemap__right,
.routemap__left {
  position: absolute;
  z-index: 1;
  top: calc(var(--routemap-edge) + var(--routemap-inset));
  display: flex;
  flex-direction: column;
  gap: calc(10 * var(--px));
  pointer-events: none;

  > * {
    pointer-events: auto;
  }
}
.routemap__right {
  right: calc(var(--routemap-edge) + var(--routemap-inset));
  align-items: flex-end;
}
.routemap__left {
  left: calc(var(--routemap-edge) + var(--routemap-inset));
  align-items: flex-start;
}
// Expanded, the map runs to the window's edge, so a bar keeps its inset from the map's
// corner plus whatever the screen keeps for itself there (a notch, the status bar of an
// installed app). While the map opens and closes it keeps its inset from the clip's edge
// instead (--clip-*, setExpanded), so it travels with the window.
.routemap.is-expanded :is(.routemap__right, .routemap__left) {
  top: max(var(--clip-t) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-top));
}
.routemap.is-expanded .routemap__right {
  right: max(var(--clip-r) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-right));
}
.routemap.is-expanded .routemap__left {
  left: max(var(--clip-l) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-left));
}

.routemap__bar > button {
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
// THE GLYPH'S GREY is its ink faded as one piece (tokens.scss has the why): a glyph, the compass's
// letter. A button wearing a colour of its own, the tool in use or the location while it shows,
// wears it whole.
:is(.routemap__bar > button, .routemap__credit-toggle) > svg,
.routemap__tilt-word,
.routemap__facing {
  opacity: var(--map-control-glyph-opacity);
}
// A hairline between the buttons of one bar, held in from the bar's sides (Ryan, 2026-12-07:
// "make the hairline between the buttons not go full width"): it parts two buttons inside one
// bar, rather than cutting the bar in two. Drawn over the lower button's top edge, so it takes
// no height and the glyphs stay centred in their squares.
.routemap__bar > button + button {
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
// a button with nothing to do is faded: zoomed all the way in or out, nothing to undo, the
// expand button while the route is being edited
.routemap__bar > button:disabled {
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
  transition: transform var(--spring-move-dur) var(--spring-move);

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
// The location button and the one that frames the route take turns in one place, and the
// glyph arriving grows in, so the swap reads as the button changing rather than a jump.
:is(.routemap__locate, .routemap__reframe) svg {
  transition:
    scale var(--spring-pop-dur) var(--spring-pop),
    opacity var(--spring-fade-dur) var(--spring-fade);

  @starting-style {
    scale: 0.6;
    opacity: 0;
  }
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
  .routemap__bar > button:not(:disabled):hover {
    background: var(--map-control-hover);
  }
}

// THE COMPASS (turnNorth): a round button the bars' size and glass, its dial a ring of ticks with
// north's red mark, turned so the mark stays on north, and the letter for the way up upright in
// its middle. Facing north it folds away on a phone, where two fingers turn the map; where a
// pointer can drag its dial round it stays, as the one sign the map turns at all.
.routemap__compass {
  position: relative;
  display: grid;
  place-items: center;
  width: var(--routemap-button);
  height: var(--routemap-button);
  padding: 0;
  border: 0;
  border-radius: var(--radius-round);
  color: var(--map-control-glyph);
  touch-action: none;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    scale var(--spring-pop-dur) var(--spring-pop),
    visibility 0s;

  // hidden once it has faded, and shown at once
  &.is-north {
    opacity: 0;
    scale: 0.6;
    visibility: hidden;
    transition-delay: 0s, 0s, var(--spring-fade-dur);
  }
}
@media (hover: hover) and (pointer: fine) {
  .routemap__compass.is-north {
    opacity: 1;
    scale: 1;
    visibility: visible;
  }
}
.routemap__dial {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;

  line {
    stroke: var(--map-compass-tick);
    stroke-width: 1;
    stroke-linecap: round;
  }
  .is-cardinal {
    stroke: var(--map-compass-mark);
    stroke-width: 1.2;
  }
}
.routemap__north {
  fill: var(--map-compass-north);
  stroke: var(--map-compass-north);
  stroke-width: 0.6;
  stroke-linejoin: round;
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
  --routemap-here-clear: calc(2 * var(--routemap-inset) + var(--routemap-credit-h));

  position: absolute;
  z-index: 1;
  bottom: calc(var(--routemap-edge) + var(--routemap-inset));
  left: calc(var(--routemap-edge) + var(--routemap-here-clear));
  right: calc(var(--routemap-edge) + var(--routemap-here-clear));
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
.routemap.is-expanded .routemap__here {
  bottom: max(var(--clip-b) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-bottom));
  left: max(var(--clip-l) + var(--routemap-here-clear), var(--routemap-here-clear) + env(safe-area-inset-left));
  right: max(var(--clip-r) + var(--routemap-here-clear), var(--routemap-here-clear) + env(safe-area-inset-right));
}

// The credit, as a chip one inset in from its corner as the bars are from theirs, and
// round, so it sits inside the map's rounded corner rather than under it. Its (i) holds the
// corner: open, the names run to its left in the same chip; folded, the (i) is the chip.
.routemap__attribution {
  position: absolute;
  z-index: 1;
  right: calc(var(--routemap-edge) + var(--routemap-inset));
  bottom: calc(var(--routemap-edge) + var(--routemap-inset));
  display: flex;
  align-items: center;
  max-width: calc(100% - 2 * var(--routemap-inset));
  border-radius: var(--radius-pill);
  color: var(--map-foreground-secondary);
}
.routemap.is-expanded .routemap__attribution {
  right: max(var(--clip-r) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-right));
  bottom: max(var(--clip-b) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-bottom));
}
// THE FOLD, and the way back out of it: the line closes up into its (i) and opens out of it
// again, rather than vanishing and appearing (Ryan, 2026-12-08: "add a collapse and reveal
// animation"). A grid track going from its words' width to none (1fr to 0fr, the reveal
// family's way, atoms/controls.scss, turned on its side), with the chip anchored at its right.
// The words hold still against the (i) and the chip's left edge wipes across them: they first
// rode in with the edge, sliding into the (i) as it closed (Ryan: "looks odd to me. a bit slow
// too"). Open on the step spring, shut quicker, as every exit in the app is.
.routemap__credit {
  display: grid;
  grid-template-columns: 1fr;
  margin: 0;
  font-size: calc(10 * var(--px));
  line-height: var(--leading-normal);
  transition: grid-template-columns var(--spring-step-dur) var(--spring-step);

  a {
    color: inherit;
    text-decoration: none;
  }
}
.routemap__attribution:not(.is-open) .routemap__credit {
  grid-template-columns: 0fr;
  transition: grid-template-columns calc(var(--spring-step-dur) * 0.6) var(--spring-step);
}
// One line, clipped as its track closes. Pushed to the track's end (the words in a span of their
// own, or flex would drop the spaces between the links), so what a narrowing track clips is the
// words' START, the side the edge is coming from. The gap before them is part of
// the words (not padding, which a closed track can't take back).
.routemap__credit-text {
  display: flex;
  justify-content: flex-end;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;

  &::before {
    content: "";
    flex: none;
    width: var(--space-2);
  }
}
.routemap__credit-toggle {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--routemap-credit-h);
  height: var(--routemap-credit-h);
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  // the bars' glyph tone, as it sits in their glass
  color: var(--map-control-glyph);

  // a finger's target around a 20px chip, without the chip growing
  &::after {
    content: "";
    position: absolute;
    inset: calc((var(--routemap-credit-h) - var(--touch-target)) / 2);
  }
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

// You: the blue dot in a ring of the map's ground, as every map draws a phone. The circle of
// its doubt round it is a layer of the map's own (here-halo), faint enough to read the
// contours through.
.routemap__me {
  z-index: 3;
  border-radius: var(--radius-round);
  background: var(--map-here);
  box-shadow:
    0 0 0 3px var(--map-background),
    var(--map-trace-shadow);
  pointer-events: none;
}

/* …and it does want the smaller step — the design call #289 left open when it removed
   the dead `var(--fs-xs)` (a --fs-* scale this app has never had, so the declaration was
   invalid and the caption had always rendered at the inherited --text-base).
   --text-chrome, not --text-micro: this is a caption under a figure, the register a
   popover's own text is set in (the pin popup's, above) — where --text-micro is for a
   label sitting above a field, as that popup's head line is. The only text it ever holds is
   a failure line, and reporting that the map didn't load at the same size as an item name
   overstates it. */
.routemap__note {
  margin-top: var(--space-1);
  font-size: var(--text-chrome);
  color: var(--foreground-tertiary);
}

// TWO SIZES, drawn to a phone's own map's measure (Ryan, 2026-12-07: "really measure and
// replicate their map pin"; 2026-12-08, of its sizes: "Match it exactly"). At rest a MARKER, the
// family's disc in its rim, centred on its spot; the pin whose card is open, or that is picked up,
// RISES into the BALLOON, a disc on a short point over a ringed dot on the same spot (BALLOON's
// shape). The box is the balloon's, standing on that spot (addDrop anchors there), and takes no
// presses itself: only what shows does.
//
// COLOUR FIRST, THEN THE GLYPH. A filled disc is found by its colour from across the map and
// read by its glyph once found. The rim, the map's own white by day and a night navy by night,
// parts it from the lines under it, and a shadow lifts it off the sheet.
//
// EACH KIND OF PLACE IN ITS FAMILY'S COLOURS (utils/pinHues; dropEl sets them), a top and a
// foot measured off that map's own icons, under a white glyph by day and a near-black one by
// night, which is how that map keeps a glyph legible on its lighter hues.
.routemap__pin {
  // a press opens its card, so the hand that says a click does something (see the map's arrow)
  cursor: pointer;
  pointer-events: none;
  // BROWSER scrolling only — MapLibre pans with its own handlers, so a drag that starts on
  // a pin still moves the map. What this stops is the page scrolling out from under a hold,
  // which would make the gesture impossible on a phone.
  touch-action: none;
}
.routemap__pin i,
.routemap__pin b,
.routemap__pinmark {
  position: absolute;
  color: var(--map-pin-glyph);
  filter: drop-shadow(var(--map-pin-shadow));
}
.routemap__pin i > svg,
.routemap__pinmark > svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
// THE MARKER. It shrinks to a dot and grows back on the step spring, its glyph going with it, so
// a zoom out plays the same fold a zoom in does, backwards (Ryan, 2026-12-08: "they don't seem
// to do that animation in reverse zooming out?"; the disc used to fade out on the quicker fade
// before its shrink could be seen).
.routemap__pinmark {
  top: var(--pin-tip);
  left: 50%;
  width: var(--pin-mark);
  height: var(--pin-mark);
  translate: -50% -50%;
  transition:
    scale var(--spring-step-dur) var(--spring-step),
    opacity var(--spring-fade-dur) var(--spring-fade);

  svg svg {
    transition: opacity var(--spring-step-dur) var(--spring-step);
  }

  // a finger's target round the mark, without the mark growing
  &::after {
    content: "";
    position: absolute;
    inset: calc(-5 * var(--px));
    border-radius: var(--radius-round);
  }
}
.routemap__pin.is-pressable .routemap__pinmark {
  pointer-events: auto;
}
// A finger's, on touch, as every control on the map is (--touch-target): the marker is drawn at
// that map's own size on a phone, and its target grows instead.
@media (pointer: coarse) {
  .routemap__pinmark::after {
    inset: calc((var(--pin-mark) - var(--touch-target)) / 2);
  }
}
// THE BALLOON, folded away into the marker: from its spot, to the marker's size.
.routemap__pin i {
  inset: 0 0 auto;
  height: var(--pin-balloon);
  transform-origin: 50% var(--pin-tip);
  scale: var(--pin-fold);
  opacity: 0;
  transition:
    scale var(--spring-step-dur) var(--spring-step),
    opacity var(--spring-fade-dur) var(--spring-fade),
    filter var(--spring-fade-dur) var(--spring-fade);
}
.routemap__pin b {
  top: var(--pin-tip);
  left: 50%;
  box-sizing: border-box;
  width: var(--pin-point-px);
  height: var(--pin-point-px);
  translate: -50% -50%;
  border: var(--pin-ring) solid var(--map-pin-rim);
  border-radius: var(--radius-round);
  background: var(--pin-bottom);
  scale: 0;
  transition: scale var(--spring-step-dur) var(--spring-step);
}
// RAISED: the balloon grows up out of the marker, and the dot comes up under its point.
.routemap__pin:is(.is-open, .is-lifted) {
  i {
    scale: 1;
    opacity: 1;
  }
  b {
    scale: 1;
  }
  .routemap__pinmark {
    opacity: 0;
    pointer-events: none;
  }
}
.routemap__pin.is-pressable:is(.is-open, .is-lifted) :is(i, b) {
  pointer-events: auto;
}
// HOVER: the marker grows a little. The whole job is answering "am I on it" before you press,
// which is the only thing a hover on a pin is asked. Pointer-gated: a tap fakes a hover that
// stays, and a pin left swollen after you tapped it reads as picked up when it isn't.
@media (hover: hover) and (pointer: fine) {
  .routemap__pin.is-pressable:hover .routemap__pinmark {
    scale: 1.15;
  }
}
// LIFTED: the hold registered and the pin is now following the route. It has to be
// unmistakable — the whole risk of a press-and-hold is not knowing whether it took — so the
// balloon stands up off the sheet on a deeper shadow.
.routemap__pin.is-lifted {
  cursor: grabbing;

  i {
    filter: drop-shadow(var(--map-pin-shadow-lifted));
  }
}

/* A DOT WHERE A PIN GAVE WAY (declutter, in the script): the marker folds down to a dot in its
   family's colours and its rim, so it reads on any contour, its glyph fading as it goes, and
   unfolds again when a zoom gives it room (Ryan, 2026-12-07: "can we nicely scale the dot to the
   drop pin design?"). It still opens what the pin would, and its smaller self takes the press:
   the rest of its old round lets presses through to the pin it gave way to. */
.routemap__pin.is-dot:not(.is-open, .is-lifted) .routemap__pinmark {
  scale: var(--pin-dot-scale);

  svg svg {
    opacity: 0;
  }
}
@media (hover: hover) and (pointer: fine) {
  .routemap__pin.is-pressable.is-dot:not(.is-open, .is-lifted):hover .routemap__pinmark {
    scale: calc(var(--pin-dot-scale) * 1.15);
  }
}

/* A PIN'S NAME (nameTag, in the script), as a phone's own map writes the names of its points,
   measured off it at 3x (2026-12-08; Ryan: "use [its] colours and drop shadows and styles
   exact"): beside the icon and level with its middle, right of it or left where the right is
   taken (is-left), a few words a line, ranged toward the icon. Small and heavy, in the
   family's own ink, darker than the disc by day and lighter by night (--pin-name). Under it a
   HALO, a hard 2px stroke and not a blur: white at 60% by day, black at 40% by night, over
   whatever ground it lands on. The stroke is the same words drawn again underneath (::before,
   from data-name) and faded as one layer, since a translucent stroke drawn letter by letter
   darkens wherever two letters' strokes meet. Where it would cover something it fades out
   (is-crowded), and it goes with its pin to a dot. */
.routemap__pinname {
  position: absolute;
  top: var(--pin-tip);
  left: calc(50% + var(--pin-mark) / 2 + var(--pin-name-gap));
  width: max-content;
  max-width: calc(110 * var(--px));
  translate: 0 -50%;
  color: var(--pin-name);
  font-size: calc(11 * var(--px));
  font-weight: var(--font-weight-semibold);
  line-height: calc(12 * var(--px));
  text-wrap: balance;
  pointer-events: none;
  transition: opacity var(--spring-fade-dur) var(--spring-fade);

  &::before {
    content: attr(data-name);
    position: absolute;
    inset: 0;
    z-index: -1;
    color: var(--map-pin-name-halo);
    -webkit-text-stroke: calc(4 * var(--px)) var(--map-pin-name-halo);
    opacity: 0.6;
  }
}
.routemap.is-night .routemap__pinname::before {
  opacity: 0.4;
}
.routemap__pinname.is-left {
  left: auto;
  right: calc(50% + var(--pin-mark) / 2 + var(--pin-name-gap));
  text-align: right;
}
.routemap__pinname.is-crowded,
.routemap__pin.is-dot .routemap__pinname,
.routemap__pin:is(.is-open, .is-lifted) .routemap__pinname {
  opacity: 0;
}
// A press on a name is a press on its pin, which opens the card (Ryan, 2026-12-08: "clicking on
// the names of places on map should open their popover too"): the name is inside the pin, so the
// pin's own click hears it. Only a name showing: one faded out takes nothing from the map under it.
.routemap__pin.is-pressable:not(.is-dot, .is-open, .is-lifted) .routemap__pinname:not(.is-crowded) {
  pointer-events: auto;
}

/* THE CHART'S CURSOR, ON THE GROUND.
   The same mark the profile draws at the same moment — foreground with a background ring
   — because it IS the same mark: one reading shown twice, once on the shape and once on
   the place. It takes no presses: it sits on the route, which a tap places a pin on.
   No transition. It follows a pointer, and easing a dot toward where the finger already is
   reads as lag rather than as polish. */
.routemap__trace {
  border-radius: var(--radius-round);
  background: var(--map-foreground-primary);
  /* the ring separates it from the day colour it sits on; the shadow lifts it off the
     contours, the same two jobs the pins' own casing does */
  box-shadow:
    0 0 0 2px var(--map-background),
    var(--map-trace-shadow);
  pointer-events: none;
}

// A DAY PICKED UNDER THE MAP (applyFocus): every other day's marks go, faded, then out of
// the way of presses once they have gone (visibility waits out the fade). Coming back,
// they're pressable at once. Two classes, to outrank MapLibre's own fade on a marker (its
// stylesheet loads after this one).
.routemap .routemap__pin {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility 0s;
}
.routemap .routemap__pin.is-away {
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility 0s linear var(--spring-fade-dur);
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
// what to do and the way out, where the location line would stand (it gives way while editing).
.routemap__tools > button[aria-pressed="true"] {
  background: var(--map-control-selected);
  color: var(--map-route-edit);

  svg {
    opacity: 1;
  }
}
.routemap__editbar {
  position: absolute;
  z-index: 1;
  bottom: max(var(--clip-b) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-bottom));
  left: max(var(--clip-l) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-left));
  right: calc(
    max(var(--clip-r) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-right)) +
      var(--routemap-credit-h) + var(--routemap-inset)
  );
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: fit-content;
  max-width: calc(100% - 2 * var(--routemap-inset));
  margin: 0 auto;
  padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
  border-radius: var(--routemap-radius);
  color: var(--map-foreground-primary);
}
.routemap__editnote {
  flex: 1 1 auto;
  margin: 0;
  font-size: var(--text-chrome);
  line-height: var(--leading-snug);
  text-wrap: pretty;
}
.routemap__editbar > .btn {
  flex: none;
}
// While editing, the pins stand aside: Done puts them back where they belong on the new line.
.routemap.is-editing .routemap__pin {
  visibility: hidden;
}</style>
