import { glyph, line } from "./parts";

/** An eraser, tipped over on the line it rubs out: the edit's tool for taking a stretch away. */
export const EraserGlyph = glyph(
  line("M9 20L4.2 15.2C3.4 14.4 3.4 13.1 4.2 12.3L12.3 4.2C13.1 3.4 14.4 3.4 15.2 4.2L19.8 8.8C20.6 9.6 20.6 10.9 19.8 11.7L11.5 20"),
  line("M9 20H20"),
  line("M8.3 8.3L15.7 15.7"),
);
