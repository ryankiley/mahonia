import { describe, expect, it } from "vitest";
import { categoryColor, colorKeyForName, dayColorSequence, FOLDER_PALETTE, nextFolderColor } from "../shared/categories";

// categoryColor interpolates a folder's colorKey into a CSS value on the public
// read/share views, so an unsafe key must never reach the output verbatim.
describe("categoryColor", () => {
  it("resolves curated + procedural hue keys", () => {
    expect(categoryColor("shelter")).toBe("var(--category-shelter, var(--category-other))");
    expect(categoryColor("h240")).toContain("oklch");
  });

  it("falls back to the neutral token for unsafe keys — no CSS-value injection", () => {
    expect(categoryColor("x,url(//evil.tld)")).toBe("var(--category-other)");
    expect(categoryColor("a;b")).toBe("var(--category-other)");
    expect(categoryColor("")).toBe("var(--category-other)");
  });
});

// A folder's name is looked up in a table of category names, and a colour key in a table
// of hues. Both are plain objects, and every plain object answers to these names too.
describe("a folder named for something every object inherits", () => {
  const inherited = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"];

  it("gets the next colour in the palette, like any name that is no category", () => {
    for (const name of inherited) {
      expect(colorKeyForName(name, []), name).toBe(nextFolderColor([]));
      expect(colorKeyForName(` ${name.toUpperCase()} `, ["shelter"]), name).toBe(nextFolderColor(["shelter"]));
    }
    // and a name that is one still gets its own
    expect(colorKeyForName("Sleep system", [])).toBe(colorKeyForName("sleep system", []));
    expect(colorKeyForName("Misc", ["other"])).toBe("other");
  });

  it("is no hue when it turns up as a colour key, so the next colour is still a colour", () => {
    for (const key of inherited) {
      expect(nextFolderColor([...FOLDER_PALETTE, key]), key).toMatch(/^h\d{1,3}$/);
      expect(nextFolderColor([...FOLDER_PALETTE, key]), key).toBe(nextFolderColor([...FOLDER_PALETTE]));
    }
  });
});

describe("dayColorSequence", () => {
  it("never gives a day the map's own colour", () => {
    // The days are drawn on a topographic basemap, and that map is mostly forest — in
    // green. Day 1 used to open on volt green, i.e. the one hue its background already
    // owns, which no amount of white casing under the line can rescue.
    const seq = dayColorSequence(9);
    expect(seq.some((c) => c.includes("--category-shelter"))).toBe(false);
  });

  it("gives every day of a long trip its own colour", () => {
    const seq = dayColorSequence(9);
    expect(new Set(seq).size).toBe(seq.length);
  });

  it("opens on pink, blue, orange — spaced, because adjacent days are compared", () => {
    // Order is load-bearing: two days that touch on the chart and on the map must not be
    // two shades of the same idea. This is nextFolderColor's max-gap rule, inherited
    // rather than restated.
    expect(dayColorSequence(3)).toEqual([
      "var(--category-sleep, var(--category-other))",
      "var(--category-water, var(--category-other))",
      "var(--category-pack, var(--category-other))",
    ]);
  });

  it("is the SAME sequence for any trip length — day 2 is day 2", () => {
    // The elevation profile and the route map both call this, and a four-day trip's day 2
    // must be the colour a two-day trip's day 2 is, or re-cutting an itinerary silently
    // repaints every mark on the page.
    expect(dayColorSequence(7).slice(0, 3)).toEqual(dayColorSequence(3));
  });

  it("handles the empty and negative cases without throwing", () => {
    expect(dayColorSequence(0)).toEqual([]);
    expect(dayColorSequence(-2)).toEqual([]);
  });
});
