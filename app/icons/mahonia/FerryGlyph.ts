import { glyph, line } from "./parts";

/** A ferry, bow on as Central's bus, train and car are: the funnel, the cabin, the hull with
 *  its bow line, and the water. For a trip day's crossings, where Central's one boat is a
 *  sailing boat (Ryan, 2026-12-22: "can we add car and ferry icons?", "keep it in central's
 *  aesthetic"). */
export const FerryGlyph = glyph(
  [2.1, 19.8],
  line("M10 6V4C10 3.45 10.45 3 11 3H13C13.55 3 14 3.45 14 4V6"),
  line("M6 11.5V8C6 6.9 6.9 6 8 6H16C17.1 6 18 6.9 18 8V11.5"),
  line("M5 17L3.72 13.62C3.5 13.04 3.83 12.4 4.43 12.23L11.45 10.16C11.81 10.05 12.19 10.05 12.55 10.16L19.57 12.23C20.17 12.4 20.5 13.04 20.28 13.62L19 17"),
  line("M12 10.5V16"),
  line("M3 20.5C4.5 20.5 4.5 19.5 6 19.5C7.5 19.5 7.5 20.5 9 20.5C10.5 20.5 10.5 19.5 12 19.5C13.5 19.5 13.5 20.5 15 20.5C16.5 20.5 16.5 19.5 18 19.5C19.5 19.5 19.5 20.5 21 20.5"),
);
