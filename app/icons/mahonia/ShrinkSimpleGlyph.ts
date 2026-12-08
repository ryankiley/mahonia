import { glyph, line } from "./parts";

/** Two corners pointing in: Central's ExpandSimple (two corners pointing out) with each corner
 *  turned to face the middle and set a unit further out, so the two points don't crowd it. The
 *  map's shrink button, beside ExpandSimple as its expand (Ryan, 2026-12-07: "let's do the
 *  chevron looking one from central instead"); Central draws the arrows both ways but these
 *  corners only out. */
export const ShrinkSimpleGlyph = glyph(line("M10 19V16C10 14.9 9.1 14 8 14H5"), line("M19 10H16C14.9 10 14 9.1 14 8V5"));
