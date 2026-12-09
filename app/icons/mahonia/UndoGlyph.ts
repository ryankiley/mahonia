import { glyph, line } from "./parts";

/** A step back: an arrow turning back on itself to the left. */
export const UndoGlyph = glyph(line("M8 5L4 9L8 13"), line("M4 9H14.5C17.54 9 20 11.46 20 14.5C20 17.54 17.54 20 14.5 20H11"));
