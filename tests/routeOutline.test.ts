// The route drawn with no map under it: what the trip map shows where MapLibre never came
// or the browser can't draw one (RouteMap's outline). North up, in the map's own projection,
// in a box that is the route's own.
import { describe, expect, it } from "vitest";
import { routeOutline } from "~/utils/routeOutline";

// about 1.5 km north-east on Mount Hood
const WALK = [
  { lat: 45.3736, lon: -121.696 },
  { lat: 45.378, lon: -121.69 },
  { lat: 45.382, lon: -121.684 },
  { lat: 45.386, lon: -121.678 },
];
const points = (d: string) => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
const box = (viewBox: string) => viewBox.split(" ").map(Number) as [number, number, number, number];

describe("a route's outline", () => {
  it("fills its own box: the longer side a thousand units, every point inside", () => {
    const o = routeOutline(WALK)!;
    const [x, y, w, h] = box(o.viewBox);
    expect([x, y]).toEqual([0, 0]);
    expect(Math.max(w, h)).toBe(1000);
    for (const [px, py] of points(o.path(WALK))) {
      expect(px).toBeGreaterThanOrEqual(0);
      expect(px).toBeLessThanOrEqual(w);
      expect(py).toBeGreaterThanOrEqual(0);
      expect(py).toBeLessThanOrEqual(h);
    }
  });

  it("is drawn north up and east right, one line from its first point", () => {
    const o = routeOutline(WALK)!;
    const d = o.path(WALK);
    expect(d).toMatch(/^M[\d. ]+(L[\d. ]+){3}$/);
    const [first, , , last] = points(d);
    // the walk ends north-east of where it starts: right of it, and above
    expect(last![0]).toBeGreaterThan(first![0]);
    expect(last![1]).toBeLessThan(first![1]);
  });

  it("is in the map's projection: a degree of latitude drawn longer than a degree of longitude, this far north", () => {
    const o = routeOutline([{ lat: 45, lon: -122 }, { lat: 46, lon: -121 }])!;
    const [, , w, h] = box(o.viewBox);
    expect(h / w).toBeCloseTo(1 / Math.cos((45.5 * Math.PI) / 180), 1);
  });

  it("draws a stretch of the route where it lies in the whole route's box", () => {
    const o = routeOutline(WALK)!;
    const whole = points(o.path(WALK));
    expect(points(o.path(WALK.slice(1, 3)))).toEqual(whole.slice(1, 3));
  });

  it("gives a route running dead north a box with some width to it", () => {
    const o = routeOutline([{ lat: 45, lon: -121 }, { lat: 45.1, lon: -121 }])!;
    const [, , w, h] = box(o.viewBox);
    expect(w).toBeGreaterThanOrEqual(1);
    expect(h).toBe(1000);
  });

  it("is nothing for a route with no extent", () => {
    expect(routeOutline([])).toBeNull();
    expect(routeOutline([WALK[0]!])).toBeNull();
    expect(routeOutline([WALK[0]!, WALK[0]!])).toBeNull();
  });
});
