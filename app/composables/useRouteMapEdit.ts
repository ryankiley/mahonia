import type { ExpressionSpecification, GeoJSONSource, Map as GlMap, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import { computed, ref, shallowRef } from "vue";
import { carriedM, LineGauge, RouteEditor, reshape, typedAfter, type SaveRoute } from "~~/shared/routeEdit";
import { decodePolyline, lineToTrail, nearestAlongM, piecesOnTrail, pointAlong, sliceAlong } from "~~/shared/polyline";
import { MAX_DAYS } from "~~/shared/ops";
import { dayRows, daysAsBegan, daysName, piecesOfDays, tripEdited, walkingDays, type EditDay, type EditDays, type PieceDays } from "~~/shared/routeDays";
import { dayHolds } from "~~/shared/tripDates";
import { tripDayRanges } from "~~/shared/tripDay";
import { cumulativeM, MAX_ROUTE_PIECES, type LatLon } from "~~/shared/routeCodec";
import { between } from "~~/shared/wayBack";
import { metresPerPixel } from "~~/shared/trails/grid";
import type { Stretch } from "~~/shared/trails/match";
import { routeOnMapTrails, snapToMapTrails } from "~/utils/trails";
import { FLY_MS, TRAILS_ZOOM } from "~/utils/mapOpening";
import { collection, lineFeature } from "~/utils/mapGeo";
import { roomImage } from "~/utils/mapRoom";
import { arrowLayer, arrowsAlong, type ArrowInk } from "~/utils/routeArrows";
import { motionIsInstant } from "~/plugins/inputModality.client";

/**
 * RESHAPING THE ROUTE ON THE MAP (Ryan, 2026-12-08: "grab the line anywhere and drag it onto a
 * trail or road", and a pencil line "that snaps to trails, preferring trails over roads").
 *
 * In the expanded map. Every change is in the list as soon as it's made (save), and each is a step
 * to undo (shared/routeEdit's RouteEditor), all the way back to the route the edit began on. So
 * there's no Done and no Cancel: shrinking the map, or Escape, is the way out.
 *
 * THREE TOOLS. Drag: a press on the line takes hold of it there and moves it, and the stretch
 * between the anchors either side is routed through the finger along the map's own trails
 * (the worker's route, shared/trails), roads only where no trail goes; a press on an anchor
 * moves it, and a tap on one takes it out. Draw: a line drawn by hand from the route back to
 * it replaces the stretch between, or from either end extends the walk, matched onto the
 * trails as a sketch is (shared/trails/match's SKETCH). ⌥ held, or Straight on, draws straight
 * where no trail goes, dashed. Erase (Ryan, 2026-12-08: "removing a part of a trail … that can
 * later be reconnected"): a rub along the line takes out the stretch rubbed, and a tap takes
 * out the stretch between the points either side, or a point and what joins it. Off an end
 * the walk ends sooner; from the middle it leaves a gap, dotted, joined up again by a tap on
 * it (along the trails), a drag of it, or a line drawn across it.
 *
 * A ROUTE IN PIECES (shared/routeCodec's PIECES): two areas with no walk between them. A gap
 * left open is one, its two sides saved apart, and so is a line drawn clear of the
 * route. Each piece has ends of its own to drag, draw on from and rub back, nothing is drawn or
 * routed between two of them, and a line drawn from one's end to the next one's start makes
 * them one again.
 *
 * A DAY, THEN ITS LINE (Ryan, 2026-12-21: "Pick a day, then draw"). On a trip of more than one
 * day the bar lists the days, and Draw beside one with no line is the pen for that day
 * (drawDay): its next line is a line of its own wherever it starts, on the route's own end or
 * across the middle of it, and is that day's. A line drawn clear of the rest with no day picked
 * is the first day's still without one. The first line, with no day picked, is every day's: one
 * long trail, cut by its camps. Changed in the list (setDays), saved with the line.
 *
 * A PATH SELECTED (Ryan, 2026-12-22: "select any path and then break it into equal pieces and say
 * how many I want"): a tap on a line with the drag tool, or its row in the bar, and the bar is that
 * line's (RoutePathPanel): split into days, given to others, or deleted. Its days are drawn in
 * their colours with a dot where one ends, which slides along the line under a drag, the other
 * dots staying where they are. Where each day ends is worked out as the list will
 * (shared/tripDay tripDayRanges), so what's shown is what's saved.
 *
 * The line being edited is drawn here, over the map's own route, which steps aside while it is
 * (RouteMap's renderLegs), and so do the pins: their places are worked out as it saves
 * (shared/routeEdit's reshape), and shown again once the edit is left.
 */
const EDIT_LINE = "route-edit";
/** the stroke being drawn and the stretch being rubbed out: all that changes as a finger moves,
 *  in a source of its own so the whole route isn't handed to the map again on every move */
const EDIT_DRAFT = "route-edit-draft";
const EDIT_ANCHORS = "route-edit-anchors";
/** the way the walk goes, as the line stands (utils/routeArrows) */
const EDIT_ARROWS = "route-edit-arrows";
const SOURCES = [EDIT_LINE, EDIT_DRAFT, EDIT_ANCHORS, EDIT_ARROWS];
/** Below this zoom only the anchors that matter show: the ends and those an edit placed. The
 *  others are a kilometre apart, and on a whole route they'd be beads on a string. */
const ANCHOR_ZOOM = 12;
/** Room for an anchor's dot, so an arrow gives way to it rather than showing half of itself from
 *  under it (utils/mapRoom). */
const ANCHOR_ROOM = "route-edit-anchor-room";
const ANCHOR_ROOM_PX = 18;
/** How far a press has to travel before it is a drag rather than a tap. */
const DRAG_SLOP_PX = 4;
/** A stroke shorter than this is a slip, not a line. */
const MIN_STROKE_M = 40;
/** The least of a line a split leaves a day, in metres: under it a day is a leftover (tripDayRanges). */
const MIN_DAY_M = 250;
/** The closest out a line can be drawn from: a valley's trails, a few kilometres across. */
const DRAW_ZOOM = 10;
/**
 * The most a pen press further out than DRAW_ZOOM takes the map in (zoomInAt): from a county or
 * a state, straight to where the trails show; from a continent or the world, to a region first,
 * since a fingertip there covers a hundred kilometres, and a press that went all the way in
 * would land somewhere nobody pressed.
 */
const ZOOM_IN_STEP = 6;

const linesOf = (lines: { points: LatLon[]; kind: string; color?: string; edge?: string; dim?: boolean }[]) =>
  collection(lines.map(({ points, ...properties }) => lineFeature(points, properties)));

/** how far a place is from a point of the map's canvas, in pixels */
function pxFrom(m: GlMap, p: LatLon, x: number, y: number): number {
  const q = m.project([p.lon, p.lat]);
  return Math.hypot(q.x - x, q.y - y);
}
/** The place on a line nearest `ll`, in the line's metres, and how far it is from the canvas
 *  point (x, y), in pixels: whether a press or a stroke's end is on the line. */
function nearOn(m: GlMap, line: readonly LatLon[], cum: number[], ll: LatLon, x: number, y: number): { s: number; px: number } | null {
  if (line.length < 2) return null;
  const s = nearestAlongM(line, ll, cum);
  const on = pointAlong(line, s, cum);
  return on ? { s, px: pxFrom(m, on, x, y) } : null;
}

/** a day's stretch of the selected segment, in the trail's metres; `placed`: its hike's own ends say so */
interface Stretched {
  day: number;
  fromM: number;
  toM: number;
  placed: boolean;
  /** what the day walks besides, on another line */
  elsewhere: number;
}

interface EditDeps {
  map: () => GlMap | null;
  /** the route's layers are on the map's style (RouteMap's addOurLayers) */
  styled: () => boolean;
  /** the stored line, as the map draws it */
  line: () => LatLon[];
  /** the trail's own length (ListMeta.trailDistanceM) */
  trailM: () => number | undefined;
  /** the map's tile host, the trails' */
  origin: string;
  /** how far from a thing a press may land and still be on it, in screen pixels */
  reachPx: () => number;
  /** a window point as the map's own */
  mapPoint: (x: number, y: number) => [number, number];
  /** the edit's colours, resolved: its line and the edge under it, and an anchor's rim */
  ink: () => { line: string; edge: string; rim: string };
  /** the same for one of the trip's days, by its index */
  dayInk: (day: number) => { line: string; edge: string; rim: string };
  /** the days each segment is walked on, in the line's order, and whether the list says so
   *  itself or they fall out of its days (shared/routeDays) */
  days: () => EditDays;
  /** Where a reshaped line goes; resolves once it's in the list. `days`: each of its segments'
   *  days, where the list says them or this edit did. Called after every change of an edit, with
   *  the same `oldLine` array each time. */
  save: SaveRoute;
  /** the map's own route and marks drawn again, as they step aside and come back */
  redraw: () => void;
  /** the edit over */
  stopped?: () => void;
}

/** `day`: the pen, for one line that joins nothing, the picked day's (drawDay) */
export type Tool = "drag" | "draw" | "day" | "erase";
const isPen = (t: Tool) => t === "draw" || t === "day";

/**
 * WHAT THE BAR SAYS, as the edit stands, and nothing while a tool just works: how to use one is
 * its tooltip's (Ryan, 2026-12-21). It speaks where a press won't do what the tool is for, or
 * the line has a gap still open. Before anything is drawn, only the pen does anything, so the other two say to draw
 * the route first rather than how to drag or rub out a line that isn't there (a first-time
 * walkthrough, 2026-12-20, read "Drag the line onto a trail" over an empty map). The pen says
 * nothing before its first line, near or far: a press from further out than it draws
 * (`drawable`) takes the map in, and nobody needs telling how a map zooms (Ryan, 2026-12-21:
 * "do you think we need this at all? people use maps all the time").
 *
 * `line`: there is a line, gaps and all. `gaps`: it has a gap in it.
 */
export function editHint(s: { tool: Tool; line: boolean; gaps: boolean; drawable: boolean }): string {
  if (!s.line && !isPen(s.tool)) return "Use Draw a line to draw the route first.";
  if (s.tool === "erase") return s.gaps ? "There’s a gap in your route. Draw across it to join the two parts." : "";
  if (s.tool === "drag") return s.gaps ? "Tap the gap to join it along the trails, or drag it onto one." : "";
  return s.gaps && s.drawable && s.tool === "draw" ? "Draw across the gap to join the two sides." : "";
}

const straight = (pts: readonly LatLon[]): Stretch[] => pts.slice(1).map((p, i) => ({ points: [pts[i]!, p], onTrail: false }));

/**
 * One question out at a time and, of those asked while it is, only the latest: a drag outruns
 * the router, and an answer for where the finger was a moment ago is drawn only until the next
 * arrives. `ask` resolves once nothing is out or waiting.
 */
function latestOnly<Q>(answer: (q: Q) => Promise<void>) {
  let want: { q: Q } | null = null;
  let asking: Promise<void> | null = null;
  const pump = (): Promise<void> => {
    if (asking || !want) return asking ?? Promise.resolve();
    const { q } = want;
    want = null;
    asking = (async () => {
      try {
        await answer(q);
      } finally {
        asking = null;
      }
      await pump();
    })();
    return asking;
  };
  return {
    ask(q: Q): Promise<void> {
      want = { q };
      return pump();
    },
    /** what waits is dropped; what is out comes back to whoever still wants it */
    forget() {
      want = null;
    },
  };
}

export function useRouteMapEdit(d: EditDeps) {
  const editing = ref(false);
  const tool = ref<Tool>("drag");
  /** straight lines asked for, where a trail might go (⌥ does the same for one gesture) */
  const free = ref(false);
  const busy = ref(0);
  /** what the bar under the map says: how to use it, or what just went wrong */
  const note = ref("");
  const editor = shallowRef<RouteEditor | null>(null);
  /** bumped on every change to the line, for what the bar shows */
  const version = ref(0);
  /** the editor's step the list has (RouteEditor.step) */
  let savedStep = 0;
  /** what the list said as the edit began: each save writes over it */
  let began: { trailM?: number } & EditDays = { of: [], said: false };
  /** the trail's metres to one of the old line's */
  let scale = 1;
  /** The line as it stands, measured once for every reader of it: whatever changes the line draws
   *  it again after (render), or settles the path selected, and either forgets it. */
  let gauged: LineGauge | null = null;
  const gauge = (ed: RouteEditor) => (gauged ??= new LineGauge(ed, scale));
  /** whether the days say which lines they walk, on the list or in this edit */
  const daysSaid = (ed: RouteEditor) => began.said || ed.daysEdited;
  /** the day whose line is next to be drawn, while the pen is a day's */
  const picked = ref<number | null>(null);
  const canUndo = computed(() => (version.value, editor.value?.canUndo ?? false));
  const canRedo = computed(() => (version.value, editor.value?.canRedo ?? false));
  const edited = computed(() => (version.value, editor.value?.edited ?? false));
  /** a press of a tool is down on the map */
  const pressing = ref(false);
  /** Where the last line ends, while the pen is out and its way back could be added: the place
   *  the map offers Double back, and whether that line comes to it from above. */
  const backAt = computed(() => {
    void version.value;
    const ed = editor.value;
    if (!ed?.canDoubleBack || !isPen(tool.value) || picked.value != null || pressing.value) return null;
    const s = ed.segments().at(-1)!;
    const pts = ed.legs.slice(s.from, s.to).flatMap((l) => l.points);
    const end = pts.at(-1)!;
    return { lat: end.lat, lon: end.lon, fromAbove: pts.at(-2)!.lat > end.lat };
  });
  /** how many days the trip has, those a split added with them */
  const dayCount = computed(() => (version.value, editor.value?.trip.length ?? 0));
  /** how many segments: all the bar reads while there's one, so a drag of it draws no bar again */
  const segmentCount = computed(() => (version.value, editor.value?.segments().length ?? 0));
  /** the route's segments as the line stands: how long each is, in the trail's metres, and the
   *  days that walk it */
  const segments = computed(() => {
    void version.value;
    const ed = editor.value;
    if (!ed) return [];
    const days = ed.days();
    return ed.segments().map((s, k) => ({ lengthM: gauge(ed).walkM(s.from, s.to), days: days[k]! }));
  });
  /** the bar's list: each day beside its line, on a trip with days to pick between */
  const dayList = computed(() => {
    const count = dayCount.value;
    return count > 1 ? dayRows(segments.value.map((s) => s.days), count) : [];
  });
  /** the segment selected, and each of its days' stretch of it as the list will have it, in the
   *  trail's metres (settle) */
  const selected = ref<number | null>(null);
  const stretches = shallowRef<Stretched[]>([]);
  /** how many segments there were as it was selected: joined, parted or drawn, its place among them is another's */
  let among = 0;
  /** what the bar says of the selected segment */
  const path = computed(() => {
    const ed = editor.value;
    const k = selected.value;
    const s = k == null ? undefined : segments.value[k];
    if (!ed || !s) return null;
    // a line nobody has split up is every day's, and in one piece
    const said = daysSaid(ed);
    const days = said ? s.days : stretches.value.map((w) => w.day);
    const pieces = Math.max(1, days.length);
    const room = Math.min(MAX_DAYS - dayCount.value + pieces, Math.floor(s.lengthM / MIN_DAY_M));
    return {
      line: k!,
      lengthM: s.lengthM,
      days,
      said,
      pieces,
      most: Math.max(pieces, room),
      walks: stretches.value.map((w) => ({ day: w.day, m: w.toM - w.fromM })),
    };
  });
  /** the segments pointed at in the bar's list, marked out on the map */
  let lit: readonly number[] = [];

  /** close enough in for the pen to draw (DRAW_ZOOM) */
  const drawable = () => (d.map()?.getZoom() ?? DRAW_ZOOM) >= DRAW_ZOOM;
  /** whether the map was close enough to draw when the bar last said the tool's hint, so a zoom
   *  that changes it says so (onZoomEnd) */
  let hintedDrawable: boolean | null = null;
  const hint = () => {
    const ed = editor.value;
    hintedDrawable = drawable();
    return editHint({ tool: tool.value, line: !!ed?.legs.length, gaps: !!ed?.gaps, drawable: hintedDrawable });
  };

  const source = (id: string) => d.map()?.getSource<GeoJSONSource>(id);
  /** The ground a pixel of the map covers now, where it's looked at: how far from the trail it
   *  means a press or a stroke may land (shared/trails anchorReachAt, sketchAt). */
  const metresAPixel = () => {
    const m = d.map();
    return m ? metresPerPixel(m.getCenter().lat, m.getZoom()) : undefined;
  };

  /** the edit's layers, as addLayers made them: what removeLayers takes off */
  const layerIds = new Set<string>();
  /** the arrows' colours, read as the layers are made: every move of a drag draws them again */
  let arrowInk: ArrowInk | null = null;
  /** the days' colours, each read once for the same reason */
  const dayInks = new Map<number, ReturnType<EditDeps["dayInk"]>>();
  const inkOfDay = (day: number) => dayInks.get(day) ?? dayInks.set(day, d.dayInk(day)).get(day)!;

  /** The edit's sources and layers, on top, while there is an edit: as it starts, and on each
   *  style the map loads during one. A map nobody is editing carries none of them. */
  function addLayers(m: GlMap) {
    if (!editing.value || m.getSource(EDIT_LINE)) return;
    for (const id of SOURCES) m.addSource(id, { type: "geojson", data: collection() });
    drafted = false;
    const ink = d.ink();
    dayInks.clear();
    arrowInk = ink;
    /** a line layer over the legs (or the draft) of these kinds; dashed, its caps are butt unless said */
    const line = (
      id: string,
      kinds: string[],
      color: string | ExpressionSpecification,
      width: number,
      look: { source?: string; dash?: number[]; cap?: "round"; opacity?: number | ExpressionSpecification } = {},
    ) => {
      layerIds.add(id);
      m.addLayer({
        id,
        type: "line",
        source: look.source ?? EDIT_LINE,
        filter: ["in", ["get", "kind"], ["literal", kinds]],
        layout: { "line-join": "round", "line-cap": look.cap ?? (look.dash ? "butt" : "round") },
        paint: {
          "line-color": color,
          "line-width": width,
          ...(look.dash ? { "line-dasharray": look.dash } : {}),
          ...(look.opacity != null ? { "line-opacity": look.opacity } : {}),
        },
      });
    };
    // the rest of the route, while a path of it is selected
    const opacity: ExpressionSpecification = ["case", ["get", "dim"], 0.35, 1];
    // the segment pointed at in the bar, a band round its line
    line(`${EDIT_LINE}-lit`, ["lit"], ink.line, 16, { source: EDIT_DRAFT, opacity: 0.35 });
    line(`${EDIT_LINE}-casing`, ["kept", "trail", "free"], ink.edge, 7, { opacity });
    line(EDIT_LINE, ["kept", "trail"], ink.line, 4, { opacity });
    line(`${EDIT_LINE}-free`, ["free"], ink.line, 4, { dash: [1.5, 1.2], opacity });
    // the selected path's days, each in its colour
    line(`${EDIT_LINE}-days-edge`, ["day"], ["get", "edge"], 7, { source: EDIT_DRAFT });
    line(`${EDIT_LINE}-days`, ["day"], ["get", "color"], 4, { source: EDIT_DRAFT });
    // a gap: dots between its two ends, the way the line will go once it's joined up
    line(`${EDIT_LINE}-gap`, ["gap"], ink.line, 3, { dash: [0, 2.5], cap: "round", opacity: 0.6 });
    line(`${EDIT_LINE}-sketch`, ["sketch"], ink.line, 3, { source: EDIT_DRAFT, dash: [1, 1.5] });
    // the stretch a rub has reached, hollowed out of the line: what lifting the finger takes
    line(`${EDIT_LINE}-erasing`, ["erasing"], ink.edge, 4, { source: EDIT_DRAFT });
    // over the line, under the points a press takes hold of
    layerIds.add(EDIT_ARROWS).add(ANCHOR_ROOM);
    m.addLayer(arrowLayer(EDIT_ARROWS));
    m.addLayer({
      id: ANCHOR_ROOM,
      type: "symbol",
      source: EDIT_ANCHORS,
      minzoom: ANCHOR_ZOOM,
      layout: { "icon-image": roomImage(m, ANCHOR_ROOM_PX, ANCHOR_ROOM_PX), "icon-allow-overlap": true },
    });
    const dot = (id: string, key: boolean) => {
      layerIds.add(id);
      m.addLayer({
        id,
        type: "circle",
        source: EDIT_ANCHORS,
        ...(key ? {} : { minzoom: ANCHOR_ZOOM }),
        filter: ["==", ["get", "key"], key],
        paint: { "circle-radius": key ? 6 : 4.5, "circle-color": ink.rim, "circle-stroke-color": ["coalesce", ["get", "color"], ink.line], "circle-stroke-width": 2.5 },
      });
    };
    layerIds.add(`${EDIT_ANCHORS}-loop`);
    m.addLayer({
      id: `${EDIT_ANCHORS}-loop`,
      type: "circle",
      source: EDIT_ANCHORS,
      filter: ["==", ["get", "key"], "loop"],
      paint: { "circle-radius": 18, "circle-color": ink.line, "circle-opacity": 0.35 },
    });
    dot(`${EDIT_ANCHORS}-all`, false);
    dot(EDIT_ANCHORS, true);
    // where one of the selected path's days ends: a bigger dot, in that day's colour
    layerIds.add(`${EDIT_ANCHORS}-split`);
    m.addLayer({
      id: `${EDIT_ANCHORS}-split`,
      type: "circle",
      source: EDIT_ANCHORS,
      filter: ["==", ["get", "key"], "split"],
      paint: { "circle-radius": 8, "circle-color": ["get", "color"], "circle-stroke-color": ink.rim, "circle-stroke-width": 3 },
    });
    render();
  }

  function removeLayers() {
    const m = d.map();
    if (!m || !d.styled()) return;
    for (const id of layerIds) if (m.getLayer(id)) m.removeLayer(id);
    for (const id of SOURCES) if (m.getSource(id)) m.removeSource(id);
  }

  /** the anchors a drag left, by place: they show at every zoom, as a planner's own pins do */
  const placed = new Set<string>();
  const placeKey = (p: LatLon) => `${p.lat},${p.lon}`;
  /**
   * The anchors that show, and when. Always: the ends, where the edit joins the old line, and
   * where a drag left one. Close in (`near`): the old line's kilometre anchors, there to take
   * hold of. Never: where a new stretch only changes from trail to off-trail, which is no
   * place anyone chose.
   */
  function shown(ed: RouteEditor): { k: number; p: LatLon; when: "always" | "near" }[] {
    const out: { k: number; p: LatLon; when: "always" | "near" }[] = [];
    ed.anchors().forEach((p, k) => {
      const before = ed.legs[k - 1]?.kind;
      const after = ed.legs[k]?.kind;
      const ends = [before, after].some((kind) => !kind || kind === "gap" || kind === "jump");
      if (ends || (before === "kept") !== (after === "kept") || placed.has(placeKey(p)))
        out.push({ k, p, when: "always" });
      else if (before === "kept") out.push({ k, p, when: "near" });
    });
    return out;
  }
  /** those of them showing at the map's zoom now: what a press can take hold of, as drawn */
  function showing(ed: RouteEditor) {
    const near = (d.map()?.getZoom() ?? 0) >= ANCHOR_ZOOM;
    return shown(ed).filter((a) => near || a.when === "always");
  }

  /** the end a dragged one will make a loop with if it's let go there, ringed while it would */
  let closing: LatLon | null = null;
  let sketch: LatLon[] = [];
  /** the stretch a rub has reached so far, along the line as it stood when the rub began */
  let rubbed: LatLon[] = [];
  function render() {
    gauged = null;
    const ed = editor.value;
    const on = selected.value == null ? undefined : ed?.segments()[selected.value];
    const legs = (ed?.legs ?? []).map(({ kind, points }, i) => ({ kind, points, dim: !!on && (i < on.from || i >= on.to) }));
    if (d.styled()) source(EDIT_LINE)?.setData(linesOf(legs.filter((l) => l.kind !== "jump")));
    renderDays();
  }
  /** All that's on the line and not the line itself: what a dot sliding along it changes. */
  function renderDays() {
    version.value++;
    if (!d.styled()) return;
    const ed = editor.value;
    const at = (p: LatLon, properties: Record<string, unknown>) => ({ type: "Feature" as const, properties, geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] } });
    source(EDIT_ANCHORS)?.setData(
      collection([
        ...(ed ? shown(ed).map((a) => at(a.p, { key: a.when === "always", color: dotColor(ed, a.k) })) : []),
        ...(closing ? [at(closing, { key: "loop" })] : []),
        ...splits().map((s) => at(s.p, { key: "split", color: s.color })),
      ]),
    );
    renderArrows(ed);
    renderDraft();
  }
  /** The selected path's days, where there's more than one, as places along the edit's own line,
   *  each in its colours. */
  function dayParts(ed: RouteEditor) {
    if (stretches.value.length < 2) return [];
    const g = gauge(ed);
    return stretches.value.map((s) => ({ fromM: g.lineAt(s.fromM, true), toM: g.lineAt(s.toM), ink: inkOfDay(s.day) }));
  }
  /** Anchor k's colour, where it's on the selected path: the day's whose stretch it's on. */
  function dotColor(ed: RouteEditor, k: number): string | null {
    const on = selected.value == null ? undefined : ed.segments()[selected.value];
    if (!on || k < on.from || k > on.to) return null;
    const { legs, cum } = gauge(ed);
    const at = legs[k]?.at ?? cum.at(-1)!;
    const parts = dayParts(ed);
    return (parts.find((s) => at <= s.toM + 0.01) ?? parts.at(-1))?.ink.line ?? null;
  }
  /** Which way the line goes, each side of a gap: a gap is no walk yet, so it has no way. */
  function renderArrows(ed: RouteEditor | null) {
    const m = d.map();
    const ink = arrowInk;
    if (!m || !ink) return;
    if (!ed) return void source(EDIT_ARROWS)?.setData(collection());
    const at = ed.anchorsAlong();
    const gaps = ed.legs.flatMap((l, k) => (l.kind === "gap" ? [{ fromM: at[k]!, toM: at[k + 1]! }] : []));
    const days = dayParts(ed);
    const rest = between([...gaps, ...days].sort((a, b) => a.fromM - b.fromM)).map((s) => ({ ...s, ink }));
    source(EDIT_ARROWS)?.setData(arrowsAlong(m, gauge(ed).line, [...days, ...rest]));
  }
  /**
   * Whether the draft's source holds anything, so an empty draft isn't handed to the map again.
   * A drag draws no draft, and every move of one, and every answer from the router, drew the
   * empty draft afresh: a round trip to the map's worker for its tiles each time, for nothing.
   * Cleared whenever the sources are made, which is with nothing in them.
   */
  let drafted = false;
  function renderDraft() {
    if (!d.styled()) return;
    const ed = editor.value;
    const at = ed?.segments() ?? [];
    const { line, cum } = ed ? gauge(ed) : { line: [], cum: [] };
    const days = (ed ? dayParts(ed) : []).map((s) => ({ kind: "day", points: sliceAlong(line, s.fromM, s.toM, cum), color: s.ink.line, edge: s.ink.edge }));
    const marked = lit.length || selected.value == null || days.length ? lit : [selected.value];
    const bands = marked.flatMap((k) => at[k] ?? []).map((s) => ed!.legs.slice(s.from, s.to).flatMap((l) => l.points));
    const drafts = [
      ...bands.map((points) => ({ kind: "lit", points })),
      ...days,
      { kind: "sketch", points: closing && sketch.length ? [...sketch, closing] : sketch },
      { kind: "erasing", points: rubbed },
    ].filter((x) => x.points.length > 1);
    if (!drafts.length && !drafted) return;
    const src = source(EDIT_DRAFT);
    if (!src) return;
    src.setData(linesOf(drafts));
    drafted = drafts.length > 0;
  }

  /** Into the edit: on the route there is, or, `fresh`, on a list with none yet, drawing it. */
  function start(fresh = false) {
    if (editing.value || (!fresh && d.line().length < 2)) return;
    const days = d.days();
    began = {
      trailM: d.trailM(),
      ...days,
      // as they are now: the list's own change under the edit as it saves
      days: days.days?.map((day) => day && { ...day }),
      // a first line, with no day picked, is every day's
      ...(fresh ? { cut: [] } : {}),
    };
    picked.value = null;
    savedStep = 0;
    // a copy, so each edit's line is its own: useRouteSave tells one edit from the next by it
    editor.value = new RouteEditor(fresh ? [] : [...d.line()], fresh ? [] : days.of, days.count);
    scale = lineToTrail(cumulativeM(editor.value.oldLine).at(-1) ?? 0, began.trailM);
    lit = [];
    tool.value = fresh ? "draw" : "drag";
    note.value = hint();
    editing.value = true;
    // onto the map now if its style is there (addLayers draws the line), or as the style loads
    const m = d.map();
    if (m && d.styled()) addLayers(m);
    else render();
    d.redraw();
  }

  function stop() {
    endGesture();
    placed.clear();
    removeLayers();
    editing.value = false;
    editor.value = null;
    selected.value = null;
    stretches.value = [];
    note.value = "";
    render();
    d.redraw();
    d.stopped?.();
  }

  /**
   * The line as it stands, into the list: after every change, so there's nothing to press to keep
   * one (Ryan, 2026-12-21: "actions are always committed once they're made"). Always worked out
   * from the line the edit began on, so a run of saves carries the pins and days once, not once a
   * stroke; undone all the way back, the list has what it had.
   */
  async function save() {
    const ed = editor.value;
    if (!ed || ed.step === savedStep) return;
    const at = ed.step;
    // a gap nobody joined parts the route there
    const legs = ed.apart();
    if (legs.filter((l) => l.kind === "jump").length >= MAX_ROUTE_PIECES)
      return void (note.value = `A route can have up to ${MAX_ROUTE_PIECES} separate lines. Join some up to save it.`);
    try {
      const days = daysSaid(ed) ? ed.days() : undefined;
      await d.save(ed.oldLine, !ed.edited ? "before" : legs.length ? reshape(ed.oldLine, legs, began.trailM) : "none", days, tripEdited(ed.trip) ? ed.trip : undefined);
      savedStep = at;
    } catch {
      note.value = "Couldn’t save the route. It’s tried again with your next change, or as you leave.";
    }
  }
  const saves = latestOnly(save);
  const keep = () => saves.ask(undefined);

  /** Out of the edit, once what was drawn is in the list: a gesture still under way is dropped,
   *  and one just lifted has its last route waited for. Stays where the line can't be saved. */
  async function leave() {
    if (gesture && !lifting) endGesture();
    await lifting;
    const ed = editor.value;
    if (!ed) return;
    await keep();
    if (editor.value === ed && ed.step === savedStep) stop();
  }

  // a step back or forward, and the bar says what the line as it now stands asks for: a gap
  // that came back, or one that went
  function step(way: "undo" | "redo") {
    const ed = editor.value;
    if (gesture || !ed || !(way === "undo" ? ed.canUndo : ed.canRedo)) return;
    ed[way]();
    note.value = hint();
    settle();
    render();
    void keep();
  }
  /** Segment k walked on these days: a step of the edit, to undo as a drag is. */
  function setDays(k: number, days: PieceDays) {
    const ed = editor.value;
    if (gesture || !ed) return;
    change(ed, () => ed.setDays(k, days));
  }
  /** One step of the edit, made at a press: to undo as a drag is, and saved. */
  function change(ed: RouteEditor, make: () => void, say?: () => string) {
    ed.begin();
    make();
    ed.commit();
    settle();
    if (say) note.value = say();
    render();
    void keep();
  }

  // ---- a path selected ----

  /** Where the selected segment's days stand on it now, as the list will work them out: its own
   *  figures for the days, but for those this edit gave them. A selection of a segment that's gone
   *  goes with it. */
  function settle() {
    gauged = null;
    const ed = editor.value;
    const k = selected.value;
    if (!ed || k == null || ed.segments().length !== among) {
      selected.value = null;
      stretches.value = [];
      return;
    }
    const r = reshape(ed.oldLine, ed.apart(), began.trailM);
    const points = decodePolyline(r.geometry);
    const said = daysSaid(ed);
    const of = ed.days();
    const pieces = said ? piecesOfDays(of, ed.trip.length) : [];
    const days = began.days ?? [];
    const typed = typedAfter(r, days, began.ranges ?? [], said ? daysAsBegan(of, ed.trip) : undefined);
    const ranges = tripDayRanges(
      ed.trip.map((e, i) => {
        const had = e.was == null ? null : days[e.was];
        const on = e.was == null ? undefined : typed[e.was];
        const m = e.m !== undefined ? e.m : on ? carriedM(r, on) : on === null ? null : had?.distanceM;
        return { entries: had?.entries, rest: pieces[i]?.length ? undefined : had?.rest, pieces: pieces[i], distanceM: m ?? undefined };
      }),
      points,
      r.trailM,
    );
    const [from, to] = piecesOnTrail(points, r.trailM)[k] ?? [0, 0];
    stretches.value = ranges
      .map((x, day) => {
        const [fromM, toM] = [Math.max(from, x.fromM), Math.min(to, x.toM)];
        return { day, fromM, toM, placed: !!x.placed, elsewhere: x.toM - x.fromM - (toM - fromM) };
      })
      .filter((x) => x.toM - x.fromM > 1)
      .sort((a, b) => a.fromM - b.fromM);
  }
  /** the dots between the selected segment's days: where one ends and the next starts */
  function splits(): { i: number; color: string; p: LatLon }[] {
    const ed = editor.value;
    if (!ed) return [];
    const { line, cum } = gauge(ed);
    return dayParts(ed).slice(0, -1).flatMap((s, i) => {
      const p = pointAlong(line, s.toM, cum);
      return p ? [{ i, color: s.ink.line, p }] : [];
    });
  }
  function choose(k: number | null) {
    selected.value = k;
    among = editor.value?.segments().length ?? 0;
  }
  /** Segment k selected, or, null, none. */
  function select(k: number | null) {
    if (gesture && k != null && !lifting) return;
    if (k != null && tool.value !== "drag") setTool("drag");
    choose(k);
    lit = [];
    settle();
    render();
  }
  /** A tap on the map while editing: off every line, it lets go of the one selected. */
  function onTap(e: MapMouseEvent) {
    if (!editing.value || selected.value == null || tool.value !== "drag") return;
    if (!hitAt(e.point.x, e.point.y, { lat: e.lngLat.lat, lon: e.lngLat.lng })) select(null);
  }
  /** The selected segment split into `n` equal days (RouteEditor.splitDays), as one step to undo. */
  function split(n: number) {
    const ed = editor.value;
    const p = path.value;
    if (gesture || !ed || !p || n < 1 || n > p.most) return;
    const walked = new Set(began.of.flat());
    // a day right after it that's empty, or that walked a line before, is taken before one is added
    const free = (day: EditDay) => {
      if (day.was == null) return true;
      const had = began.days?.[day.was];
      return !began.rest?.includes(day.was) && (walked.has(day.was) || !had || !dayHolds(had));
    };
    const on = p.days.length ? p.days : (ed.days()[p.line] ?? []).slice(0, 1);
    change(ed, () => ed.splitDays(p.line, n, free, on), () => {
      // a day whose hike has its own start and end is cut there, whatever share it's given
      const own = stretches.value.filter((s) => s.placed).map((s) => s.day);
      return own.length ? `${daysName(own)} ${own.length > 1 ? "keep their" : "keeps its"} own start and end.` : hint();
    });
  }
  /** The selected segment taken out, as one step to undo. */
  function removePath() {
    const ed = editor.value;
    const k = selected.value;
    if (gesture || busy.value || !ed || k == null) return;
    // the path it was is gone from the line, so nothing is selected (settle)
    change(ed, () => ed.removeSegment(k), hint);
  }
  /** The last segment walked back the way it came, as one step to undo. */
  function doubleBack() {
    const ed = editor.value;
    if (gesture || busy.value || !ed) return;
    change(ed, () => ed.doubleBack(), hint);
  }
  /** These segments marked out on the map, or none. */
  function light(ks: readonly number[]) {
    if (`${lit}` === `${ks}`) return;
    lit = ks;
    renderDraft();
  }
  /** The pen for day i's line, or, pressed again, the pen as it was. */
  function drawDay(i: number) {
    const off = tool.value === "day" && picked.value === i;
    setTool(off ? "draw" : "day");
    picked.value = off ? null : i;
  }
  /** The line just drawn on its own, the last, given its day: the one picked, or the first still
   *  without a line. A line that stood for every day is then the days' that are cut along it, or
   *  the first day's, and the rest are days still to draw. */
  function dayOfNew(ed: RouteEditor) {
    const { cut, said } = began;
    const count = ed.trip.length;
    const rest = ed.trip.flatMap((e, i) => (e.was != null && began.rest?.includes(e.was) ? [i] : []));
    if (count < 2) return;
    const k = ed.segments().length - 1;
    if (!k && picked.value == null) return ed.presumeDays(0, walkingDays(count, rest));
    if (k && cut && !said && !ed.daysEdited) {
      const others = (cut.length ? cut : walkingDays(count, rest).slice(0, 1)).filter((i) => i !== picked.value);
      for (let j = 0; j < k; j++) ed.setDays(j, others);
    }
    const drawn = new Set(ed.days().flat());
    const day = picked.value ?? walkingDays(count, rest).find((i) => !drawn.has(i));
    if (day != null) ed.setDays(k, [day]);
  }
  function setTool(t: Tool) {
    tool.value = t;
    picked.value = null;
    if (t !== "drag" && selected.value != null) select(null);
    note.value = hint();
    hover(null);
  }
  /**
   * The map come to rest at a new zoom, while nothing is being drawn, dragged or saved: the pen's
   * hint says what a press does there, before one is tried, rather than after a stroke has
   * panned the map (a first-time walkthrough, 2026-12-20). Only when the zoom has crossed into or
   * out of where the pen draws, the one thing a zoom changes in the hint, so what the last
   * stroke had to say stays until then.
   */
  function onZoomEnd() {
    if (!editing.value || gesture || !isPen(tool.value) || drawable() === hintedDrawable) return;
    note.value = hint();
    hover(null);
  }

  // ---- a gesture ----

  /** A press under way: where it began, whether it has moved, and whether it draws straight
   *  (Straight on, or ⌥ held). */
  interface Press {
    x0: number;
    y0: number;
    moved: boolean;
    free: boolean;
  }
  /** What its tool does with it. */
  interface Act {
    /** the finger moved to `p`, at (x, y) on the map's canvas */
    move(p: LatLon, x: number, y: number): void;
    /** the finger lifted there: what the gesture has to say for itself, over the tool's hint */
    lift(x: number, y: number): Promise<string | void> | string | void;
    /** left mid-way (shrink, Escape, the map going): nothing it did stays */
    drop(): void;
  }
  /** Where a press landed: on a dot, or on the line that far along it. */
  type Hit = { anchor: number } | { along: number };
  let gesture: (Press & Act) | null = null;
  let unlisten: (() => void) | null = null;
  /** the gesture just lifted, until what its end waits on (a last route, a match) has come */
  let lifting: Promise<void> | null = null;

  /** How near the line the eraser rubs it out: a little wider than a press that takes hold of it */
  const eraseReachPx = () => d.reachPx() * 1.5;

  /** where a press is: on an anchor (one showing), on the line, or neither */
  function hitAt(x: number, y: number, ll: LatLon): Hit | null {
    const m = d.map();
    const ed = editor.value;
    if (!m || !ed) return null;
    const reach = d.reachPx();
    let best = -1;
    let bestD = Infinity;
    for (const a of showing(ed)) {
      const dist = pxFrom(m, a.p, x, y);
      if (dist < bestD) [best, bestD] = [a.k, dist];
    }
    if (bestD <= reach) return { anchor: best };
    const { line, cum } = gauge(ed);
    const on = nearOn(m, line, cum, ll, x, y);
    if (!on || on.px > (tool.value === "erase" ? eraseReachPx() : reach)) return null;
    // past a line's end it's the end's dot, which says which part's end: two parts can meet there
    return bestD <= on.px + 0.5 ? { anchor: best } : { along: on.s };
  }

  /** The pointer over the map, while editing: a hand on a dot, which a press takes hold of, and a
   *  finger on the line, which a press selects (Ryan, 2026-12-22) until it's dragged. True when the
   *  edit has answered for the cursor, so the map's own hover stays out of it. */
  function hover(e: MapMouseEvent | null): boolean {
    const m = d.map();
    if (!editing.value || !m) return false;
    if (gesture) return true;
    const canvas = m.getCanvas();
    const over = () => {
      if (!e) return "";
      const { x, y } = e.point;
      const hit = hitAt(x, y, { lat: e.lngLat.lat, lon: e.lngLat.lng });
      return splitAt(x, y) != null || (hit && "anchor" in hit) ? "grab" : hit ? "pointer" : "";
    };
    // the pen too far out to draw: a press zooms in (zoomInAt), and the pointer says so
    if (isPen(tool.value)) canvas.style.cursor = drawable() ? "crosshair" : "zoom-in";
    else if (tool.value === "erase") canvas.style.cursor = "crosshair";
    else canvas.style.cursor = over();
    return true;
  }

  /** A press on the map, while editing: the start of a drag, a stroke or a rub, or a pan. */
  function onDown(e: MapMouseEvent | MapTouchEvent) {
    const m = d.map();
    const ed = editor.value;
    if (!editing.value || !m || !ed || gesture || busy.value) return;
    const oe = e.originalEvent as MouseEvent & TouchEvent;
    if (oe.touches ? oe.touches.length !== 1 : oe.button !== 0) return;
    const at = oe.touches ? oe.touches[0]! : oe;
    const ll = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    const press: Press = { x0: at.clientX, y0: at.clientY, moved: false, free: free.value || !!oe.altKey };
    let act: Act | null;
    if (isPen(tool.value) && (m.isZooming() || !drawable())) {
      // Too far out to draw: the press takes the map in, to where it was made, and doesn't pan it.
      // The next stroke draws, once the map is there. A press while it's still zooming draws
      // nothing and starts no other zoom. The pan is switched off for the press rather than the
      // press claimed (preventDefault): MapLibre stops the camera at the end of a press that is
      // claimed, and the zoom stopped as it began.
      holdPan(m, oe, endGesture);
      if (!m.isZooming()) zoomInAt(m, ll);
      return;
    }
    if (isPen(tool.value)) act = drawing(press, m, ll);
    else if (tool.value === "erase") act = rubbing(press, m, ed, ll);
    else {
      // a drag starts on the line, and a press beside it is the map's pan
      const cut = splitAt(e.point.x, e.point.y);
      const hit = cut == null ? hitAt(e.point.x, e.point.y, ll) : null;
      act = cut != null ? sliding(ed, cut) : hit && dragging(press, ed, hit);
    }
    if (!act) return;
    gesture = Object.assign(press, act);
    pressing.value = true;
    e.preventDefault();
    if (tool.value !== "drag") m.getCanvas().style.cursor = "crosshair";
    holdPan(m, oe, (ev) => {
      const end = onUp(ev).finally(() => {
        if (lifting === end) lifting = null;
      });
      lifting = end;
    });
  }

  /** The map's pan kept out of a press, and the window given its moves, until `up`: the press
   *  lifted, or taken by the browser. A finger's tap is that press alone: the mouse press the
   *  browser makes of one as it lifts has no pointerup, so it stayed down here, and the next
   *  stroke was drawn on from where the tap was. */
  function holdPan(m: GlMap, press: MouseEvent & TouchEvent, up: (ev: PointerEvent) => void) {
    m.dragPan.disable();
    if (press.touches) press.target!.addEventListener("touchend", (ev) => ev.preventDefault(), { once: true, passive: false });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    unlisten = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }

  /** what holdPan took, given back */
  function letGo() {
    unlisten?.();
    unlisten = null;
    d.map()?.dragPan.enable();
  }

  function onMove(ev: PointerEvent) {
    const g = gesture;
    if (!g) return;
    if (!g.moved && Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) < DRAG_SLOP_PX) return;
    if (!g.moved && tool.value === "drag") d.map()!.getCanvas().style.cursor = "grabbing";
    g.moved = true;
    g.free = free.value || ev.altKey;
    const [x, y] = d.mapPoint(ev.clientX, ev.clientY);
    const at = d.map()!.unproject([x, y]);
    g.move({ lat: at.lat, lon: at.lng }, x, y);
  }

  async function onUp(ev: PointerEvent) {
    const g = gesture;
    if (!g) return;
    letGo();
    unreached = false;
    g.free ||= ev.altKey;
    const [x, y] = d.mapPoint(ev.clientX, ev.clientY);
    const said = await g.lift(x, y);
    // the edit left while the lift waited on its route: nothing more to say
    if (gesture !== g) return;
    gesture = null;
    pressing.value = false;
    note.value = said ?? (unreached ? "Couldn’t reach the map’s trails, so that stretch is drawn straight." : hint());
    hover(null);
    settle();
    render();
    void keep();
  }

  /** a gesture left mid-way (shrink, Escape, the map going): nothing it did stays */
  function endGesture() {
    letGo();
    gesture?.drop();
    gesture = null;
    pressing.value = false;
  }

  // ---- the three tools ----

  /**
   * A pen press further out than it draws, taken in toward: centred on where it was pressed, at the
   * zoom where the map's paths show (TRAILS_ZOOM), or ZOOM_IN_STEP closer from a long way out. A
   * stroke across a whole range is more of the map's trails than a sketch is matched over, and
   * too coarse to say which, so the pen doesn't draw out there; it used to refuse, and the press
   * panned the map instead. The reader's own move: the view is theirs from here (RouteMap's
   * `touched`).
   */
  function zoomInAt(m: GlMap, at: LatLon) {
    const zoom = Math.min(TRAILS_ZOOM, m.getZoom() + ZOOM_IN_STEP);
    m.easeTo({ center: [at.lon, at.lat], zoom, duration: motionIsInstant() ? 0 : FLY_MS });
  }

  /** Where a stroke begun at `from` would close a loop: the start of the piece it's drawn on from
   *  the end of, its own beginning for one drawn clear of the route, and nowhere for a stretch of
   *  the route redrawn. */
  function startOf(m: GlMap, from: LatLon): LatLon | null {
    const ed = editor.value;
    if (!ed || tool.value === "day") return from;
    const { x, y } = m.project([from.lon, from.lat]);
    const reach = d.reachPx() * 2;
    const marks = ed.anchors();
    const end = ed.ends().find((e) => pxFrom(m, marks[e.to]!, x, y) <= reach);
    if (end) return marks[end.from]!;
    const line = ed.line();
    const on = nearOn(m, line, cumulativeM(line), from, x, y);
    return on && on.px <= reach ? null : from;
  }

  /** THE PENCIL: the stroke gathered as the finger moves, and put into the route as it lifts
   *  (applyStroke). Only close enough in to draw (onDown, zoomInAt).
   *
   *  A stroke that comes back near where its walk starts is pulled onto that start, ringed, and
   *  let go there it closes the loop (Ryan, 2026-12-21: "some kind of attraction at the end of the
   *  draw"). Drawn on past it, or away, it's the line it was. */
  function drawing(press: Press, m: GlMap, from: LatLon): Act {
    sketch = [from];
    const start = startOf(m, from);
    /** the stroke has been well away from there, so a short one isn't a loop as it sets out */
    let clear = false;
    const pull = (to: LatLon | null) => {
      if (closing === to) return;
      closing = to;
      render();
    };
    return {
      move(p, x, y) {
        if (pxFrom(m, sketch.at(-1)!, x, y) >= 3) sketch.push(p);
        const away = start ? pxFrom(m, start, x, y) : Infinity;
        clear ||= away > d.reachPx() * 4;
        pull(clear && away <= d.reachPx() * 2 ? start : null);
        renderDraft();
      },
      lift() {
        const loop = !!closing;
        const stroke = loop ? [...sketch, closing!] : sketch;
        sketch = [];
        closing = null;
        return applyStroke(stroke, press.free, loop);
      },
      drop() {
        sketch = [];
        closing = null;
      },
    };
  }

  /** THE ERASER: pressed anywhere, as the pen is, so it never takes the map with it (Ryan,
   *  2026-12-21: "I don't like that it grabs the map"). It begins where it comes to the line, and
   *  reaches out along it, as it stood when it began; lifting takes that stretch out. A tap on the
   *  line, or a stroke across it, rubs out only what is under it. */
  function rubbing(press: Press, m: GlMap, ed: RouteEditor, ll: LatLon): Act {
    const line = ed.line();
    const cum = cumulativeM(line);
    const [x0, y0] = d.mapPoint(press.x0, press.y0);
    /** where the finger was, on the map's canvas: at its last move, and when last by the line */
    let last = { x: x0, y: y0 };
    let at = last;
    /** what is rubbed out so far, and the piece it's of, once the line is reached. A rub stays on
     *  the piece it began on: a finger that crosses to another is over other ground */
    let rub: { from: number; to: number; piece: { from: number; to: number } } | null = null;
    const over = (p: LatLon, x: number, y: number) => {
      if (!rub) {
        const hit = hitAt(x, y, p);
        if (!hit) return;
        const s = "along" in hit ? hit.along : ed.anchorsAlong()[hit.anchor]!;
        rub = { from: s, to: s, piece: pieceOf(ed, "anchor" in hit ? hit.anchor : -1, s) };
        at = { x, y };
        return;
      }
      // ONLY WHAT IT PASSES OVER (Ryan, 2026-12-21: "erase is prone to erasing too much"). The
      // line is looked for no further along than the finger can have followed it, twice as far as
      // it moved for the line's bends: the nearest of the whole line, on a loop, a switchback or a
      // way back over the way out, was as often the line's other pass, and all between went too.
      const far = (Math.hypot(x - at.x, y - at.y) * 2 + d.reachPx()) * (metresAPixel() ?? 0);
      const low = Math.max(rub.piece.from, rub.from - far);
      const near = sliceAlong(line, low, Math.min(rub.piece.to, rub.to + far), cum);
      const on = nearOn(m, near, cumulativeM(near), p, x, y);
      // the finger off the line reaches nothing more, until it comes back onto it
      if (!on || on.px > eraseReachPx()) return;
      at = { x, y };
      rub.from = Math.min(rub.from, low + on.s);
      rub.to = Math.max(rub.to, low + on.s);
    };
    over(ll, x0, y0);
    return {
      move(_p, x, y) {
        // a quick stroke's moves are far apart, and would step over a line it crosses
        const steps = Math.max(1, Math.ceil(Math.hypot(x - last.x, y - last.y) / d.reachPx()));
        for (let i = 1; i <= steps; i++) {
          const [px, py] = [last.x + ((x - last.x) * i) / steps, last.y + ((y - last.y) * i) / steps];
          const q = m.unproject([px, py]);
          over({ lat: q.lat, lon: q.lng }, px, py);
        }
        last = { x, y };
        if (!rub) return;
        rubbed = sliceAlong(line, rub.from, rub.to, cum);
        renderDraft();
      },
      lift() {
        rubbed = [];
        if (!rub) return;
        // a tap or a stroke across is a dab of the eraser, as wide as a press reaches
        const dab = Math.max(0, d.reachPx() * (metresAPixel() ?? 0) - (rub.to - rub.from) / 2);
        const [a, b] = [Math.max(rub.piece.from, rub.from - dab), Math.min(rub.piece.to, rub.to + dab)];
        if (b - a < 1) return "Drag along the line to erase part of it.";
        // a rub over what is already a gap takes nothing more, and commit makes no step of it
        ed.begin();
        ed.erase(a, b);
        ed.commit();
      },
      drop() {
        rubbed = [];
      },
    };
  }

  /**
   * DRAG. A press on a dot moves it, and a press on the line takes hold of it there: a dot is
   * made where it was pressed once the press moves, so a tap makes none. Every move is routed
   * through the finger, the router asked the latest question only (latestOnly), and the line
   * runs straight to the finger until its first answer.
   *
   * Lifted where it was, the press was a tap: on a dot it takes the dot out, on a gap it joins
   * the gap along the trails, and elsewhere on the line it changes nothing.
   */
  function dragging(press: Press, ed: RouteEditor, hit: Hit): Act {
    const along = "along" in hit ? hit.along : null;
    const anchor = "anchor" in hit ? hit.anchor : -1;
    /** the dot being moved, once the press has moved, and where the finger has it */
    let k = -1;
    let p: LatLon | null = null;
    let answered = false;
    /** the piece whose end this dot is, and its other end: dropped on that, the two make a loop */
    const loop = anchor < 0 ? undefined : ed.ends().find((e) => e.from === anchor || e.to === anchor);
    const other = loop && ed.anchors()[loop.from === anchor ? loop.to : loop.from]!;
    const onOther = (x: number, y: number) => !!other && pxFrom(d.map()!, other, x, y) <= d.reachPx() * 2;
    /** the dot has been clear of the other end: a loop's two stand on one place, and one drawn off
     *  the other isn't being put back there */
    let clear = !!other && !onOther(...d.mapPoint(press.x0, press.y0));
    const router = latestOnly(async (q: { p: LatLon; free: boolean; loop: boolean }) => {
      const a = ed.anchors();
      const routed = await routeThrough(q.loop ? [a[loop!.to]!, a[loop!.from]!] : ed.through(k, q.p), q.free);
      // the edit left while the router was out, or the dot onto the loop's other end or off it:
      // the answer is nobody's
      if (gesture !== press || q.loop !== !!closing) return;
      if (q.loop) return closeLoop(routed);
      ed.move(k, routed);
      answered = true;
      render();
    });
    /** THE TWO ENDS MADE A LOOP (Ryan, 2026-12-21: "make it easier to drag a starting dot and ending
     *  dot onto each other"): the walk stays whole and a stretch from its end round to its start is
     *  added, along the trails where there are any. The dot dragged goes back to its place, or the
     *  walk's last kilometre would be given up for the loop. */
    const closeLoop = (routed: readonly Stretch[]) => {
      ed.cancel();
      ed.begin();
      ed.closeLoop(loop!, routed);
      render();
    };
    const tap = async () => {
      if (along === null) {
        // an end is no dot to take out: it's a tap on its line
        if (!ed.around(anchor)) return pick(ed.legs[anchor] && ed.legs[anchor]!.kind !== "jump" && ed.legs[anchor]!.kind !== "gap" ? anchor : anchor - 1);
        ed.begin();
        return removeAnchor(anchor, press.free);
      }
      const gap = ed.gapAt(along);
      if (gap >= 0) await joinGap(gap, press.free);
      else pick(Math.max(0, ed.anchorsAlong().findLastIndex((at, i) => i < ed.legs.length && at <= along && !!ed.legs[i]!.points.length)));
    };
    /** the segment a leg is of, selected, or let go of where it was */
    const pick = (leg: number) => {
      const k = ed.segments().findIndex((s) => leg >= s.from && leg < s.to);
      choose(k < 0 || k === selected.value ? null : k);
    };
    return {
      move(to, x, y) {
        if (k < 0) {
          ed.begin();
          k = along === null ? anchor : ed.insertAt(along);
        }
        p = to;
        const on = onOther(x, y);
        clear ||= !on;
        if (on && clear) {
          if (closing) return;
          closing = other!;
          closeLoop(straight([ed.anchors()[loop!.to]!, ed.anchors()[loop!.from]!]));
          return void router.ask({ p, free: press.free, loop: true });
        }
        if (closing) {
          // off it again: the dot is under the finger as before
          closing = null;
          ed.cancel();
          ed.begin();
          answered = false;
        }
        if (!answered || press.free) {
          ed.move(k, straight(ed.through(k, p)));
          render();
        }
        void router.ask({ p, free: press.free, loop: false });
      },
      async lift(x, y) {
        if (k < 0) return tap();
        // the lift's own route, asked for last: where the finger left it, straight if ⌥ is held now
        await router.ask({ p: p!, free: press.free, loop: !!closing });
        if (closing) {
          closing = null;
          return ed.commit();
        }
        if (!onNeighbour(ed, k, x, y)) {
          placed.add(placeKey(ed.anchors()[k]!));
          ed.commit();
        }
        // ONE DOT DROPPED ON THE NEXT is one dot (Ryan, 2026-12-08: "if I drag two dots onto each
        // other, should we merge them?"), where it left two, one on the other, and a stretch of
        // no length between: the dot dragged is taken out, as a tap takes one out, and an end
        // dragged onto the dot next to it is the walk ending there. The line itself dropped on
        // a dot gave that dot nothing new to pass through, so it stays as it was.
        else if (along !== null) ed.cancel();
        else await removeAnchor(k, press.free, true);
      },
      drop() {
        router.forget();
        closing = null;
        ed.cancel();
      },
    };
  }

  /** the dot between two of the selected path's days a press is on, by its place among them */
  function splitAt(x: number, y: number): number | null {
    const m = d.map();
    if (!m || tool.value !== "drag") return null;
    const near = splits().map((s) => ({ i: s.i, px: pxFrom(m, s.p, x, y) })).sort((a, b) => a.px - b.px)[0];
    return near && near.px <= d.reachPx() && !stretches.value[near.i]!.placed && !stretches.value[near.i + 1]!.placed ? near.i : null;
  }

  /** A DOT BETWEEN TWO DAYS SLID ALONG THE LINE: the two trade ground, neither under MIN_DAY_M, and
   *  the other days stay where they are. Looked for on their own two stretches, so on a way back
   *  over the way out it stays on the way it was. */
  function sliding(ed: RouteEditor, i: number): Act {
    const was = stretches.value;
    const [a, b] = [was[i]!, was[i + 1]!];
    const g = gauge(ed);
    const least = Math.min(MIN_DAY_M, (b.toM - a.fromM) / 2);
    const from = g.lineAt(a.fromM, true);
    const near = sliceAlong(g.line, from, g.lineAt(b.toM), g.cum);
    const nearCum = cumulativeM(near);
    return {
      move(p) {
        const to = Math.max(a.fromM + least, Math.min(b.toM - least, g.trailAt(from + nearestAlongM(near, p, nearCum))));
        stretches.value = was.with(i, { ...a, toM: to }).with(i + 1, { ...b, fromM: to });
        renderDays();
      },
      lift() {
        const now = stretches.value;
        if (now === was) return;
        const k = selected.value!;
        const end = g.endM(ed.segments()[k]!.to);
        ed.begin();
        ed.setDays(k, now.map((s) => s.day).sort((x, y) => x - y));
        // each as far as it now goes, and the last to the end of the line, wherever that comes to be
        ed.setMetres(new Map(now.map((s, j) => [s.day, j === now.length - 1 && s.toM > end - 1 && !s.elsewhere ? null : Math.round(s.toM - s.fromM + s.elsewhere)])));
        ed.commit();
      },
      drop() {
        stretches.value = was;
      },
    };
  }
  let unreached = false;
  /** What the map's trails answer, or `drawn`, the line as it was drawn, with them out of reach.
   *  The edit is busy while they are asked. */
  async function askTrails(ask: () => Promise<Stretch[]>, drawn: Stretch[]): Promise<Stretch[]> {
    busy.value++;
    try {
      return await ask();
    } catch {
      unreached = true;
      return drawn;
    } finally {
      busy.value--;
    }
  }
  /** Legs through these points along the map's trails, or straight: asked for so, or the
   *  trails out of reach. */
  async function routeThrough(pts: LatLon[], isFree: boolean): Promise<Stretch[]> {
    const drawn = straight(pts);
    return isFree ? drawn : askTrails(() => routeOnMapTrails(d.origin, pts, metresAPixel()), drawn);
  }

  /** Where the piece that anchor `k` is on runs from and to along the line, or, with no anchor
   *  (-1), the one the place `s` along it is on. */
  function pieceOf(ed: RouteEditor, k: number, s: number): { from: number; to: number } {
    const along = ed.anchorsAlong();
    const all = ed.ends();
    const ends = all.find((e) => (k >= 0 ? k <= e.to : s <= along[e.to]!)) ?? all.at(-1)!;
    return { from: along[ends.from]!, to: along[ends.to]! };
  }

  /** Gap i joined up, along the trails between its two ends where there are any. */
  async function joinGap(i: number, isFree: boolean) {
    const ed = editor.value!;
    const [a, b] = ed.legs[i]!.points;
    const routed = await routeThrough([a!, b!], isFree);
    ed.begin();
    ed.replace(i, i + 1, routed);
    ed.commit();
  }

  /** Whether a drop at (x, y) of anchor k lands on the dot next to it: one of its two
   *  neighbours, showing, within a press's reach. Not one over a jump, which is no neighbour. */
  function onNeighbour(ed: RouteEditor, k: number, x: number, y: number): boolean {
    const m = d.map();
    return !!m && showing(ed).some((a) => Math.abs(a.k - k) === 1 && ed.legs[Math.min(a.k, k)]!.kind !== "jump" && pxFrom(m, a.p, x, y) <= d.reachPx());
  }

  /** Anchor k taken out, the line routed between the two either side of it. An end stays where
   *  it is tapped, and goes, with its leg, where it was dropped on its neighbour (`endToo`). */
  async function removeAnchor(k: number, isFree: boolean, endToo = false) {
    const ed = editor.value!;
    const around = ed.around(k);
    if (around) {
      const [leg] = await routeThrough(around, isFree);
      ed.remove(k, leg!);
    } else if (endToo) ed.removeEnd(k);
    else return ed.cancel();
    ed.commit();
  }

  /**
   * A line drawn by hand, matched onto the trails and put into the route: between the two
   * places it starts and ends on the line, or on from its end, or leading to its start. On a
   * list with no route yet, the first line drawn is the route, and one drawn clear of the route
   * there is, neither end on it, is a separate piece of it. A line that leaves the route
   * part-way and ends nowhere says nothing about what should become of the rest, so it's
   * answered with how to draw one rather than taken to mean "and lose the rest": the answer is
   * what this returns.
   *
   * ON FROM THE END is wherever a line that starts on the walk's last point leads: off the
   * route, back over it, or round to its start. A walk is as often out and back as a loop (Ryan,
   * 2026-12-08: "drawing a trail might just be an out and back. not always a loop"), and its way
   * back is drawn over its way out. Read as a stretch redrawn, which any line that started and
   * finished on the route was, the way back redrew the way out and added nothing, and a line
   * round to the start put itself in place of the whole walk.
   *
   * `loop`: let go on the start it was pulled onto (drawing), which it's joined to exactly.
   *
   * Each piece of a route in pieces has a start and an end of its own to draw on from, and a
   * line between one's end and the next one's start, drawn either way, joins the two.
   */
  async function applyStroke(stroke: LatLon[], isFree: boolean, loop = false): Promise<string | undefined> {
    const m = d.map();
    const ed = editor.value;
    if (!m || !ed || stroke.length < 2 || (cumulativeM(stroke).at(-1) ?? 0) < MIN_STROKE_M) return;
    if (tool.value === "day") {
      const stretches = await matchStroke(stroke, isFree);
      ed.begin();
      ed.addPiece(stretches);
      if (loop) ed.meet(ed.ends().at(-1)!);
      dayOfNew(ed);
      ed.commit();
      // one line to a press of a day's Draw: the next draws on from it, or anywhere, as the pen does
      tool.value = "draw";
      picked.value = null;
      return;
    }
    const reach = d.reachPx() * 2;
    const line = ed.line();
    const cum = cumulativeM(line);
    const onLine = (p: LatLon): number | null => {
      const at = m.project([p.lon, p.lat]);
      const on = nearOn(m, line, cum, p, at.x, at.y);
      return on && on.px <= reach ? on.s : null;
    };
    /** whether a place is on one of the walk's two ends, as near as a line is started on it */
    const isOn = (p: LatLon, end: LatLon) => {
      const at = m.project([p.lon, p.lat]);
      return pxFrom(m, end, at.x, at.y) <= reach;
    };
    const [first, last] = [stroke[0]!, stroke.at(-1)!];
    const [a, b] = [onLine(first), onLine(last)];
    const marks = ed.anchors();
    const ends = ed.ends();
    const end = ends.find((e) => isOn(first, marks[e.to]!));
    const start = ends.find((e) => isOn(last, marks[e.from]!));
    // a walk that ends where it starts has one place for both, and a line from there back onto
    // the route is a stretch of it redrawn, as from anywhere else on it
    const closed = !!end && isOn(first, marks[end.from]!);
    // from one piece's end to the next one's start, or drawn back the other way
    const onJump = (p: LatLon, q: LatLon) => ed.legs.findIndex((l, k) => l.kind === "jump" && isOn(p, marks[k]!) && isOn(q, marks[k + 1]!));
    const on = onJump(first, last);
    const joining = on >= 0 ? on : onJump(last, first);

    /** whether it was drawn against the route's direction: the same line, the other way round */
    let reversed = false;
    let put: (stretches: Stretch[]) => void;
    if (joining >= 0) {
      reversed = on < 0;
      put = (s) => ed.replace(joining, joining + 1, s);
    } else if (end && !(closed && b != null)) put = (s) => ed.extend(s, "end", end.to);
    else if (a == null && start) put = (s) => ed.extend(s, "start", start.from);
    else if (a == null && b == null)
      put = (s) => {
        ed.addPiece(s);
        dayOfNew(ed);
      };
    else if (a != null && b != null && Math.abs(b - a) > 20) {
      reversed = b < a;
      put = (s) => {
        const from = ed.insertAt(Math.min(a, b));
        ed.replace(from, ed.insertAt(Math.max(a, b)), s);
      };
    } else return "Start the line on the route and finish it back on the route, draw on from an end, or draw clear of it for a separate line.";

    const stretches = await matchStroke(reversed ? [...stroke].reverse() : stroke, isFree);
    ed.begin();
    put(stretches);
    // the piece drawn on from its end, or the one just drawn
    if (loop) ed.meet(end ? ed.ends()[ends.indexOf(end)]! : ed.ends().at(-1)!);
    ed.commit();
  }

  /** A stroke onto the trails, as a sketch is matched; where the map has no trail it stays as
   *  drawn, dashed. Straight asked for, or the trails out of reach, it is all as drawn. */
  async function matchStroke(pts: LatLon[], isFree: boolean): Promise<Stretch[]> {
    const drawn = [{ points: pts, onTrail: false }];
    if (isFree) return drawn;
    return askTrails(async () => (await snapToMapTrails(d.origin, pts, "sketch", metresAPixel())).stretches, drawn);
  }

  return {
    editing,
    tool,
    free,
    busy: computed(() => busy.value > 0),
    note,
    canUndo,
    canRedo,
    edited,
    segmentCount,
    dayList,
    segments,
    dayCount,
    selected,
    path,
    select,
    onTap,
    split,
    removePath,
    picked,
    drawDay,
    backAt,
    doubleBack,
    setDays,
    light,
    addLayers,
    render,
    start,
    leave,
    undo: () => step("undo"),
    redo: () => step("redo"),
    setTool,
    hover,
    onDown,
    onZoomEnd,
    dispose: endGesture,
  };
}
