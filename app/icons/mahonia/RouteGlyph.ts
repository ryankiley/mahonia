import { glyph, line, ring } from "./parts";

/** A route, end to end: its two dots and the winding way between them. The map's button that
 *  brings the whole of it back into view, where a folded map read as changing the map (Ryan,
 *  2026-12-22: "is this the right icon metaphor for this?"). */
export const RouteGlyph = glyph(
  [2.1, 19.8],
  ring(5.5, 18, 2.5),
  ring(18.5, 6, 2.5),
  line("M8 18H16C17.66 18 19 16.66 19 15C19 13.34 17.66 12 16 12H8C6.34 12 5 10.66 5 9C5 7.34 6.34 6 8 6H16"),
);
