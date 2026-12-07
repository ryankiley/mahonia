<script setup lang="ts">
import { IconArrowUpRight, IconExpand45, IconMinimize45 } from "~/icons/central";
import { HIKE_END_ICON, PLACE_KIND_META } from "~/utils/placeKinds";
import { mapsHref, mapStops, type MapPlace, type MapStop } from "~~/shared/places";
import { isLoneRouteEnd, isRouteEnd, MAX_LABEL_LEN } from "~~/shared/ops";
import { formatLatLon, nearestAlongM, pointAlong, sliceAlong } from "~~/shared/polyline";
import { SvgIcon, type IconNode } from "~/utils/icon";
import { formatDistance, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { waypointKindMeta } from "~/utils/waypointKinds";
import { nightKindMeta } from "~/utils/nightKinds";
import type { NightKind } from "~~/shared/types";
import type { TripDayRange } from "~~/shared/tripDay";
import { useRouteMapGeometry } from "~/composables/useRouteMapGeometry";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { pinsToDot } from "~/utils/mapDeclutter";
import { daysAlong, inFocus } from "~/utils/mapFocus";

// Where the route actually goes — the other half of the elevation profile's answer.
//
// The profile says what the walking is like; this says where it is. They're deliberately
// the same drawing twice: one line per day, in the same colours, so reading "day 2 is the
// climb" off the chart and finding day 2 on the map is one glance rather than two.
//
// THIS COMPONENT IS THE APP'S ONLY THIRD-PARTY REQUEST. Everything else the site serves,
// it serves itself. That is a property worth naming, because it's the thing this file
// spends: the CSP gains exactly one host, in `img-src`, because raster tiles are <img>.
// `connect-src` stays 'self', so nothing here can fetch, and `script-src` stays 'self',
// so Leaflet is bundled rather than linked — a CDN <script> could read `location.hash`,
// where a list's edit token lives. See nuxt.config.ts and tests/csp.test.ts.
//
// `.client` and dynamically imported: Leaflet touches `window` at module scope, and the
// ~45 KB belongs in its own chunk. Someone making a packing list should never pay for a
// map they didn't open — the parent renders this only when a route exists, so no GPX
// means the chunk is never even requested.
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
  /** how a pin's distance reads in its popup — the reader's own choice, not the file's */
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
}>();

const emit = defineEmits<{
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
const failed = ref(false);
// Read synchronously, at setup, NOT inside draw(): draw() awaits the Leaflet import, and
// a Nuxt composable called after an await has lost the instance context — it returned an
// empty config, which silently produced `undefined/{z}/{x}/{y}.png` and 404'd every tile.
const tileOrigin = useRuntimeConfig().public.tileOrigin;
// Open the connection to the tile host while Leaflet is still downloading: DNS and
// TLS to a third-party origin are a couple of hundred milliseconds the first tile
// otherwise waits on, and the chunk fetch below is exactly the time to spend them.
// No `crossorigin`: tiles load as plain <img>, and only a non-CORS connection is
// reused for those.
useHead({ link: [{ rel: "preconnect", href: tileOrigin }] });
/** Leaflet's own types, but only inside the lazy chunk — the module is never statically
 *  imported, so `typeof import()` keeps the types without pulling the code into the entry. */
type Leaflet = typeof import("leaflet");
let L: Leaflet | null = null;
let map: import("leaflet").Map | null = null;
let tiles: import("leaflet").TileLayer | null = null;
let legs: import("leaflet").Polyline[] = [];
let pins: import("leaflet").Marker[] = [];
let placeMarks: import("leaflet").Marker[] = [];
/** The ids those markers were drawn for, so a redraw can tell which pin is new. */
let pinIds: string[] = [];
let bounds: import("leaflet").Marker[] = [];
// ONE marker, kept and moved rather than a list rebuilt — see renderTrace.
let trace: import("leaflet").Marker | null = null;
let finish: import("leaflet").Marker | null = null;
/** Each pin's tier for declutter (pinsToDot): 0 a night, 1 a hike end, 2 a waypoint, 3 a place. */
const tierOf = new WeakMap<import("leaflet").Marker, number>();
/** the days each mark belongs to, by index, for the day picked under the map (applyFocus) */
const dayOf = new WeakMap<import("leaflet").Marker, number[]>();
/** each day's leg, casing and line, by the day's index, so a pick can fade the others */
let legsOfDay = new Map<number, import("leaflet").Polyline[]>();
let ro: ResizeObserver | null = null;
// draw() reaches Leaflet through a lazy import. The panel can close, or the editor
// move to another list, before that chunk arrives — and a map built then would sit
// on a detached host with its observer and listeners nobody unmounts.
let disposed = false;

const { boundaries, cum, dayLegs, onLine, onTrail, points, ranges, routeLengthM } = useRouteMapGeometry({
  geometry: toRef(props, "geometry"),
  dayDistancesM: toRef(props, "dayDistancesM"),
  ranges: toRef(props, "ranges"),
  trailM: toRef(props, "trailM"),
});

/**
 * A leg's casing: its own colour, taken down toward black.
 *
 * `color-mix` in oklab rather than a hand-picked second palette — oklab is perceptually
 * even, so one mix ratio darkens every hue by the same apparent amount instead of turning
 * the yellows muddy and leaving the blues untouched. And it reads the leg's token, so a
 * change to the day palette carries here for free.
 */
const casingFor = (color: string) => `color-mix(in oklab, ${color} 45%, var(--map-foreground-primary))`;

/**
 * The leg's own fill: the same hue, LIFTED.
 *
 * The two strokes have to be told apart at 4px against a sheet with its own colours in it,
 * and a casing only slightly darker than its fill reads as one soft-edged line rather than
 * a line with an edge. Taking the inside up as the outside goes down opens the gap from
 * both directions, so the route keeps a crisp edge without the casing going so black that
 * the day's colour stops being legible in it.
 */
const fillFor = (color: string) => `color-mix(in oklab, ${color} 82%, var(--map-background))`;

/**
 * Whether the person looking at this has moved the map themselves.
 *
 * Until they have, the view is ours to manage and the whole route should stay in frame.
 * The moment they pan or zoom, it is theirs and we stop touching it — re-framing under
 * somebody who has just zoomed in on a col is the rudest thing a map can do.
 */
let touched = false;
/** Set while WE are moving the map, so our own framing doesn't read as a gesture. */
let framing = false;

/**
 * Put the whole TRACK in view — not the legs, which would crop the ground no day claims —
 * or, with a day picked under the map, that day: its leg and its places near it, or its
 * places alone on a day that walks nowhere (dayView).
 *
 * `animate`, for a pick: the map flies there rather than cutting, and a move of ours that
 * lands later than this call still reads as ours (`settle`, below).
 */
function frame(animate = false) {
  if (!map || !L) return;
  const view = dayView() ?? trackView();
  if (settle) map.off("moveend", settle).off("move", redrawRoute);
  settle = null;
  if (!view) {
    map.setView([0, 0], 2, { animate: false });
    return;
  }
  // a day can be one hotel: a point, which unbounded would frame at the tiles' last zoom
  const opts = { padding: [16, 16] as [number, number], maxZoom: props.focusDay == null ? undefined : 15 };
  framing = true;
  if (animate && !motionIsInstant()) {
    // An animated move ends after this call returns, and its zoomend and moveend would
    // read as the person's own: the flag holds until it lands. Our listener is added after
    // the gesture one, so that one still sees the flag on the landing's moveend.
    settle = () => {
      framing = false;
      if (settle) map?.off("moveend", settle).off("move", redrawRoute);
      settle = null;
    };
    map.on("moveend", settle).on("move", redrawRoute);
    map.flyToBounds(view, { ...opts, duration: 0.6 });
    return;
  }
  // `animate: false` is what makes the flag sufficient: the move happens inside this call
  // and fires its events here, rather than landing after the flag is cleared.
  map.fitBounds(view, { ...opts, animate: false });
  framing = false;
}
/** the pending end of an animated frame (see frame) */
let settle: (() => void) | null = null;

/**
 * The route drawn afresh at the view of this frame of a fly of ours (frame). Between
 * landings Leaflet's renderer doesn't redraw the route, it scales the one picture it drew
 * last: flying from the whole trip into Day 2 blew the route up 7.9×, a 4px line 32px wide
 * that snapped thin as it landed, and flying back out shrank it to an eighth and kept it
 * cropped to Day 2's view, the rest of the trip arriving at once at the end (Ryan,
 * 2026-12-07: "the map line doesn't scale soon enough"). `_reset` is the renderer's own
 * step for a view reset, re-projecting every path to the current view; Leaflet has no
 * public call for it, and firing `viewreset` would make the tile layer drop every tile.
 * A few milliseconds a frame, for the half-second the fly lasts; a person's own zoom keeps
 * Leaflet's scaled picture, a single level at a time.
 */
function redrawRoute() {
  (map as unknown as { _renderer?: { _reset?: () => void } } | null)?._renderer?._reset?.();
}

function trackView() {
  const all = points.value.map((p) => [p.lat, p.lon] as [number, number]);
  if (!all.length || !L) return null;
  const view = L.latLngBounds(all);
  // A day's places too, the hotel in the valley below the night's col, but only those
  // near the walk: the airport a trip flies home from would zoom the route down to a
  // squiggle. Near is within a quarter of the track's own extent of it.
  const near = view.pad(0.25);
  for (const p of props.places ?? []) if (near.contains([p.lat, p.lon])) view.extend([p.lat, p.lon]);
  return view;
}

/** The picked day's ground: its leg and the places of that day near it (half the leg's
 *  extent, so the airport still stays out), or its places alone; null for no pick, or a
 *  day with nothing to show, which keeps the whole track. */
function dayView() {
  const focus = props.focusDay;
  if (focus == null || !L) return null;
  const own = (props.places ?? []).filter((p) => p.day === focus + 1).map((p) => [p.lat, p.lon] as [number, number]);
  const leg = dayLegs.value.find((l) => l.day === focus + 1);
  if (!leg) return own.length ? L.latLngBounds(own) : null;
  const view = L.latLngBounds(leg.points.map((p) => [p.lat, p.lon] as [number, number]));
  const near = view.pad(0.5);
  for (const at of own) if (near.contains(at)) view.extend(at);
  return view;
}

/**
 * Tell the map its box changed, as OUR move. invalidateSize pans to hold the centre, and
 * when the centre shifts it fires `moveend` synchronously, in this call — which the
 * gesture listener read as the person's. So every resize the code itself made marked the
 * view theirs: expanding never re-fit the route, and the ResizeObserver's re-frame never
 * ran for a real resize. Leaflet's own window-resize handler is off (`trackResize`) for
 * the same reason, its moveend landing 200 ms later where no flag could cover it; the
 * observer below sees every size the map's box takes, window resizes included.
 */
function resize() {
  if (!map) return;
  framing = true;
  map.invalidateSize();
  framing = false;
}

/**
 * The drop. Big enough to hold a legible glyph, small enough not to bury the terrain.
 *
 * 22px was sized for a coloured disc, where the fill did the finding and the glyph was a
 * detail you read once you had found it. Inverting that — white drop, coloured mark — put
 * the whole job on the glyph, and a 13px mark on a sheet of contour lines and place names
 * is not a mark, it is a smudge. 30 gives the symbol room to be a droplet or a tent rather
 * than a dark blob, which is the entire reason for drawing one.
 *
 * Not larger: two pins a few hundred metres apart have to stay two pins, and a route on a
 * 320px map is only a few centimetres of switchbacks.
 */
const PIN_PX = 30;
/** The traced dot. Smaller than a pin: it is a reading, not a thing somebody placed. */
const TRACE_PX = 12;
/**
 * How far down the box the drop's POINT actually falls.
 *
 * The teardrop is a square turned 45° (see the CSS), so what reads as its tip is the
 * bottom corner of that rotation — half the box down, plus half the rotated diagonal.
 * On a 30px box that is 36.2, not 30: the drop hangs 6px BELOW the bottom edge of its
 * own icon box, because a rotated square does not fit inside the square it started as.
 *
 * Anchoring at PIN_PX, the box's bottom edge, therefore put every pin's point six pixels
 * below the metre of route it marks — tens of metres at the zoom you place one at, and
 * the exact opposite of what the anchor comments claim.
 */
const PIN_TIP_PX = PIN_PX / 2 + (PIN_PX * Math.SQRT2) / 2;
const PIN_GLYPH_PX = 17;
const PIN_GLYPH_STROKE = 2;
/**
 * A glyph as an SVG STRING.
 *
 * Leaflet's divIcon takes HTML, not a component, so the glyph can't be rendered by
 * <SvgIcon> the way it is everywhere else in the app — it has to be serialised. The
 * icon data is a plain `[tag, attrs][]` array (app/utils/icon.ts), which is why this is a
 * dozen lines rather than a dependency.
 *
 * The stroke width is set once on the <svg>, as <SvgIcon> does, and the paths inherit a
 * weight chosen for the size they're actually drawn at; a part that carries its own (a
 * filled dot's hairline) keeps it.
 */
function iconSvg(icon: IconNode): string {
  const body = icon
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v).replace(/[<>&"]/g, "")}"`)
        .join(" ");
      return `<${tag} ${a}/>`;
    })
    .join("");
  return `<svg viewBox="0 0 24 24" width="${PIN_GLYPH_PX}" height="${PIN_GLYPH_PX}" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/**
 * The drop every pin on the map wears: a waypoint, a day boundary and the finish alike,
 * so the three can't be cut to different sizes or anchored at different points.
 *
 * The GLYPH inside the disc, not a bare dot. Colours alone asked the reader to hold a
 * legend in their head that the map has nowhere to print; a droplet says "water" without
 * one, and it still says it to somebody who can't separate the blue from the violet. The
 * kind's hue rides in as --pin, which the inverted pins (the CSS's --dark) ignore.
 *
 * Anchored at THE TIP, not the centre and not the box's bottom edge. The drop's point is
 * the claim: it lands on the metre of route the pin stores, and the body of the mark sits
 * above it out of the way of the line it is pointing at. See PIN_TIP_PX for why the tip
 * is not simply the bottom of the icon box.
 */
function pinIcon(kind: string, variant = "", icon?: IconNode) {
  const meta = waypointKindMeta(kind);
  return dropIcon(meta.color, icon ?? meta.icon, variant);
}
/** The drop itself, in a glyph and a hue: pinIcon's, and a place's (renderPlaces). */
function dropIcon(color: string, icon: IconNode, variant = "") {
  return L!.divIcon({
    className: `routemap__pin${variant}`,
    html: `<i style="--pin:${color}">${iconSvg(icon)}</i>`,
    iconSize: [PIN_PX, PIN_PX],
    iconAnchor: [PIN_PX / 2, PIN_TIP_PX],
    // a popup opens from the top of the drop, not its tip, or its card sat over the very
    // pin it was about (Ryan, 2026-12-06: "can you not cover the map icon when popover
    // arrives")
    popupAnchor: [0, -PIN_TIP_PX],
  });
}

/**
 * MOVING A PIN: press and hold, then slide.
 *
 * Not a plain drag, and not Leaflet's own `draggable` marker option, because this map is
 * also a pan surface: a plain drag beginning on a 22px disc is far more often somebody
 * moving the MAP than somebody moving the pin, and getting that wrong silently relocates a
 * water source. The hold is the statement of intent — the same gesture that means "pick
 * this up" everywhere else on a touchscreen.
 *
 * Leaflet's handler couldn't do it anyway: its Marker.Drag binds on mousedown, so enabling
 * it once a hold has already elapsed picks up nothing, and the person would have to let go
 * and start again. Doing the move here also buys the thing that makes it feel right — the
 * pin follows the ROUTE, not the finger.
 */
/** How long a press has to hold still before the pin lifts. */
const LIFT_MS = 400;
/** How far it may wander in that time before it counts as a pan instead of a hold. */
const LIFT_SLOP_PX = 10;
/** How much of the route either side of the pin a single move step may reach. */
const LIFT_WINDOW_M = 3000;

type Lift = {
  el: HTMLElement;
  marker: import("leaflet").Marker;
  alongM: number;
  /** the stretch of route this thing is allowed to occupy */
  minM: number;
  maxM: number;
  /** one op, or two, at the end of the gesture — never during it */
  commit: (alongM: number) => void;
};
let lift: Lift | null = null;
// The pre-lift hold's window listeners, so an unmount mid-press can release them —
// map.remove() unbinds only what Leaflet itself attached.
let stopGrab: (() => void) | undefined;
/**
 * Set through any gesture that was ABOUT AN EXISTING PIN, so the click it generates can't
 * also place a new one. Two of them do this: the pointerup that ends a move, and the click
 * that opens a pin's popup. Both leave a click behind them, and both had already said what
 * they meant.
 */
let suppressPlace = false;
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
function suppressPlaceOnce() {
  suppressPlace = true;
  setTimeout(() => (suppressPlace = false), 0);
}

function onGrab(e: PointerEvent, spec: Omit<Lift, "el">) {
  if (e.button > 0 || lift) return;
  stopGrab?.(); // a second finger's press supersedes a hold still counting down
  const el = e.currentTarget as HTMLElement;
  const x0 = e.clientX;
  const y0 = e.clientY;

  // On the WINDOW rather than the pin, and deliberately not captured yet: a pan that
  // happens to start on a pin has to keep working, and capturing here would take the
  // moves away from Leaflet before we know which gesture this is.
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
  // the map must hold still while the pin moves, or both travel at once
  map.dragging.disable();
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
  const p = map.mouseEventToLatLng(e as unknown as MouseEvent);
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
  lift.marker.setLatLng([at.lat, at.lon]);
}

function resetLift(commit: boolean) {
  const l = lift;
  lift = null;
  window.removeEventListener("pointermove", onLiftMove);
  window.removeEventListener("pointerup", endLift);
  window.removeEventListener("pointercancel", endLift);
  // back to whatever panning the map has where it is — NOT simply on: an inline map on a
  // phone has none (see panByDrag), and a pin hold must not hand it one
  syncDragging();
  if (!l) return;
  l.el.classList.remove("is-lifted");
  if (!commit) return;
  suppressPlaceOnce();
  // ONE op for the whole gesture, committed on the drop — the codebase's own rule for
  // anything continuous. Live commits would be a hundred ops and a hundred autosaves for
  // one drag, and every one of them a separate undo.
  l.commit(l.alongM);
}
function endLift() {
  resetLift(true);
}

/** The day-boundary handles. Same lift gesture as a pin, a different thing to commit. */
function renderBounds() {
  if (!map || !L) return;
  for (const m of bounds) m.remove();
  bounds = [];
  const line = points.value;
  for (const b of boundaries.value) {
    const at = pointAlong(line, b.alongM, cum.value);
    if (!at) continue;
    const marker = L.marker([at.lat, at.lon], {
      keyboard: false,
      // THE SAME DROP AS A WAYPOINT, because on the map it is one: the end of a day is
      // a camp, and a reader shouldn't have to know which of these the itinerary drew
      // and which somebody placed. It takes the inverted pin's recipe wholesale (see
      // the CSS) — the itinerary talking, in foreground rather than a category's hue.
      // in the night's own glyph: a tent, a hut or a bed
      icon: pinIcon("camp", " routemap__pin--dark", nightKindMeta(props.nightKinds?.[b.index]).icon),
    }).addTo(map);
    // No tooltip, for the same reason the waypoints lost theirs: it named what the tent
    // already says and covered the ground around the thing being pointed at. Which day it
    // ends is in the row below, beside the distance and the coordinate.
    const el = marker.getElement();
    if (!props.readonly)
      el?.addEventListener("pointerdown", (e) =>
        onGrab(e as PointerEvent, {
          marker,
          alongM: b.alongM,
          minM: b.minM,
          maxM: b.maxM,
          commit: (alongM) => emit("boundary", { index: b.index, alongM: Math.round(onTrail(alongM)) }),
        }),
      );
    el?.addEventListener("click", suppressPlaceOnce);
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
 * makes the dot flicker. setLatLng moves the element that is already there.
 *
 * interactive: false is load-bearing rather than tidy. This dot sits ON the route line,
 * which is the tap target for placing a pin, and it follows a pointer that is somewhere
 * else entirely — over the chart. An interactive marker here would swallow taps meant for
 * the route at whatever spot the reader last hovered, which is a bug nobody would connect
 * back to the chart.
 */
function renderTrace() {
  if (!map || !L) return;
  const traceM = props.traceAt?.() ?? null;
  const at = traceM == null ? null : pointAlong(points.value, onLine(traceM), cum.value);
  if (!at) {
    trace?.remove();
    trace = null;
    return;
  }
  if (trace) {
    trace.setLatLng([at.lat, at.lon]);
    return;
  }
  trace = L.marker([at.lat, at.lon], {
    keyboard: false,
    interactive: false,
    icon: L.divIcon({
      className: "routemap__trace",
      html: "",
      iconSize: [TRACE_PX, TRACE_PX],
      // its CENTRE, unlike a pin's tip — this is a dot marking a point, not a drop
      // hanging above one
      iconAnchor: [TRACE_PX / 2, TRACE_PX / 2],
    }),
  }).addTo(map);
}

/** The finish, wearing the same chequered flag its row does. Not draggable: nobody put it
 *  there, the itinerary did, and it moves when the days do. */
function renderFinish() {
  if (!map || !L) return;
  finish?.remove();
  finish = null;
  const at = props.finishM == null ? null : pointAlong(points.value, onLine(props.finishM), cum.value);
  if (!at) return;
  // ON A LOOP THERE IS ONE MARK, not two on one spot. The finish of a loop IS its
  // trailhead — the same coordinate — and that pin is already standing there wearing the
  // same chequered flag, so a second marker adds a click target and a redraw and nothing a
  // reader can see.
  //
  // Read off seedRouteEnds' own answer rather than re-deciding it: that function is the one
  // place that judges whether a route closes, and it records the verdict by seeding a start
  // and NO end. Measuring the two points again here would mean a second threshold, and two
  // thresholds eventually disagree.
  const wps = props.waypoints ?? [];
  if (wps.some((w) => w.kind === "trailhead") && !wps.some((w) => w.kind === "end")) return;
  finish = L.marker([at.lat, at.lon], {
    keyboard: false,
    interactive: false,
    icon: pinIcon("end", " routemap__pin--dark"),
  }).addTo(map);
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
 * The label goes on with textContent, never into the divIcon's html. That html is set as
 * innerHTML, and a label is text somebody typed on a list anyone with the link can open.
 */
function renderPins() {
  if (!map || !L) return;
  const known = new Set(pinIds);
  for (const m of pins) m.remove();
  const line = points.value;
  const placedAt = openPlacedAt;
  openPlacedAt = null;
  pinIds = (props.waypoints ?? []).map((w) => w.id);
  pins = (props.waypoints ?? []).flatMap((w) => {
    const at = pointAlong(line, w.alongM, cum.value);
    if (!at) return [];
    const marker = L!.marker([at.lat, at.lon], {
      keyboard: false,
      // The route's own two ends invert — see the CSS. They are not a category of thing
      // found along the walk, they are where it starts and stops, and a solid mark says
      // that without needing a fifth hue.
      icon: pinIcon(w.kind, isRouteEnd(w) ? " routemap__pin--dark" : ""),
    }).addTo(map!);
    // NO TOOLTIP. It said what the pin's own glyph already says and what its row says
    // again, and it did so by covering the terrain around the thing you were pointing at —
    // on a map, the label was worth less than the ground it hid. Hovering grows the drop
    // instead (see the CSS): enough to answer "am I on it", which is the only question a
    // hover on a 30px target actually has. The popup on CLICK still carries the name, the
    // distance and the coordinate, for when you want them.
    const el = marker.getElement();
    if (!props.readonly)
      el?.addEventListener("pointerdown", (e) =>
        onGrab(e as PointerEvent, {
          marker,
          alongM: w.alongM,
          minM: 0,
          maxM: routeLengthM.value,
          commit: (alongM) => emit("move", { id: w.id, alongM }),
        }),
      );
    // A click on a pin is about THAT pin: it opens the popup. Leaflet still lets it reach
    // the map, which would drop a SECOND pin underneath the one you asked about. Not
    // disableClickPropagation — that would take the click the popup needs too.
    el?.addEventListener("click", suppressPlaceOnce);
    // The popup is built per OPEN, not once here: it has to show the pin's current name and
    // distance, and both change under it — a pin dragged to a new mile, or renamed in its
    // row, would otherwise open a popup still describing where it used to be.
    // No close button, as no popover in the app has one: a press on the map, Escape, or
    // Enter in the name closes it. 220 is the head line's width at its longest, so the
    // card doesn't change size from one pin to the next.
    marker.bindPopup(() => pinPopup(w), POPUP);
    marker.on("popupopen", () => {
      // a popup you have to click into before typing is a popup that wasted the tap
      (marker.getPopup()?.getElement()?.querySelector("input") as HTMLInputElement | null)?.focus();
    });
    // the pin a tap just dropped: open, to be named on the spot (see the map's click)
    if (placedAt === w.alongM && !known.has(w.id)) marker.openPopup();
    tierOf.set(marker, isRouteEnd(w) ? 1 : 2);
    // a pin's distance is the line's, the days' the trail's
    dayOf.set(marker, daysAlong(ranges.value, onTrail(w.alongM)));
    return [marker];
  });
  applyFocus();
}

/**
 * Every popup's options. Panned into view clear of the map's own buttons: Leaflet's pan
 * keeps a popup inside the map, not out from under the zoom buttons at its top left or
 * the expand button at its top right, and a place near the frame's corner opened with
 * its first letters under the +/− (2026-12-06). 52 is a button's 34 and its margin, and
 * then some.
 */
const POPUP = {
  closeButton: false,
  autoPan: true,
  autoPanPaddingTopLeft: [52, 52] as [number, number],
  minWidth: 220,
};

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
  if (!map || !L) return;
  for (const m of placeMarks) m.remove();
  // ONE PIN A SPOT (mapStops): a hotel slept in, breakfasted at and sent a bag from on
  // three days was seven drops on one coordinate, the top one hiding the rest
  placeMarks = mapStops(props.places ?? []).map((s) => {
    const marker = L!.marker([s.lat, s.lon], {
      keyboard: false,
      icon: dropIcon("var(--map-foreground-primary)", placeGlyph(s.kind), " routemap__pin--place"),
    }).addTo(map!);
    // a press on it is about it, as a pin's is, and drops nothing on the route under it
    marker.getElement()?.addEventListener("click", suppressPlaceOnce);
    marker.bindPopup(() => placePopup(s), POPUP);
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
 * sits in the walk it belongs to. Classes rather than a redraw, so both fade (see the
 * CSS), and then the declutter again, since a hidden pin no longer crowds anything.
 */
function applyFocus() {
  const focus = props.focusDay ?? null;
  for (const mark of allMarks()) mark.getElement()?.classList.toggle("is-away", !inFocus(dayOf.get(mark) ?? [], focus));
  for (const [index, lines] of legsOfDay)
    for (const line of lines) (line.getElement() as SVGElement | null)?.classList.toggle("is-muted", focus != null && index !== focus);
  declutter();
}

/**
 * FEWER PINS WHERE THEY CROWD (Ryan, 2026-12-07, agreeing to: "always show nights and hike
 * ends, then your waypoints, then places, and shrink a lower-priority pin to a dot when it
 * would overlap another"). Zoomed out over a long walk, a town's hotel, bakery, bus stop and
 * the spring outside it were drops stacked on one another. Nights always stand; a hike end
 * gives way to a night it lands on ("night wins"), and a waypoint or a place to any pin
 * standing (pinsToDot). One that gives way is a dot at its point, still pressed open like a
 * pin, and stands again once a zoom gives it room. Rerun on every redraw and every zoom,
 * since what overlaps is a matter of pixels.
 *
 * `zoom`: the zoom to read the pixels at. A zoom that animates passes where it's going, so a
 * pin shrinks to its dot (or stands back up) while the map zooms rather than after it has
 * landed (Ryan, 2026-12-07: "doesn't seem to animate when changing zoom right now"). Only
 * the distances between pins count, so the world's pixels at that zoom serve as well as
 * the screen's.
 */
function declutter(zoom?: number) {
  if (!map) return;
  const m = map;
  const z = zoom ?? m.getZoom();
  // only the marks the picked day keeps: a hidden pin crowds nothing
  const marks = allMarks().filter((mark) => inFocus(dayOf.get(mark) ?? [], props.focusDay ?? null));
  const dots = pinsToDot(
    marks.map((mark) => {
      const p = m.project(mark.getLatLng(), z);
      return { tier: tierOf.get(mark) ?? 0, x: p.x, y: p.y };
    }),
    PIN_PX,
  );
  marks.forEach((mark, k) => {
    mark.getElement()?.classList.toggle("is-dot", dots[k]!);
    // A dot sits under the pins it gave way to, but not from the middle of a zoom:
    // setZIndexOffset re-places the marker at the zoom being LEFT, undoing the move to the
    // new one that Leaflet has just started, so every pin held its old spot while the map
    // zoomed under it and jumped when it landed (Ryan, 2026-12-07: "the items don't seem
    // to track to the map when zooming"). The pass at zoomend stacks them, and only a
    // marker whose stacking changes is touched.
    const offset = dots[k] ? -1000 : 0;
    if (zoom == null && (mark.options.zIndexOffset ?? 0) !== offset) mark.setZIndexOffset(offset);
  });
}
/** a place's glyph, or a walk end's, as their rows have them */
function placeGlyph(kind: MapPlace["kind"]): IconNode {
  return kind === "trailhead" || kind === "trailend" ? HIKE_END_ICON[kind] : PLACE_KIND_META[kind].icon;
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
 * ("Dinner at BC7"), then where it is and the way out to Google Maps that its row has.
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
  text.append(popupLine("routemap__wpcoord", formatLatLon(s)));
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
 * The ground no day has claimed: the fixed-light map ground token.
 *
 * The route is drawn in full BEFORE any day colours it — see renderLegs — and the stretch
 * outside the itinerary wears this. Grey rather than a category colour, for the reason the
 * elevation chart gives its unassigned tail the same token: it is precisely the part of
 * the route that has no day to belong to yet. It has its own map token because the
 * basemap stays light in both themes and a dark-theme --foreground-tertiary would fade
 * into it.
 */
const GROUND = "var(--map-route-ground)";

/**
 * Draw (or redraw) the route: the whole track as ground, then one coloured line per day
 * over it.
 *
 * THE WHOLE TRACK, FIRST. The legs are cut from the itinerary, so a route with no days
 * planned yet had no legs — and this map drew nothing but its two end pins on a sheet of
 * contours. A file imported a minute ago, the one moment a person most wants to see where
 * the line goes, was the moment the map had the least to show. The same held for the
 * ground past the last planned day: the chart shows it as an uncoloured ridge, and the
 * boundary handles are described as bounding a day against it, but nothing here drew it.
 * The ground is one line of the full geometry in the neutral above; each day's leg then
 * lands exactly over its stretch of it, so what stays visible is what nobody has claimed.
 *
 * Leaflet's default renderer is SVG, which is why the route can wear the app's own tokens
 * at all: every leg is a real <path> in the DOM. Its Canvas renderer would be pixels no
 * custom property can reach, and per-day colouring is the whole point of drawing it here.
 */
function renderLegs() {
  if (!map || !L) return;
  for (const line of legs) line.remove();
  legs = [];
  legsOfDay = new Map();
  const ofDay = (day: number, line: import("leaflet").Polyline) =>
    legsOfDay.set(day - 1, [...(legsOfDay.get(day - 1) ?? []), line]);
  // The ground: casing under fill, the same two strokes a leg is made of, so the unclaimed
  // stretch reads as a leg that has no day rather than as a different kind of line. The
  // fill is interactive on a plan you can edit, for its pointer: a tap on any of the route,
  // claimed or not, drops a pin (see the map's click), and the ground has to say so the way
  // a leg does. It carries no tooltip, because it has no day to name. The click itself
  // still reaches the map, which places it.
  const track = points.value.map((p) => [p.lat, p.lon] as [number, number]);
  if (track.length >= 2) {
    const casing = L.polyline(track, {
      weight: 7,
      color: casingFor(GROUND),
      interactive: false,
      className: "routemap__casing",
    }).addTo(map);
    const ground = L.polyline(track, {
      weight: 4,
      interactive: !props.readonly,
      className: "routemap__ground",
    }).addTo(map);
    // inline style, as the legs' own fill is set below — the one place a colour function
    // is known to land on a Leaflet path in every engine
    const el = ground.getElement() as SVGElement | null;
    if (el) el.style.stroke = fillFor(GROUND);
    legs.push(casing, ground);
  }
  // The CASING first, so every coloured leg is drawn on top of it.
  //
  // Standard cartography, and here it is load-bearing rather than decorative: the basemap
  // is a topographic sheet with its own contours, streams and paths, and it draws paths in
  // MAGENTA — within a few degrees of the hue day 2 wears. Without a casing the route
  // stops being findable exactly where the map is most detailed, which is the ground you
  // most wanted to look at.
  //
  // A DARKER SHADE OF THE DAY'S OWN COLOUR, not white. White separated the route from the
  // sheet and cost the day its edge: the leg read as a coloured line laid inside a white
  // one, two marks where there is one thing. Darkening the same hue keeps the whole stroke
  // belonging to its day — the edge is the day, in shadow — and it separates just as well,
  // because what a contour line needs distinguishing from is a VALUE, not a colour.
  //
  // Done in oklab off the leg's own token, so it follows the palette rather than a second
  // list of nine colours that would drift the first time one of them changed.
  for (const leg of dayLegs.value) {
    const casing = L!.polyline(
      leg.points.map((p) => [p.lat, p.lon] as [number, number]),
      {
        weight: 7,
        color: casingFor(leg.color),
        interactive: false,
        className: "routemap__casing",
      },
    ).addTo(map!);
    ofDay(leg.day, casing);
    legs.push(casing);
  }
  for (const leg of dayLegs.value) {
    const line = L!.polyline(
      leg.points.map((p) => [p.lat, p.lon] as [number, number]),
      {
        weight: 4,
        className: "routemap__leg",
      },
    ).addTo(map!);
    line.bindTooltip(`Day ${leg.day}`, { direction: "top", sticky: true });
    // Leaflet sets stroke as a PRESENTATION ATTRIBUTE, and no browser resolves `var()`
    // in one — so the token has to land as inline style instead, where custom properties
    // do work. Same value, one layer up the cascade.
    //
    // Requires the map to already have a view; see draw(). Without one the element
    // doesn't exist yet and the day's colour goes nowhere, which looks like a palette
    // bug rather than an ordering one — so say so out loud rather than drawing it wrong.
    const el = line.getElement() as SVGElement | null;
    if (el) el.style.stroke = fillFor(leg.color);
    else if (import.meta.dev) console.warn("[RouteMap] leg drawn before the map had a view");
    ofDay(leg.day, line);
    legs.push(line);
  }
  applyFocus();
}

/**
 * Zoom on ⌘/Ctrl + wheel — and, for free, on a trackpad pinch.
 *
 * The pinch is not a separate gesture to handle: macOS and Windows both report a trackpad
 * pinch as a wheel event with `ctrlKey` set, which is the very convention this gate is
 * built on. So one rule covers "hold the key and scroll" on a mouse and "pinch" on a
 * trackpad, and the caption only has to explain the one that needs explaining.
 *
 * `preventDefault` is what stops the BROWSER zooming the whole page out from under the
 * map on that same event — which is why the listener has to be non-passive.
 */
let wheelAcc = 0;
/** Roughly one zoom step per mouse notch, and a pinch that answers within a few frames. */
const WHEEL_PER_ZOOM = 60;
/** A wheel reporting LINES rather than pixels; about a line of text. */
const LINE_PX = 16;

function onWheel(e: WheelEvent) {
  if (!map) return;
  // No modifier: the page scrolls, as it would over any other part of the page. This is
  // the whole reason the gate exists — a map that ate the scroll would trap the reader.
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  wheelAcc += -e.deltaY * (e.deltaMode === 1 ? LINE_PX : 1);
  const steps = Math.trunc(wheelAcc / WHEEL_PER_ZOOM);
  if (!steps) return;
  // keep the remainder, so a slow pinch accumulates instead of being rounded away
  wheelAcc -= steps * WHEEL_PER_ZOOM;
  // AROUND THE POINTER, not the centre: you zoom towards the col you are looking at, and
  // re-centring on every step would walk the thing you're aiming at off the screen.
  map.setZoomAround(map.mouseEventToContainerPoint(e), map.getZoom() + steps);
}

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
/** The frame's element, so the animation can measure where the map actually is. */
const frameEl = useTemplateRef<HTMLElement>("frameEl");
/** The hole the frame leaves in the page while it is fixed, so nothing below it jumps. */
const parkedH = ref(0);

/**
 * Whether one finger pans the map — and on a phone, inline, it doesn't.
 *
 * Leaflet's drag handler sets `touch-action: none` on the whole map, so a swipe that
 * crossed the 320px strip on its way down the page panned the terrain instead, and the
 * page stopped scrolling under your thumb for the height of a map you weren't using.
 * `touch-action: none` belongs only on something nobody needs to scroll past, and an
 * inline map is something everybody scrolls past on the way down to the days. So on a
 * coarse pointer it leaves one finger to the page (Leaflet's touch-zoom alone gives the
 * container `pan-x pan-y`): two fingers still pinch, and pan as they pinch, and a pin's
 * press-and-hold is its own handler. Expanded,
 * the map IS the page and one finger pans it again. A mouse drags it everywhere, as it
 * always has — a drag is the only way a mouse pans, and no wheel scroll is taken by it.
 *
 * Every place that turns dragging on goes through syncDragging, so nothing hands an
 * inline phone map its drag back by accident (a pin's lift turns it off and on again).
 * (coarsePointer is utils/platform's, the one test for a touch-first device.)
 */
function panByDrag(): boolean {
  return expanded.value || !coarsePointer();
}
function syncDragging() {
  // mid-lift the map holds still for the pin; the lift's own end calls this again
  if (!map || lift) return;
  if (panByDrag()) map.dragging.enable();
  else map.dragging.disable();
}
/** The animated clip. Null once a transition has settled, so nothing is clipped at rest. */
const clip = ref<string | null>(null);

// On the WINDOW, not the figure: Leaflet moves focus around inside its own container and
// a keydown on the map's SVG doesn't reliably reach an ancestor handler. Escape has to
// work wherever the focus happens to be, because it is the way out.
function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") setExpanded(false);
}

/** Two frames, so the browser paints the starting value before the transition begins. */
const twoFrames = () =>
  new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** Where a given box sits, written as the clip that would reveal exactly it. */
function insetOf(r: DOMRect): string {
  const t = Math.round(r.top);
  // clientWidth, not innerWidth: the expanded frame is fixed to the LAYOUT viewport,
  // and innerWidth also counts a classic scrollbar's column (Windows, Linux) — the
  // clip then started 15px short of the parked map's right edge.
  const right = Math.round(document.documentElement.clientWidth - r.right);
  const b = Math.round(window.innerHeight - r.bottom);
  const l = Math.round(r.left);
  return `inset(${t}px ${right}px ${b}px ${l}px round var(--radius-2))`;
}

/**
 * Open and close, as the map GROWING OUT OF ITS OWN PLACE on the page.
 *
 * Animated with a clip, not with width and height, and that is what makes it affordable:
 * the frame jumps to full size in one step, so Leaflet is told its new size exactly once,
 * and what moves is only the window we see it through. Animating the box instead would
 * mean re-measuring the map every frame — a burst of tile requests for a quarter-second of
 * motion, at a tile server we are a guest of.
 *
 * It also just reads better. The map is revealed rather than stretched, so the terrain
 * never distorts and the route never slides; it is the same picture, more of it.
 */
async function setExpanded(on: boolean) {
  if (on === expanded.value || !frameEl.value) return;
  const from = frameEl.value.getBoundingClientRect();

  if (on) {
    parkedH.value = Math.round(from.height);
    // The page lock is CSS: `html:has(.routemap.is-expanded)` (foundations/reset.scss)
    // holds the viewport still for exactly as long as the class is on.
    window.addEventListener("keydown", onKeydown);
    expanded.value = true;
    syncDragging(); // a finger pans the map now that the map is the page
    await nextTick();
    // full size FIRST, and told about it once
    resize();
    // Re-frame only while the view is still ours. Someone who has zoomed into a col wants
    // that col bigger, not the whole route back.
    if (!touched) frame();
    clip.value = insetOf(from);
    await twoFrames();
    clip.value = "inset(0px round 0px)";
    return;
  }

  // CLOSING: the target is where the placeholder is standing NOW, not where the map was
  // when it opened. The page can be scrolled while the map is over it, and animating back
  // to a remembered rectangle would fly off to somewhere the map isn't. With no beat to
  // wait out (closeMs is 0) there's no slide to aim either: the map just goes back.
  const ms = closeMs();
  if (ms > 0) {
    const back = parkedEl.value?.getBoundingClientRect();
    clip.value = back ? insetOf(back) : "inset(0px round 0px)";
    await new Promise<void>((r) => setTimeout(r, ms));
  }
  expanded.value = false;
  syncDragging(); // back in the page, where a phone's finger scrolls the page
  clip.value = null;
  window.removeEventListener("keydown", onKeydown);
  await nextTick();
  resize();
  if (!touched) frame();
}

/** How long the close waits for the clip to slide home before re-parking the map: the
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
function closeMs(): number {
  return motionIsInstant() ? 0 : springCss("move").duration;
}
const parkedEl = useTemplateRef<HTMLElement>("parkedEl");

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
});

/**
 * One pin's own controls, for when the rows are out of reach.
 *
 * Which is most of the time that matters: the map fills the window for placing, and the
 * day rows are behind it. Even on the page, going from a pin you can see to the row that
 * describes it means finding the right day first. Clicking the thing itself is the shorter
 * question, and it is the one everybody tries.
 *
 * Built as DOM rather than markup because Leaflet's popup takes an element or an HTML
 * STRING, and a waypoint's name is text somebody typed — `textContent` and `input.value`
 * can't be anything but text, where a template string is one missed escape from being
 * markup on a page anyone with the link can open.
 */
function pinPopup(w: { id: string; kind: string; alongM: number; label?: string }): HTMLElement {
  const meta = waypointKindMeta(w.kind);
  const root = document.createElement("div");
  root.className = "routemap__wp";

  const at = pointAlong(points.value, w.alongM, cum.value);
  const along = props.distanceUnit ? formatDistance(onTrail(w.alongM), props.distanceUnit) : "";
  // the coordinate belongs here more than anywhere: this popup is what you have open
  // when you are copying a spring's position into something else
  const where = at ? formatLatLon(at) : "";

  // A reader's card is a place's: the pin's name (its kind's, unnamed), what it is and
  // how far along, then where.
  if (props.readonly) {
    root.classList.add("routemap__wp--read");
    const text = document.createElement("div");
    text.className = "routemap__wptext";
    text.append(popupLine("routemap__wptitle", w.label || meta.label));
    const fact = [w.label ? meta.label : "", along].filter(Boolean).join(" · ");
    if (fact) text.append(popupLine("routemap__wpfact", fact));
    if (where) text.append(popupLine("routemap__wpcoord", where));
    root.append(text);
    return root;
  }

  // An editor's card is a form: the name field, under its label's line
  const head = popupLine("well-label routemap__wphead", [meta.label, along, where].filter(Boolean).join(" · "));

  const input = document.createElement("input");
  // .well and .well--compact are the app's typing well (atoms/controls.scss): its ground,
  // placeholder, focus and box
  input.className = "well well--compact routemap__wpname";
  input.type = "text";
  input.maxLength = MAX_LABEL_LEN;
  input.value = w.label ?? "";
  input.placeholder = meta.label;
  input.setAttribute("aria-label", `Name for the ${meta.label.toLowerCase()}`);
  // on change, like every other name field in the app — never per keystroke, so a
  // half-typed word is not an op
  input.addEventListener("change", () => emit("rename", { id: w.id, label: input.value.trim() }));
  // Leaflet treats keys as map shortcuts; typing must not reach it, or a name containing
  // "-" starts zooming out. Stopping them stops its own Escape too, so both ways out are
  // answered here: with the close button gone they are the keyboard's only ones.
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" || e.key === "Escape") map?.closePopup();
  });

  root.append(head, input);
  // The route's only trailhead or finish has no Remove: it comes with the route and only
  // a new route seeds it again, so a removed end would be gone for good. It still moves,
  // by the hold every pin answers to.
  if (isLoneRouteEnd(w, props.waypoints ?? [])) return root;

  const del = document.createElement("button");
  del.type = "button";
  del.className = "routemap__wpdel";
  del.textContent = "Remove";
  del.addEventListener("click", () => {
    map?.closePopup();
    emit("remove", w.id);
  });
  root.append(del);
  return root;
}

async function draw() {
  const mapHost = host.value;
  if (!mapHost) return;
  // Leaflet reads the container's size at construction. TrailPlanPanel lives behind a
  // v-if, so on the tick this mounts the element can still be zero-height — and a Leaflet
  // map built at zero height stays a grey box forever, since it never re-measures on its
  // own. nextTick, then invalidateSize, then watch the box for good.
  await nextTick();
  if (disposed || host.value !== mapHost) return;

  const [leaflet] = await Promise.all([import("leaflet"), import("leaflet/dist/leaflet.css")]);
  // the two awaits above are where an unmount can slip in; past this line the map is real
  if (disposed || host.value !== mapHost) return;
  L = leaflet.default ?? (leaflet as unknown as Leaflet);

  map = L.map(mapHost, {
    // The map is inside a scrolling page. Wheel-zoom here would eat the page scroll every
    // time the cursor crossed it, so zooming is the buttons or a deliberate ctrl/⌘ + wheel
    // — which is `onWheel` below, because Leaflet's own handler has no modifier gate: it
    // is all scrolls or none. Off here, ours there.
    scrollWheelZoom: false,
    // …and one-finger panning is the same trap on a phone. See panByDrag.
    dragging: panByDrag(),
    zoomControl: true,
    attributionControl: true,
    // the ResizeObserver below covers every resize, as one of ours (see resize())
    trackResize: false,
  });

  // The caption under the map promised this and nothing delivered it: with Leaflet's
  // handler off, holding ⌘ did the same as not holding it, which is nothing.
  mapHost.addEventListener("wheel", onWheel, { passive: false });

  // A VIEW BEFORE ANY LAYER. Leaflet's Map.addLayer returns early while `_loaded` is
  // false, deferring onAdd — so a layer added before the view exists has no DOM element
  // yet, and reading it back gets nothing. That failed silently: the route drew, in
  // Leaflet's default blue, because the per-day colours had nowhere to land.
  //
  // Days don't have to cover the whole route, so this frames the TRACK rather than the
  // legs — fitting to the legs would crop the ground nobody has planned yet.
  frame();

  // A walking map: contours, every stream, named glaciers and spurs, and the trails
  // themselves. See TILE_ORIGIN in nuxt.config.ts for the eight that were compared.
  //
  // NOTE THE AXIS ORDER: {z}/{x}/{y}, the OSM convention. ArcGIS services — including the
  // documented fallback — number tiles {z}/{y}/{x} instead, and swapped they still return
  // 200s, just tiles of somewhere else entirely.
  tiles = L.tileLayer(`${tileOrigin}/{z}/{x}/{y}.png`, {
    // The site sends `Referrer-Policy: no-referrer`, and this provider's usage policy
    // requires a valid Referer — an <img> never sends `Origin` either, so without this the
    // tiles are refused or we are silently in breach. "origin" sends `https://mahonia.app/`
    // and nothing more: no path, so no share code.
    referrerPolicy: "origin",
    // OpenTopoMap's own ceiling, and the cheapest way to stay a light user of free
    // community infrastructure — most tiles in a session come from zooming in, not panning.
    maxZoom: 17,
    // A licence requirement, not decoration. It must never be styled away.
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, ' +
      '&copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
  });

  // If the tiles don't come — offline, or the provider having a bad day — drop them and
  // keep drawing. The geometry is ours; only the basemap is theirs, so the honest failure
  // is a route on plain ground rather than a blank rectangle or a grid of broken images.
  let misses = 0;
  tiles.on("tileerror", () => {
    if (++misses < 4 || !map || !tiles) return;
    map.removeLayer(tiles);
    tiles = null;
    failed.value = true;
  });
  tiles.addTo(map);

  renderLegs();
  renderPins();
  renderPlaces();
  // AFTER the pins, so a pin standing on the route's last metre can't cover the flag
  renderFinish();
  // in case the pointer was already on the chart while the map was still loading
  renderTrace();
  renderBounds();

  // Any move that wasn't ours is theirs — drag, wheel, the +/− buttons, a keyboard arrow.
  // Watching the outcome rather than the input is what makes that list complete without
  // enumerating it.
  map.on("moveend zoomend", () => {
    if (!framing) touched = true;
  });
  map.on("zoomanim", (e: import("leaflet").ZoomAnimEvent) => declutter(e.zoom));
  map.on("zoomend", () => declutter());

  // PLACING: a tap on the route drops a pin there. No mode to switch on first: "Add a
  // waypoint" used to arm one day's stretch and dim the rest, two presses and a dimmed map
  // for what is one gesture on the thing itself (Ryan, 2026-12-06: "I should be able to just
  // do it directly on the map"). A pin's day is read off where it sits, so a tap needs no
  // day to belong to.
  //
  // Bound to the map rather than to the legs, because a 4px stroke is a poor target on a
  // phone: the tap is projected onto the line, and it counts if it landed within a
  // fingertip of it (TAP_REACH_PX). Anywhere further off is a tap on the terrain, which
  // places nothing. A drag never reaches here (Leaflet swallows the click that ends a pan),
  // and a mis-tap costs one press: the new pin opens its popup, Remove and all.
  map.on("click", (e: { latlng: { lat: number; lng: number }; containerPoint: { x: number; y: number } }) => {
    if (props.readonly) return;
    // The pointerup that finishes a move, and the click that opens a pin or a night, leave a
    // click here too, and each had already said what it meant.
    if (suppressPlace) return;
    // `lon`, not Leaflet's `lng` — the app's own LatLon shape
    const at = nearestAlongM(points.value, { lat: e.latlng.lat, lon: e.latlng.lng }, cum.value);
    const on = pointAlong(points.value, at, cum.value);
    if (!on || !map) return;
    const p = map.latLngToContainerPoint([on.lat, on.lon]);
    if (Math.hypot(p.x - e.containerPoint.x, p.y - e.containerPoint.y) > TAP_REACH_PX()) return;
    openPlacedAt = Math.round(at);
    emit("place", openPlacedAt);
  });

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
    // that opens, a page that reflows and a window that resizes. invalidateSize alone
    // keeps the centre and the zoom, so the route quietly loses its ends — re-frame while
    // the view is still ours.
    if (!touched) frame();
  });
  ro.observe(mapHost);
}

onMounted(draw);

// Recut the legs when the itinerary changes. Only the lines are rebuilt, never the map —
// re-creating it would throw away the pan and zoom, which is the one piece of state here
// that belongs to the person looking at it.
watch(() => props.traceAt?.(), renderTrace);
watch(() => props.finishM, renderFinish);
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
watch(pinKey, () => { renderPins(); renderFinish(); });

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

// A day picked under the map is a request to see it, so the view is ours again: the map
// flies to it, or back out to the whole route. An open popup closes, on any pick: its
// pin has mostly faded with the other days, and one the day keeps is flown past with no
// room made for its card, which could land off the map's edge (Ryan, 2026-12-07). A name
// half-typed in it isn't lost: the press on the chip left the field first, which saved it.
watch(
  () => props.focusDay,
  () => {
    map?.closePopup();
    applyFocus();
    touched = false;
    frame(true);
  },
);

// A route swapped for another (a new file imported while the plan is open) is a new view:
// the pan and zoom were onto ground the new route may not touch, so the view is ours
// again and the new route goes in frame.
watch(
  () => props.geometry,
  () => {
    touched = false;
    frame();
  },
);

onBeforeUnmount(() => {
  disposed = true;
  // a press or a lift still in progress ends here without committing: unmounting is
  // a cancel, not a drop, and the list may already be a different one
  stopGrab?.();
  resetLift(false);
  ro?.disconnect();
  // ours, not Leaflet's — map.remove() only unbinds what Leaflet itself attached
  host.value?.removeEventListener("wheel", onWheel);
  map?.remove();
  map = null;
  legs = [];
  pins = [];
  bounds = [];
});
</script>

<template>
  <!--
    THE STATE CLASSES GO ON THE FIGURE, NEVER ON THE MAP CONTAINER — and this is not a
    style preference, it is the only shape that works.

    Vue patches a `:class` binding by writing the element's whole class attribute from
    what the template declares. Leaflet, meanwhile, adds SEVEN classes of its own to the
    container it initialises (`leaflet-container`, `leaflet-touch`, `leaflet-retina`, the
    grab and zoom ones) and its entire stylesheet is scoped under them. So a `:class` on
    that same element is fine until the moment it changes — at which point Vue rewrites
    the attribute, Leaflet's classes vanish, and every rule that positions the panes goes
    with them. The panes collapse to zero width, the reset's `max-width: 100%` then
    resolves against nothing, and the tiles and the route measure 0px wide.

    Which looked exactly like the map disappearing the instant a class on it changed.
  -->
  <!-- scheme-light: the map and everything on it stay light in both themes (see .routemap) -->
  <figure
    class="routemap scheme-light"
    :class="{ 'is-bare': failed, 'is-expanded': expanded, 'is-readonly': readonly }"
  >
    <!-- The frame is what anything floating over the map is positioned against. It has to
         be its own element: the FIGURE also contains the caption below, so a control
         anchored to the figure's bottom edge landed under the map rather than on it. -->
    <!-- The hole the frame leaves behind while it is fixed. Without it the page below
         jumps up the moment the map opens and drops back when it closes, which is the
         one motion the animation is trying not to have. -->
    <div v-if="expanded" class="routemap__parked" ref="parkedEl" :style="{ height: `${parkedH}px` }" aria-hidden="true" />
    <div ref="frameEl" class="routemap__frame" :style="clip ? { clipPath: clip } : undefined">
      <div ref="host" class="routemap__canvas" />
      <!-- TOP RIGHT, and the corner is not a free choice: Leaflet's zoom sits top left and
           its ATTRIBUTION sits bottom right. That attribution is a licence requirement —
           OpenStreetMap's data credit and OpenTopoMap's own — so it is the one thing on
           this map that must never be covered. Bottom left is the only other corner and
           it reads as an afterthought. -->
      <button
        type="button"
        class="routemap__expand"
        :aria-pressed="expanded"
        :aria-label="expanded ? 'Shrink the map back into the page' : 'Expand the map to fill the window'"
        :title="expanded ? 'Shrink the map' : 'Expand the map'"
        @click="setExpanded(!expanded)"
      >
        <SvgIcon
          :icon="expanded ? IconMinimize45 : IconExpand45"
          aria-hidden="true"
        />
      </button>
    </div>
    <!-- The FAILURE, and only that: it is the reason the picture above looks wrong, and it
         has to arrive unasked. The gestures sat here behind a (?) and went (Ryan,
         2026-12-06: "remove this"); tapping the route and holding a pin are found by
         doing them. -->
    <figcaption v-if="failed" class="routemap__note">Map tiles couldn’t load. The route is still drawn.</figcaption>
  </figure>
</template>

<style lang="scss">
// NOT scoped: Leaflet builds its own DOM (panes, controls, the SVG the route is drawn
// into), and scoped styles can't reach elements Vue didn't render.

// THE MAP: the one place on the site where the theme does NOT flip.
//
// No free provider ships a dark topographic style, because hillshading and natural
// terrain colour depend on a light surface — so the basemap is light in both themes and
// the honest thing is to treat it as a PICTURE of ground, the way a photograph isn't
// dark-moded either. (Never `filter: invert()`; terrain goes radioactive.)
//
// Which inverts the token rule for everything drawn on top: `--foreground-primary` is
// near-white in dark mode and would vanish here, and the category hues lighten enough
// to wash out. So the figure carries `scheme-light` (foundations/tokens.scss), which puts
// everything below it in the light scheme and declares the colour tokens again there, so
// they take their light values in the production build too. A bare `color-scheme: light`
// here did that in development only: in production every token kept the page's scheme,
// and for a dark-mode visitor the pin card, its text and the frame went dark over the
// light map (2026-11-28). This is the single thing most likely to look right in
// development and break for every dark-mode user.

.routemap__canvas {
  height: calc(320 * var(--px));
  width: 100%;
  // --radius-2, the same softening the app's other large surfaces take. Leaflet's own
  // container needs it too (below): the tile pane is transformed, and a transformed
  // descendant is not reliably clipped by an ancestor's rounded corners.
  border-radius: var(--radius-2);
  border: 1px solid var(--border-strong);
  overflow: hidden;
  background: var(--background-secondary);
  // Leaflet's panes stack on z-index 400+; keep the whole thing under the app's own
  // popovers and dialogs rather than letting a tile pane sit over a menu.
  z-index: 0;
  isolation: isolate;
  // the frame is a flex row (below) and the map is the whole of it
  flex: 1;
}

// the anchor for anything drawn OVER the map — never the figure, which is taller
.routemap__frame {
  position: relative;
  // A STACKING CONTEXT OF ITS OWN. The expand button and Leaflet's controls carry
  // z-indexes in the hundreds, to order themselves over the tiles, and with nothing to
  // contain them they were ordered against the whole page: scrolled up under the sticky
  // top bar (z-index 10), the expand button drew on top of it. Isolated, those numbers
  // settle the map's own layers and the frame is one layer to everything outside it.
  // (Expanded, the frame takes its own z-index below, which still stands.)
  isolation: isolate;
  display: flex;
  // The clip is what animates. See setExpanded: the frame is full size from the first
  // frame, so Leaflet is measured once and only the window onto it moves.
  // (reduced-motion is handled by the global duration kill-switch, main.scss)
  transition: clip-path var(--spring-move-dur) var(--spring-move);
}

/* EXPANDED: the FRAME takes the window, and the figure stays exactly where it was.
   Fixing the figure instead pulled it out of flow and the whole page reflowed around it —
   see .routemap__parked. Fixed rather than the Fullscreen API; see `expanded`. The
   z-index sits above the page and below nothing else the app puts up, because while
   this is open it IS the page. */
.routemap.is-expanded .routemap__frame {
  position: fixed;
  inset: 0;
  z-index: var(--z-fullscreen);
  background: var(--background-primary);
}
/* EDGE TO EDGE: the map is the whole window, with no margin, no rule and no corner (Ryan,
   2026-12-07: "yes make the map edge to edge"). A 12px band of page round a map you
   opened to see more of was a frame around a picture that had asked for the wall. The
   corners go too, so the clip lands square on the window's own (setExpanded ends at
   `round 0px`). What still has to keep clear of the screen's edge is the controls, and
   they take the safe-area insets below: viewport-fit=cover lets the tiles run under a
   notch, never a button. */
.routemap.is-expanded .routemap__canvas,
.routemap.is-expanded .leaflet-container {
  height: auto;
  border: 0;
  border-radius: 0;
}
.routemap.is-expanded .leaflet-top {
  top: env(safe-area-inset-top);
}
.routemap.is-expanded .leaflet-bottom {
  bottom: env(safe-area-inset-bottom);
}
.routemap.is-expanded .leaflet-left {
  left: env(safe-area-inset-left);
}
.routemap.is-expanded .leaflet-right {
  right: env(safe-area-inset-right);
}
/* the caption is a footnote at strip size and a distraction at window size — the gesture
   it names still works, and by now you have used it */
.routemap.is-expanded .routemap__note {
  display: none;
}

/* A PIN'S POPUP, drawn as the app's own popover and not as Leaflet's.
   It was Leaflet's card with our three controls inside it, and none of its measures were
   ours: a 12px corner beside the menus' 20, a 40%-black drop shadow, text at 1.083em of
   the page's, 1.3em of margin above and below every <p> (which is the empty band the head
   line sat in), a 1px-bordered box for a field under the reset's focus ring, and an ×
   in Tahoma. The card's corner, ground, shadow and forced-colors edge are the popover
   recipe's (.popover in atoms/controls.scss lists this card beside .dlg); the rest is
   restated here from the tokens the other popovers read.
   LIGHT IN BOTH THEMES, like every mark on the map (the basemap doesn't have a dark
   one), and that takes nothing here: the popup is inside the figure, which is
   `scheme-light`, so the card, the well and the red are simply their light values. No
   --map-* twin of each is needed. */
.routemap .leaflet-popup-content-wrapper {
  /* the card's padding: its fields stand 12 in and its words 20, as the trail panel's
     do (ListHead), the 8 between them being each control's own inset. PADDING here and
     not a margin on the content, where Leaflet puts it: with nothing between the two
     boxes a child's margin collapses through its parent and lands outside the card. */
  padding: var(--space-3);
  color: var(--foreground-primary);
}
.routemap .leaflet-popup-tip {
  background: var(--surface-1);
  box-shadow: var(--shadow-soft);
}
.routemap .leaflet-popup-content {
  margin: 0;
  font-size: var(--text-chrome);
  line-height: var(--leading-normal);

  p {
    margin: 0;
  }
}
.routemap__wp {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* the small label over a field, .well-label (atoms/controls.scss) in the markup, as the
   trail panel's are. Selectable: this line is what you have open when copying a spring's
   position out. */
.routemap__wphead {
  white-space: nowrap;
  user-select: text;
}
/* the ground, placeholder, focus and box are .well and .well--compact's (in the markup);
   the corner is this card's, concentric with it, one padding in */
.routemap__wpname {
  width: 100%;
  border-radius: calc(var(--radius-4) - var(--space-3));
}
/* A CARD TO READ: a place's, or a reader's pin. Its name is the title, at an item name's
   size and ink; what it is and when under it, a step back; where it is, a step further.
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
.routemap__wptitle {
  font-size: var(--text-base);
  color: var(--foreground-primary);
}
.routemap__wpfact {
  color: var(--foreground-secondary);
}
.routemap__wpcoord {
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
}
/* a place's way out to Google Maps, its arrow after it as on the place's row, on the
   text's inset */
.routemap__wplink {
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

/* see the template for why this corner */
.routemap__expand {
  position: absolute;
  right: var(--space-2);
  top: var(--space-2);
  z-index: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--control-compact);
  height: var(--control-compact);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-1);
  // Leaflet's own controls are white-on-map in both themes because the basemap stays
  // light; this matches them rather than the app's dark chrome.
  background: var(--map-background);
  color: var(--map-foreground-secondary);
  box-shadow: var(--map-control-shadow);
}
// Expanded, the map runs to the window's edge, so the button keeps the parked offset
// from the map's corner plus whatever the screen keeps for itself there (a notch, the
// status bar of an installed app), as Leaflet's corners do above.
.routemap.is-expanded .routemap__expand {
  top: calc(var(--space-2) + env(safe-area-inset-top));
  right: calc(var(--space-2) + env(safe-area-inset-right));
}
// Pointer-gated — it paints (see the note on .btn:hover, controls.scss). The control
// sits ON the map, so a latched grey square stayed visible over the tiles for the
// whole time you then spent panning around.
@media (hover: hover) and (pointer: fine) {
  .routemap__expand:hover {
    background: var(--map-background-muted);
  }
}
// A finger's size on touch, as every icon button is (--touch-target): at 32px the one
// control that gets you to a map you can pan was the smallest target on it. Zoom's +/−
// are Leaflet's own and stay its size.
@media (pointer: coarse) {
  .routemap__expand {
    width: var(--touch-target);
    height: var(--touch-target);
  }
}

// tiles gone: plain ground, so the line is still readable
.routemap.is-bare .routemap__canvas {
  background: var(--map-bare);
}

/* …and it does want the smaller step — the design call #289 left open when it removed
   the dead `var(--fs-xs)` (a --fs-* scale this app has never had, so the declaration was
   invalid and the caption had always rendered at the inherited --text-base).
   --text-chrome, not --text-micro: this is a caption under a figure, the register a
   popover's own text is set in (the pin popup's, above) — where --text-micro is for a
   label sitting above a field, as that popup's head line is. The only text it ever holds is the tile-failure line, and reporting
   that the basemap didn't load at the same size as an item name overstates it; the
   route is still drawn, which is the whole point of the sentence. */
.routemap__note {
  margin-top: var(--space-1);
  font-size: var(--text-chrome);
  color: var(--foreground-tertiary);
}

// A TEARDROP, solid, with a shadow — and none of that is decoration.
//
// The disc-with-a-white-ring said "a thing is near here". A teardrop has a POINT, and the
// point is the answer: it lands on the metre of route the pin actually stores, where a
// circle only ever centred on it. That is why the anchor below moved to the tip.
//
// Solid rather than outlined, because the ring was doing the job a shadow does better. A
// 2px white halo separates a mark from the contour lines under it and nothing more; a
// shadow lifts it off the sheet, so the pin reads as sitting ON the terrain rather than
// being drawn into it. On a topographic basemap already full of thin coloured lines, that
// difference is what makes a pin findable without hunting.
.routemap__pin i {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  // WHITE, with the colour in the GLYPH.
  //
  // The other way round — a solid category hue with a white mark punched out — made the
  // pin a colour first and a thing second, and on a topographic sheet already carrying
  // magenta paths and green woodland that is one more coloured blob to sort out. A white
  // drop is the same shape on every ground, so what you actually read is the symbol: a
  // droplet means water before you have decided which blue it was. The hue is still there,
  // in the mark, doing the job of telling two water sources from two camps at a glance.
  background: var(--map-background);
  color: var(--pin);
  position: relative;
  // round everywhere except the bottom-left, which the rotation below swings to the
  // bottom — one corner left square is the whole teardrop
  border-radius: 50% 50% 50% 0;
  rotate: -45deg;
  // the shadow is what lifts it off the sheet now that there is no ring; without one a
  // white drop on a pale contour is a hole rather than a pin
  box-shadow: var(--map-pin-shadow);
  // translate, the corner and the fill too: they are how the drop becomes its dot (below)
  transition:
    scale var(--spring-step-dur) var(--spring-step),
    translate var(--spring-step-dur) var(--spring-step),
    border-radius var(--spring-step-dur) var(--spring-step),
    background-color var(--spring-fade-dur) var(--spring-fade),
    box-shadow var(--spring-fade-dur) var(--spring-fade);
}
// A LIGHT DISC UNDER THE MARK, filling the drop's round head.
//
// The white drop reads as one flat shape against pale ground — a contour sheet has plenty
// of near-white in it — and the glyph floats in the middle of it with nothing holding it.
// A quiet disc gives the mark a seat: it separates the symbol from the drop's own edge, and
// it puts a second tone in the pin so the head reads as round rather than as a blob with a
// point on it. Light enough that the white rim survives all the way round.
//
// No counter-rotation: a circle is the one shape the drop's -45° cannot disturb.
.routemap__pin i::before {
  content: "";
  position: absolute;
  inset: 14%;
  border-radius: var(--radius-round);
  background: var(--map-pin-seat);
  transition: opacity var(--spring-fade-dur) var(--spring-fade);
}
// the drop is rotated, so the mark inside it has to be turned back or every glyph sits at
// 45° — a tent pitched on its side.
//
// `position: relative` is not cosmetic: the disc above is absolutely positioned, and a
// positioned element paints over a static sibling whatever the source order says. Without
// this the seat covers the mark it was meant to sit under.
.routemap__pin i > svg {
  position: relative;
  rotate: 45deg;
  transition: opacity var(--spring-fade-dur) var(--spring-fade);
}
// LIFTED: the hold registered and the pin is now following the route.
// It has to be unmistakable — the whole risk of a press-and-hold is not knowing whether it
// took, and a pin that moves without ever looking picked up reads as a bug.
// HOVER: the drop grows a little. The whole job is answering "am I on it" before you
// press, which is the only thing a hover on a 30px target is asked. Smaller than the
// lifted state below, so picking one up still reads as a further step and not as more of
// the same. Pointer-gated: a tap fakes a hover that stays, and a pin left swollen after
// you tapped it reads as picked up when it isn't.
@media (hover: hover) and (pointer: fine) {
  .routemap__pin:hover i {
    scale: 1.15;
  }
  /* a dot grows by the same step, from its own size */
  .routemap__pin.is-dot:not(.is-lifted):hover i {
    scale: calc(1.15 / 3);
  }
}
.routemap__pin.is-lifted i {
  scale: 1.35;
  box-shadow: var(--map-pin-shadow-lifted);
}
.routemap__pin {
  // Leaflet's divIcon ships a white box with a border; both are cleared or every pin
  // renders inside a little card.
  background: none;
  border: 0;
  cursor: grab;
  // BROWSER scrolling only — Leaflet pans with its own JS handlers, so a drag that starts
  // on a pin still moves the map. What this stops is the page scrolling out from under a
  // hold, which would make the gesture impossible on a phone.
  touch-action: none;
}
.routemap__pin.is-lifted {
  cursor: grabbing;
}
/* a reader's pins open their popup and move nothing, and a place moves for nobody */
.routemap.is-readonly .routemap__pin,
.routemap__pin--place {
  cursor: pointer;
}

/* INVERTED: the itinerary's own marks, and the route's two ends.
   A white drop with a coloured glyph says "one of the things you will pass" — water, a
   landmark, a kind of place. These are not that. A camp is where the plan puts you and the
   ends are where the route begins and stops, and both are statements the ROUTE makes rather
   than categories of thing. Solid foreground says so at a glance and needs no further
   hue, which matters on a sheet already carrying magenta paths and green woodland.
   The seat inverts with it — a step OFF the drop rather than a fixed grey, so the head
   still reads as round instead of as a black blob with a point on it.
   A DAY BOUNDARY wears exactly this (renderBounds gives it these two classes): a tent, because that is what the end of a day is, and
   the same drop, seat, hover, lift and grab as a waypoint — on the map it IS one, and a
   reader shouldn't have to know which of these the itinerary drew and which somebody
   placed. It used to carry a byte-for-byte copy of the recipe under its own name. */
.routemap__pin--dark i {
  background: var(--map-foreground-primary);
  color: var(--map-background);
}
.routemap__pin--dark i::before {
  background: var(--map-foreground-secondary);
}

/* A DOT WHERE A PIN GAVE WAY (declutter, in the script): the point the pin would have
   stood on, in its glyph's hue, ringed in the map's ground so it reads on any contour. The
   drop's box stays where Leaflet put it, above the point, but lets presses through to the
   pin it gave way to, and only the dot takes one, opening what the pin would have. Picked
   up, it stands as a pin again.
   The dot IS the drop, transformed, so the change between them plays on the drop's own
   transitions rather than swapping one shape for another (Ryan, 2026-12-07: "can we nicely
   scale the dot to the drop pin design?"): a third of its size, its square corner rounded,
   filled with the glyph's hue, and slid down by √2/2 of itself so its middle lands on the
   tip (PIN_TIP_PX). The glyph and its seat fade as it shrinks. The ring is 6px so it is
   2px at a third. */
.routemap__pin.is-dot:not(.is-lifted) {
  pointer-events: none;
}
.routemap__pin.is-dot:not(.is-lifted) i {
  scale: calc(1 / 3);
  translate: 0 70.711%;
  border-radius: var(--radius-round);
  background-color: var(--pin);
  box-shadow:
    var(--map-pin-shadow),
    0 0 0 6px var(--map-background);
}
/* only a pin that takes presses at all: the finish, which takes none, mustn't start taking
   the taps meant for the route under it */
.routemap__pin.leaflet-interactive.is-dot:not(.is-lifted) i {
  pointer-events: auto;
}
.routemap__pin.is-dot:not(.is-lifted) i::before,
.routemap__pin.is-dot:not(.is-lifted) i > svg {
  opacity: 0;
}

/* THE CHART'S CURSOR, ON THE GROUND.
   The same mark the profile draws at the same moment — foreground with a background ring
   — because it IS the same mark: one reading shown twice, once on the shape and once on
   the place. Made of the light-theme values rather than tokens, like everything else
   drawn over this basemap, which stays light in both themes.
   No transition. It follows a pointer, and easing a dot toward where the finger already is
   reads as lag rather than as polish. */
.routemap__trace {
  /* Leaflet's divIcon ships a white ground and a grey border — cleared here as it is for
     the pins, or the dot renders inside a little card. */
  border: 0;
  border-radius: var(--radius-round);
  background: var(--map-foreground-primary);
  /* the ring separates it from the day colour it sits on; the shadow lifts it off the
     contours, the same two jobs the pins' own casing does */
  box-shadow:
    0 0 0 2px var(--map-background),
    var(--map-trace-shadow);
}

.routemap__leg,
.routemap__ground,
.routemap__casing {
  // the day's colour arrives as inline style (see renderLegs); this is the shape of the mark
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.routemap__casing {
  // it exists to be under the colour, never to be hit — a click belongs to the leg on top
  pointer-events: none;
}
// A DAY PICKED UNDER THE MAP (applyFocus): every other day's leg fades off the ground line
// it was drawn over, and that grey line is what's left of it, so the picked day still sits
// in the walk it belongs to. Faded, it takes no presses: its "Day N" tooltip would name a
// day that isn't showing, and a tap there reaches the ground, which places a pin as before.
.routemap__leg,
.routemap__casing {
  transition: opacity var(--spring-fade-dur) var(--spring-fade);
}
.routemap__leg.is-muted,
.routemap__casing.is-muted {
  opacity: 0;
  pointer-events: none;
}
// ...and every other day's marks go with it: faded, then out of the way of presses once
// they have gone (visibility waits out the fade). Coming back, they're pressable at once.
.routemap__pin {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility 0s;
}
.routemap__pin.is-away {
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility 0s linear var(--spring-fade-dur);
}

// Leaflet's own chrome, brought into the app's language. Attribution stays legible on
// purpose — it's a licence term, so it may be quiet but never hidden.
.routemap .leaflet-container {
  font: inherit;
  background: var(--background-secondary);
  border-radius: var(--radius-2);
}

.routemap .leaflet-control-attribution {
  font-size: calc(10 * var(--px));
  background: var(--map-background-translucent);

  a {
    color: inherit;
  }
}

.routemap .leaflet-bar {
  border: 1px solid var(--border-strong);
  box-shadow: none;

  a {
    color: var(--foreground-secondary);
  }
}

@media print {
  // A map is the one mark here that can't survive losing its raster, and a page of grey
  // boxes is worse than a page without them.
  .routemap {
    display: none;
  }
}
</style>
