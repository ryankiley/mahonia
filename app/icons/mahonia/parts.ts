import type { IconArt, IconChild, IconNode } from "../../utils/icon";

// The pieces every glyph here is built from: a stroked path and a ring, round-capped and
// round-joined, with no stroke width of their own (the <svg> carries it; see ./index.ts). A line that
// opens a trimmed glyph carries the glyph's art (npm run icons:trim).
export const line = (d: string, art?: IconArt): IconChild => [
  "path",
  { d, stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" },
  art,
];
export const ring = (cx: number, cy: number, r: number): IconChild => [
  "circle",
  { cx: String(cx), cy: String(cy), r: String(r), stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" },
];
export const glyph = (...children: IconChild[]): IconNode => children;
