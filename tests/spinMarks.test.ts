import { describe, expect, it } from "vitest";
import type { TrackPoint } from "../shared/gpx";
import { DRAW_ON_MS, spinModel } from "../shared/routeSpin";
import { drawMarks, heightMarks, MARK_COUNT_MS, markInk, markShown, markText, type MarkView } from "../shared/spinMarks";
import { markHeightsIn } from "../shared/trailDistance";
import { spinExampleTrack } from "../app/data/spinExample";

/** A walk east along a line, its height at each point given, the points `step` apart in the
 *  model's units (a straight walk never comes back to a place it has been) and evenly along it. */
const walk = (heights: number[], step = 0.01) => ({
  metres: heights,
  e: heights.map((_, i) => i * step),
  n: heights.map(() => 0),
  along: heights.map((_, i) => i / (heights.length - 1)),
});
/** heights from `from` to `to` in `count` even steps, both ends included */
const ramp = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));
const summary = (marks: ReturnType<typeof heightMarks>, metres: ArrayLike<number>) => marks.map((m) => `${m.above ? "above" : "below"} ${Math.round(metres[m.at]!)}`);

describe("which highs and lows are labelled", () => {
  it("labels a climb's foot, its top and the foot of the drop after it, a high above and a low below", () => {
    const { metres, e, n, along } = walk([...ramp(1000, 2000, 50), ...ramp(1980, 1200, 40)]);
    expect(summary(heightMarks(metres, e, n, along), metres)).toEqual(["below 1000", "above 2000", "below 1200"]);
  });

  it("passes over a bump on a long climb: a turn counts only when the trail swings a good share of its relief either side", () => {
    // 2,000 m up with a 20 m dip half way: 1% of the relief, and no bend in the climb
    const { metres, e, n, along } = walk([...ramp(500, 1500, 40), ...ramp(1490, 1480, 2), ...ramp(1480, 2500, 40)]);
    expect(summary(heightMarks(metres, e, n, along), metres)).toEqual(["below 500", "above 2500"]);
  });

  it("labels more than the top and bottom of a single climb: where it eases onto a shoulder, and where it steepens again", () => {
    // steeply up 800 m, gently on 50 m along a shoulder twice as long, steeply up again 750 m
    const { metres, e, n, along } = walk([...ramp(1000, 1800, 20), ...ramp(1801.25, 1850, 40), ...ramp(1887.5, 2600, 20)]);
    expect(summary(heightMarks(metres, e, n, along), metres)).toEqual(["below 1000", "above 1800", "below 1850", "above 2600"]);
  });

  it("labels no bend on a way back: its bends are the way out's again", () => {
    // up a climb that eases onto a shoulder and steepens again, and back down the same way
    const up = [...ramp(1000, 1800, 20), ...ramp(1801.25, 1850, 40), ...ramp(1887.5, 2600, 20)];
    const heights = [...up, ...up.slice(0, -1).reverse()];
    const e = heights.map((_, i) => (i < up.length ? i : 2 * (up.length - 1) - i) * 0.01);
    const along = heights.map((_, i) => i / (heights.length - 1));
    const back = heights.map((_, i) => (i >= up.length ? 1 : 0));
    const marks = heightMarks(heights, e, e.map(() => 0), along, back);
    expect(marks.every((m) => m.at < up.length)).toBe(true);
    expect(summary(marks, heights)).toEqual(["below 1000", "above 1800", "below 1850", "above 2600"]);
  });

  it("labels a place once: a loop's end, back at its start, isn't labelled twice", () => {
    // round a circle, up one side and down the other, ending where it began
    const count = 200;
    const a = (i: number) => (i / count) * 2 * Math.PI;
    const e = Array.from({ length: count + 1 }, (_, i) => Math.sin(a(i)));
    const n = Array.from({ length: count + 1 }, (_, i) => -Math.cos(a(i)));
    const metres = Array.from({ length: count + 1 }, (_, i) => 1500 - 500 * Math.cos(a(i)));
    const along = metres.map((_, i) => i / count);
    const marks = summary(heightMarks(metres, e, n, along), metres);
    expect(marks.filter((m) => m === "below 1000")).toHaveLength(1);
    expect(marks).toContain("above 2000");
  });

  it("labels a place once where a route's ends don't quite meet: a trailhead's two lows, a label's width apart", () => {
    // out east up a climb and back down beside it, ending a tenth of the radius from where it began
    const out = ramp(1000, 2000, 51);
    const back = ramp(2000, 1010, 51).slice(1);
    const metres = [...out, ...back];
    const e = [...out.map((_, i) => i * 0.02), ...back.map((_, i) => 1 - (i + 1) * 0.02)];
    const n = [...out.map(() => 0), ...back.map(() => 0.1)];
    const along = metres.map((_, i) => i / (metres.length - 1));
    expect(summary(heightMarks(metres, e, n, along), metres)).toEqual(["below 1000", "above 2000"]);
  });

  it("labels no more than twelve, raising the swing that counts until there are few enough", () => {
    // twenty climbs of 400 m, each a little higher than the last
    const heights = Array.from({ length: 20 }, (_, k) => [...ramp(1000 + k * 30, 1400 + k * 30, 10), ...ramp(1390 + k * 30, 1010 + k * 30, 10)]).flat();
    const { metres, e, n, along } = walk(heights, 0.02);
    const marks = heightMarks(metres, e, n, along);
    expect(marks.length).toBeGreaterThan(1);
    expect(marks.length).toBeLessThanOrEqual(12);
    // in walking order
    for (let i = 1; i < marks.length; i++) expect(marks[i]!.at).toBeGreaterThan(marks[i - 1]!.at);
  });

  it("labels nothing on a route with no height to speak of", () => {
    const { metres, e, n, along } = walk([...ramp(100, 108, 30), ...ramp(108, 101, 30)]);
    expect(heightMarks(metres, e, n, along)).toEqual([]);
  });

  it("gives the Timberline Trail its eight: Sandy River at the bottom, the high point on the east side at the top", () => {
    const m = spinModel(spinExampleTrack())!;
    const feet = m.marks!.map((k) => `${k.above ? "above" : "below"} ${markHeightsIn("mi").heightOf(k.metres)}`);
    expect(feet).toEqual(["above 6090", "below 4780", "above 5540", "below 2830", "above 5910", "below 5130", "above 7330", "below 4870"]);
    // in walking order
    for (let i = 1; i < m.marks!.length; i++) expect(m.marks![i]!.at).toBeGreaterThan(m.marks![i - 1]!.at);
  });

  it("gives a route without elevation none", () => {
    const flat: TrackPoint[] = Array.from({ length: 50 }, (_, i) => ({ lat: 45 + i * 0.001, lon: -121 }));
    expect(spinModel(flat)!.marks).toBeUndefined();
  });
});

describe("how a label reads a height", () => {
  it("in feet beside miles, as a stated height is rounded, and in metres beside kilometres", () => {
    // 2,234 m is 7,329.4 ft: stated to the nearest 10, 7,330
    const feet = markHeightsIn("mi");
    expect([feet.heightOf(2234), feet.unit]).toEqual([7330, "ft"]);
    const metres = markHeightsIn("km");
    expect([metres.heightOf(2234), metres.unit]).toEqual([2234, "m"]);
    expect(markText(7330, "ft")).toBe("7330ft");
  });
});

describe("how a label comes on", () => {
  // half way along the line, which a line drawn on over DRAW_ON_MS reaches at half of it
  const half = DRAW_ON_MS / 2;

  it("isn't there until the pen reaches its point", () => {
    expect(markShown(7330, 0.5, half - 1, false, DRAW_ON_MS)).toBeNull();
    expect(markShown(7330, 0.5, half + 1, false, DRAW_ON_MS)).not.toBeNull();
  });

  it("counts up the last few per cent to its height over half a second", () => {
    const at = (ms: number) => markShown(7330, 0.5, half + ms, false, DRAW_ON_MS)!;
    expect(at(0)).toBe(7330 - 220);
    const counted = [0, 100, 200, 300, 400].map(at);
    for (let i = 1; i < counted.length; i++) expect(counted[i]!).toBeGreaterThan(counted[i - 1]!);
    expect(at(MARK_COUNT_MS)).toBe(7330);
    expect(at(60_000)).toBe(7330);
  });

  it("shows its height from the first frame on a line that appears whole, with no count", () => {
    expect(markShown(7330, 0.9, 0, true, DRAW_ON_MS)).toBe(7330);
    expect(markShown(7330, 0.9, MARK_COUNT_MS / 2, true, DRAW_ON_MS)).toBe(7330);
  });

  it("still turns over on a low height", () => {
    // 3% of 300 ft is 9; it counts at least 20
    expect(markShown(300, 0.5, half, false, DRAW_ON_MS)).toBe(300 - 20);
  });
});

describe("where a label goes", () => {
  /** a stand-in for Canvas2D that keeps what was written where, each character 10 wide and the
   *  digits 8 tall */
  const page = () => {
    const written: { text: string; x: number; y: number }[] = [];
    const ctx = {
      font: "",
      fillStyle: "",
      textAlign: "",
      textBaseline: "",
      measureText: (t: string) => ({ width: t.length * 10, actualBoundingBoxAscent: 8 }),
      fillText: (text: string, x: number, y: number) => written.push({ text, x, y }),
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, written };
  };
  // two points, a high at the middle and a low a radius east of it, seen level from the south
  const line = { e: [0, 1], n: [0, 0], u: [0.5, -0.5], along: [0.25, 0.75] };
  const marks = [
    { at: 0, metres: 2000, above: true },
    { at: 1, metres: 1000, above: false },
  ];
  const view: MarkView = { width: 1000, height: 1000, scale: 100, cx: 500, cy: 500, pitch: 0, angle: 0, lineWidth: 4 };
  const how = { ms: 60_000, whole: false, drawOnMs: DRAW_ON_MS, ...markHeightsIn("km"), ink: "#fff" };

  it("sets a high just above its point and a low just below, upright and centred on it", () => {
    const { ctx, written } = page();
    drawMarks(ctx, line, marks, view, how);
    // 22 px type: off the point by half the line and 0.45 of the type
    const gap = 2 + 0.45 * 22;
    expect(written).toEqual([
      { text: "2000m", x: 500 - 25, y: 450 - gap },
      { text: "1000m", x: 600 - 25, y: 550 + gap + 8 },
    ]);
  });

  it("turns above and below round with the camera over the top", () => {
    const { ctx, written } = page();
    drawMarks(ctx, line, marks, { ...view, pitch: Math.PI }, how);
    // seen from over the top the high point is low on the screen, and its label under it
    expect(written[0]!.y).toBeGreaterThan(550);
    expect(written[1]!.y).toBeLessThan(450);
  });

  it("keeps a label whole inside the frame where its point is near the edge", () => {
    const { ctx, written } = page();
    // the high a whisker in from the left edge and the top, the low the same from the right
    // and the bottom
    const edgeView = { ...view, cx: 10, cy: 60, scale: 980 };
    drawMarks(ctx, { e: [0, 1], n: [0, 0], u: [0.05, -0.96], along: [0.25, 0.75] }, marks, edgeView, how);
    const edge = 0.5 * 22;
    expect(written[0]).toEqual({ text: "2000m", x: edge, y: edge + 8 });
    expect(written[1]).toEqual({ text: "1000m", x: 1000 - edge - 50, y: 1000 - edge });
  });

  it("writes only the labels the pen has reached, padded so the digits count in place", () => {
    const { ctx, written } = page();
    drawMarks(ctx, line, marks, view, { ...how, ms: DRAW_ON_MS / 2, ...markHeightsIn("mi") });
    expect(written).toHaveLength(1);
    // 2,000 m is 6,560 ft; counting from 197 short, as wide as where it lands
    expect(written[0]!.text).toHaveLength("6560ft".length);
  });
});

describe("the labels' ink", () => {
  it("is the line's own", () => {
    expect(markInk("#ff6a3d", true, false)).toBe("#ff6a3d");
    expect(markInk("#ff6a3d", false, false)).toBe("#ff6a3d");
  });

  it("is black on a light ground and white on a dark one while the line is in its heart rate", () => {
    expect(markInk("#ff6a3d", true, true)).toBe("#000000");
    expect(markInk("#ff6a3d", false, true)).toBe("#ffffff");
  });
});
