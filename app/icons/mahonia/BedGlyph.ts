import { glyph, line, ring } from "./parts";

/** A bed, the sign for a hotel, B&B or guesthouse: a headboard post, the frame, the
 *  covers over the sleeper rounded at the foot, and a head on the pillow. */
export const BedGlyph = glyph(
  line("M2.5 5.5V19"),
  line("M2.5 15.5H21.5"),
  line("M21.5 19V12.5C21.5 10.84 20.16 9.5 18.5 9.5H12V15.5"),
  ring(7, 11, 1.5),
);
