import { describe, expect, it } from "vitest";
import { GL_SEGMENT, glSegments, p3FromSrgb } from "../shared/spinGl";

// The shaders run only on a GPU; what goes up to it is tested here. (Where a frame puts the line
// and the ramp it's blended through are routeSpin's, and tested with it.)
describe("the GPU's segments", () => {
  const line = {
    e: [0, 1, 2, 3, 4],
    n: [0, 0, 1, 1, 2],
    u: [0, 0.1, 0.2, 0.3, 0.4],
    starts: [1, 0, 0, 1, 0],
    along: [0, 0.25, 0.5, 0.5, 1],
    heat: [0.1, Number.NaN, 0.5, 0.7, 0.9],
  };

  it("is one for each point but a start, from the point before it, in walking order", () => {
    const s = glSegments(line);
    expect(s.length).toBe(3 * GL_SEGMENT);
    const ends = (k: number) => Array.from(s.subarray(k * GL_SEGMENT, k * GL_SEGMENT + 6));
    expect(ends(0)).toEqual([0, 0, 0, 1, 0, Math.fround(0.1)]);
    expect(ends(1)).toEqual([1, 0, Math.fround(0.1), 2, 1, Math.fround(0.2)]);
    // nothing joins the start at point 3 to point 2: the pen is lifted there
    expect(ends(2)).toEqual([3, 1, Math.fround(0.3), 4, 2, Math.fround(0.4)]);
  });

  it("carries when the pen reaches each end, and the heat at each, with −1 for no reading", () => {
    const s = glSegments(line);
    const tail = (k: number) => Array.from(s.subarray(k * GL_SEGMENT + 6, (k + 1) * GL_SEGMENT));
    expect(tail(0)).toEqual([0, 0.25, Math.fround(0.1), -1]);
    expect(tail(1)).toEqual([0.25, 0.5, -1, 0.5]);
    expect(tail(2)).toEqual([0.5, 1, Math.fround(0.7), Math.fround(0.9)]);
  });

  it("gives every end no reading when the line carries no heart rate", () => {
    const s = glSegments({ ...line, heat: undefined });
    for (let k = 0; k < 3; k++) expect(Array.from(s.subarray(k * GL_SEGMENT + 8, (k + 1) * GL_SEGMENT))).toEqual([-1, -1]);
  });
});

describe("an sRGB colour on a P3 canvas", () => {
  it("keeps white, black and grey as they are", () => {
    for (const v of [0, 128, 255]) for (const c of p3FromSrgb([v, v, v])) expect(c).toBeCloseTo(v / 255, 4);
  });

  it("puts sRGB's red inside P3's, short of its corner", () => {
    // sRGB red is color(display-p3 0.9175 0.2003 0.1386)
    const [r, g, b] = p3FromSrgb([255, 0, 0]);
    expect(r).toBeCloseTo(0.9175, 3);
    expect(g).toBeCloseTo(0.2003, 3);
    expect(b).toBeCloseTo(0.1386, 3);
  });
});
