import { glyph, line } from "./parts";

/** A cable car: the cabin, its two windows, hung from a sloping cable. For a trip day's
 *  lifts, which Central draws no picture of (Ryan, 2026-12-06: "make me a cable car
 *  icon"). The hanger runs on down as the bar between the windows. */
export const CableCarGlyph = glyph(
  [1.1, 21.8],
  line("M2 6L22 2"),
  line("M12 4V15"),
  line("M8 10H16C17.66 10 19 11.34 19 13V18C19 19.66 17.66 21 16 21H8C6.34 21 5 19.66 5 18V13C5 11.34 6.34 10 8 10Z"),
  line("M5 15H19"),
);
