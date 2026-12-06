import { glyph, line } from "./parts";

/** A hut or refuge: a pitched roof whose eaves stand out past the walls, its peak rounded
 *  like the tent's, on the same ground line, with a door. The tent's sibling, so the two
 *  read as two kinds of one thing at the end of a day. */
export const HutGlyph = glyph(
  line("M2.5 11.5L10.7 4.62C11.45 3.99 12.55 3.99 13.3 4.62L21.5 11.5"),
  line("M5.5 9V19.5"),
  line("M18.5 9V19.5"),
  line("M2 19.5H22"),
  line("M10 19.5V16C10 15.45 10.45 15 11 15H13C13.55 15 14 15.45 14 16V19.5"),
);
