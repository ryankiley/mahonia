// The trip map's ground: OpenFreeMap's two styles given relief, contours, trails and peaks.
//
// The fixtures are the two real styles' layers in their real order, cut down to the kinds the
// additions are placed by (fetched 2026-12-07). The dark one is why this file exists: it shares
// almost no layer ids with the light one, draws its water before its land and its first label
// before its roads, and a splice at Liberty's ids put the relief over the dark map's roads.
import { describe, expect, it } from "vitest";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { anchors, bareStyle, contourThresholds, routeUnder, topoStyle } from "~/utils/topoStyle";

type L = [id: string, type: LayerSpecification["type"], sourceLayer?: string];
const style = (layers: L[]): StyleSpecification => ({
  version: 8,
  sources: { openmaptiles: { type: "vector", url: "https://tiles.example/planet" } },
  layers: layers.map(([id, type, sl]) =>
    (type === "background"
      ? { id, type, paint: { "background-color": "#0c0c0c" } }
      : { id, type, source: "openmaptiles", ...(sl ? { "source-layer": sl } : {}) }) as LayerSpecification,
  ),
});

// Liberty: land, then water, then sand after it, roads, bridges, buildings, labels
const LIBERTY = style([
  ["background", "background"],
  ["park", "fill", "park"],
  ["landuse_residential", "fill", "landuse"],
  ["landcover_wood", "fill", "landcover"],
  ["waterway_river", "line", "waterway"],
  ["water", "fill", "water"],
  ["landcover_sand", "fill", "landcover"],
  ["aeroway_fill", "fill", "aeroway"],
  ["tunnel_path_pedestrian", "line", "transportation"],
  ["road_path_pedestrian", "line", "transportation"],
  ["road_one_way_arrow", "symbol", "transportation"],
  ["bridge_path_pedestrian", "line", "transportation"],
  ["building", "fill", "building"],
  ["waterway_line_label", "symbol", "waterway"],
  ["highway-name-path", "symbol", "transportation_name"],
  ["label_village", "symbol", "place"],
  ["label_city", "symbol", "place"],
]);

// Dark: water first, a label before the roads, rail after them
const DARK = style([
  ["background", "background"],
  ["water", "fill", "water"],
  ["landcover_glacier", "fill", "landcover"],
  ["landuse_park", "fill", "landuse"],
  ["waterway", "line", "waterway"],
  ["water_name", "symbol", "water_name"],
  ["building", "fill", "building"],
  ["highway_path", "line", "transportation"],
  ["road_oneway", "symbol", "transportation"],
  ["railway", "line", "transportation"],
  ["highway_name_other", "symbol", "transportation_name"],
  ["boundary_state", "line", "boundary"],
  ["place_village", "symbol", "place"],
]);

const OPTS = { demTiles: "https://dem.example/{z}/{x}/{y}.webp", contourTiles: "dem-contour://{z}/{x}/{y}" };
const ids = (s: StyleSpecification) => s.layers.map((l) => l.id);
const layer = (s: StyleSpecification, id: string) => s.layers.find((l) => l.id === id)! as LayerSpecification & {
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
};
/** The id just below `id` and the one just above it. */
const around = (s: StyleSpecification, id: string) => {
  const i = ids(s).indexOf(id);
  return [ids(s)[i - 1], ids(s)[i + 1]];
};

describe.each([
  ["light", LIBERTY, "landcover_sand", "aeroway_fill", "bridge_path_pedestrian", "building", "waterway_line_label", "label_village"],
  ["dark", DARK, "landuse_park", "waterway", "railway", "topo-contour-label", "highway_name_other", "place_village"],
] as const)("the %s map's additions", (scheme, base, underRelief, afterRelief, lastRoad, afterTrail, labelBefore, placeFirst) => {
  const out = topoStyle(base, { scheme, heights: "m", ...OPTS });

  it("shades the relief over the land and under what's drawn on it", () => {
    expect(around(out, "topo-hillshade")[0]).toBe(underRelief);
    expect(ids(out).slice(ids(out).indexOf("topo-hillshade"), ids(out).indexOf("topo-hillshade") + 4)).toEqual([
      "topo-hillshade",
      "topo-contour-minor",
      "topo-contour-major",
      afterRelief,
    ]);
  });

  it("draws the trails over every road", () => {
    expect(around(out, "topo-trail")).toEqual([lastRoad, afterTrail]);
  });

  it("puts the contours' heights under the map's own labels", () => {
    expect(around(out, "topo-contour-label")[1]).toBe(labelBefore);
  });

  it("names the peaks under the place names", () => {
    expect(around(out, "topo-peak")[1]).toBe(placeFirst);
  });

  // Ryan, 2026-12-08: "map draws under buildings". Both styles put a label below their ground
  // (Liberty's one-way arrows, Dark's water names), and a route under the first label went
  // under every building and road above it.
  it("lays the route over every road, trail and building, under the labels", () => {
    const under = ids(out).indexOf(routeUnder(out.layers)!);
    expect(out.layers[under]!.type).toBe("symbol");
    for (const id of ["building", lastRoad, "topo-trail"]) expect(ids(out).indexOf(id)).toBeLessThan(under);
    expect(ids(out).slice(under).filter((id) => id === labelBefore || id === placeFirst)).toEqual([labelBefore, placeFirst]);
  });

  it("keeps every layer the style had, in its order", () => {
    expect(ids(out).filter((id) => !id.startsWith("topo-"))).toEqual(ids(base));
  });

  it("leaves the style it was given as it was, to be built again", () => {
    expect(base.layers.some((l) => l.id.startsWith("topo-"))).toBe(false);
    expect(Object.keys(base.sources)).toEqual(["openmaptiles"]);
  });

  it("takes the elevation and the contours from the tiles it's given", () => {
    expect(out.sources["topo-dem"]).toMatchObject({ type: "raster-dem", tiles: [OPTS.demTiles], encoding: "terrarium" });
    expect(out.sources["topo-contours"]).toMatchObject({ type: "vector", tiles: [OPTS.contourTiles] });
  });
});

// Both maps in one palette a scheme, measured off a phone's own map of the same ground (Ryan,
// 2026-12-07: "try to style the maps and their colours onto our map"): Dark drew a forest, a lake
// and a glacier in one near-black, and its woods and glaciers not at all at the zoom a trip is
// framed at; Liberty its own street-map greens.
describe("the palette", () => {
  const GREY = "rgb(27,27,29)";
  /** a style whose every fill and line is one grey, so whatever isn't grey was coloured here */
  const painted = (base: StyleSpecification): StyleSpecification => ({
    ...base,
    layers: base.layers.map((l) =>
      l.type === "fill" || l.type === "line" ? { ...l, paint: { [`${l.type}-color`]: GREY } } : l,
    ) as LayerSpecification[],
  });
  /** what a class match gives `cls` */
  const matched = (m: unknown, cls: string) => {
    const a = m as unknown[];
    const i = a.indexOf(cls, 2);
    return i >= 0 && i % 2 === 0 ? a[i + 1] : a.at(-1);
  };
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const lum = (hex: string) => rgb(hex).reduce((a, b) => a + b, 0) / 3;

  it.each([
    ["light", LIBERTY],
    ["dark", DARK],
  ] as const)("draws the %s map's ground in its own colour, off the style's", (scheme, base) => {
    const out = topoStyle(base, { scheme, heights: "m", ...OPTS });
    expect(layer(out, "background").paint!["background-color"]).not.toBe("#0c0c0c");
  });

  it("lifts the dark map's ground to a mid grey, so the shading reads either side of it", () => {
    const out = topoStyle(DARK, { scheme: "dark", heights: "m", ...OPTS });
    const ground = layer(out, "background").paint!["background-color"] as string;
    expect(lum(ground)).toBeGreaterThan(60);
    expect(lum(ground)).toBeLessThan(140);
  });

  it("draws the water blue in both", () => {
    for (const [scheme, base] of [["light", LIBERTY], ["dark", DARK]] as const) {
      const out = topoStyle(painted(base), { scheme, heights: "m", ...OPTS });
      const [r, g, b] = rgb(layer(out, "water").paint!["fill-color"] as string);
      expect(b).toBeGreaterThan(Math.max(r, g));
    }
  });

  it.each([
    ["light", LIBERTY],
    ["dark", DARK],
  ] as const)("draws the %s map's land at every zoom, woods green, ice pale or blue, over the ground and under all else", (scheme, base) => {
    const out = topoStyle(painted(base), { scheme, heights: "m", ...OPTS });
    const land = layer(out, "topo-land") as LayerSpecification & { minzoom?: number; paint: Record<string, unknown> };
    expect(land).toMatchObject({ type: "fill", source: "openmaptiles", "source-layer": "landcover" });
    expect(land.minzoom).toBeUndefined();
    const [r, g, b] = rgb(matched(land.paint["fill-color"], "wood") as string);
    expect(g).toBeGreaterThan(r);
    expect(g).toBeGreaterThanOrEqual(b);
    const [ir, , ib] = rgb(matched(land.paint["fill-color"], "ice") as string);
    expect(ib).toBeGreaterThanOrEqual(ir);
    // every class it knows has a colour of its own, not the ground's
    const ground = layer(out, "background").paint!["background-color"];
    for (const cls of ["wood", "grass", "rock", "ice"]) expect(matched(land.paint["fill-color"], cls)).not.toBe(ground);
    expect(around(out, "topo-land")[0]).toBe("background");
  });

  it("hides the style's own landcover and protected areas, which it draws itself or not at all", () => {
    const out = topoStyle(LIBERTY, { scheme: "light", heights: "m", ...OPTS });
    for (const id of ["landcover_wood", "landcover_sand", "park"]) expect(layer(out, id).layout).toMatchObject({ visibility: "none" });
    expect(layer(out, "water").layout?.visibility).toBeUndefined();
  });

  it("recolours a layer by what it draws, whatever the style calls it", () => {
    const base = painted(DARK);
    const renamed = { ...base, layers: base.layers.map((l) => ({ ...l, id: `x-${l.id}` })) as LayerSpecification[] };
    const out = topoStyle(renamed, { scheme: "dark", heights: "m", ...OPTS });
    expect(layer(out, "x-water").paint!["fill-color"]).not.toBe(GREY);
    expect(layer(out, "x-building").paint!["fill-color"]).not.toBe(GREY);
    expect(layer(out, "x-landcover_glacier").layout).toMatchObject({ visibility: "none" });
  });

  // Dark mitres its road casings, and a mitre on a hairpin is a spike out past the road at the
  // zooms where the bend is under the mitre's limit
  it("rounds every line's bends, the style's own mitres included, and keeps the rest of its layout", () => {
    const base = style([
      ["background", "background"],
      ["highway_major_casing", "line", "transportation"],
      ["boundary_state", "line", "boundary"],
    ]);
    base.layers[1] = { ...base.layers[1]!, layout: { "line-join": "miter", "line-cap": "butt" } } as LayerSpecification;
    const out = topoStyle(base, { scheme: "dark", heights: "m", ...OPTS });
    expect(layer(out, "highway_major_casing").layout).toEqual({ "line-join": "round", "line-cap": "butt" });
    expect(layer(out, "boundary_state").layout).toMatchObject({ "line-join": "round" });
  });

  it("keeps a line cut in the style's own ground colour the new ground's, so a dashed rail stays dashed", () => {
    const base = style([
      ["background", "background"],
      ["railway", "line", "transportation"],
      ["railway_dashline", "line", "transportation"],
    ]);
    base.layers[2] = { ...base.layers[2]!, paint: { "line-color": "#0c0c0c" } } as LayerSpecification;
    const out = topoStyle(base, { scheme: "dark", heights: "m", ...OPTS });
    expect(layer(out, "railway_dashline").paint!["line-color"]).toBe(layer(out, "background").paint!["background-color"]);
  });
});

describe("heights on the map", () => {
  // a trip read in miles reads its heights in feet everywhere else, the profile included
  it("are in feet on a trip in miles: the contours, and the peaks' own feet", () => {
    const out = topoStyle(LIBERTY, { scheme: "light", heights: "ft", ...OPTS });
    expect(JSON.stringify(layer(out, "topo-contour-label").layout!["text-field"])).toContain('" ft"');
    const peak = JSON.stringify(layer(out, "topo-peak").layout!["text-field"]);
    expect(peak).toContain('"ele_ft"');
    expect(peak).toContain('" ft"');
  });

  it("are in metres otherwise", () => {
    const out = topoStyle(LIBERTY, { scheme: "light", heights: "m", ...OPTS });
    const peak = JSON.stringify(layer(out, "topo-peak").layout!["text-field"]);
    expect(peak).toContain('["get","ele"]');
    expect(peak).toContain('" m"');
  });

  it("step at intervals a sheet in that unit would use, minor inside major", () => {
    for (const unit of ["m", "ft"] as const)
      for (const [minor, major] of Object.values(contourThresholds(unit))) expect(major % minor).toBe(0);
    expect(contourThresholds("ft")[13]).toEqual([40, 200]);
  });
});

describe("anchors on a style missing a kind", () => {
  it("puts everything somewhere real rather than at -1", () => {
    const at = anchors([{ id: "background", type: "background" }]);
    for (const i of Object.values(at)) expect(i).toBeGreaterThanOrEqual(0);
  });

  it("draws the route on top where there's no label over the ground", () => {
    expect(routeUnder([{ id: "background", type: "background" }])).toBeUndefined();
  });
});

describe("the bare ground", () => {
  it("is one plain layer, needing no tiles or fonts", () => {
    const s = bareStyle("#eeeeee");
    expect(s.sources).toEqual({});
    expect(s.layers).toEqual([{ id: "background", type: "background", paint: { "background-color": "#eeeeee" } }]);
    expect(s.glyphs).toBeUndefined();
  });
});
