import { glyph, line } from "./parts";

/** A suitcase standing up: the case, its handle, two straps and two wheels. For a trip
 *  day's luggage transfer, the bag that goes on ahead by van (Ryan, 2026-12-06: "luggage
 *  transfer can be a row item too"), which the vendored Central set has no picture of. */
export const SuitcaseGlyph = glyph(
  [4.1, 15.8],
  line("M8 6H16C17.66 6 19 7.34 19 9V16C19 17.66 17.66 19 16 19H8C6.34 19 5 17.66 5 16V9C5 7.34 6.34 6 8 6Z"),
  line("M9 6V4C9 3.45 9.45 3 10 3H14C14.55 3 15 3.45 15 4V6"),
  line("M10 10V15"),
  line("M14 10V15"),
  line("M8 19V21"),
  line("M16 19V21"),
);
