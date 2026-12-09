// Everything the trip map loads from elsewhere, behind one door: MapLibre, its worker, the
// contour plugin, and OpenFreeMap's styles. RouteMap reaches all of it through loadMapKit,
// which is what the tests stand in for (tests/helpers/fakeMapKit.ts): MapLibre draws with WebGL,
// which a test's DOM doesn't have.
//
// Nothing here is imported up front. MapLibre is ~250 KB brotli and its worker ~125 KB, and
// nobody making a packing list should pay for a map they didn't open, so all of it arrives on
// the first map's mount and is shared by every map after (bundle-budget.mjs names the chunk).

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

/** The kit, loaded once a page. A failed load is forgotten, so the next map tries again. */
export function loadMapKit(origins: MapOrigins): Promise<MapKit> {
  kit ??= build(origins).catch((e: unknown) => {
    kit = null;
    throw e;
  });
  return kit;
}

async function build(origins: MapOrigins): Promise<MapKit> {
  const [gl, contour, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-contour"),
    // The worker as a file of our own, from our own origin (script-src stays 'self'). MapLibre
    // finds it beside its own module by default, which a bundler renames and moves.
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"),
    import("maplibre-gl/dist/maplibre-gl.css"),
  ]);
  gl.setWorkerUrl(worker.default);

  const demTiles = demTilesUrl(origins.elevation);
  // One source of contours for the page: the plugin registers a protocol with MapLibre, which
  // is global. It traces the lines from the elevation in a worker of its own (a blob, which
  // worker-src allows), from the same tiles the shading uses.
  const dem = new contour.default.DemSource({ url: demTiles, encoding: "terrarium", maxzoom: DEM_MAXZOOM, worker: true });
  dem.setupMaplibre(gl);

  const styles = new Map<MapScheme, Promise<StyleSpecification | null>>();
  const fetchStyle = async (scheme: MapScheme) => {
    try {
      const res = await fetch(baseStyleUrl(origins.style, scheme), { credentials: "omit" });
      return res.ok ? ((await res.json()) as StyleSpecification) : null;
    } catch {
      return null;
    }
  };

  return {
    gl,
    demTiles,
    baseStyle(scheme) {
      const hit = styles.get(scheme);
      if (hit) return hit;
      // kept only once it came: a style that failed offline is asked for again next time
      const got = fetchStyle(scheme).then((s) => {
        if (!s) styles.delete(scheme);
        return s;
      });
      styles.set(scheme, got);
      return got;
    },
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
