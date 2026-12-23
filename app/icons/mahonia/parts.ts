import type { IconArt, IconChild, IconNode } from "../../utils/icon";

// The pieces every glyph here is built from: a stroked path and a ring, round-capped and
// round-joined, with no stroke width of their own (the <svg> carries it; see ./index.ts). glyph()
// takes the whole glyph's art first, which `npm run icons:trim` writes, and hangs it on the
// first piece, where SvgIcon reads it.
export const line = (d: string): IconChild => ["path", { d, stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" }];
export const ring = (cx: number, cy: number, r: number): IconChild => [
  "circle",
  { cx: String(cx), cy: String(cy), r: String(r), stroke: "currentColor", "stroke-linecap": "round", "stroke-linejoin": "round" },
];
export const glyph = (art: IconArt, [tag, attrs]: IconChild, ...rest: IconChild[]): IconNode => [[tag, attrs, art], ...rest];
