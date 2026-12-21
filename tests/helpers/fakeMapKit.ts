// A stand-in for utils/mapKit, so the route map can be mounted where there is no WebGL.
//
// MapLibre draws on a canvas, and a test's DOM has none to draw on, so a suite mocks the
// kit with this:
//
//   vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
//
// What it keeps of MapLibre is what RouteMap leans on, and only that: a style that loads a
// beat after it's set (and fires `style.load`, again on every setStyle), its sources and
// layers in order with their paint, markers that are the element handed to them inside the
// canvas's container, a popup in the map's container, the camera with Web Mercator
// arithmetic for project/unproject/cameraForBounds, the gesture handlers' on and off, and a DOM
// click on the canvas's container firing a map click, as MapLibre's does (so a mark that
// doesn't stop its own click drops a pin under itself, as it would on the real map).
//
// The test reads the map back through mapIn(root), and steers the kit through `fake`.

import type { HeightUnit, MapScheme } from "~/utils/topoStyle";
import type { MapKit, MapOrigins } from "~/utils/mapKit";

type LngLat = { lng: number; lat: number };
type LngLatLike = [number, number] | LngLat;
type Listener = (e: Record<string, unknown>) => void;
type Layer = { id: string; type: string; source?: string; paint: Record<string, unknown>; [k: string]: unknown };
type Box = [[number, number], [number, number]];
type Padding = { top: number; right: number; bottom: number; left: number };
/** what a fit is asked for: the room round the box, how far in it may go, which way it faces */
type FitOptions = { padding?: Padding; maxZoom?: number; bearing?: number };
type Camera = { lng: number; lat: number; zoom: number; bearing: number; pitch: number };

/** How the kit behaves for the next mount, and what it was asked for. */
export const fake = {
  /** the kit itself not loading (MapLibre's chunk refused) */
  kitFails: false,
  /** `new Map` throwing, as it does with no WebGL */
  mapThrows: false,
  /** OpenFreeMap's style not coming (offline, or down) */
  styleFails: false,
  styleAsked: [] as MapScheme[],
  contoursAsked: [] as HeightUnit[],
  /** the scheme each load of the kit was asked to have ready (undefined: none named) */
  kitAsked: [] as (MapScheme | undefined)[],
  /** how many times the map was started ahead of its mount (warmMap) */
  warmed: 0,
  maps: [] as FakeMap[],
};

export function resetFake() {
  fake.kitFails = fake.mapThrows = fake.styleFails = false;
  fake.styleAsked = [];
  fake.contoursAsked = [];
  fake.kitAsked = [];
  fake.warmed = 0;
  fake.maps = [];
}

/** The map drawn inside `root`, if one is. */
export function mapIn(root: Element): FakeMap | undefined {
  return fake.maps.find((m) => !m.removed && root.contains(m.getContainer()));
}

const toLngLat = (p: LngLatLike): LngLat => (Array.isArray(p) ? { lng: p[0], lat: p[1] } : { lng: p.lng, lat: p.lat });

// Web Mercator, as a fraction of the world: 0..1 across and down
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
};
const lngOf = (x: number) => x * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
/** MapLibre's world is 512 px across at zoom 0 */
const TILE = 512;

class Handler {
  constructor(private on: boolean) {}
  enable() {
    this.on = true;
  }
  disable() {
    this.on = false;
  }
  isEnabled() {
    return this.on;
  }
}

class Evented {
  private listeners = new Map<string, Set<Listener>>();
  on(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
    return this;
  }
  off(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
    return this;
  }
  once(type: string, fn: Listener) {
    const one: Listener = (e) => {
      this.off(type, one);
      fn(e);
    };
    return this.on(type, one);
  }
  fire(type: string, data: Record<string, unknown> = {}) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ ...data, type, target: this });
    return this;
  }
}

export class FakeGeoJSONSource {
  constructor(
    public spec: Record<string, unknown>,
    public data: unknown = spec.data,
  ) {}
  setData(data: unknown) {
    this.data = data;
    return this;
  }
}

export class FakeMap extends Evented {
  readonly options: Record<string, unknown>;
  private container: HTMLElement;
  private canvasContainer: HTMLElement;
  private canvas: HTMLCanvasElement;
  removed = false;
  /** every style handed to the map, first to last */
  styles: Record<string, unknown>[] = [];
  private sources = new Map<string, unknown>();
  private layers: Layer[] = [];
  private center: LngLat = { lng: 0, lat: 0 };
  private zoom = 0;
  /** which way is up, in degrees clockwise from north; project and unproject draw north-up */
  private bearing = 0;
  /** how far it leans back, in degrees from straight down, and the furthest it may */
  private pitch = 0;
  private maxPitch: number;
  /** the ground's raising, as setTerrain was last handed it */
  terrain: Record<string, unknown> | null = null;
  private minZoom: number;
  private maxZoom: number;
  dragPan: Handler;
  cooperativeGestures: Handler;
  touchZoomRotate = new Handler(true);
  scrollZoom = new Handler(true);
  keyboard = new Handler(true);

  constructor(options: Record<string, unknown>) {
    super();
    if (fake.mapThrows) throw new Error("Failed to initialize WebGL");
    this.options = options;
    this.container = options.container as HTMLElement;
    this.container.classList.add("maplibregl-map");
    this.canvasContainer = document.createElement("div");
    this.canvasContainer.className = "maplibregl-canvas-container";
    this.canvas = document.createElement("canvas");
    this.canvas.className = "maplibregl-canvas";
    this.canvasContainer.append(this.canvas);
    this.container.append(this.canvasContainer);
    this.minZoom = (options.minZoom as number) ?? 0;
    this.maxZoom = (options.maxZoom as number) ?? 22;
    this.maxPitch = (options.maxPitch as number) ?? 60;
    this.dragPan = new Handler(options.dragPan !== false);
    this.cooperativeGestures = new Handler(!!options.cooperativeGestures);
    // MapLibre's click: whatever reaches its canvas container, markers' clicks included
    this.canvasContainer.addEventListener("click", (e) => {
      const box = this.container.getBoundingClientRect();
      const point = { x: e.clientX - box.left, y: e.clientY - box.top };
      this.fire("click", { point, lngLat: this.unproject([point.x, point.y]), originalEvent: e });
    });
    fake.maps.push(this);
    // where MapLibre's map is made: its options' camera, held inside its limits
    this.zoom = this.clampZoom(0);
    // MapLibre's own, its constructor's first listener: a camera nothing has moved yet takes the
    // style's as the style loads, a move carrying nobody's event data. A map left where it was
    // made, on the world, is one; a reader's move it is not.
    this.on("style.load", () => {
      if (!this.unmodified) return;
      const { center, zoom, bearing, pitch } = (this.styles.at(-1) ?? {}) as { center?: LngLatLike; zoom?: number; bearing?: number; pitch?: number };
      this.jumpTo({ center, zoom, bearing, pitch });
    });
    this.setStyle(options.style as Record<string, unknown>);
  }
  /** no move since it was made has changed the camera (MapLibre's renderedState.unmodified) */
  private unmodified = true;

  // ---- the style: loaded a beat after it's set, as MapLibre's is
  setStyle(style: Record<string, unknown>, _opts?: unknown) {
    this.styles.push(style);
    this.sources.clear();
    this.landed.clear();
    this.layers = [];
    queueMicrotask(() => {
      if (this.removed || this.styles.at(-1) !== style) return;
      for (const [id, spec] of Object.entries((style.sources as Record<string, Record<string, unknown>>) ?? {}))
        this.sources.set(id, spec.type === "geojson" ? new FakeGeoJSONSource(spec) : spec);
      this.layers = ((style.layers as Layer[]) ?? []).map((l) => ({ ...l, paint: { ...(l.paint ?? {}) } }));
      this.fire("style.load");
    });
    return this;
  }
  addSource(id: string, spec: Record<string, unknown>) {
    if (this.sources.has(id)) throw new Error(`There is already a source with ID "${id}".`);
    this.sources.set(id, spec.type === "geojson" ? new FakeGeoJSONSource(spec) : spec);
    return this;
  }
  getSource<T = unknown>(id: string): T | undefined {
    return this.sources.get(id) as T | undefined;
  }
  /** as MapLibre: a source goes once no layer draws from it */
  removeSource(id: string) {
    const user = this.layers.find((l) => l.source === id);
    if (user) throw new Error(`Source "${id}" cannot be removed while layer "${user.id}" is using it.`);
    this.sources.delete(id);
    return this;
  }
  addLayer(spec: Layer, beforeId?: string) {
    if (this.getLayer(spec.id)) throw new Error(`Layer "${spec.id}" already exists on this map.`);
    if (spec.source && typeof spec.source === "string" && !this.sources.has(spec.source))
      throw new Error(`Source "${spec.source}" not found.`);
    const layer = { ...spec, paint: { ...(spec.paint ?? {}) } };
    const at = beforeId ? this.layers.findIndex((l) => l.id === beforeId) : -1;
    if (at < 0) this.layers.push(layer);
    else this.layers.splice(at, 0, layer);
    return this;
  }
  getLayer(id: string): Layer | undefined {
    return this.layers.find((l) => l.id === id);
  }
  removeLayer(id: string) {
    this.layers = this.layers.filter((l) => l.id !== id);
    return this;
  }
  setPaintProperty(id: string, name: string, value: unknown) {
    this.getLayer(id)!.paint[name] = value;
    return this;
  }
  getPaintProperty(id: string, name: string) {
    return this.getLayer(id)?.paint[name];
  }
  setLayoutProperty(id: string, name: string, value: unknown) {
    const layer = this.getLayer(id)! as Layer & { layout?: Record<string, unknown> };
    layer.layout = { ...layer.layout, [name]: value };
    return this;
  }
  getLayoutProperty(id: string, name: string) {
    return (this.getLayer(id) as (Layer & { layout?: Record<string, unknown> }) | undefined)?.layout?.[name];
  }
  setTerrain(terrain: Record<string, unknown> | null) {
    this.terrain = terrain;
    return this;
  }
  /** A frame asked for is drawn at once, as a test's moves land at once; held (holdFrames), it
   *  waits for frame(), for what the map does between asking and drawing. */
  holdFrames = false;
  triggerRepaint() {
    if (!this.holdFrames) this.frame();
  }
  frame() {
    this.fire("render");
  }
  /** the sources whose tiles are all in, as MapLibre answers isSourceLoaded */
  private landed = new Set<string>();
  isSourceLoaded(id: string) {
    return this.landed.has(id);
  }
  /** A source's tiles arriving: one of them (`sourcedata`, the source not yet whole), or with
   *  `all`, the last of them. */
  tilesLand(sourceId: string, all = true) {
    if (all) this.landed.add(sourceId);
    this.fire("sourcedata", { sourceId });
  }
  /** the layers' ids, bottom to top */
  layerIds() {
    return this.layers.map((l) => l.id);
  }
  queryRenderedFeatures() {
    return [];
  }
  /** the style's images, by id: their sizes */
  images = new Map<string, { width: number; height: number }>();
  hasImage(id: string) {
    return this.images.has(id);
  }
  addImage(id: string, img: { width: number; height: number }) {
    this.images.set(id, { width: img.width, height: img.height });
    return this;
  }

  // ---- the camera
  private size() {
    return { w: this.container.clientWidth || 400, h: this.container.clientHeight || 320 };
  }
  private camera(): Camera {
    return { lng: this.center.lng, lat: this.center.lat, zoom: this.zoom, bearing: this.bearing, pitch: this.pitch };
  }
  /** A move from `was` to where the camera is now, as MapLibre tells one: a zoom's events only if
   *  it zoomed, a turn's only if it turned, a lean's only if it leant. One that changed the camera
   *  leaves it no longer where it was made (`unmodified`), unless it was only a limit closing in
   *  (`keep`, MapLibre's keepUnmodified). */
  private moved(was: Camera, eventData: object = {}, keep = false) {
    const now = this.camera();
    const [zoomed, turned, leant] = [now.zoom !== was.zoom, now.bearing !== was.bearing, now.pitch !== was.pitch];
    if (!keep && (zoomed || turned || leant || now.lng !== was.lng || now.lat !== was.lat)) this.unmodified = false;
    const data = eventData as Record<string, unknown>;
    this.fire("movestart", data);
    this.fire("move", data);
    if (zoomed) this.fire("zoom", data);
    if (turned) this.fire("rotate", data);
    this.fire("moveend", data);
    if (zoomed) this.fire("zoomend", data);
    if (leant) {
      this.fire("pitch", data);
      this.fire("pitchend", data);
    }
  }
  private clampZoom(z: number, max = this.maxZoom) {
    return Math.min(Math.min(max, this.maxZoom), Math.max(this.minZoom, z));
  }
  jumpTo(o: { center?: LngLatLike; zoom?: number; bearing?: number; pitch?: number }, eventData?: object) {
    const was = this.camera();
    if (o.center) this.center = toLngLat(o.center);
    if (o.zoom != null) this.zoom = this.clampZoom(o.zoom);
    if (o.bearing != null) this.bearing = o.bearing;
    if (o.pitch != null) this.pitch = Math.min(o.pitch, this.maxPitch);
    this.moved(was, eventData);
    return this;
  }
  getPitch() {
    return this.pitch;
  }
  /** A test's moves land at once, so the map is caught mid-move only where a test says it is:
   *  a reader's drag or pinch, or a flight, under way. */
  moving = false;
  isMoving() {
    return this.moving;
  }
  /** the furthest it may lean; a map leaning further is stood up to it, as MapLibre's is */
  setMaxPitch(max: number) {
    this.maxPitch = max;
    if (this.pitch <= max) return this;
    const was = this.camera();
    this.pitch = max;
    this.moved(was, {}, true);
    return this;
  }
  getBearing() {
    return this.bearing;
  }
  /** a turn, as a reader's drag makes one: no zoom, and no eventData of ours */
  setBearing(b: number, eventData?: object) {
    const was = this.camera();
    this.bearing = b;
    this.moved(was, eventData);
    return this;
  }
  /** where a fit would go, without going (the box's middle, as MapLibre puts it), and
   *  facing as MapLibre's does: the bearing asked for, else north */
  cameraForBounds([[w, s], [e, n]]: Box, o: FitOptions = {}) {
    const p = o.padding ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const { w: W, h: H } = this.size();
    const dx = mx(e) - mx(w);
    const dy = my(s) - my(n);
    const fit = Math.min((W - p.left - p.right) / (dx * TILE), (H - p.top - p.bottom) / (dy * TILE));
    if (!(fit > 0)) return undefined;
    const zoom = this.clampZoom(Math.log2(fit), o.maxZoom ?? this.maxZoom);
    // the box's middle stands in the middle of what the padding leaves, as MapLibre puts it
    const ws = TILE * 2 ** zoom;
    return {
      zoom,
      center: { lng: lngOf((mx(w) + mx(e)) / 2 - (p.left - p.right) / 2 / ws), lat: latOf((my(n) + my(s)) / 2 - (p.top - p.bottom) / 2 / ws) },
      bearing: o.bearing ?? 0,
    };
  }
  /** an eased move or a flight, landed at once: a test has no frames to ease through */
  easeTo(o: { center?: LngLatLike; zoom?: number; bearing?: number; pitch?: number }, eventData?: object) {
    return this.jumpTo(o, eventData);
  }
  flyTo(o: { center?: LngLatLike; zoom?: number; bearing?: number }, eventData?: object) {
    return this.jumpTo(o, eventData);
  }
  /** what the view shows, as MapLibre's LngLatBounds answers `contains` */
  getBounds() {
    const { w, h } = this.size();
    const nw = this.unproject([0, 0]);
    const se = this.unproject([w, h]);
    return {
      contains: (p: LngLatLike) => {
        const { lng, lat } = toLngLat(p);
        return lng >= nw.lng && lng <= se.lng && lat <= nw.lat && lat >= se.lat;
      },
    };
  }
  panBy([x, y]: [number, number], _o?: unknown, eventData?: object) {
    const was = this.camera();
    const c = this.project(this.center);
    this.center = this.unproject([c.x + x, c.y + y]);
    this.moved(was, eventData);
    return this;
  }
  zoomIn() {
    return this.jumpTo({ zoom: this.zoom + 1 });
  }
  zoomOut() {
    return this.jumpTo({ zoom: this.zoom - 1 });
  }
  resize(eventData?: object) {
    this.fire("resize", (eventData ?? {}) as Record<string, unknown>);
    return this;
  }
  /** how many times the map was painted at once, not left for its next frame */
  redraws = 0;
  redraw() {
    this.redraws++;
    return this;
  }
  getZoom() {
    return this.zoom;
  }
  getMinZoom() {
    return this.minZoom;
  }
  getMaxZoom() {
    return this.maxZoom;
  }
  getCenter() {
    return { ...this.center };
  }
  project(p: LngLatLike) {
    const { lng, lat } = toLngLat(p);
    const ws = TILE * 2 ** this.zoom;
    const { w, h } = this.size();
    return { x: (mx(lng) - mx(this.center.lng)) * ws + w / 2, y: (my(lat) - my(this.center.lat)) * ws + h / 2 };
  }
  unproject([x, y]: [number, number]): LngLat {
    const ws = TILE * 2 ** this.zoom;
    const { w, h } = this.size();
    return { lng: lngOf(mx(this.center.lng) + (x - w / 2) / ws), lat: latOf(my(this.center.lat) + (y - h / 2) / ws) };
  }

  // ---- the DOM
  getContainer() {
    return this.container;
  }
  getCanvasContainer() {
    return this.canvasContainer;
  }
  getCanvas() {
    return this.canvas;
  }
  remove() {
    this.removed = true;
    this.fire("remove");
    this.canvasContainer.remove();
    this.container.querySelectorAll(".maplibregl-popup").forEach((p) => p.remove());
    this.container.classList.remove("maplibregl-map");
  }
}

export class FakeMarker {
  private el: HTMLElement;
  private at: LngLat = { lng: 0, lat: 0 };
  constructor(public options: { element?: HTMLElement; anchor?: string; offset?: [number, number] } = {}) {
    this.el = options.element ?? document.createElement("div");
    this.el.classList.add("maplibregl-marker");
  }
  setLngLat(p: LngLatLike) {
    this.at = toLngLat(p);
    return this;
  }
  getLngLat() {
    return { ...this.at };
  }
  addTo(map: FakeMap) {
    map.getCanvasContainer().append(this.el);
    return this;
  }
  getElement() {
    return this.el;
  }
  remove() {
    this.el.remove();
    return this;
  }
}

export class FakePopup extends Evented {
  private el: HTMLElement;
  private content: HTMLElement;
  private map: FakeMap | null = null;
  private at: LngLat = { lng: 0, lat: 0 };
  constructor(public options: { className?: string; closeOnClick?: boolean } = {}) {
    super();
    this.el = document.createElement("div");
    this.el.className = ["maplibregl-popup", options.className].filter(Boolean).join(" ");
    this.content = document.createElement("div");
    this.content.className = "maplibregl-popup-content";
    this.el.append(this.content);
  }
  private onMapClick = () => this.remove();
  setLngLat(p: LngLatLike) {
    this.at = toLngLat(p);
    return this;
  }
  getLngLat() {
    return { ...this.at };
  }
  setDOMContent(node: Node) {
    this.content.replaceChildren(node);
    return this;
  }
  addTo(map: FakeMap) {
    this.map = map;
    map.getContainer().append(this.el);
    if (this.options.closeOnClick !== false) map.on("click", this.onMapClick);
    this.fire("open");
    return this;
  }
  getElement() {
    return this.el;
  }
  isOpen() {
    return this.map != null;
  }
  remove() {
    if (!this.map) return this;
    this.map.off("click", this.onMapClick);
    this.map = null;
    this.el.remove();
    this.fire("close");
    return this;
  }
}

/** OpenFreeMap's style, as little of it as topoStyle needs to find its places in. */
export function baseStyleFixture(scheme: MapScheme) {
  return {
    version: 8,
    name: scheme === "dark" ? "Dark" : "Liberty",
    glyphs: "https://tiles.example/fonts/{fontstack}/{range}.pbf",
    sources: { openmaptiles: { type: "vector", url: "https://tiles.example/planet" } },
    layers: [
      { id: "background", type: "background", paint: { "background-color": scheme === "dark" ? "#000" : "#fff" } },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: {} },
      { id: "road_path", type: "line", source: "openmaptiles", "source-layer": "transportation", paint: {} },
      { id: "road_label", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name", layout: {}, paint: {} },
      { id: "poi_peak", type: "symbol", source: "openmaptiles", "source-layer": "mountain_peak", layout: {}, paint: {} },
      { id: "place_town", type: "symbol", source: "openmaptiles", "source-layer": "place", layout: {}, paint: {} },
    ],
  };
}

const kit = {
  gl: { Map: FakeMap, Marker: FakeMarker, Popup: FakePopup } as unknown as MapKit["gl"],
  demTiles: "https://dem.example/{z}/{x}/{y}.webp",
  async baseStyle(scheme: MapScheme) {
    fake.styleAsked.push(scheme);
    return fake.styleFails ? null : (structuredClone(baseStyleFixture(scheme)) as never);
  },
  contourTiles(unit: HeightUnit) {
    fake.contoursAsked.push(unit);
    return `dem-contour://{z}/{x}/{y}?unit=${unit}`;
  },
} satisfies MapKit;

export function loadMapKit(_origins: MapOrigins, scheme?: MapScheme): Promise<MapKit> {
  fake.kitAsked.push(scheme);
  return fake.kitFails ? Promise.reject(new Error("the map's chunk didn't load")) : Promise.resolve(kit);
}

export function warmMap(_origins: MapOrigins): void {
  fake.warmed++;
}
