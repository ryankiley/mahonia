import { describe, expect, it } from "vitest";
import { BAR_CONTRAST, PLATE_CONTRAST, barInks, contrast, hexOf, luminance, mix, readableShare, rgbOf, schemeOn, type Rgb } from "../shared/contrast";

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

describe("contrast", () => {
  it("reads a colour input's hex", () => {
    expect(rgbOf("#ff8000")).toEqual([255, 128, 0]);
  });

  it("measures WCAG's luminance and ratio", () => {
    expect(luminance(BLACK)).toBe(0);
    expect(luminance(WHITE)).toBeCloseTo(1, 10);
    expect(contrast(BLACK, WHITE)).toBeCloseTo(21, 10);
    expect(contrast(WHITE, BLACK)).toBeCloseTo(21, 10);
  });

  it("keeps the theme's share where it already reads", () => {
    // the dark theme's secondary grey, 65% white over black, is well past 4.5:1
    expect(readableShare(BLACK, WHITE, 0.65, BLACK, 4.5)).toBe(0.65);
  });

  it("takes more ink over a mid-tone, until it reads", () => {
    const teal = rgbOf("#2a7f7f");
    const s = readableShare(teal, WHITE, 0.65, teal, 4.5);
    expect(s).toBeGreaterThan(0.65);
    expect(contrast(mix(teal, WHITE, s), teal)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(mix(teal, WHITE, s - 0.02), teal)).toBeLessThan(4.5);
  });

  it("goes all the way to the ink when nothing less reads", () => {
    const grey = rgbOf("#777777");
    expect(readableShare(grey, WHITE, 0.5, grey, 21)).toBe(1);
  });
});

describe("hexOf", () => {
  it("turns a colour as the browser computes one into hex for a colour input", () => {
    expect(hexOf("rgb(0, 0, 0)")).toBe("#000000");
    expect(hexOf("rgb(255, 255, 255)")).toBe("#ffffff");
    expect(hexOf("rgb(255 59 48 / 1)")).toBe("#ff3b30");
    expect(hexOf("rgba(18, 52, 86, 0.5)")).toBe("#123456");
  });

  it("gives nothing for what it can't read", () => {
    expect(hexOf("")).toBeUndefined();
    expect(hexOf("oklch(0.5 0.1 200)")).toBeUndefined();
  });
});

// Every background a sweep of the colour picker could land on: greys (with every step around the
// scheme's switch, #767676), hues at six lightnesses and three duller ones, and named
// stragglers. The sweep that found the bar's words at 3.95:1 measured these in WebKit.
function hsl(h: number, s: number, l: number): Rgb {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}
const BACKGROUNDS: Rgb[] = [
  ...Array.from({ length: 256 }, (_, v): Rgb => [v, v, v]),
  ...Array.from({ length: 24 }, (_, i) => [15, 30, 45, 55, 70, 85].map((l) => hsl(i * 15, 100, l))).flat(),
  ...Array.from({ length: 12 }, (_, i) => [35, 50, 65].map((l) => hsl(i * 30, 45, l))).flat(),
  ...["#ffffe0", "#fff5cc", "#008080", "#808000", "#800000", "#000080", "#ff3b30", "#1a53ff"].map(rgbOf),
];

describe("barInks", () => {
  it("keeps every word, glyph and chevron on the bar readable, on every background", () => {
    const misses: string[] = [];
    for (const ground of BACKGROUNDS) {
      const scheme = schemeOn(ground);
      const ink = scheme === "light" ? BLACK : WHITE;
      const i = barInks(ground, scheme);
      const need = (what: string, ratio: number, floor: number) => {
        if (ratio < floor) misses.push(`${ground} ${what} ${ratio.toFixed(2)}`);
      };
      need("bar off its ground", contrast(i.wash, ground), BAR_CONTRAST[scheme]);
      need("hover plate off the bar", contrast(i.hover, i.wash), PLATE_CONTRAST.hover);
      need("open plate off the bar", contrast(i.open, i.wash), PLATE_CONTRAST.open);
      need("Save's hover off the bar", contrast(i.openHover, i.wash), PLATE_CONTRAST.openHover);
      need("words on the bar", contrast(ink, i.wash), 4.5);
      need("words under a pointer", contrast(ink, i.hover), 4.5);
      need("words on an open trigger", contrast(ink, i.open), 4.5);
      need("Save's glyph under a pointer", contrast(ink, i.openHover), 3);
      need("chevron on the bar", contrast(i.tertiary, i.wash), 3);
      need("chevron on an open trigger", contrast(i.tertiary, i.open), 3);
      need("muted words", contrast(i.secondary, ground), 4.5);
    }
    expect(misses).toEqual([]);
  });

  it("leaves the theme's own bar and plates on its own black and white", () => {
    const black = barInks(BLACK, "dark");
    expect(black.wash).toEqual(mix(BLACK, WHITE, 0.08));
    expect(black.open).toEqual(mix(black.wash, WHITE, 0.13));
    const white = barInks(WHITE, "light");
    expect(white.wash).toEqual(mix(WHITE, BLACK, 0.04));
    expect(white.open).toEqual(mix(white.wash, BLACK, 0.065));
  });

  it("turns the bar toward the paper where a wash of the ink would sink its words", () => {
    const grey = rgbOf("#777777"); // just past the switch: black words
    const i = barInks(grey, schemeOn(grey));
    expect(luminance(i.wash)).toBeGreaterThan(luminance(grey));
    expect(luminance(i.open)).toBeGreaterThan(luminance(i.wash));
  });
});
