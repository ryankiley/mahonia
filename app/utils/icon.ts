import { type FunctionalComponent, h, mergeProps } from "vue";

// <SvgIcon :icon size> draws one glyph from its data: an array of
// [tag, attrs] pairs. The glyphs are Central's (app/icons/central, generated
// from the licensed package) and Mahonia's own (app/icons/mahonia, drawn in
// Central's grammar for what it doesn't draw). Both are plain data, so a glyph costs
// its path strings and nothing else, and utils/mapPins can serialise one for a map pin.
//
// SIZE is a named step (ICON_STROKES' keys), not a number, so a step moves in one place:
// CSS sizes each step from its token (--icon-xs … --icon-xl, tokens.scss; main.scss
// applies them), and they grow with the type past 1920px. The width/height attributes are
// only a fallback for the moment before the stylesheet arrives, so every step carries the
// same one, the default step's 20px, and the px of each step is stated only in CSS.
//
// STROKE is flat: a fixed width in screen pixels for each step, at every viewport. The
// <svg> carries it and main.scss gives the glyph's parts non-scaling-stroke, so the line
// doesn't thicken as the glyph grows past 1920px, or between a 14px glyph and a 20px one.
// Small steps draw lighter, because Central's strokes sit about four grid units apart and
// a 1.5px line on a 14px glyph fills those gaps in. A glyph's data carries no width of its
// own except where a part is meant to differ (Central's filled dots keep their hairline),
// and those keep theirs. A call site's :stroke-width is in screen pixels too.
//
// TRIM (off unless asked for) is for a glyph beside a line of text: it cuts the box in, left
// and right, to the art (Ryan, 2026-12-22: "they clip the bounding boxes of the icons right up
// into the art so that it doesn't look like there's different distances between the icons and
// the text"). Centred in the square slot, a map pin stood 7.4px from its label and a clock
// 5.8px on one CSS gap, and a pin leading a row looked indented from the text above it. Where
// glyphs stack in a column (a menu, the trip's rail) the square slot is what lines their
// labels up, so it stays the default. The numbers are kept with the glyph, so a page only
// reads them, and only the glyphs that are trimmed carry them, so the first load doesn't pay
// for the rest. One without them is drawn in its whole slot, and says so in dev.
//
// WHY a functional component: the editor puts ~9 icons on every gear row, so a 150-item
// list mounts ~1,450 of these, and a mode switch (Gear↔Packing) tears the rows down and
// builds them again. The glyph data is stored under its final SVG attribute names, so a
// render is a plain h() over the glyph's own objects, with nothing to convert.
//
// To regenerate app/icons/central (after changing a pick, or a package update): install the
// style with CENTRAL_LICENSE_KEY set, outside this repo (the package's install script
// checks the key, and keeping it out of package.json keeps the key off CI and Vercel),
// then render each glyph with `mode: "raw"` and write it out in the same shape, with each
// attribute under the name SVG spells it (`"stroke-linecap"`, not the package's
// `strokeLinecap`): SVG ignores a name it doesn't know, silently, so a glyph written in
// camelCase would lose its caps and joins without an error. tests/icon.nuxt.test.ts
// refuses one. Then `npm run icons:trim` writes back the art of the trimmed ones.

/** Where a glyph's art starts across the 24 grid and how wide it is, its line's thickness
 *  included: what `trim` cuts to. */
export type IconArt = readonly [left: number, width: number];
/** One drawn element: an SVG tag plus its attributes, under the names SVG spells them. The
 *  first of a glyph that's drawn with `trim` carries its art, worked out ahead of time
 *  (npm run icons:trim -- IconName). */
export type IconChild = readonly [string, { readonly [key: string]: string | number }, IconArt?];
export type IconNode = readonly IconChild[];
/** one icon to pick (IconPicker): what's stored, what it's called, what it draws */
export type IconChoice<K extends string = string> = { key: K; label: string; icon: IconNode };

/** The icon scale: each step's flat line, in screen px (its size is its --icon-* token in
 *  tokens.scss). md is the default: the glyph beside 16px text, on every pointer, and the
 *  folder chevrons and gear marks too (one size where there were 18 and 20). sm sits
 *  beside 14px text and in small indicators (a chevron). A menu's tick is md, the leading
 *  icons' size, since 2026-11-27. */
export const ICON_STROKES = {
  xs: 1,
  sm: 1.25,
  md: 1.5,
  xl: 1.5,
} as const;
export type IconSize = keyof typeof ICON_STROKES;

/** width/height for the instant before the stylesheet sizes the step: md's 20px. */
const FALLBACK_PX = 20;

interface SvgIconProps {
  icon: IconNode;
  size?: IconSize;
  /** the drawn line in screen px, when a glyph must differ from its step's */
  strokeWidth?: number;
  /** cut to the art, left and right, for a glyph beside text; `--trim` is its width over its height */
  trim?: boolean;
}

export const SvgIcon: FunctionalComponent<SvgIconProps> = (props, { attrs }) => {
  const step = props.size && props.size in ICON_STROKES ? props.size : "md";

  const art = props.trim && props.icon[0]?.[2];
  if (import.meta.dev && props.trim && !art) console.warn("[SvgIcon] trim: this glyph has no art yet, run `npm run icons:trim -- <its name>`", props.icon);

  return h(
    "svg",
    mergeProps(
      {
        class: `svgicon svgicon--${step}`,
        width: FALLBACK_PX,
        height: FALLBACK_PX,
        viewBox: art ? `${art[0]} 0 ${art[1]} 24` : "0 0 24 24",
        style: art && { "--trim": art[1] / 24 },
        xmlns: "http://www.w3.org/2000/svg",
        fill: "none",
        color: "currentColor",
        "stroke-width": props.strokeWidth ?? ICON_STROKES[step],
      },
      attrs,
    ),
    props.icon.map(([tag, a]) => h(tag, a)),
  );
};

SvgIcon.props = {
  icon: { type: Array, required: true },
  size: { type: String, default: "md" },
  strokeWidth: { type: Number, default: undefined },
  trim: Boolean,
} as never;
SvgIcon.inheritAttrs = false;
SvgIcon.displayName = "SvgIcon";
