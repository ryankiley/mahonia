// A route's line and its edge, from a day's colour: by day an edge darker and more saturated
// than the line, by night the line deepened and its edge lighter and softer.
import { describe, expect, it } from "vitest";
import { oklchOf, rgbOf, routeStrokes } from "~/utils/routeInk";

const read = (css: string) => {
  const [r, g, b] = css.match(/\d+/g)!.map(Number);
  return oklchOf([r!, g!, b!]);
};
// a day's pink, a day's blue, a day's yellow, and the route's grey, as resolveColour gives them
const DAYS = ["rgba(224, 46, 150, 1)", "rgba(0, 143, 199, 1)", "rgba(196, 160, 0, 1)", "rgba(118, 118, 118, 1)"];

describe("a route's strokes by day", () => {
  it.each(DAYS)("draw %s as it is, over a darker edge of its own hue", (day) => {
    const { line, edge } = routeStrokes(day, "light");
    expect(line).toBe(day);
    const [l, c, h] = read(line);
    const [el, , eh] = read(edge);
    expect(el).toBeCloseTo(l - 0.16, 1);
    if (c > 0.05) expect(Math.abs(((eh - h + 540) % 360) - 180)).toBeLessThan(6);
  });

  // sRGB holds less chroma the darker a colour goes, and the days' colours are already at its
  // edge, so the edge can't be MORE saturated than its line: it is as saturated as sRGB lets it
  it.each(DAYS.slice(0, 3))("saturates %s's edge as far as the gamut goes", (day) => {
    const [el, ec, eh] = read(routeStrokes(day, "light").edge);
    expect(ec).toBeCloseTo(oklchOf(rgbOf([el, 0.5, eh]))[1], 1);
  });
});

describe("a route's strokes by night", () => {
  it.each(DAYS)("deepen %s to one lightness, over a lighter, softer edge of its hue", (day) => {
    const { line, edge } = routeStrokes(day, "dark");
    const [l, c] = read(line);
    const [el, ec] = read(edge);
    expect(l).toBeCloseTo(0.58, 1);
    expect(el).toBeCloseTo(0.68, 1);
    expect(ec).toBeLessThanOrEqual(c + 0.005);
  });
});

describe("the colours themselves", () => {
  it("come back as they went in, inside the gamut", () => {
    for (const rgb of [[224, 46, 150], [0, 143, 199], [118, 118, 118], [255, 255, 255], [0, 0, 0]] as const) {
      expect(rgbOf(oklchOf([...rgb]))).toEqual([...rgb]);
    }
  });

  it("give up chroma, not lightness or hue, where a colour won't fit", () => {
    const [l, , h] = oklchOf(rgbOf([0.62, 0.4, 350]));
    expect(l).toBeCloseTo(0.62, 2);
    expect(h).toBeCloseTo(350, 0);
  });

  it("pass a colour they can't read through, as both strokes", () => {
    expect(routeStrokes("var(--x)", "dark")).toEqual({ line: "var(--x)", edge: "var(--x)" });
  });
});
