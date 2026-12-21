// The trip map's ground: a topographic map drawn on the phone from vector data, in the
// device's own light or dark mode.
//
// Three free, keyless sources, none of which asks for an account or forbids commercial use:
//   - OpenFreeMap: OpenStreetMap as vector tiles, with its Liberty (light) and Dark styles;
//   - Mapterhorn: elevation tiles, shaded here into the terrain's relief;
//   - the same elevation, traced into contour lines in the browser (maplibre-contour).
// The styles are OpenFreeMap's, fetched as they are, recoloured to one measured palette a scheme
// (PALETTE), and given what a walking map needs that a street map leaves out: relief, contours,
// every footpath, and the peaks with their heights.
//
// PLACED BY WHAT A LAYER DRAWS, NEVER BY ITS ID. The two styles share almost no layer ids
// (Liberty has 111 layers, Dark 47, and Dark draws its water before its land), and the first
// version of this spliced at Liberty's ids: on the dark map every lookup came back -1, and
// `splice(-1, …)` put the relief, the contours and the trails just under the top layer, over
// the roads and the labels (2026-12-07). So each addition is anchored on the kind of layer it
// belongs beside (anchors, below), which both styles have, and which a restyle upstream keeps.

import type {
  ExpressionSpecification,
  LayerSpecification,
  SourceSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { DEM_MAXZOOM } from "~~/shared/demTiles";

export type MapScheme = "light" | "dark";
/** what the contours and the peaks are measured in: the trip's own system */
export type HeightUnit = "m" | "ft";

/** The ground's own tiles: the source both of OpenFreeMap's styles draw everything from. */
export const GROUND_SOURCE = "openmaptiles";

/** OpenFreeMap's style for a scheme. */
export const baseStyleUrl = (origin: string, scheme: MapScheme) =>
  `${origin}/styles/${scheme === "dark" ? "dark" : "liberty"}`;

/**
 * The contour interval at each zoom, minor and major, in the trip's own unit (MapLibre's zoom,
 * which is one less than the old raster map's at the same scale). Metres as on an Alpine sheet;
 * feet as on a US one, the 40-foot interval with every fifth line an index line at day zoom.
 */
export function contourThresholds(unit: HeightUnit): Record<number, [number, number]> {
  return unit === "ft"
    ? { 10: [400, 2000], 11: [200, 1000], 12: [80, 400], 13: [40, 200], 14: [20, 100] }
    : { 10: [100, 500], 11: [50, 250], 12: [20, 100], 13: [20, 100], 14: [10, 50] };
}

/** Feet in a metre, for the contour plugin's multiplier: the elevation comes in metres. */
export const FEET_PER_METRE = 1 / 0.3048;

/** The land classes OpenMapTiles sorts its landcover into, each coloured here. */
const LAND_CLASSES = ["wood", "grass", "wetland", "farmland", "sand", "rock", "ice"] as const;
type LandClass = (typeof LAND_CLASSES)[number];

interface Palette {
  /** land nobody has mapped: in the Alps, mostly high pasture and bare ground */
  ground: string;
  land: Record<LandClass, string>;
  /** a town's ground, and its shops and works */
  town: string;
  builtUp: string;
  building: string;
  buildingEdge: string;
  water: string;
  waterway: string;
  waterText: string;
  roads: {
    motorway: string;
    motorwayCasing: string;
    major: string;
    majorCasing: string;
    minor: string;
    minorCasing: string;
    /** a road drawn as one line, below the zoom it gets an outline */
    distant: string;
    rail: string;
  };
  text: string;
  roadText: string;
  halo: string;
  boundary: string;
  /** the shading, its exaggeration from a whole trip's zoom (8) to a day's (12): a range's
   *  worth of relief in one screen reads heavier than a valley's, so it eases in */
  relief: { shadow: string; highlight: string; exaggeration: [far: number, near: number] };
  contour: string;
  contourMinorOpacity: number;
  contourMajorOpacity: number;
  trail: string;
  peak: string;
  /** over the horizon of a map leant back (tilt): the sky, the haze at its foot, and the far ground's */
  sky: { top: string; horizon: string; haze: string };
}

/**
 * THE MAP'S COLOURS, by day and by night, taken from a phone's own map of the same ground
 * (Ryan, 2026-12-07: "try to style the maps and their colours onto our map ... comprehensive
 * pass"). Measured at iPhone density over the Mont Blanc massif at three scales and over three
 * of its villages close in: each land class's colour is the median of that map's pixels over
 * the ground this one maps as that class, and the rest (water, towns, buildings, roads) read off
 * the villages. By day a soft green for woods and meadows, cream for rock and scree, near-white
 * ice; by night a deep teal, an olive grey, a steel blue, and towns in slate. Nothing it draws
 * is far from mid-grey at night, which is what lets the relief read over it.
 *
 * Then brightened where ours read duller than that map's on screen (Ryan, 2026-12-08: "do you
 * think any of our colours look duller"), measured as the same medians off both maps at its two
 * wider scales: the fills had matched, but our relief and contours sit over them and took back a
 * third of their chroma by night and a step of lightness by day. So the greens carry more
 * chroma than measured, the night's bare ground leans to its meadows' teal where it had gone
 * grey (its rock stays the olive grey that map draws rock in), and the day's relief is lighter.
 *
 * The additions a walking map needs (relief, contours, trails, peaks) are ours, in colours
 * that sit on that ground: that map draws no contours and few paths.
 */
const PALETTE: Record<MapScheme, Palette> = {
  light: {
    ground: "#e8eec8",
    land: {
      wood: "#c5e8aa",
      grass: "#d0ecb6",
      wetland: "#cfe9c0",
      farmland: "#e3eecb",
      sand: "#f6efd6",
      rock: "#f5f1df",
      ice: "#f6f7f8",
    },
    town: "#f4f0e8",
    builtUp: "#f9efdb",
    building: "#e8e7df",
    buildingEdge: "#d9d8cf",
    water: "#8dd6f4",
    waterway: "#7ccbf0",
    waterText: "#2f80c0",
    roads: {
      motorway: "#b8bfcc",
      motorwayCasing: "#ffffff",
      major: "#ffffff",
      majorCasing: "#d3cec4",
      minor: "#ffffff",
      minorCasing: "#dedad2",
      distant: "#b8bfcc",
      rail: "#bdbdbd",
    },
    text: "#1f1f1f",
    roadText: "#5e5e5e",
    halo: "#ffffff",
    boundary: "#9a9a9a",
    relief: { shadow: "#6e6650", highlight: "#ffffff", exaggeration: [0.1, 0.2] },
    contour: "#b9a17f",
    contourMinorOpacity: 0.18,
    contourMajorOpacity: 0.32,
    trail: "#5b3d22",
    peak: "#6f5d50",
    sky: { top: "#a9d3f2", horizon: "#e9f2f4", haze: "#eef2e2" },
  },
  dark: {
    ground: "#3c6458",
    land: {
      wood: "#02615e",
      grass: "#0c625d",
      wetland: "#185f5e",
      farmland: "#365f58",
      sand: "#666858",
      rock: "#5b6658",
      ice: "#4e749f",
    },
    town: "#344c64",
    builtUp: "#3f4b69",
    building: "#4c6484",
    buildingEdge: "#5b7394",
    water: "#1c3478",
    waterway: "#2a46a0",
    waterText: "#9cb6ee",
    roads: {
      motorway: "#c5cad5",
      motorwayCasing: "#262b34",
      major: "#2a3039",
      majorCasing: "#46526a",
      minor: "#2c323b",
      minorCasing: "#4f5b70",
      distant: "#7d8797",
      rail: "#8d96a6",
    },
    text: "#ededed",
    roadText: "#cdd2da",
    halo: "#000000a6",
    boundary: "#9aa3ad",
    relief: { shadow: "#0f1a17", highlight: "#ffffff2e", exaggeration: [0.18, 0.3] },
    contour: "#dde5d2",
    contourMinorOpacity: 0.1,
    contourMajorOpacity: 0.2,
    trail: "#efe2c8",
    peak: "#e6dbd2",
    sky: { top: "#0b1626", horizon: "#2a4560", haze: "#35554f" },
  },
};

/** The font every OpenFreeMap style serves. */
const FONT = ["Noto Sans Regular"];

export interface TopoOptions {
  scheme: MapScheme;
  heights: HeightUnit;
  /** the elevation tiles (demTilesUrl) */
  demTiles: string;
  /** the contour tiles, as the contour plugin's protocol names them */
  contourTiles: string;
}

/** The layer kinds the additions are anchored on, as their source-layers name them. */
const LAND = new Set(["landcover", "landuse", "park"]);
const sourceLayer = (l: LayerSpecification) => ("source-layer" in l ? l["source-layer"] : undefined);
const isRoadLine = (l: LayerSpecification) => sourceLayer(l) === "transportation" && l.type !== "symbol";

type Paint = Record<string, unknown>;
const paintOf = (l: LayerSpecification) => ("paint" in l ? ((l.paint ?? {}) as Paint) : {});
/** whether a layer's filter names any of these classes */
const names = (l: LayerSpecification, ...classes: string[]) => {
  const f = JSON.stringify("filter" in l ? (l.filter ?? null) : null);
  return classes.some((c) => f.includes(`"${c}"`));
};
const repaint = (l: LayerSpecification, paint: Paint) => ({ ...l, paint: { ...paintOf(l), ...paint } }) as LayerSpecification;
const relayout = (l: LayerSpecification, layout: Paint) =>
  ({ ...l, layout: { ...("layout" in l ? l.layout : {}), ...layout } }) as LayerSpecification;
const hide = (l: LayerSpecification) => relayout(l, { visibility: "none" });
/** the colour a style draws its bare ground in */
const groundOf = (layers: readonly LayerSpecification[]) => {
  const bg = layers.find((l) => l.type === "background");
  return bg && paintOf(bg)["background-color"];
};
/**
 * A line ROUND AT ITS BENDS. Dark draws its road casings with mitred joins, and a mitre on a
 * hairpin is a spike out past the road, there at one zoom and gone at the next as the bend's
 * angle crosses the mitre's limit (Ryan, 2026-12-08: "i see little spikes at some zoom
 * levels"); the rest of both styles' lines took the same mitre by default. Round, as the route
 * is drawn over them.
 */
const roundJoin = (l: LayerSpecification) => relayout(l, { "line-join": "round" });

/**
 * A road line's colour: by its class, and its outline (both styles name a road's outline
 * layer `…casing`, the one thing here read off an id: a style that stopped would draw its
 * outlines in the road's own colour, wider, and nothing worse). A line the style draws in its
 * own ground colour is a gap cut in another (Dark's dashed railway), and stays the ground.
 */
function roadColour(l: LayerSpecification, r: Palette["roads"]): string {
  const casing = /casing/.test(l.id);
  if (names(l, "rail", "transit")) return r.rail;
  if (l.maxzoom !== undefined && l.maxzoom <= 11) return r.distant;
  if (names(l, "motorway")) return casing ? r.motorwayCasing : r.motorway;
  if (names(l, "trunk", "primary", "secondary", "tertiary")) return casing ? r.majorCasing : r.major;
  return casing ? r.minorCasing : r.minor;
}

/**
 * One of the style's own layers, in PALETTE's colours: matched by what it draws (its source
 * layer, its type, the classes its filter names), as the anchors are, never by its id. Its
 * landcover and its protected areas are hidden rather than recoloured: topo-land draws the land
 * (landOf), and neither map we're matching shades a nature reserve over the ground it covers.
 * A layer this doesn't know keeps the style's colours.
 */
function restyle(l: LayerSpecification, p: Palette, baseGround: unknown): LayerSpecification {
  const kind = sourceLayer(l);
  const own = paintOf(l);
  if (l.type === "background") return repaint(l, { "background-color": p.ground });
  if (l.type === "fill") {
    if (kind === "landcover" || kind === "park") return hide(l);
    if (kind === "landuse") {
      // a town's ground at every zoom, under its buildings, not only from afar
      const town = { ...l };
      delete town.maxzoom;
      if (names(l, "residential", "suburb", "quarter", "neighbourhood")) return repaint(town, { "fill-color": p.town, "fill-opacity": 1 });
      if (names(l, "commercial", "retail", "industrial")) return repaint(town, { "fill-color": p.builtUp, "fill-opacity": 1 });
      if (names(l, "park")) return repaint(l, { "fill-color": p.land.grass, "fill-opacity": 1 });
      return l;
    }
    if (kind === "water") return repaint(l, { "fill-color": p.water });
    if (kind === "building") {
      // past the zoom the style ends them at, where it would stand them up as blocks (below)
      const flat = { ...l };
      delete flat.maxzoom;
      return repaint(flat, { "fill-color": p.building, "fill-outline-color": p.buildingEdge });
    }
    if (kind === "aeroway") return repaint(l, { "fill-color": p.builtUp, "fill-opacity": 1 });
    if (own["fill-color"] === baseGround) return repaint(l, { "fill-color": p.ground });
    return l;
  }
  // BUILDINGS FLAT, LOOKED AT FROM ABOVE. Liberty stops its flat buildings at zoom 14 and stands
  // them up as blocks from there, whichever way the map is looked at. Looked straight down on,
  // a block is its roof, near the town's own colour, and a sliver of each wall leaning away from
  // the middle of the view: a street of grey shards (Ryan, 2026-12-09: "when I zoom all the way
  // in I see map locations like this"). So the style's blocks are hidden, the flat ones above
  // carry on past the zoom the style ends them at, and the blocks are a layer of ours (blocksOf)
  // that the map stands up only while it is leant back.
  if (l.type === "fill-extrusion" && kind === "building") return hide(l);
  if (l.type === "line") return restyleLine(roundJoin(l), p, baseGround);
  if (l.type === "symbol" && "text-color" in own) {
    if (kind === "water_name" || kind === "waterway") return repaint(l, { "text-color": p.waterText, "text-halo-color": p.halo });
    if (kind === "place") return repaint(l, { "text-color": p.text, "text-halo-color": p.halo });
    if (kind === "transportation_name") return repaint(l, { "text-color": p.roadText, "text-halo-color": p.halo });
  }
  return l;
}
/** a line of the style's own, in PALETTE's colours (restyle) */
function restyleLine(l: LayerSpecification, p: Palette, baseGround: unknown): LayerSpecification {
  const kind = sourceLayer(l);
  if (kind === "park") return hide(l);
  if (kind === "waterway") return repaint(l, { "line-color": p.waterway });
  if (paintOf(l)["line-color"] === baseGround) return repaint(l, { "line-color": p.ground });
  if (kind === "transportation") return repaint(l, { "line-color": roadColour(l, p.roads) });
  if (kind === "aeroway") return repaint(l, { "line-color": /casing/.test(l.id) ? p.roads.minorCasing : p.roads.minor });
  if (kind === "boundary") return repaint(l, { "line-color": p.boundary });
  return l;
}

/** The land, each class OpenMapTiles has in its PALETTE colour, at every zoom: drawn by us
 *  rather than by the styles' own landcover, which Dark draws its woods only from zoom 10 and
 *  as a grey pattern, and picks its glaciers by a subclass the tiles leave off below it, so at
 *  the zoom a whole trip is framed at there was no land to colour. Just over the ground, so
 *  the water, the towns and everything else draw over it. */
function landOf(p: Palette): LayerSpecification {
  return {
    id: "topo-land",
    type: "fill",
    source: GROUND_SOURCE,
    "source-layer": "landcover",
    filter: ["in", ["get", "class"], ["literal", [...LAND_CLASSES]]],
    paint: {
      "fill-color": ["match", ["get", "class"], ...LAND_CLASSES.flatMap((c) => [c, p.land[c]]), p.ground] as unknown as ExpressionSpecification,
      "fill-antialias": false,
    },
  };
}

/** The blocks' layer (blocksOf), and the elevation the ground is raised from (topoStyle). */
export const BLOCKS = "topo-block";
export const TERRAIN = "topo-terrain";

/**
 * THE BUILDINGS STOOD UP, for a map leant back: each at the height OpenMapTiles gives it, in
 * the flat ones' colour, the light shading its walls. Ours in both schemes (Dark has none of
 * its own), and hidden until the map tilts, when useMapTilt shows it and fades it in (its
 * syncRelief): a block is only worth its walls seen from the side.
 */
function blocksOf(p: Palette): LayerSpecification {
  return {
    id: BLOCKS,
    type: "fill-extrusion",
    source: GROUND_SOURCE,
    "source-layer": "building",
    minzoom: 14,
    // a building mapped in parts has an outline too, marked to stay down so it isn't stood up twice
    filter: ["!", ["has", "hide_3d"]],
    layout: { visibility: "none" },
    paint: {
      "fill-extrusion-color": p.building,
      "fill-extrusion-height": ["get", "render_height"],
      "fill-extrusion-base": ["get", "render_min_height"],
      "fill-extrusion-opacity": 0,
    },
  };
}

/**
 * Where each addition goes in `layers`, read off what is there:
 *  - LAND (topo-land) just over the background, under everything the style draws on the ground.
 *  - RELIEF (the shading and the contour lines) over the land's fills and under everything
 *    drawn on the land: after the last landcover, landuse or park layer that comes before the
 *    first road. Under the water too where a style draws its water later, as Liberty does.
 *  - TRAILS over every road, so a path crossing one stays a path: after the last road line.
 *  - CONTOUR LABELS under every label the style has, so a town's name wins a collision with a
 *    contour's: at the first symbol after the roads.
 *  - PEAKS under the place names, which say where a day ends: at the first `place` layer.
 * Each falls back to somewhere sane on a style missing the kind it reads (the top, mostly).
 */
export function anchors(layers: readonly LayerSpecification[]) {
  const firstRoad = layers.findIndex((l) => sourceLayer(l) === "transportation");
  const beforeRoads = firstRoad < 0 ? layers.length : firstRoad;
  const lastLand = layers.slice(0, beforeRoads).findLastIndex((l) => LAND.has(sourceLayer(l) ?? ""));
  // no land at all: just over the background, which is always first
  const relief = lastLand >= 0 ? lastLand + 1 : Math.min(1, layers.length);
  const lastRoad = layers.findLastIndex(isRoadLine);
  const firstSymbol = layers.findIndex((l) => l.type === "symbol");
  const trail = lastRoad >= 0 ? lastRoad + 1 : firstSymbol >= 0 ? firstSymbol : layers.length;
  const symbolAfter = layers.findIndex((l, i) => i >= trail && l.type === "symbol");
  const contourLabel = symbolAfter >= 0 ? symbolAfter : layers.length;
  const place = layers.findIndex((l) => sourceLayer(l) === "place");
  const peak = place >= 0 ? place : layers.length;
  const ground = layers.findIndex((l) => l.type === "background") + 1;
  return { ground, relief, trail, contourLabel, peak };
}

/**
 * The label the route is drawn under: the first one over everything the style draws on the
 * ground, its roads, bridges and buildings and our trails, so the route covers them and every
 * name covers it. Not merely the style's first label: Dark names its water before it draws a
 * building, and Liberty arrows its one-way streets under its bridges, and a route laid under
 * either went under every building and road above it (Ryan, 2026-12-08: "map draws under
 * buildings"). Undefined, the top, on a style with no label over its ground.
 */
export function routeUnder(layers: readonly LayerSpecification[]): string | undefined {
  const ground = layers.findLastIndex((l) => isRoadLine(l) || sourceLayer(l) === "building");
  return layers.find((l, i) => i > ground && l.type === "symbol")?.id;
}

/**
 * OpenFreeMap's style, made a walking map: relief, contours with their heights, every path and
 * track, and the peaks named with their heights, in the trip's unit and the device's scheme.
 * A new style; the one passed in is left as it was, so it can be cached and built again.
 */
export function topoStyle(base: StyleSpecification, o: TopoOptions): StyleSpecification {
  const ink = PALETTE[o.scheme];
  const baseGround = groundOf(base.layers);
  const layers = base.layers.map((l) => restyle(l, ink, baseGround));
  const hillshade: LayerSpecification = {
    id: "topo-hillshade",
    type: "hillshade",
    source: "topo-dem",
    paint: {
      "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 8, ink.relief.exaggeration[0], 12, ink.relief.exaggeration[1]],
      "hillshade-shadow-color": ink.relief.shadow,
      "hillshade-highlight-color": ink.relief.highlight,
      "hillshade-accent-color": ink.relief.shadow,
    },
  };
  const contour = (id: string, major: boolean): LayerSpecification => ({
    id,
    type: "line",
    source: "topo-contours",
    "source-layer": "contours",
    filter: major ? [">", ["get", "level"], 0] : ["==", ["get", "level"], 0],
    paint: {
      "line-color": ink.contour,
      "line-opacity": major ? ink.contourMajorOpacity : ink.contourMinorOpacity,
      "line-width": major ? 1.1 : 0.6,
    },
  });
  const heightText = (value: ExpressionSpecification): ExpressionSpecification => [
    "concat",
    ["number-format", value, {}],
    ` ${o.heights}`,
  ];
  const contourLabel: LayerSpecification = {
    id: "topo-contour-label",
    type: "symbol",
    source: "topo-contours",
    "source-layer": "contours",
    filter: [">", ["get", "level"], 0],
    layout: {
      "symbol-placement": "line",
      "text-field": heightText(["get", "ele"]),
      "text-font": FONT,
      "text-size": 10,
    },
    paint: { "text-color": ink.contour, "text-halo-color": ink.halo, "text-halo-width": 1.2 },
  };
  // OpenFreeMap draws footpaths faintly, and Dark nearly black on black: a walking map's
  // reason for being, so drawn again over the roads, dashed, as a topo sheet draws them
  const trail: LayerSpecification = {
    id: "topo-trail",
    type: "line",
    source: GROUND_SOURCE,
    "source-layer": "transportation",
    minzoom: 10,
    filter: ["in", ["get", "class"], ["literal", ["path", "track"]]],
    paint: {
      "line-color": ink.trail,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 14, 1.4],
      "line-dasharray": [3, 2],
      "line-opacity": 0.85,
    },
  };
  // A peak's name the way the style's towns say theirs: in Latin letters, over the name on
  // its signs where that is written in others ("Mt. Kuju" over 久住山)
  const peakName: ExpressionSpecification = [
    "case",
    ["all", ["has", "name:latin"], ["has", "name:nonlatin"]],
    ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]],
    ["coalesce", ["get", "name:latin"], ["get", "name"], ""],
  ];
  // OpenMapTiles carries a peak's height in both units
  const peak: LayerSpecification = {
    id: "topo-peak",
    type: "symbol",
    source: GROUND_SOURCE,
    "source-layer": "mountain_peak",
    minzoom: 9,
    filter: ["has", "ele"],
    layout: {
      "text-field": [
        "concat",
        "▲ ",
        peakName,
        "\n",
        heightText(["get", o.heights === "ft" ? "ele_ft" : "ele"]),
      ],
      "text-font": FONT,
      "text-size": 11,
      "text-anchor": "top",
      "text-max-width": 8,
    },
    paint: { "text-color": ink.peak, "text-halo-color": ink.halo, "text-halo-width": 1.4 },
  };

  // Spliced from the highest anchor down, so the ones below it still point where they did.
  const at = anchors(layers);
  // the blocks just over the last of the style's buildings, where there are any
  const lastBuilding = layers.findLastIndex((l) => sourceLayer(l) === "building");
  const inserts: [number, LayerSpecification[]][] = [
    [at.peak, [peak]],
    [at.contourLabel, [contourLabel]],
    ...(lastBuilding >= 0 ? [[lastBuilding + 1, [blocksOf(ink)]] as [number, LayerSpecification[]]] : []),
    [at.trail, [trail]],
    [at.relief, [hillshade, contour("topo-contour-minor", false), contour("topo-contour-major", true)]],
    [at.ground, [landOf(ink)]],
  ];
  // a stable sort keeps the order above for two at one index: the label under the peak
  inserts.sort((a, b) => b[0] - a[0]);
  for (const [index, add] of inserts) layers.splice(index, 0, ...add);

  const dem: SourceSpecification = { type: "raster-dem", tiles: [o.demTiles], encoding: "terrarium", tileSize: 512, maxzoom: DEM_MAXZOOM };
  return {
    ...base,
    sources: {
      ...base.sources,
      "topo-dem": dem,
      "topo-contours": { type: "vector", tiles: [o.contourTiles], maxzoom: 15 },
      // the same elevation again, for raising the ground of a map leant back (useMapTilt's
      // syncRelief): MapLibre wants the shading and the raised ground on a source each
      [TERRAIN]: dem,
    },
    // what shows past the horizon of a map leant back; looked at from above there is none
    sky: {
      "sky-color": ink.sky.top,
      "horizon-color": ink.sky.horizon,
      "fog-color": ink.sky.haze,
      "sky-horizon-blend": 0.6,
      "horizon-fog-blend": 0.6,
      "fog-ground-blend": 0.75,
      "atmosphere-blend": 0,
    },
    layers,
  };
}

/** The ground with nothing on it yet, by scheme: what the map's box wears before there is a map
 *  to fill it, so the map arrives on the colour it is about to be. */
export const groundColour = (scheme: MapScheme) => PALETTE[scheme].ground;

/** The veil's layer (veiled). */
export const VEIL = "topo-veil";

/** What each kind of layer is faded by. */
const OPACITY: Partial<Record<LayerSpecification["type"], readonly string[]>> = {
  symbol: ["text-opacity", "icon-opacity"],
  line: ["line-opacity"],
  fill: ["fill-opacity"],
  circle: ["circle-opacity"],
  raster: ["raster-opacity"],
  "fill-extrusion": ["fill-extrusion-opacity"],
};

/** A layer's opacity as the style had it (undefined: its default), to set back as the veil lifts. */
export type Held = [layer: string, property: string, value: number | undefined];

/**
 * THE GROUND HELD BACK UNTIL IT IS ALL THERE, so a map opens as its route on plain ground and the
 * land, the roads and the names then come in under and around it in one piece, not a square
 * of tiles at a time as each arrives.
 *
 * A VEIL in the ground's own colour, laid just under `under` (the label the route is drawn
 * under, routeUnder), which is where the route's layers go: over everything the style draws on
 * the ground, under the route. And every layer from `under` up, the names and Dark's borders,
 * held at no opacity, since they draw over the route and a veil there would cover it. The map
 * lifts both when the ground's tiles are in (RouteMap's liftVeil): the veil fades out, the held
 * layers back to what `held` says they were, over `fadeMs`.
 *
 * Only an opacity the style states as a number, or doesn't state, is held. One written as an
 * expression is left to show as its tiles come: setting an expression back on a layer that was
 * holding a number can make MapLibre lay the layer's tiles out again, and both styles' are
 * numbers. Null on a style with no ground to take the veil's colour from.
 */
export function veiled(style: StyleSpecification, under: string | undefined, fadeMs: number): { style: StyleSpecification; held: Held[] } | null {
  const colour = groundOf(style.layers);
  if (typeof colour !== "string") return null;
  const at = style.layers.findIndex((l) => l.id === under);
  const split = at < 0 ? style.layers.length : at;
  const transition = { duration: fadeMs, delay: 0 };
  const veil: LayerSpecification = { id: VEIL, type: "background", paint: { "background-color": colour, "background-opacity-transition": transition } };
  const held: Held[] = [];
  const over = style.layers.slice(split).map((l) => {
    const own = paintOf(l);
    const hold: Paint = {};
    for (const property of OPACITY[l.type] ?? []) {
      const value = own[property];
      if (value !== undefined && typeof value !== "number") continue;
      held.push([l.id, property, value]);
      hold[property] = 0;
      hold[`${property}-transition`] = transition;
    }
    return repaint(l, hold);
  });
  return { style: { ...style, layers: [...style.layers.slice(0, split), veil, ...over] }, held };
}

/**
 * The ground when the map's own style couldn't be had (offline, or the provider down): plain,
 * in the scheme's colour, so the route still draws on something. No sources, no glyphs: the
 * route's own layers need neither.
 */
export function bareStyle(colour: string): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: "background", type: "background", paint: { "background-color": colour } }] };
}
