import { describe, expect, it } from "vitest";
import {
  MAX_GEOMETRY_LEN,
  MAX_HIKE_GEOMETRY_LEN,
  MAX_ROUTE_POINTS,
  cumulativeM,
  decodePolyline,
  encodePolyline,
  intoPiece,
  keptForGeometry,
  nearestAlongM,
  normalizeRouteGeometry,
  pointAlong,
  routeGeometryFromPoints,
  routePieces,
  sliceAlong,
  snapAlong,
} from "../shared/polyline";
import { approxM } from "../shared/routeCodec";
import { distToLine } from "./helpers/trailTiles";

// The route's shape is the app's first stored geography, and the first value here that a
// hostile client could use to make the app draw something. These tests are mostly about
// what it REFUSES.

const MT_HOOD = { lat: 45.3735, lon: -121.6959 };
const line = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ lat: 45.3 + i * 0.001, lon: -121.7 + i * 0.001 }));

describe("encoding round-trips", () => {
  it("survives a round trip to ~1 m", () => {
    const back = decodePolyline(encodePolyline([MT_HOOD, { lat: 45.38, lon: -121.7 }]));
    expect(back[0]!.lat).toBeCloseTo(MT_HOOD.lat, 4);
    expect(back[0]!.lon).toBeCloseTo(MT_HOOD.lon, 4);
  });

  it("handles negative and crossing-zero coordinates", () => {
    const pts = [{ lat: -0.001, lon: -0.002 }, { lat: 0.001, lon: 0.002 }];
    const back = decodePolyline(encodePolyline(pts));
    expect(back[0]!.lat).toBeCloseTo(-0.001, 4);
    expect(back[1]!.lon).toBeCloseTo(0.002, 4);
  });
});

describe("normalizeRouteGeometry refuses rather than repairs", () => {
  it("takes a real encoded route", () => {
    const geo = encodePolyline(line(10));
    expect(normalizeRouteGeometry(geo)).toBe(geo);
  });

  it("rejects anything that isn't a string, or is empty", () => {
    for (const bad of [null, undefined, 42, {}, [], ""]) {
      expect(normalizeRouteGeometry(bad)).toBeUndefined();
    }
  });

  it("rejects a single point — that's a location, not a route", () => {
    expect(normalizeRouteGeometry(encodePolyline([MT_HOOD]))).toBeUndefined();
  });

  it("rejects characters outside the polyline alphabet", () => {
    expect(normalizeRouteGeometry("not a polyline!!")).toBeUndefined();
    expect(normalizeRouteGeometry(encodePolyline(line(5)) + "\u0000")).toBeUndefined();
  });

  it("rejects a value truncated mid-number rather than salvaging the prefix", () => {
    // a fragment of a route is not a shorter route; drawing one would put a confident
    // shape on screen that nothing produced
    const geo = encodePolyline(line(10));
    expect(normalizeRouteGeometry(geo.slice(0, geo.length - 1))).toBeUndefined();
  });

  it("REFUSES an out-of-range coordinate instead of clamping it", () => {
    // clamping a bad latitude to 0 puts a pin in the Gulf of Guinea and draws a line to it
    const geo = encodePolyline([MT_HOOD, { lat: 91, lon: -121.7 }]);
    expect(normalizeRouteGeometry(geo)).toBeUndefined();
    expect(normalizeRouteGeometry(encodePolyline([MT_HOOD, { lat: 45.4, lon: 181 }]))).toBeUndefined();
  });

  it("bounds the points by the length: two characters a point at the least", () => {
    // single-character deltas pack the most points into the fewest characters, and even
    // packed so, a line one point past the bound is past the length too
    const dense = Array.from({ length: MAX_ROUTE_POINTS + 1 }, (_, i) => ({
      lat: 45 + i * 0.00001,
      lon: -121 + i * 0.00001,
    }));
    expect(normalizeRouteGeometry(encodePolyline(dense))).toBeUndefined();
    expect(normalizeRouteGeometry(encodePolyline(dense.slice(0, MAX_ROUTE_POINTS / 2)))).toBeDefined();
  });

  it("holds a hike's own route to a quarter of the list's", () => {
    const winding = Array.from({ length: 6000 }, (_, i) => ({ lat: 45.3 + (i % 2) * 0.0003, lon: -121.7 + i * 0.0003 }));
    const geo = encodePolyline(winding);
    expect(geo.length).toBeGreaterThan(MAX_HIKE_GEOMETRY_LEN);
    expect(geo.length).toBeLessThan(MAX_GEOMETRY_LEN);
    expect(normalizeRouteGeometry(geo)).toBeDefined();
    expect(normalizeRouteGeometry(geo, MAX_HIKE_GEOMETRY_LEN)).toBeUndefined();
  });

  it("returns the CANONICAL encoding, so a hand-edited value can't round-trip its own shape", () => {
    const geo = encodePolyline(line(20));
    const normalized = normalizeRouteGeometry(geo)!;
    expect(normalizeRouteGeometry(normalized)).toBe(normalized);
  });
});

describe("simplification fits the budget without wasting it", () => {
  /** how far the farthest of `points` is from the stored line */
  const farthest = (points: readonly { lat: number; lon: number }[], stored: ReturnType<typeof decodePolyline>) =>
    Math.max(...points.map((p) => distToLine(p, stored)));

  it("stores a line as finely as the format holds, while it fits", () => {
    // a trail winding through 15 km, a point every 5 m: the line the map draws, which a
    // stored line off by more than the format's own metre would cut the corners of
    const trail = Array.from({ length: 3000 }, (_, i) => ({
      lat: 45.3 + (Math.sin(i / 12) * 80) / 111_195,
      lon: -121.7 + (i * 5) / 78_000,
    }));
    const stored = decodePolyline(routeGeometryFromPoints(trail)!);
    // within the tiles' own precision, about 0.4 m
    expect(farthest(trail, stored)).toBeLessThan(0.35);
  });

  it("past its bound, loosens an edit's old stretches with the new, so the new isn't left a straight line", () => {
    const old = Array.from({ length: 400 }, (_, i) => ({ lat: 45.3 + ((i % 2) * 8) / 111_195, lon: -121.7 + (i * 50) / 78_000 }));
    const end = old.at(-1)!;
    const fresh = Array.from({ length: 600 }, (_, i) => ({
      lat: end.lat + (Math.sin((i + 1) / 10) * 150) / 111_195,
      lon: end.lon + ((i + 1) * 10) / 78_000,
    }));
    const points = [...old, ...fresh];
    const fixed = Uint8Array.from(points, (_, i) => (i < old.length ? 1 : 0));
    const kept = keptForGeometry(points, fixed, 2000);
    expect(encodePolyline(kept.map((i) => points[i]!)).length).toBeLessThanOrEqual(2000);
    expect(kept.filter((i) => i >= old.length).length).toBeGreaterThan(40);
  });

  it("keeps a dense track under the point cap", () => {
    const dense = Array.from({ length: 4000 }, (_, i) => ({
      lat: 45.3 + Math.sin(i / 40) * 0.05,
      lon: -121.7 + i * 0.0002,
    }));
    const geo = routeGeometryFromPoints(dense)!;
    expect(geo).toBeDefined();
    expect(decodePolyline(geo).length).toBeLessThanOrEqual(MAX_ROUTE_POINTS);
    expect(geo.length).toBeLessThanOrEqual(MAX_GEOMETRY_LEN);
  });

  it("terminates on a track where every point is a genuine corner", () => {
    // the case the doubling loop exists for — a zigzag DP cannot thin
    const zigzag = Array.from({ length: 2000 }, (_, i) => ({
      lat: 45.3 + (i % 2) * 0.01,
      lon: -121.7 + i * 0.001,
    }));
    const geo = routeGeometryFromPoints(zigzag);
    expect(geo).toBeDefined();
    expect(decodePolyline(geo!).length).toBeLessThanOrEqual(MAX_ROUTE_POINTS);
  });

  // Douglas–Peucker's worst case is the square of the points, a line whose every split
  // peels off one point, and it was run again at each tolerance tried: a megabyte of this,
  // which a file can be written to hold and a link can hand the server, took a minute.
  it("thins a track written to be its worst case in the time a real one takes", { timeout: 15_000 }, () => {
    const worst = Array.from({ length: 60_000 }, (_, i) => ({
      lat: 10 + (i % 7) * 1e-4 + i * 1e-5,
      lon: 20 + ((i * 7919) % 100) * 1e-4,
    }));
    const started = performance.now();
    const kept = decodePolyline(routeGeometryFromPoints(worst)!);
    // generous, for a loaded machine: before it had a budget this took most of a minute
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(kept.length).toBeGreaterThan(1_000);
    expect(kept[0]).toEqual({ lat: expect.closeTo(worst[0]!.lat, 5), lon: expect.closeTo(worst[0]!.lon, 5) });
    expect(kept.at(-1)).toEqual({ lat: expect.closeTo(worst.at(-1)!.lat, 5), lon: expect.closeTo(worst.at(-1)!.lon, 5) });
  });

  it("keeps every piece's two ends on a line long enough to be thinned before it is simplified", () => {
    // 80,000 points in two pieces a degree apart
    const long = Array.from({ length: 80_000 }, (_, i) => ({ lat: 45 + (i >= 40_000 ? 1 : 0) + Math.sin(i / 300) * 0.01, lon: 6 + i * 1e-5, ...(i === 40_000 ? { jump: true as const } : {}) }));
    const pieces = routePieces(decodePolyline(routeGeometryFromPoints(long)!));
    expect(pieces).toHaveLength(2);
    for (const [k, piece] of pieces.entries()) {
      const [a, b] = [long[k * 40_000]!, long[k * 40_000 + 39_999]!];
      expect(piece[0]).toEqual({ lat: expect.closeTo(a.lat, 5), lon: expect.closeTo(a.lon, 5) });
      expect(piece.at(-1)).toEqual({ lat: expect.closeTo(b.lat, 5), lon: expect.closeTo(b.lon, 5) });
    }
  });

  it("keeps loosening for corners tens of kilometres apart, and keeps the track's two ends", () => {
    // every other point is 0.5° (about 55 km) north of its neighbours: nothing short of the
    // swing itself thins this, so the tolerance has to grow from a metre past 55 km
    const swings = Array.from({ length: 1200 }, (_, i) => ({ lat: 40 + (i % 2) * 0.5, lon: -120 + i * 0.05 }));
    const kept = decodePolyline(routeGeometryFromPoints(swings)!);
    expect(kept.length).toBeGreaterThanOrEqual(2);
    expect(kept.length).toBeLessThanOrEqual(MAX_ROUTE_POINTS);
    expect(kept[0]).toEqual({ lat: expect.closeTo(40, 5), lon: expect.closeTo(-120, 5) });
    expect(kept.at(-1)).toEqual({ lat: expect.closeTo(40.5, 5), lon: expect.closeTo(-120 + 1199 * 0.05, 5) });
  });

  it("thins a straight run to its endpoints — nothing between them is information", () => {
    // `line()` is perfectly straight, so DP is right to keep only the ends. Worth pinning:
    // it's the clearest demonstration that the budget is spent on corners, not on samples.
    expect(decodePolyline(routeGeometryFromPoints(line(20))!).length).toBe(2);
  });

  it("keeps the corners of a winding track", () => {
    // a switchback every few points, all well outside the tolerance
    const winding = Array.from({ length: 40 }, (_, i) => ({
      lat: 45.3 + (i % 2) * 0.0008,
      lon: -121.7 + i * 0.0008,
    }));
    const kept = decodePolyline(routeGeometryFromPoints(winding)!).length;
    expect(kept).toBeGreaterThan(30);
    expect(kept).toBeLessThanOrEqual(40);
  });

  it("is nothing for fewer than two points", () => {
    expect(routeGeometryFromPoints([])).toBeUndefined();
    expect(routeGeometryFromPoints([MT_HOOD])).toBeUndefined();
  });
});

describe("positions along the route — how a waypoint stores a number instead of a coordinate", () => {
  const pts = line(50);

  it("measures cumulative distance monotonically from zero", () => {
    const cum = cumulativeM(pts);
    expect(cum[0]).toBe(0);
    for (let i = 1; i < cum.length; i++) expect(cum[i]!).toBeGreaterThan(cum[i - 1]!);
  });

  it("resolves a distance back to a point on the line", () => {
    const cum = cumulativeM(pts);
    const total = cum[cum.length - 1]!;
    expect(pointAlong(pts, 0)).toEqual(pts[0]);
    const mid = pointAlong(pts, total / 2)!;
    expect(mid.lat).toBeGreaterThan(pts[0]!.lat);
    expect(mid.lat).toBeLessThan(pts[pts.length - 1]!.lat);
  });

  it("clamps a distance past either end onto the route", () => {
    const total = cumulativeM(pts).at(-1)!;
    expect(pointAlong(pts, -5_000)).toEqual(pts[0]);
    const end = pointAlong(pts, total + 5_000)!;
    expect(end.lat).toBeCloseTo(pts[pts.length - 1]!.lat, 5);
  });

  it("snaps an off-route coordinate to its nearest point ON the route", () => {
    // this is what makes a pin unable to land in the middle of a lake
    const target = pts[25]!;
    const offBy = { lat: target.lat + 0.002, lon: target.lon - 0.002 };
    const along = nearestAlongM(pts, offBy);
    const snapped = pointAlong(pts, along)!;
    const drift = Math.hypot(
      (snapped.lat - target.lat) * 111_320,
      (snapped.lon - target.lon) * 111_320,
    );
    expect(drift).toBeLessThan(400);
    const cum = cumulativeM(pts);
    expect(along).toBeGreaterThanOrEqual(0);
    expect(along).toBeLessThanOrEqual(Math.ceil(cum[cum.length - 1]!));
  });
});

describe("a precomputed spine is an optimisation, not a different answer", () => {
  // The map walks the same route hundreds of times per interaction and hands every
  // walker one cumulativeM() rather than letting each re-sum the route. That only
  // holds if the two paths agree exactly — so this pins them against each other,
  // including the ends where clamping happens and a span that crosses stored points.
  const pts = Array.from({ length: 30 }, (_, i) => ({
    lat: 45.3 + Math.sin(i / 3) * 0.004,
    lon: -121.7 + i * 0.0009,
  }));
  const cum = cumulativeM(pts);
  const total = cum[cum.length - 1]!;

  it("pointAlong agrees at every distance, clamped ends included", () => {
    for (const m of [-100, 0, 1, total / 3, total / 2, total - 1, total, total + 100]) {
      expect(pointAlong(pts, m, cum)).toEqual(pointAlong(pts, m));
    }
  });

  it("sliceAlong agrees, ends and inner points alike", () => {
    expect(sliceAlong(pts, total * 0.2, total * 0.7, cum)).toEqual(sliceAlong(pts, total * 0.2, total * 0.7));
    expect(sliceAlong(pts, -50, total + 50, cum)).toEqual(sliceAlong(pts, -50, total + 50));
    expect(sliceAlong(pts, 10, 10, cum)).toEqual([]);
  });

  it("nearestAlongM agrees for a point off the line", () => {
    const off = { lat: pts[12]!.lat + 0.001, lon: pts[12]!.lon - 0.0005 };
    expect(nearestAlongM(pts, off, cum)).toBe(nearestAlongM(pts, off));
  });
});

// A day's walk is placed by its two ends, picked by name from the place search, so they
// are rarely on the line: the village centre, the bus stop. And a loop passes its start
// twice, so the nearest pass isn't always the one the day means.
describe("snapAlong: where a picked place meets the route", () => {
  // out along the equator for 20 steps of 0.001° (~111 m each) and back again
  const there = Array.from({ length: 21 }, (_, i) => ({ lat: 0, lon: i * 0.001 }));
  const outAndBack = [...there, ...there.slice(0, -1).reverse()];
  const total = cumulativeM(outAndBack).at(-1)!;

  it("reads how far along and how far off the line a place is", () => {
    const got = snapAlong(there, { lat: 0.0005, lon: 0.01 })!;
    expect(got.alongM).toBeGreaterThan(1100);
    expect(got.alongM).toBeLessThan(1125);
    expect(got.offM).toBeGreaterThan(50);
    expect(got.offM).toBeLessThan(60);
  });

  it("takes the first pass by a place the route passes twice, and the later one after a start", () => {
    const start = { lat: 0.0002, lon: 0 };
    expect(snapAlong(outAndBack, start)!.alongM).toBeLessThan(5);
    // where the walk ends, looked for after where it started: the finish, not the start
    expect(snapAlong(outAndBack, start, undefined, 1000)!.alongM).toBeGreaterThan(total - 5);
    const mid = { lat: 0, lon: 0.005 };
    expect(snapAlong(outAndBack, mid)!.alongM).toBeLessThan(total / 2);
    expect(snapAlong(outAndBack, mid, undefined, total / 2)!.alongM).toBeGreaterThan(total / 2);
  });

  it("has nothing to say without a line", () => {
    expect(snapAlong([{ lat: 0, lon: 0 }], { lat: 0, lon: 0 })).toBeNull();
    expect(snapAlong(there, { lat: 0, lon: 0 }, undefined, total * 2)).toBeNull();
  });
});

describe("intoPiece", () => {
  it("counts from the start of the piece a distance is on, and from the route's on one piece", () => {
    const jumps = [13476.3, 20384];
    expect([500, 15000, 25215].map((m) => Math.round(intoPiece(jumps, m)))).toEqual([500, 1524, 4831]);
    expect(intoPiece([], 25215)).toBe(25215);
  });

  it("reads a day's end at a break as that hike's length", () => {
    // a range is in whole metres, so it can sit a fraction past the break
    for (const m of [13476, 13477]) expect(Math.round(intoPiece([13476.3], m, "end"))).toBe(m);
  });
});
