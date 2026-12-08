// A route's two strokes, its line and the edge under it, from a day's colour.
//
// By the rule a phone's own map draws its walking routes by, measured off its directions at 3x
// in both schemes (2026-12-07; Ryan: "we should reference theirs"):
//   - BY DAY the edge is the line's own hue, darker and more saturated (the line at L 0.66,
//     its edge at 0.50 with a third more chroma): a crisp edge on a pale sheet. Our days'
//     colours are already as saturated as sRGB goes, and it holds less the darker a colour
//     gets, so here the edge is as saturated as it can be;
//   - BY NIGHT it inverts. The line is deepened (L 0.58) and its edge is LIGHTER and softer
//     (0.68, a fifth less chroma), a rim that lifts it off a mid-grey ground where a dark edge
//     would read only as a shadow.
// No white or black halo in either: the edge is always the day's own colour.
//
// Worked out here rather than in CSS because MapLibre parses its colours itself and takes
// neither color-mix() nor relative colours: the day's token is resolved to sRGB first
// (utils/cssColour), then moved in OKLCH, the space where "lighter" means the same for every hue.

import type { MapScheme } from "./topoStyle";

type Oklch = [l: number, c: number, h: number];
type Rgb = [r: number, g: number, b: number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** sRGB bytes as OKLCH (hue in degrees) */
export function oklchOf([r, g, b]: Rgb): Oklch {
  const [lr, lg, lb] = [r, g, b].map((v) => toLinear(v / 255)) as Rgb;
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(a, bb), ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360];
}

/** OKLCH in linear sRGB, unclamped: outside 0..1 means outside the gamut */
function linearOf([L, C, h]: Oklch): Rgb {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH as sRGB bytes, its chroma given up until it fits (its lightness and hue kept) */
export function rgbOf([L, C, h]: Oklch): Rgb {
  const l = Math.min(1, Math.max(0, L));
  const fits = (c: number) => linearOf([l, c, h]).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let c = Math.max(0, C);
  if (!fits(c)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  return linearOf([l, c, h]).map((v) => Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255)) as Rgb;
}

const css = (o: Oklch) => `rgb(${rgbOf(o).join(", ")})`;

/** The line and its edge for a route of colour `rgba` (as resolveColour gives it) on the map
 *  in `scheme`. A colour it can't read is both. */
export function routeStrokes(rgba: string, scheme: MapScheme): { line: string; edge: string } {
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(rgba);
  if (!m) return { line: rgba, edge: rgba };
  const [l, c, h] = oklchOf([Number(m[1]), Number(m[2]), Number(m[3])]);
  if (scheme === "light") return { line: rgba, edge: css([l - 0.16, c * 1.3, h]) };
  // a day's night token is brighter than its day one (they're drawn on black elsewhere);
  // on the map every day's line is deepened to one lightness
  const cc = Math.min(c, 0.22);
  return { line: css([0.58, cc, h]), edge: css([0.68, cc * 0.79, h]) };
}
