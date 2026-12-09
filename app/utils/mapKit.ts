// Everything the trip map loads from elsewhere, behind one door: MapLibre, its worker, the
// contour plugin, and OpenFreeMap's styles. RouteMap reaches all of it through loadMapKit,
// which is what the tests stand in for (tests/helpers/fakeMapKit.ts): MapLibre draws with WebGL,
// which a test's DOM doesn't have.
//
// Nothing here is imported up front. MapLibre is ~250 KB brotli and its worker ~125 KB, and
// nobody making a packing list should pay for a map they didn't open, so all of it arrives on
// the first map's mount and is shared by every map after (bundle-budget.mjs names the chunk).
//
// ALL OF IT AT ONCE, though, once it is wanted. Each piece used to wait for the one before: the
// style was asked for when MapLibre had loaded, MapLibre asked for its worker's file when a map
// was made, and for the index of the ground's tiles after that, so a phone on a slow signal paid
// four round trips one after another before its first tile (2026-12-08). Now the style, the
// index and the worker's file are asked for as MapLibre is, and a press or a hover on Trip
// starts the lot before the map's own code has mounted (warmMap).

import type { StyleSpecification } from "maplibre-gl";
import { DEM_MAXZOOM, demTilesUrl } from "~~/shared/demTiles";
import { baseStyleUrl, contourThresholds, FEET_PER_METRE, type HeightUnit, type MapScheme } from "./topoStyle";

export interface MapKit {
  gl: typeof import("maplibre-gl");
  /** OpenFreeMap's style for a scheme, or null when it couldn't be had (offline, or down) */
  baseStyle(scheme: MapScheme): Promise<StyleSpecification | null>;
  /** the elevation tiles, for the shading */
  demTiles: string;
  /** the contour tiles in a unit, as the plugin's protocol names them */
  contourTiles(unit: HeightUnit): string;
}

/** The two hosts the map talks to: config/security.ts, by way of runtimeConfig. */
export interface MapOrigins {
  style: string;
  elevation: string;
}

let kit: Promise<MapKit> | null = null;

/**
 * The kit, loaded once a page. A failed load is forgotten, so the next map tries again.
 * `scheme` is the ground the map will open on: its style is asked for now, beside MapLibre,
 * so it is there (or nearly) when the kit is.
 */
export function loadMapKit(origins: MapOrigins, scheme?: MapScheme): Promise<MapKit> {
  if (scheme) void baseStyle(origins.style, scheme);
  kit ??= build(origins).catch((e: unknown) => {
    kit = null;
    throw e;
  });
  return kit;
}

/**
 * The map's code and its ground, started before there is a map to draw them: Trip pressed or
 * hovered on a list with a route (useMapWarm). Whatever fails here fails again, and is answered
 * for, when the map itself asks.
 */
export function warmMap(origins: MapOrigins): void {
  const dark = typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  loadMapKit(origins, dark ? "dark" : "light").catch(() => {});
}

/** a request made only so the browser has its answer when MapLibre asks for the same thing */
const ahead = (url: string) => void fetch(url, { credentials: "omit" }).catch(() => {});

const styles = new Map<string, Promise<StyleSpecification | null>>();
/**
 * OpenFreeMap's style for a scheme, asked for once a page, or null when it couldn't be had.
 * Kept only once it came: a style that failed offline is asked for again next time.
 *
 * And with it THE INDEX OF ITS TILES. A style names its vector tiles by a second file (their
 * TileJSON), which MapLibre asks for once the style is on a map and waits on before its first
 * tile. Asked for here as soon as the style says where it is, that request is answered from the
 * browser's cache. The style is left as it came: MapLibre still reads the index itself, so a
 * tab open across one of OpenFreeMap's weekly rebuilds follows it to the new tiles.
 */
function baseStyle(origin: string, scheme: MapScheme): Promise<StyleSpecification | null> {
  const url = baseStyleUrl(origin, scheme);
  const hit = styles.get(url);
  if (hit) return hit;
  const got = fetchStyle(url).then((style) => {
    if (!style) styles.delete(url);
    for (const source of Object.values(style?.sources ?? {})) if ("url" in source && source.url) ahead(source.url);
    return style;
  });
  styles.set(url, got);
  return got;
}
async function fetchStyle(url: string): Promise<StyleSpecification | null> {
  try {
    const res = await fetch(url, { credentials: "omit" });
    return res.ok ? ((await res.json()) as StyleSpecification) : null;
  } catch {
    return null;
  }
}

async function build(origins: MapOrigins): Promise<MapKit> {
  const [gl, contour, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-contour"),
    // The worker as a file of our own, from our own origin (script-src stays 'self'). MapLibre
    // finds it beside its own module by default, which a bundler renames and moves. MapLibre
    // only asks for the file when a map is made, after its own 250 KB have arrived, so on a
    // device's first map the two came one after the other: asked for here as well, they come
    // side by side, and the worker starts from the browser's copy.
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url").then((m) => {
      ahead(m.default);
      return m;
    }),
    import("maplibre-gl/dist/maplibre-gl.css"),
  ]);
  gl.setWorkerUrl(worker.default);

  const demTiles = demTilesUrl(origins.elevation);
  // One source of contours for the page: the plugin registers a protocol with MapLibre, which
  // is global. It traces the lines from the elevation in a worker of its own (a blob, which
  // worker-src allows), from the same tiles the shading uses.
  const dem = new contour.default.DemSource({ url: demTiles, encoding: "terrarium", maxzoom: DEM_MAXZOOM, worker: true });
  dem.setupMaplibre(gl);

  return {
    gl,
    demTiles,
    baseStyle: (scheme) => baseStyle(origins.style, scheme),
    contourTiles: (unit) =>
      dem.contourProtocolUrl({
        thresholds: contourThresholds(unit),
        // the elevation is in metres; a trip in miles reads its heights in feet
        multiplier: unit === "ft" ? FEET_PER_METRE : 1,
        elevationKey: "ele",
        levelKey: "level",
        contourLayer: "contours",
      }),
  };
}
