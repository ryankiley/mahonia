import { glyph, line, ring } from "./parts";

/** Two dots and the line between them: the map's straight-line tool, beside the pen's
 *  squiggle. The dots are the ones a route wears at its ends. A ruler stood here and read
 *  as "measure". */
export const StraightLineGlyph = glyph(
  [2.1, 19.8],
  ring(6, 18, 3),
  ring(18, 6, 3),
  line("M8.12 15.88L15.88 8.12"),
);
