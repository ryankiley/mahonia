// WHICH WAY THE WALK GOES: arrows along the route, on the map and on the line being drawn or edited.
//
// As AllTrails draws them (Ryan, 2026-12-21): the route stays one line, and every so often a small
// pill on it holds an arrow. Where the walk goes back the way it came (shared/wayBack) the arrow has
// a head at each end, so a stretch walked twice says so and a line that turns round at a summit no
// longer looks like one that stops there. It was two pills, one each way, twice the length: too long
// for a switchback's legs, and more to bump into (Ryan, 2026-12-21).
//
// ONE PILL FOR BOTH WAYS, on the way back only. MapLibre spaces a line's symbols from that line's own
// start, so the way out's arrows and the way back's, each spaced by itself over the same ground,
// land on each other wherever the two happen to fall in step, and one of them is dropped: a whole
// spur could read as walked one way.
//
// The pill is the pins' rim with the line's own edge round it (utils/routeInk), so it belongs to
// its day, by day and by night; the arrow is Central's, turned to lie along the line.

import type { FeatureCollection } from "geojson";
import type { LayerSpecification, Map as GlMap } from "maplibre-gl";
import { IconArrowUpRight } from "~/icons/central/IconArrowUpRight";
import { collection, lineFeature } from "~/utils/mapGeo";
import { cumulativeM, sliceAlong, type LatLon } from "~~/shared/polyline";
import { arrowSpans, type Span } from "~~/shared/wayBack";

/** a pill's colours: its fill, and the edge and arrow */
export interface ArrowInk {
  rim: string;
  edge: string;
}

/** A pill in screen pixels: a little taller than the route's 7px stroke, so it reads as on it. */
const PILL = { w: 20, h: 12, edge: 1.5 };
/** How much longer it is with a head at each end, so there is still a stem between them. */
const BOTH_PX = 4;
/** The arrow's 24-unit glyph, drawn at this scale, in this many pixels of stroke. */
const GLYPH = { scale: 0.44, stroke: 1.5 };
/** the glyph's own middle, halfway along its stem */
const GLYPH_MIDDLE = [12.125, 11.875] as const;
/** The image's pixels to a screen pixel: enough for a 3x phone. */
const RATIO = 3;
/** How far apart they stand along the line, on screen: at a whole zoom, stretching to twice that
 *  by the next. */
const EVERY_PX = 90;
/** Further out than this there are none: a trail's bends are shorter than a pill, which cuts across
 *  them. It is about where the map's own trails come in, and the edit's handles (ANCHOR_ZOOM). */
const ARROWS_ZOOM = 12;

/** The pill, its arrow along +x (the way a line's symbols face along it) or with a head at each end.
 *  The image is SQUARE, the pill across its middle: MapLibre keeps an image's box level however the
 *  line under it runs, so a pill's own low box missed the ones above and below it on a line going
 *  north, and a square holds the pill whichever way it is turned. Null where there's no canvas. */
function drawPill(ink: ArrowInk, both: boolean): ImageData | null {
  const canvas = document.createElement("canvas");
  const w = PILL.w + (both ? BOTH_PX : 0);
  canvas.width = canvas.height = w * RATIO;
  const g = canvas.getContext?.("2d");
  if (!g) return null;
  g.setTransform(RATIO, 0, 0, RATIO, (w / 2) * RATIO, (w / 2) * RATIO);
  g.beginPath();
  g.roundRect((PILL.edge - w) / 2, (PILL.edge - PILL.h) / 2, w - PILL.edge, PILL.h - PILL.edge, PILL.h / 2);
  g.fillStyle = ink.rim;
  g.fill();
  g.strokeStyle = ink.edge;
  g.lineWidth = PILL.edge;
  g.stroke();
  const glyph = new Path2D(String(IconArrowUpRight[0]![1].d));
  g.lineCap = g.lineJoin = "round";
  g.lineWidth = GLYPH.stroke / GLYPH.scale;
  const arrow = (turn: number) => {
    g.save();
    g.rotate(turn);
    if (both) g.translate(BOTH_PX / 2, 0);
    // the glyph points up and to the right: an eighth of a turn lays it along the line
    g.rotate(Math.PI / 4);
    g.scale(GLYPH.scale, GLYPH.scale);
    g.translate(-GLYPH_MIDDLE[0], -GLYPH_MIDDLE[1]);
    g.stroke(glyph);
    g.restore();
  };
  arrow(0);
  // the same arrow turned end for end, the two stems lying over each other
  if (both) arrow(Math.PI);
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

/** The image for these colours, by name, put on the map's style if it isn't there: a new style
 *  starts with none. */
function pillImage(m: GlMap, ink: ArrowInk, both: boolean): string {
  const id = `route-arrow${both ? "s" : ""} ${ink.edge} ${ink.rim}`;
  const image = m.hasImage(id) ? null : drawPill(ink, both);
  if (image) m.addImage(id, image, { pixelRatio: RATIO });
  return id;
}

/** The arrows along these stretches of a line, each in its own ink, for arrowLayer's source. */
export function arrowsAlong(m: GlMap, points: readonly LatLon[], stretches: readonly (Span & { ink: ArrowInk })[]): FeatureCollection {
  const cum = cumulativeM(points);
  const spans = arrowSpans(points, cum);
  const features = stretches.flatMap((s) =>
    spans.flatMap(({ fromM, toM, both }) => {
      const piece = sliceAlong(points, Math.max(s.fromM, fromM), Math.min(s.toM, toM), cum);
      return piece.length ? [lineFeature(piece, { icon: pillImage(m, s.ink, both) })] : [];
    }),
  );
  return collection(features);
}

/** Their layer, over a source of the same name. They give way to a pin, to a name placed before them,
 *  and to one another: on switchbacks, where a route crosses itself, and where two days meet. For that
 *  they have to hold their own room, so no "icon-ignore-placement": MapLibre never looks at a symbol
 *  that has it when placing the next, and the arrows landed on each other. */
export function arrowLayer(id: string): LayerSpecification {
  return {
    id,
    type: "symbol",
    source: id,
    minzoom: ARROWS_ZOOM,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": EVERY_PX,
      "icon-image": ["get", "icon"],
      "icon-rotation-alignment": "map",
      "icon-pitch-alignment": "map",
      // or an arrow on a line going left would be turned right way up, and point back
      "icon-keep-upright": false,
    },
  };
}
