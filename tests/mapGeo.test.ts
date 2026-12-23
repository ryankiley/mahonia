// The trip map's own geometry: the boxes it frames, and the circle of a phone's doubt.
import { describe, expect, it } from "vitest";
import { boxHas, boxOf, boxWith, circleRing, padBox, screenAt } from "~/utils/mapGeo";

const M_PER_DEG = 111_320;

describe("the boxes the map frames", () => {
  it("is the box round the points, longitude first, or none for none", () => {
    expect(boxOf([])).toBeNull();
    expect(
      boxOf([
        { lat: 45.9, lon: 6.8 },
        { lat: 45.8, lon: 7.1 },
        { lat: 46.0, lon: 6.9 },
      ]),
    ).toEqual([
      [6.8, 45.8],
      [7.1, 46.0],
    ]);
  });

  it("goes the short way round the world, over the date line where that's it", () => {
    const [pdx, hnd, kmj] = [{ lat: 45.6, lon: -122.6 }, { lat: 35.5, lon: 139.8 }, { lat: 32.8, lon: 130.9 }];
    const box = boxOf([pdx, hnd, kmj])!;
    expect(box[0]).toEqual([130.9, 32.8]);
    expect(box[1][0]).toBeCloseTo(237.4);
    expect([pdx, hnd, kmj].every((p) => boxHas(box, p))).toBe(true);
    expect(boxHas(box, { lat: 40, lon: 10 })).toBe(false);
    // held already, by either name for it
    expect(boxWith(box, pdx)).toEqual(box);
    // and lands east of Tokyo on the screen, not a world to its west
    const cam = { at: { lat: 40, lon: 184 }, zoom: 1, bearing: 0 };
    const size = { w: 400, h: 400 };
    expect(screenAt(cam, pdx, size).x).toBeGreaterThan(screenAt(cam, hnd, size).x);
    // under half the world, as it was
    expect(boxOf([{ lat: 0, lon: -80 }, { lat: 0, lon: 90 }])).toEqual([[-80, 0], [90, 0]]);
  });

  it("grows a box by a share of its own size on every side, and says what's in it", () => {
    const box = padBox(
      [
        [0, 0],
        [4, 2],
      ],
      0.25,
    );
    expect(box).toEqual([
      [-1, -0.5],
      [5, 2.5],
    ]);
    expect(boxHas(box, { lat: 2.4, lon: -0.9 })).toBe(true);
    expect(boxHas(box, { lat: 2.6, lon: 0 })).toBe(false);
  });

  it("takes a box out to hold a point, and leaves it be for one inside", () => {
    const box: [[number, number], [number, number]] = [
      [0, 0],
      [1, 1],
    ];
    expect(boxWith(box, { lat: 2, lon: -1 })).toEqual([
      [-1, 0],
      [1, 2],
    ]);
    expect(boxWith(box, { lat: 0.5, lon: 0.5 })).toEqual(box);
  });
});

describe("the circle of the phone's doubt", () => {
  const at = { lat: 45.9, lon: 6.87 };
  const ring = circleRing(at, 50, 32);

  it("is a closed ring", () => {
    expect(ring).toHaveLength(33);
    expect(ring.at(-1)![0]).toBeCloseTo(ring[0]![0], 12);
    expect(ring.at(-1)![1]).toBeCloseTo(ring[0]![1], 12);
  });

  it("is its radius from the point every way, in metres on the ground", () => {
    const cos = Math.cos((at.lat * Math.PI) / 180);
    for (const [lon, lat] of ring) {
      const m = Math.hypot((lon - at.lon) * M_PER_DEG * cos, (lat - at.lat) * M_PER_DEG);
      expect(m).toBeCloseTo(50, 6);
    }
  });

  it("is wider in degrees than tall, away from the equator", () => {
    const lons = ring.map(([lon]) => lon);
    const lats = ring.map(([, lat]) => lat);
    expect(Math.max(...lons) - Math.min(...lons)).toBeGreaterThan(Math.max(...lats) - Math.min(...lats));
  });
});

describe("where a fit would put a point", () => {
  const SIZE = { w: 400, h: 300 };
  const at = { lat: 45.9, lon: 6.9 };

  it("puts the camera's own centre in the map's middle, whichever way it faces", () => {
    for (const bearing of [0, 37, -120]) expect(screenAt({ at, zoom: 12, bearing }, at, SIZE)).toEqual({ x: 200, y: 150 });
  });

  it("puts a point to the east right of the middle facing north, and above it facing east", () => {
    // a 512px world at zoom 0, so 1/1000 of a turn east is 512 · 2^10 / 1000 px over at zoom 10
    const east = { lat: at.lat, lon: at.lon + 0.36 };
    const north = screenAt({ at, zoom: 10, bearing: 0 }, east, SIZE);
    expect(north.x - 200).toBeCloseTo(524.288, 3);
    expect(north.y).toBeCloseTo(150, 6);
    // turned to face east, what's east is up
    const turned = screenAt({ at, zoom: 10, bearing: 90 }, east, SIZE);
    expect(turned.x).toBeCloseTo(200, 6);
    expect(150 - turned.y).toBeCloseTo(524.288, 3);
  });

  it("puts a point to the north above the middle, further the higher the zoom", () => {
    const up = { lat: at.lat + 0.01, lon: at.lon };
    const y10 = screenAt({ at, zoom: 10, bearing: 0 }, up, SIZE).y;
    const y11 = screenAt({ at, zoom: 11, bearing: 0 }, up, SIZE).y;
    expect(y10).toBeLessThan(150);
    expect(150 - y11).toBeCloseTo(2 * (150 - y10), 6);
  });
});
