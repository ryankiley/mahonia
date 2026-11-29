// WCAG's contrast arithmetic, for inks worked out against a colour somebody picked: /trail-spin's
// background, where the theme's fixed greys fall short over a mid-tone (pages/trail-spin.vue).
// Colours are [r, g, b], 0 to 255.
export type Rgb = readonly [number, number, number];

/** "#rrggbb", as a colour input gives it. */
export function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
}

/** "#rrggbb" for a colour: rgbOf's other way round. */
export const hexOfRgb = (c: Rgb): string => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

/** "#rrggbb" for a colour as the browser computes one ("rgb(0, 0, 0)", "rgb(0 0 0 / 1)"), for a
 *  colour input, which takes nothing else. Undefined for anything it can't read. */
export function hexOf(css: string): string | undefined {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(css.trim());
  if (!m) return undefined;
  return hexOfRgb(m.slice(1, 4).map((c) => Math.min(255, Math.round(Number(c)))) as unknown as Rgb);
}

/** WCAG's relative luminance: 0 for black, 1 for white. */
export function luminance([r, g, b]: Rgb): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG's contrast ratio, 1 to 21, whichever way round. */
export function contrast(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `share` of the way from one colour to the other, as drawn: each channel to the nearest of its
 *  256 steps, so a ratio measured on it is the ratio on screen (unrounded, a chevron worked out
 *  at 3:1 drew at 2.98). */
export const mix = (from: Rgb, to: Rgb, share: number): Rgb =>
  from.map((c, i) => Math.round(c + (to[i]! - c) * share)) as unknown as Rgb;

/** The least share of `ink` over `back`, `share` or more, whose mix reads at `need`:1
 *  against `against`, in steps of 2%: all the way to the ink itself when nothing less does. */
export function readableShare(back: Rgb, ink: Rgb, share: number, against: Rgb, need: number): number {
  let s = share;
  while (s < 1 && contrast(mix(back, ink, s), against) < need) s = Math.min(1, s + 0.02);
  return s;
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

// The theme's own amounts, as shares of the ink: the quieter greys, the same in both modes
// (#a8a8a8 and #878787 on black, #595959 and #767676 on white), and the plates a control sits on,
// which differ by mode because sRGB isn't symmetric (--background-hover-subtle, -selected and
// -selected-hover in tokens.scss).
const SECONDARY_SHARE = 0.65;
const TERTIARY_SHARE = 0.53;
const PLATES = {
  light: { hover: 0.035, open: 0.065, openHover: 0.1 },
  dark: { hover: 0.075, open: 0.13, openHover: 0.18 },
} as const;
/** The bar's wash of the ink on the theme's own paper (--background-dock): 4% on white, where
 *  the field's 8% read too dark against the page (Ryan, 2026-11-28), and 8% of white on black. */
const WASH_SHARE = { light: 0.04, dark: 0.08 } as const;
/** As far off its ground as the theme's bar stands on its own paper (1.09:1 on white, 1.14:1 on
 *  black): what a bar has to clear, in each scheme. */
export const BAR_CONTRAST = {
  light: contrast(mix(WHITE, BLACK, WASH_SHARE.light), WHITE),
  dark: contrast(mix(BLACK, WHITE, WASH_SHARE.dark), BLACK),
};
const WHITE_BAR = mix(WHITE, BLACK, WASH_SHARE.light);
/** As far off the bar as each of the theme's plates stands on white, the nearer of its two
 *  modes (1.08, 1.15 and 1.24:1): what each plate has to clear. */
export const PLATE_CONTRAST = {
  hover: contrast(mix(WHITE_BAR, BLACK, PLATES.light.hover), WHITE_BAR),
  open: contrast(mix(WHITE_BAR, BLACK, PLATES.light.open), WHITE_BAR),
  openHover: contrast(mix(WHITE_BAR, BLACK, PLATES.light.openHover), WHITE_BAR),
};

/** The colour scheme whose words read on a background: light (black words) where black
 *  outcontrasts white, which by WCAG's luminance is above about 0.18. */
export const schemeOn = (ground: Rgb): "light" | "dark" => (luminance(ground) > 0.179 ? "light" : "dark");

/** What /trail-spin draws its words and its bar in, over a background somebody picked. */
export interface BarInks {
  /** the muted words, on the background */
  secondary: Rgb;
  /** the menus' chevrons, on the bar */
  tertiary: Rgb;
  /** the bar */
  wash: Rgb;
  /** a control on the bar under a pointer */
  hover: Rgb;
  /** a menu's trigger while its menu is open, and Download */
  open: Rgb;
  /** Download under a pointer */
  openHover: Rgb;
}

/**
 * The theme's inks and plates, worked out again for a picked background. The theme's are fixed
 * shares of the ink over its own black or white; over a mid-tone (an orange, a teal) the same
 * shares fall short. So the quieter greys start at the theme's share and take more ink until they
 * clear WCAG: the muted words 4.5:1 on the background, the chevrons 3:1 on the bar and on an open
 * trigger's plate. Over black and white the theme's shares already clear, and nothing changes.
 *
 * The bar is a wash of the ink over the background, 4% on the theme's white and 8% on its black,
 * which all but vanishes over a saturated mid-tone (a pure red under white ink stood 1.04:1 off
 * its ground). So it strengthens until it stands off the background as far as the theme's does on
 * its own paper; the most any colour needs is about 20%.
 *
 * And it goes toward the ink, as the theme's does, unless that would cost the words on it their
 * 4.5:1. The bar's words and its open plate are a step nearer the ink than the background is, and
 * over a mid-tone, where the ink only just reads (4.58:1 at the scheme's switch), that step
 * took "15 s" to 3.95:1 and to 3.19 under an open menu (231 backgrounds, measured in WebKit,
 * 2026-11-28). There the bar goes the other way, toward the paper: lighter under black words,
 * darker under white, which can only add to their contrast.
 *
 * The plates a control on the page sits on (under a pointer, while its menu is open, and
 * Download's) take the theme's steps in the bar's direction, strengthened like the bar until each
 * stands off it as far as the theme's does on white: over a magenta, the save button's plate was
 * 1.05:1 off the bar,
 * and a soft button that doesn't show is a glyph.
 */
export function barInks(ground: Rgb, scheme: "light" | "dark"): BarInks {
  const [ink, paper] = scheme === "light" ? [BLACK, WHITE] : [WHITE, BLACK];
  const step = PLATES[scheme];
  const toward = (tone: Rgb) => {
    const wash = mix(ground, tone, readableShare(ground, tone, WASH_SHARE[scheme], ground, BAR_CONTRAST[scheme]));
    const plate = (key: keyof typeof step) =>
      mix(wash, tone, readableShare(wash, tone, step[key], wash, PLATE_CONTRAST[key]));
    return { tone, wash, hover: plate("hover"), open: plate("open"), openHover: plate("openHover") };
  };
  const inkward = toward(ink);
  const bar = contrast(ink, inkward.open) >= 4.5 ? inkward : toward(paper);
  const tertiary = Math.max(
    readableShare(ground, ink, TERTIARY_SHARE, bar.wash, 3),
    readableShare(ground, ink, TERTIARY_SHARE, bar.open, 3),
  );
  return {
    secondary: mix(ground, ink, readableShare(ground, ink, SECONDARY_SHARE, ground, 4.5)),
    tertiary: mix(ground, ink, tertiary),
    wash: bar.wash,
    hover: bar.hover,
    open: bar.open,
    openHover: bar.openHover,
  };
}
