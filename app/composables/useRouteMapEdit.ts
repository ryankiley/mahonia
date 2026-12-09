import type { FeatureCollection } from "geojson";
import type { GeoJSONSource, Map as GlMap, MapMouseEvent, MapTouchEvent } from "maplibre-gl";
import { computed, ref, shallowRef } from "vue";
import { RouteEditor, reshape, type Reshaped } from "~~/shared/routeEdit";
import { nearestAlongM, pointAlong } from "~~/shared/polyline";
import { cumulativeM, type LatLon } from "~~/shared/routeCodec";
import type { Stretch } from "~~/shared/trails/match";
import { routeOnMapTrails, snapToMapTrails } from "~/utils/trails";

/**
 * RESHAPING THE ROUTE ON THE MAP (Ryan, 2026-12-08: "grab the line anywhere and drag it onto a
 * trail or road", and a pencil line "that snaps to trails, preferring trails over roads").
 *
 * In the expanded map, as a session of its own that saves once: Done keeps every change made
 * since Edit was pressed, as one change to the list, and Cancel throws them all away. Inside it
 * each drag is a step to undo (shared/routeEdit's RouteEditor).
 *
 * TWO TOOLS. Drag: a press on the line takes hold of it there and moves it, and the stretch
 * between the anchors either side is routed through the finger along the map's own trails
 * (the worker's route, shared/trails), roads only where no trail goes; a press on an anchor
 * moves it, and a tap on one takes it out. Draw: a line drawn by hand from the route back to
 * it replaces the stretch between, or from either end extends the walk, matched onto the
 * trails as a sketch is (shared/trails/match's SKETCH). ⌥ held, or Straight on, draws straight
 * where no trail goes, dashed.
 *
 * The line being edited is drawn here, over the map's own route, which steps aside while it is
 * (RouteMap's renderLegs), and so do the pins: their places are worked out again on Done
 * (shared/routeEdit's reshape), not dragged about with every change.
 */
export const EDIT_LINE = "route-edit";
const EDIT_ANCHORS = "route-edit-anchors";
/** Below this zoom only the anchors that matter show: the ends and those an edit placed. The
 *  others are a kilometre apart, and on a whole route they'd be beads on a string. */
const ANCHOR_ZOOM = 12;
/** How far a press has to travel before it is a drag rather than a tap. */
const DRAG_SLOP_PX = 4;
/** A stroke shorter than this is a slip, not a line. */
const MIN_STROKE_M = 40;

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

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
  /** where a reshaped line goes; resolves once it's in the list */
  save: (oldLine: LatLon[], r: Reshaped) => Promise<void>;
  /** the map's own route and marks drawn again, as they step aside and come back */
  redraw: () => void;
}

const straight = (pts: readonly LatLon[]): Stretch[] => pts.slice(1).map((p, i) => ({ points: [pts[i]!, p], onTrail: false }));

export function useRouteMapEdit(d: EditDeps) {
  const editing = ref(false);
  const tool = ref<"drag" | "draw">("drag");
  /** straight lines asked for, where a trail might go (⌥ does the same for one gesture) */
  const free = ref(false);
  const busy = ref(0);
  const saving = ref(false);
  /** what the bar under the map says: how to use it, or what just went wrong */
  const note = ref("");
  const editor = shallowRef<RouteEditor | null>(null);
  /** bumped on every change to the line, for what the bar shows */
  const version = ref(0);
  const canUndo = computed(() => (version.value, editor.value?.canUndo ?? false));
  const canRedo = computed(() => (version.value, editor.value?.canRedo ?? false));
  const edited = computed(() => (version.value, editor.value?.edited ?? false));

  const hint = () =>
    tool.value === "draw"
      ? "Draw from the route back onto it to redraw that stretch, or on from an end to extend it."
      : "Drag the line onto a trail. Tap a point to take it out.";

  const source = (id: string) => d.map()?.getSource<GeoJSONSource>(id);

  /** The edit's sources and layers, on top: on the style as it loads, as the route's are. */
  function addLayers(m: GlMap) {
    m.addSource(EDIT_LINE, { type: "geojson", data: EMPTY });
    m.addSource(EDIT_ANCHORS, { type: "geojson", data: EMPTY });
    const ink = d.ink();
    const line = (id: string, color: string, width: number, filter: unknown[], dash?: number[]) =>
      m.addLayer({
        id,
        type: "line",
        source: EDIT_LINE,
        filter: filter as never,
        layout: { "line-join": "round", "line-cap": dash ? "butt" : "round" },
        paint: { "line-color": color, "line-width": width, ...(dash ? { "line-dasharray": dash } : {}) },
      });
    line(`${EDIT_LINE}-casing`, ink.edge, 7, ["!=", ["get", "kind"], "sketch"]);
    line(EDIT_LINE, ink.line, 4, ["in", ["get", "kind"], ["literal", ["kept", "trail"]]]);
    line(`${EDIT_LINE}-free`, ink.line, 4, ["==", ["get", "kind"], "free"], [1.5, 1.2]);
    line(`${EDIT_LINE}-sketch`, ink.line, 3, ["==", ["get", "kind"], "sketch"], [1, 1.5]);
    const dot = (id: string, key: boolean) =>
      m.addLayer({
        id,
        type: "circle",
        source: EDIT_ANCHORS,
        ...(key ? {} : { minzoom: ANCHOR_ZOOM }),
        filter: ["==", ["get", "key"], key],
        paint: { "circle-radius": key ? 6 : 4.5, "circle-color": ink.rim, "circle-stroke-color": ink.line, "circle-stroke-width": 2.5 },
      });
    dot(`${EDIT_ANCHORS}-all`, false);
    dot(EDIT_ANCHORS, true);
    render();
  }

  /** whether anchor k shows at every zoom: an end, or one an edit placed */
  function isKey(ed: RouteEditor, k: number): boolean {
    return k === 0 || k === ed.legs.length || ed.legs[k - 1]?.kind !== "kept" || ed.legs[k]?.kind !== "kept";
  }

  let sketch: LatLon[] = [];
  function render() {
    version.value++;
    if (!d.styled()) return;
    const ed = editor.value;
    const lines = ed?.legs.map((l) => ({ kind: l.kind, points: l.points })) ?? [];
    if (sketch.length > 1) lines.push({ kind: "sketch" as never, points: sketch });
    source(EDIT_LINE)?.setData({
      type: "FeatureCollection",
      features: lines.map((l) => ({
        type: "Feature",
        properties: { kind: l.kind },
        geometry: { type: "LineString", coordinates: l.points.map((p) => [p.lon, p.lat]) },
      })),
    });
    source(EDIT_ANCHORS)?.setData({
      type: "FeatureCollection",
      features: (ed?.anchors() ?? []).map((p, k) => ({
        type: "Feature",
        properties: { key: isKey(ed!, k) },
        geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      })),
    });
  }

  function start() {
    if (editing.value || d.line().length < 2) return;
    editor.value = new RouteEditor(d.line());
    tool.value = "drag";
    note.value = hint();
    editing.value = true;
    render();
    d.redraw();
  }

  function stop() {
    endGesture();
    editing.value = false;
    editor.value = null;
    sketch = [];
    note.value = "";
    render();
    d.redraw();
  }

  async function done() {
    const ed = editor.value;
    if (!ed || saving.value || busy.value) return;
    if (!ed.edited) return stop();
    saving.value = true;
    note.value = "Saving the route…";
    try {
      const oldLine = [...ed.oldLine];
      await d.save(oldLine, reshape(oldLine, ed.legs, d.trailM()));
      stop();
    } catch {
      note.value = "Couldn’t save the new route. Try Done again.";
    } finally {
      saving.value = false;
    }
  }

  function undo() {
    if (gesture || !editor.value?.canUndo) return;
    editor.value.undo();
    render();
  }
  function redo() {
    if (gesture || !editor.value?.canRedo) return;
    editor.value.redo();
    render();
  }
  function setTool(t: "drag" | "draw") {
    tool.value = t;
    note.value = hint();
    hover(null);
  }

  // ---- a gesture ----

  type Gesture = {
    kind: "drag" | "draw";
    /** the anchor being moved */
    k: number;
    /** made by this press, on the line, rather than an anchor taken hold of */
    made: boolean;
    x0: number;
    y0: number;
    moved: boolean;
    p: LatLon | null;
    free: boolean;
  };
  let gesture: Gesture | null = null;
  let unlisten: (() => void) | null = null;

  /** where a press is: on an anchor (one showing), on the line, or neither */
  function hitAt(x: number, y: number, ll: LatLon): { anchor: number } | { along: number } | null {
    const m = d.map();
    const ed = editor.value;
    if (!m || !ed) return null;
    const reach = d.reachPx();
    const zoomedIn = m.getZoom() >= ANCHOR_ZOOM;
    let best = -1;
    let bestD = Infinity;
    ed.anchors().forEach((p, k) => {
      if (!zoomedIn && !isKey(ed, k)) return;
      const q = m.project([p.lon, p.lat]);
      const dist = Math.hypot(q.x - x, q.y - y);
      if (dist < bestD) [best, bestD] = [k, dist];
    });
    if (bestD <= reach) return { anchor: best };
    const line = ed.line();
    const cum = cumulativeM(line);
    const s = nearestAlongM(line, ll, cum);
    const on = pointAlong(line, s, cum);
    if (!on) return null;
    const q = m.project([on.lon, on.lat]);
    return Math.hypot(q.x - x, q.y - y) <= reach ? { along: s } : null;
  }

  /** The pointer over the map, while editing: a hand where a press takes hold. True when the
   *  edit has answered for the cursor, so the map's own hover stays out of it. */
  function hover(e: MapMouseEvent | null): boolean {
    const m = d.map();
    if (!editing.value || !m) return false;
    if (gesture) return true;
    const canvas = m.getCanvas();
    if (tool.value === "draw") canvas.style.cursor = "crosshair";
    else canvas.style.cursor = e && hitAt(e.point.x, e.point.y, { lat: e.lngLat.lat, lon: e.lngLat.lng }) ? "grab" : "";
    return true;
  }

  function lngLatAt(clientX: number, clientY: number): LatLon {
    const ll = d.map()!.unproject(d.mapPoint(clientX, clientY));
    return { lat: ll.lat, lon: ll.lng };
  }

  /** A press on the map, while editing: the start of a drag or a stroke, or a pan. */
  function onDown(e: MapMouseEvent | MapTouchEvent) {
    const m = d.map();
    const ed = editor.value;
    if (!editing.value || !m || !ed || saving.value || gesture || busy.value) return;
    const oe = e.originalEvent as MouseEvent & TouchEvent;
    if (oe.touches ? oe.touches.length !== 1 : oe.button !== 0) return;
    const at = oe.touches ? oe.touches[0]! : oe;
    const ll = { lat: e.lngLat.lat, lon: e.lngLat.lng };
    const base = { x0: at.clientX, y0: at.clientY, moved: false, p: null, free: free.value || !!oe.altKey };
    if (tool.value === "draw") {
      gesture = { ...base, kind: "draw", k: -1, made: false };
      sketch = [ll];
    } else {
      const hit = hitAt(e.point.x, e.point.y, ll);
      if (!hit) return; // a press on the ground: the map's pan
      ed.begin();
      const made = "along" in hit;
      const k = made ? ed.insertAt(hit.along) : hit.anchor;
      gesture = { ...base, kind: "drag", k, made };
    }
    // the map's pan stays out of this press, and the window has its moves
    e.preventDefault();
    m.dragPan.disable();
    m.getCanvas().style.cursor = tool.value === "draw" ? "crosshair" : "grabbing";
    const move = (ev: PointerEvent) => onMove(ev);
    const up = (ev: PointerEvent) => void onUp(ev);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    unlisten = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }

  function onMove(ev: PointerEvent) {
    const g = gesture;
    if (!g) return;
    if (!g.moved && Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) < DRAG_SLOP_PX) return;
    g.moved = true;
    g.free = free.value || ev.altKey;
    const p = lngLatAt(ev.clientX, ev.clientY);
    if (g.kind === "draw") {
      const m = d.map()!;
      const last = sketch.at(-1)!;
      const q = m.project([last.lon, last.lat]);
      const [x, y] = d.mapPoint(ev.clientX, ev.clientY);
      if (Math.hypot(q.x - x, q.y - y) >= 3) sketch.push(p);
      render();
      return;
    }
    g.p = p;
    // straight to the finger at once, until the first route along the trails comes back
    if (!answered || g.free) {
      editor.value!.move(g.k, straight(editor.value!.through(g.k, p)));
      render();
    }
    want = { g, k: g.k, p, free: g.free };
    void pump();
  }

  // The router asked one question at a time, the latest move's: a drag outruns it, and an
  // answer for where the finger was a moment ago is drawn only until the next arrives.
  let want: { g: Gesture; k: number; p: LatLon; free: boolean } | null = null;
  let asking: Promise<void> | null = null;
  let answered = false;
  let unreached = false;
  async function routeThrough(pts: LatLon[], isFree: boolean): Promise<Stretch[]> {
    if (isFree) return straight(pts);
    try {
      return await routeOnMapTrails(d.origin, pts);
    } catch {
      unreached = true;
      return straight(pts);
    }
  }
  function pump(): Promise<void> {
    if (asking || !want) return asking ?? Promise.resolve();
    const w = want;
    want = null;
    busy.value++;
    asking = (async () => {
      try {
        const routed = await routeThrough(editor.value!.through(w.k, w.p), w.free);
        if (gesture === w.g && editor.value) {
          editor.value.move(w.k, routed);
          answered = true;
          render();
        }
      } finally {
        busy.value--;
        asking = null;
      }
      await pump();
    })();
    return asking;
  }

  async function onUp(ev: PointerEvent) {
    const g = gesture;
    if (!g) return;
    unlisten?.();
    unlisten = null;
    d.map()?.dragPan.enable();
    const ed = editor.value!;
    unreached = false;
    if (g.kind === "draw") {
      const stroke = sketch;
      sketch = [];
      await applyStroke(stroke, g.free || ev.altKey);
    } else if (!g.moved) {
      // a tap: on the line it changes nothing; on an anchor it takes it out
      if (g.made) ed.cancel();
      else await removeAnchor(g.k, g.free);
    } else {
      want = { g, k: g.k, p: g.p!, free: g.free || ev.altKey };
      await pump();
      ed.commit();
    }
    gesture = null;
    answered = false;
    note.value = unreached ? "Couldn’t reach the map’s trails, so that stretch is drawn straight." : hint();
    hover(null);
    render();
  }

  async function removeAnchor(k: number, isFree: boolean) {
    const ed = editor.value!;
    const around = ed.around(k);
    if (!around) return ed.cancel(); // an end stays
    busy.value++;
    try {
      const [leg] = await routeThrough(around, isFree);
      ed.remove(k, leg!);
      ed.commit();
    } finally {
      busy.value--;
    }
  }

  /**
   * A line drawn by hand, matched onto the trails and put into the route: between the two
   * places it starts and ends on the line, or on from the end it starts at, or before the
   * start it ends at.
   */
  async function applyStroke(stroke: LatLon[], isFree: boolean) {
    const m = d.map();
    const ed = editor.value;
    if (!m || !ed || stroke.length < 2 || (cumulativeM(stroke).at(-1) ?? 0) < MIN_STROKE_M) return;
    const reach = d.reachPx() * 2;
    const line = ed.line();
    const cum = cumulativeM(line);
    const total = cum.at(-1)!;
    const onLine = (p: LatLon): number | null => {
      const s = nearestAlongM(line, p, cum);
      const on = pointAlong(line, s, cum)!;
      const a = m.project([on.lon, on.lat]);
      const b = m.project([p.lon, p.lat]);
      return Math.hypot(a.x - b.x, a.y - b.y) <= reach ? s : null;
    };
    let a = onLine(stroke[0]!);
    let b = onLine(stroke.at(-1)!);
    let pts = stroke;
    // drawn against the route's direction: the same stretch, the other way round
    if (a != null && b != null && b < a) {
      [a, b] = [b, a];
      pts = [...stroke].reverse();
    }
    const nearStart = (s: number | null) => s != null && s < total * 0.02 + 50;
    const nearEnd = (s: number | null) => s != null && s > total * 0.98 - 50;
    let how: "between" | "after" | "before";
    if (a != null && b != null && b - a > 20 && !(nearEnd(a) && nearEnd(b))) how = "between";
    else if (nearEnd(a) && b == null) how = "after";
    else if (nearStart(b) && a == null) how = "before";
    else if (a == null && b == null) {
      note.value = "Start or finish the line on the route to put it in.";
      return;
    } else how = a != null ? "after" : "before";

    busy.value++;
    note.value = "Matching the line to the trails…";
    let stretches: Stretch[];
    try {
      if (isFree) throw new Error("straight");
      // where the map has no trail the line stays as drawn (the matcher keeps it), dashed
      stretches = (await snapToMapTrails(d.origin, pts, "sketch")).stretches;
    } catch (err) {
      if (!(err instanceof Error && err.message === "straight")) unreached = true;
      stretches = [{ points: pts, onTrail: false }];
    } finally {
      busy.value--;
    }
    ed.begin();
    if (how === "between") {
      const ka = ed.insertAt(a!);
      const kb = ed.insertAt(b!);
      ed.replace(ka, kb, stretches);
    } else if (how === "after") {
      // from the end, or from where it left the line: what lay past there is redrawn
      if (a != null && !nearEnd(a)) ed.truncate(ed.insertAt(a), "after");
      ed.extend(stretches, "end");
    } else {
      if (b != null && !nearStart(b)) ed.truncate(ed.insertAt(b), "before");
      ed.extend(stretches, "start");
    }
    ed.commit();
  }

  /** a gesture left mid-way (Cancel, Escape, the map going): nothing it did stays */
  function endGesture() {
    unlisten?.();
    unlisten = null;
    if (gesture?.kind === "drag") editor.value?.cancel();
    gesture = null;
    want = null;
    sketch = [];
    d.map()?.dragPan.enable();
  }

  return {
    editing,
    tool,
    free,
    busy: computed(() => busy.value > 0),
    saving,
    note,
    canUndo,
    canRedo,
    edited,
    addLayers,
    render,
    start,
    cancel: stop,
    done,
    undo,
    redo,
    setTool,
    hover,
    onDown,
    dispose: endGesture,
  };
}
