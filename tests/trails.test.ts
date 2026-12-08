// The trail engine (shared/trails): reading the map's tiles into a network, matching a line
// onto it, and routing between placed points. The tiles are built in code and encoded as
// real vector tiles (tests/helpers/trailTiles.ts), laid out in metres from the north-west
// corner of a tile over Chamonix: east 0 is that tile's west edge, north 0 its north edge.
import { describe, expect, it } from "vitest";
import { cumulativeM, type LatLon } from "../shared/routeCodec";
import { fromGlobal, metresPerUnit, readTile, tilesAlong, tileTemplate, toGlobal } from "../shared/trails/tiles";
import { buildNetwork, wayCost } from "../shared/trails/network";
import { matchLine, SKETCH, TRACK } from "../shared/trails/match";
import { routeBetween } from "../shared/trails/route";
import { snapToTrails } from "../shared/trails/snap";
import { at, dense, distToLine, en, encodeTiles, networkOf, TILE, TILE_ORIGIN, tileServer, type TestWay } from "./helpers/trailTiles";

const lengthM = (pts: readonly LatLon[]) => cumulativeM(pts).at(-1)!;

/** A deterministic wobble, so a noisy line is the same noisy line on every run. */
function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 2 ** 32 - 0.5;
  };
}

describe("tiles", () => {
  it("converts between degrees and the global tile grid", () => {
    const p = { lat: 45.9237, lon: 6.8694 };
    const [x, y] = toGlobal(p);
    const back = fromGlobal(x, y);
    expect(back.lat).toBeCloseTo(p.lat, 9);
    expect(back.lon).toBeCloseTo(p.lon, 9);
    // a z14 unit is about 0.42 m at Chamonix's latitude
    expect(metresPerUnit(y)).toBeCloseTo(0.4157, 3);
  });

  it("takes the next tile over when the line comes within reach of its edge", () => {
    const nearEdge = [at(1500, -800), at(1500, -900)];
    // the tile is about 1.7 km wide: 1500 m east is ~200 m from its east edge
    expect(tilesAlong(nearEdge, 100)).toEqual([{ x: TILE.x, y: TILE.y }]);
    expect(tilesAlong(nearEdge, 300)).toContainEqual({ x: TILE.x + 1, y: TILE.y });
    // and every tile a long line crosses, not just those at its vertices
    const across = tilesAlong([at(800, -100), at(800 + 3 * 1700, -100)], 10).filter((t) => t.y === TILE.y);
    expect(across.map((t) => t.x).sort()).toEqual([TILE.x, TILE.x + 1, TILE.x + 2, TILE.x + 3]);
  });

  it("reads a tile's lines with what the network needs of them, in global units", () => {
    const pts = [at(300, -300), at(600, -400)];
    const tiles = encodeTiles([{ pts, cls: "track", layer: 1, brunnel: "bridge", foot: "no" }]);
    const ways = readTile(tiles.get(`${TILE.x}/${TILE.y}`)!, TILE);
    expect(ways).toHaveLength(1);
    expect(ways[0]).toMatchObject({ cls: "track", layer: 1, brunnel: "bridge", foot: "no", access: "", indoor: false });
    const [x, y] = toGlobal(pts[1]!);
    expect(Math.abs(ways[0]!.pts[2]! - x)).toBeLessThanOrEqual(1);
    expect(Math.abs(ways[0]!.pts[3]! - y)).toBeLessThanOrEqual(1);
    expect(readTile(new Uint8Array(), TILE)).toEqual([]);
  });

  it("asks the TileJSON for the tile URL, and refuses one on another host", async () => {
    const { fetch } = tileServer(new Map());
    expect(await tileTemplate(TILE_ORIGIN, fetch)).toBe(`${TILE_ORIGIN}/planet/20261122_test/{z}/{x}/{y}.pbf`);
    const elsewhere = tileServer(new Map(), { template: "https://evil.test/{z}/{x}/{y}.pbf" });
    await expect(tileTemplate(TILE_ORIGIN, elsewhere.fetch)).rejects.toThrow();
  });
});

describe("the network", () => {
  it("walks paths, tracks and quiet roads, and nothing a walker can't use", () => {
    const way = (cls: string, more: Partial<TestWay> = {}) => ({ pts: [], cls, layer: 0, brunnel: "", access: "", foot: "", indoor: false, ...more });
    expect(wayCost(way("path"))).toBe(1);
    expect(wayCost(way("primary"))).toBe(8);
    expect(wayCost(way("motorway"))).toBeNull();
    expect(wayCost(way("rail"))).toBeNull();
    expect(wayCost(way("path", { foot: "no" }))).toBeNull();
    expect(wayCost(way("track", { access: "no" }))).toBeNull();
    expect(wayCost(way("track", { access: "private", foot: "yes" }))).toBe(1.1);
  });

  it("joins a trail across a tile edge where its copies share vertices", () => {
    const net = networkOf([{ pts: dense([at(-300, -500), at(300, -500)]) }]);
    const [leg] = routeBetween(net, [at(-300, -500), at(300, -500)]);
    expect(leg!.onTrail).toBe(true);
    expect(lengthM(leg!.points)).toBeCloseTo(600, -1);
  });

  it("joins a trail across a tile edge where a long segment crosses the margin with no vertex in it", () => {
    const net = networkOf([{ pts: [at(-300, -500), at(300, -500)] }]);
    const [leg] = routeBetween(net, [at(-300, -500), at(300, -500)]);
    expect(leg!.onTrail).toBe(true);
    expect(lengthM(leg!.points)).toBeCloseTo(600, -1);
  });

  it("joins a path that stops a couple of metres short of another, and not one that stops well short", () => {
    const main = { pts: dense([at(200, -500), at(1000, -500)]) };
    const route = (gapM: number) =>
      routeBetween(networkOf([main, { pts: dense([at(600, -900), at(600, -500 - gapM)]) }]), [at(600, -900), at(1000, -500)], 20);
    const [joined] = route(2);
    expect(joined!.onTrail).toBe(true);
    expect(lengthM(joined!.points)).toBeCloseTo(800, -1);
    expect(route(10)[0]!.onTrail).toBe(false);
  });

  it("joins a path that ends on a road's line in the overlap of two tiles, where both tiles hold its end", () => {
    // The tile's simplification drops the road's vertex at the junction, so the path's end
    // lies on the road with nothing shared. 25 m south of the tile's north edge it is in the
    // margin of the tile above as well, so two copies of the path meet at it.
    const road = { pts: [at(300, -10), at(700, -40)], cls: "minor" };
    const path = { pts: dense([at(500, -300), at(500, -25)]) };
    const [leg] = routeBetween(networkOf([road, path]), [at(500, -300), at(700, -40)], 10);
    expect(leg!.onTrail).toBe(true);
    expect(lengthM(leg!.points)).toBeCloseTo(275 + 200, -1);
  });

  // A crossing whose shared vertex the tile kept on one line and dropped from the other: the
  // track is one straight segment, and the road's vertex (or two roads' meeting ends) lies on it.
  it.each([
    ["a road's vertex", [{ pts: [at(500, -400), at(500, -600), at(500, -800)], cls: "minor" }]],
    ["two roads' meeting ends", [{ pts: [at(500, -400), at(500, -600)], cls: "minor" }, { pts: [at(500, -600), at(500, -800)], cls: "minor" }]],
  ])("joins a line to %s lying on it", (_, roads) => {
    const track = { pts: [at(300, -600), at(700, -600)], cls: "track" };
    const [leg] = routeBetween(networkOf([track, ...roads]), [at(300, -600), at(500, -800)], 10);
    expect(leg!.onTrail).toBe(true);
    expect(lengthM(leg!.points)).toBeCloseTo(400, -1);
  });

  it("doesn't join a line to a vertex of another passing a few metres off it", () => {
    const track = { pts: [at(300, -600), at(700, -600)], cls: "track" };
    const road = { pts: [at(400, -400), at(500, -597), at(600, -400)], cls: "minor" };
    expect(routeBetween(networkOf([track, road]), [at(300, -600), at(400, -400)], 10)[0]!.onTrail).toBe(false);
  });

  it("doesn't join a path to the bridge above it", () => {
    const bridge = { pts: dense([at(200, -500), at(1000, -500)]), cls: "minor", layer: 1, brunnel: "bridge" };
    const net = networkOf([bridge, { pts: dense([at(600, -900), at(600, -502)]) }]);
    expect(routeBetween(net, [at(600, -900), at(1000, -500)], 20)[0]!.onTrail).toBe(false);
  });

  it("leaves out a way marked no entry on foot", () => {
    const net = networkOf([{ pts: dense([at(200, -500), at(1000, -500)]), foot: "no" }]);
    expect(net.n).toBe(0);
    expect(routeBetween(net, [at(200, -500), at(1000, -500)])[0]).toEqual({ points: [at(200, -500), at(1000, -500)], onTrail: false });
  });

  it("is empty for no tiles", () => {
    expect(buildNetwork([]).n).toBe(0);
  });
});

describe("routing between placed points", () => {
  it("takes a path over the shorter road beside it", () => {
    const road = { pts: dense([at(200, -800), at(1200, -800)]), cls: "minor" };
    const path = { pts: dense([at(200, -800), at(700, -900), at(1200, -800)]) };
    const [leg] = routeBetween(networkOf([road, path]), [at(200, -800), at(1200, -800)]);
    expect(leg!.onTrail).toBe(true);
    expect(Math.min(...leg!.points.map((p) => en(p).n))).toBeLessThan(-890);
  });

  it("lands a point dropped between a trail and a road on the trail, though the road is a little nearer", () => {
    const path = dense([at(200, -500), at(1200, -500)]);
    const road = dense([at(200, -520), at(1200, -520)]);
    const [leg] = routeBetween(networkOf([{ pts: path }, { pts: road, cls: "minor" }]), [at(400, -511), at(1000, -511)]);
    expect(leg!.onTrail).toBe(true);
    for (const p of leg!.points) expect(distToLine(p, path)).toBeLessThan(1);
  });

  it("draws a straight leg, off the trail, to a point with no trail near it", () => {
    const net = networkOf([{ pts: dense([at(200, -500), at(1000, -500)]) }]);
    const legs = routeBetween(net, [at(200, -500), at(1000, -500), at(1000, -1200)]);
    expect(legs.map((l) => l.onTrail)).toEqual([true, false]);
    expect(legs[1]!.points.at(-1)).toEqual(at(1000, -1200));
    // the legs meet: the straight one starts where the trail leg ended
    expect(legs[1]!.points[0]).toEqual(legs[0]!.points.at(-1));
  });
});

describe("matching a line onto the trails", () => {
  it("brings a noisy recording onto its trail, and short of its jitter", () => {
    const trail = [at(200, -500), at(1200, -500)];
    const net = networkOf([{ pts: trail }]);
    const wobble = noise(7);
    const recording: LatLon[] = [];
    for (let e = 200; e <= 1200; e += 3) recording.push(at(e, -500 + 10 * wobble()));
    expect(lengthM(recording)).toBeGreaterThan(1500);

    const m = matchLine(net, recording, TRACK);
    expect(m.coverage).toBeGreaterThan(0.99);
    expect(lengthM(m.points)).toBeGreaterThan(985);
    expect(lengthM(m.points)).toBeLessThan(1015);
    for (const p of m.points) expect(distToLine(p, trail)).toBeLessThan(1);
  });

  it("takes the path rather than the road when the line runs between them", () => {
    const path = [at(200, -500), at(1200, -500)];
    const road = [at(200, -520), at(1200, -520)];
    const net = networkOf([{ pts: path }, { pts: road, cls: "minor" }]);
    const m = matchLine(net, [at(200, -510), at(1200, -510)], TRACK);
    for (const p of m.points) expect(distToLine(p, path)).toBeLessThan(1);
  });

  it("keeps a stretch with no trail near it exactly as drawn", () => {
    const net = networkOf([{ pts: dense([at(200, -300), at(700, -300)]) }, { pts: dense([at(1000, -700), at(1500, -700)]) }]);
    const line = dense([at(200, -300), at(700, -300)], 10).concat([at(800, -500), at(900, -650)], dense([at(1000, -700), at(1500, -700)], 10));
    const m = matchLine(net, line, TRACK);
    expect(m.stretches.map((s) => s.onTrail)).toEqual([true, false, true]);
    expect(m.stretches[1]!.points).toContainEqual(at(800, -500));
    expect(m.stretches[1]!.points).toContainEqual(at(900, -650));
    expect(m.coverage).toBeGreaterThan(0.6);
    expect(m.coverage).toBeLessThan(0.85);
    // the stretches join end to end into the one line
    expect(m.stretches[1]!.points[0]).toEqual(m.stretches[0]!.points.at(-1));
    expect(m.points.length).toBe(m.stretches.reduce((n, s) => n + s.points.length, 0) - 2);
  });

  it("keeps the whole line as drawn where there are no trails at all", () => {
    const line = [at(200, -300), at(700, -300)];
    expect(matchLine(networkOf([]), line, TRACK)).toEqual({ points: line, stretches: [{ points: line, onTrail: false }], coverage: 0 });
  });

  it("follows a sketched line down the branch it takes at a fork", () => {
    const trunk = dense([at(200, -400), at(600, -400)]);
    const north = dense([at(600, -400), at(1400, -150)]);
    const south = dense([at(600, -400), at(1400, -650)]);
    const net = networkOf([{ pts: trunk }, { pts: north }, { pts: south }]);
    // drawn by hand: corners cut, and 30 m either side of the southern branch
    const sketch: LatLon[] = [];
    for (let e = 220; e <= 1380; e += 20) {
      const onSouth = e < 600 ? -400 : -400 - ((e - 600) * 250) / 800;
      sketch.push(at(e, onSouth + 30 * Math.sin(e / 90)));
    }
    const m = matchLine(net, sketch, SKETCH);
    expect(m.coverage).toBeGreaterThan(0.95);
    const beyond = m.points.filter((p) => en(p).e > 900);
    expect(beyond.length).toBeGreaterThan(10);
    for (const p of beyond) expect(distToLine(p, south)).toBeLessThan(1);
  });

  it("doesn't go back and forth along the trail where a recording stood still", () => {
    const trail = [at(200, -500), at(1200, -500)];
    const net = networkOf([{ pts: trail }]);
    // walking east, then a rest stop: the fix wanders 20-30 m back and forth along the trail
    const recording = dense([at(200, -500), at(700, -500)], 5);
    for (let k = 0; k < 12; k++) recording.push(at(700 + (k % 2 ? 0 : 28), -500 + (k % 3) - 1));
    recording.push(...dense([at(700, -500), at(1200, -500)], 5).slice(1));
    expect(lengthM(recording)).toBeGreaterThan(1300);

    const m = matchLine(net, recording, TRACK);
    expect(lengthM(m.points)).toBeGreaterThan(985);
    expect(lengthM(m.points)).toBeLessThan(1015);
  });

  it("keeps an out-and-back the line really makes, tip and all", () => {
    const main = [at(200, -800), at(1200, -800)];
    const spur = [at(700, -800), at(700, -500)];
    const net = networkOf([{ pts: dense(main) }, { pts: dense(spur) }]);
    const recording = [
      ...dense([at(200, -800), at(700, -800)], 5),
      ...dense([at(700, -800), at(700, -500)], 5).slice(1),
      ...dense([at(700, -500), at(700, -800)], 5).slice(1),
      ...dense([at(700, -800), at(1200, -800)], 5).slice(1),
    ];
    const m = matchLine(net, recording, TRACK);
    expect(Math.min(...m.points.map((p) => distToLine(at(700, -500), [p, p])))).toBeLessThan(10);
    expect(lengthM(m.points)).toBeGreaterThan(1570);
    expect(lengthM(m.points)).toBeLessThan(1630);
  });

  it("keeps all but the top of an out-and-back whose turn is lost in a rest at the summit", () => {
    const main = [at(200, -800), at(1200, -800)];
    const spur = [at(700, -800), at(700, -500)];
    const net = networkOf([{ pts: dense(main) }, { pts: dense(spur) }]);
    // up to the top, a while milling about there, and back down: the fix wanders the last
    // 25 m of the spur, so the line never visibly turns
    const summit: LatLon[] = [];
    for (let k = 0; k < 12; k++) summit.push(at(700 + (k % 3) - 1, k % 2 ? -500 : -525));
    const recording = [
      ...dense([at(200, -800), at(700, -800)], 5),
      ...dense([at(700, -800), at(700, -500)], 5).slice(1),
      ...summit,
      ...dense([at(700, -500), at(700, -800)], 5).slice(1),
      ...dense([at(700, -800), at(1200, -800)], 5).slice(1),
    ];
    const m = matchLine(net, recording, TRACK);
    // no more than the reach (40 m) lost off the top, each way
    expect(Math.max(...m.points.map((p) => en(p).n))).toBeGreaterThan(-500 - TRACK.reachM - 10);
    expect(lengthM(m.points)).toBeGreaterThan(1600 - 2 * TRACK.reachM - 20);
    expect(lengthM(m.points)).toBeLessThan(1630);
  });
});

describe("snapping a line from the map's tiles", () => {
  const trail = dense([at(-400, -500), at(900, -500)]);
  const tiles = encodeTiles([{ pts: trail }]);

  it("fetches the tiles along the line through the TileJSON's template, and matches onto them", async () => {
    const server = tileServer(tiles);
    const line = dense([at(-380, -505), at(880, -495)], 10);
    const m = await snapToTrails(line, { origin: TILE_ORIGIN, fetch: server.fetch });
    expect(m.coverage).toBeGreaterThan(0.99);
    expect(server.asked[0]).toBe(`${TILE_ORIGIN}/planet`);
    // both tiles the line crosses, and only tiles near it
    const fetched = server.asked.slice(1).map((u) => u.replace(/.*\/14\//, ""));
    expect(fetched).toContain(`${TILE.x - 1}/${TILE.y}.pbf`);
    expect(fetched).toContain(`${TILE.x}/${TILE.y}.pbf`);
    expect(fetched).not.toContain(`${TILE.x + 1}/${TILE.y}.pbf`);
    expect(fetched.every((u) => u.endsWith(".pbf"))).toBe(true);
  });

  it("fails, rather than snapping to half a network, when a tile can't be had", async () => {
    const server = tileServer(tiles, { fail: true });
    await expect(snapToTrails([at(-380, -505), at(880, -495)], { origin: TILE_ORIGIN, fetch: server.fetch })).rejects.toThrow();
  });
});
