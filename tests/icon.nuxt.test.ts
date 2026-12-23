// <SvgIcon> (app/utils/icon.ts) draws every glyph in the app, so its contract is pinned
// here: a named size step sets the glyph's class (the stylesheet sizes it from the step's
// token) over one fallback width/height, each step draws a flat stroke in screen px on the
// <svg> unless a call site says otherwise, a glyph part that carries its own width keeps it,
// and fall-through attrs land on the <svg>. And every glyph it can be handed, Central's and
// ours, is well-formed data: the tags it draws, path data on the 24-unit grid, attributes
// under the names SVG spells them, and no stroke width except a deliberate hairline, so the
// step's stroke reaches every line.
import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { ICON_STROKES, SvgIcon, type IconNode } from "~/utils/icon";
import { clockIcon } from "~/utils/clockIcon";
import { artOf } from "../scripts/iconArt";
import * as central from "~/icons/central";
import * as ours from "~/icons/mahonia";

const ALL: [string, IconNode][] = [...Object.entries(central), ...Object.entries(ours)] as [string, IconNode][];
const html = (props: Record<string, unknown>, attrs: Record<string, string> = {}) => mount(SvgIcon, { props: props as never, attrs }).html();
const svgOpen = (h: string) => h.slice(0, h.indexOf(">") + 1);

describe("SvgIcon", () => {
  it("draws md by default: 20px, a 1.5px line on the svg, none on the paths", () => {
    const out = html({ icon: central.IconTrashCan });
    expect(svgOpen(out)).toContain('width="20"');
    expect(svgOpen(out)).toContain('stroke-width="1.5"');
    expect(svgOpen(out)).toMatch(/class="svgicon svgicon--md"/);
    expect(out.slice(out.indexOf(">") + 1)).not.toContain("stroke-width");
  });

  it("classes and strokes each named step from ICON_STROKES, over the same fallback box", () => {
    for (const [step, stroke] of Object.entries(ICON_STROKES)) {
      const open = svgOpen(html({ icon: central.IconTrashCan, size: step }));
      expect(open).toContain('width="20" height="20"');
      expect(open).toContain(`stroke-width="${stroke}"`);
      expect(open).toContain(`svgicon--${step}`);
    }
  });

  it("falls back to md for a size it doesn't know", () => {
    expect(svgOpen(html({ icon: central.IconTrashCan, size: "16" }))).toContain("svgicon--md");
  });

  it("takes a call site's stroke, in screen px", () => {
    expect(svgOpen(html({ icon: central.IconTrashCan, size: "sm", strokeWidth: 1 }))).toContain('stroke-width="1"');
  });

  it("leaves a part's own hairline alone", () => {
    const withHairline = ALL.find(([, icon]) => icon.some(([, a]) => a["stroke-width"] !== undefined));
    expect(withHairline, "Central ships a few dots with their own thin stroke").toBeDefined();
    const [, icon] = withHairline!;
    const own = icon.find(([, a]) => a["stroke-width"] !== undefined)![1]["stroke-width"];
    expect(html({ icon })).toContain(`stroke-width="${own}"`);
  });

  it("passes class and aria-hidden through to the svg, beside its own", () => {
    const out = svgOpen(html({ icon: central.IconFormSquare, size: "xl" }, { class: "item__boxicon is-on", "aria-hidden": "true" }));
    expect(out).toMatch(/class="svgicon svgicon--xl item__boxicon is-on"/);
    expect(out).toMatch(/aria-hidden="true"/);
  });
});

describe("trim", () => {
  it("is off unless asked for", () => {
    const out = svgOpen(html({ icon: central.IconMapPin }));
    expect(out).toContain('viewBox="0 0 24 24"');
    expect(out).not.toContain("--trim");
  });

  it("cuts the box to the art, its line included, and says how wide that is", () => {
    // the pin's path runs from 5 to 19
    const out = svgOpen(html({ icon: central.IconMapPin, trim: true }));
    const [left, top, w, h] = out.match(/viewBox="([^"]+)"/)![1]!.split(" ").map(Number);
    expect([left, w]).toEqual([expect.closeTo(4.1, 5), expect.closeTo(15.8, 5)]);
    expect([top, h]).toEqual([0, 24]);
    expect(Number(out.match(/--trim: ([\d.]+)/)![1])).toBeCloseTo(15.8 / 24, 5);
  });

  it("reads a curve where it's drawn, not at the points that pull it", () => {
    const bow: IconNode = [["path", { d: "M12 4C20 4 20 20 12 20" }]];
    const [left, w] = artOf(bow);
    expect(left).toBeCloseTo(11.1, 5);
    expect(left + w).toBeCloseTo(18.9, 1);
  });

  it("leaves a glyph drawn with an arc its whole slot", () => {
    expect(artOf([["path", { d: "M8 4A4 4 0 0 1 8 12" }]])).toEqual([0, 24]);
  });

  // `npm run icons:trim` writes them
  it("keeps with a glyph the art it measures", () => {
    const kept = ALL.filter(([, icon]) => icon[0]![2]);
    expect(kept.length).toBeGreaterThan(5);
    for (const [name, icon] of [...kept, ["clockIcon", clockIcon(4.5)] as const]) expect(icon[0]![2], name).toEqual(artOf(icon));
  });

  it("draws a glyph with no art of its own in its whole slot", () => {
    expect(svgOpen(html({ icon: [["path", { d: "M8 4V20" }]], trim: true }))).toContain('viewBox="0 0 24 24"');
  });
});

describe("every glyph", () => {
  const TAGS = new Set(["path", "circle", "rect", "line", "ellipse", "polyline", "polygon"]);
  const NUM = /[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g;
  // the attributes SVG itself spells in camelCase, on the tags a glyph may use
  const SVG_CAMEL = new Set(["pathLength", "viewBox", "preserveAspectRatio"]);

  it("covers both sets", () => {
    expect(Object.keys(central).length).toBeGreaterThan(80);
    expect(Object.keys(ours).length).toBeGreaterThan(20);
  });

  for (const [name, icon] of ALL) {
    it(`${name} is drawable data on the 24 grid`, () => {
      expect(icon.length).toBeGreaterThan(0);
      for (const [tag, attrs] of icon) {
        expect(TAGS.has(tag), `${name}: <${tag}>`).toBe(true);
        if (tag === "path") expect(typeof attrs.d, `${name}: path without d`).toBe("string");
        // a width of its own only for a deliberate hairline, never the nominal 2 or 1.5
        if (attrs["stroke-width"] !== undefined) expect(Number(attrs["stroke-width"]), `${name}: own stroke width`).toBeLessThan(1);
        // SVG drops an attribute name it doesn't know without a word, so a glyph regenerated
        // in the package's camelCase (strokeLinecap) would lose its caps and still pass.
        for (const key of Object.keys(attrs)) {
          if (/[A-Z]/.test(key)) expect(SVG_CAMEL.has(key), `${name}: <${tag} ${key}> isn't an SVG attribute name`).toBe(true);
        }
        for (const n of String(attrs.d ?? "").match(NUM) ?? []) {
          expect(Math.abs(Number(n)), `${name}: ${n} off the grid`).toBeLessThanOrEqual(24);
        }
      }
    });
  }
});
