import { glyph, line } from "./parts";

/** Make a video: a camera's body at radius 3 and its lens beside it. /trail-spin's first step
 *  on a phone, before Save video hands the file to the share sheet (SaveGlyph). The art sits
 *  inside 4–20. */
export const VideoGlyph = glyph(
  [3.1, 17.8],
  line("M4 9C4 7.34 5.34 6 7 6H12C13.66 6 15 7.34 15 9V15C15 16.66 13.66 18 12 18H7C5.34 18 4 16.66 4 15Z"),
  line("M15 10.5L19.1 8.45Q20 8 20 9V15Q20 16 19.1 15.55L15 13.5"),
);
