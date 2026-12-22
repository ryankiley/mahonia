// A route in separate pieces: two areas with no walk between them (the Kuju and Aso ranges in
// Kyushu), one list's route. Each is drawn and measured on its own, and nothing the app says of
// the route counts the 40 km of road between them.
import { describe, expect, it } from "vitest";
import { lineFeature } from "../app/utils/mapGeo";
import { routeOutline } from "../app/utils/routeOutline";
import { dayFactsForRanges } from "../shared/dayFacts";
import { geoJsonPoints, gpxPoints, gpxStats } from "../shared/gpx";
import { hikeReadings } from "../shared/hikeReadings";
import { hikeStretches, mainLine } from "../shared/hikes";
import { applyOps, seedRouteEnds } from "../shared/ops";
import {
  cumulativeM,
  decodePolyline,
  encodePolyline,
  joinPieces,
  jumpsAlongM,
  jumpsOnTrailM,
  MAX_ROUTE_PIECES,
  nearestAlongM,
  normalizeRouteGeometry,
  pointAlong,
  routeGeometryFromPoints,
  routePieces,
  sliceAlong,
  snapAlong,
} from "../shared/polyline";
import { CLIMB_SAMPLE_M, dayClimbsForRanges, elevationAt, gradeSeries, pieceBreaks, profileOfPieces, profileStretch } from "../shared/profile";
import { isLoop, type LatLon } from "../shared/routeCodec";
import { daysOrder, pieceDays, pieceOps, piecesOfDays } from "../shared/routeDays";
import { reshape, RouteEditor, spliceHeights } from "../shared/routeEdit";
import { pinsOnKept, routeFromSegments, routeSegments } from "../shared/routeSegments";
import { tripDayRanges } from "../shared/tripDay";
import type { TripDay, Waypoint } from "../shared/types";
import { blankState } from "./helpers/list";
import { at as P, lengthM } from "./helpers/trailTiles";
import { parseXml as xml } from "./helpers/xml";

/** a line east from (e, n) metres, a point every 100 m, `m` long */
const line = (e: number, n: number, m: number): LatLon[] => Array.from({ length: m / 100 + 1 }, (_, i) => P(e + i * 100, n));
const KUJU = line(0, 0, 3000);
/** 40 km south */
const ASO = line(5000, -40_000, 2000);
const BOTH: LatLon[] = joinPieces([KUJU, ASO]);
const GEO = encodePolyline(BOTH);
const near = (a: LatLon | null | undefined, b: LatLon) => !!a && Math.abs(a.lat - b.lat) < 2e-5 && Math.abs(a.lon - b.lon) < 2e-5;

describe("the stored line", () => {
  it("holds each piece whole, and gives them back apart", () => {
    const back = decodePolyline(GEO);
    expect(routePieces(back).map((p) => p.length)).toEqual([KUJU.length, ASO.length]);
    expect(encodePolyline(back)).toBe(GEO);
    expect(normalizeRouteGeometry(GEO)).toBe(GEO);
    expect(routePieces(decodePolyline(routeGeometryFromPoints(BOTH)!))).toHaveLength(2);
  });

  it("is what it always was for a route of one line", () => {
    const one = encodePolyline(KUJU);
    expect(one).not.toContain(",");
    expect(joinPieces([KUJU])).toEqual(KUJU);
    expect(decodePolyline(one).some((p) => "jump" in p)).toBe(false);
    expect(jumpsAlongM(KUJU)).toEqual([]);
  });

  it("refuses a piece that isn't a line, and more pieces than a trip has days", () => {
    const [a, b] = GEO.split(",") as [string, string];
    expect(normalizeRouteGeometry(`${a},`)).toBeUndefined();
    expect(normalizeRouteGeometry(`${a},,${b}`)).toBeUndefined();
    expect(normalizeRouteGeometry(`${a},${encodePolyline([ASO[0]!])}`)).toBeUndefined();
    const short = encodePolyline(KUJU.slice(0, 2));
    expect(normalizeRouteGeometry(Array(MAX_ROUTE_PIECES).fill(short).join(","))).toBeTruthy();
    expect(normalizeRouteGeometry(Array(MAX_ROUTE_PIECES + 1).fill(short).join(","))).toBeUndefined();
  });

  it("is a line in pieces, never a loop, however near its two far ends are", () => {
    expect(isLoop(joinPieces([line(0, 0, 1000), line(0, 10, 1000).reverse()]))).toBe(false);
  });

  it("comes with one trailhead and one finish, the finish at the end of the last piece", () => {
    const state = blankState({});
    applyOps(state, [{ t: "setMeta", patch: { routeGeometry: GEO } }]);
    expect(state.routeGeometry).toBe(GEO);
    expect(state.waypoints?.map((w) => [w.kind, w.alongM])).toEqual([
      ["trailhead", 0],
      ["end", Math.round(lengthM(BOTH))],
    ]);
    expect(seedRouteEnds(GEO)).toHaveLength(2);
  });
});

describe("a distance along it", () => {
  it("counts the pieces and nothing between them", () => {
    expect(lengthM(BOTH)).toBeCloseTo(lengthM(KUJU) + lengthM(ASO), 6);
    expect(jumpsAlongM(BOTH)).toEqual([lengthM(KUJU)]);
  });

  it("at the break is one piece's end, or the next one's start when asked for what follows", () => {
    const [jump] = jumpsAlongM(BOTH) as [number];
    expect(near(pointAlong(BOTH, jump), KUJU.at(-1)!)).toBe(true);
    expect(near(pointAlong(BOTH, jump, undefined, true), ASO[0]!)).toBe(true);
    expect(lengthM([pointAlong(BOTH, jump + 500)!, P(5500, -40_000)])).toBeLessThan(5);
  });

  it("cuts into days that each start on their own ground", () => {
    const [jump] = jumpsAlongM(BOTH) as [number];
    const first = sliceAlong(BOTH, 0, jump);
    const second = sliceAlong(BOTH, jump, lengthM(BOTH));
    expect(near(first.at(-1), KUJU.at(-1)!)).toBe(true);
    expect(near(second[0], ASO[0]!)).toBe(true);
    expect(second.some((p, i) => i > 0 && p.jump)).toBe(false);
    // a rounding error either side of the break is the same day
    expect(near(sliceAlong(BOTH, jump - 1e-7, lengthM(BOTH))[0], ASO[0]!)).toBe(true);
    // one that walks on both keeps the break
    expect(routePieces(sliceAlong(BOTH, jump - 500, jump + 500))).toHaveLength(2);
  });

  it("puts a place on the piece it is by, never on the way between them", () => {
    const total = lengthM(BOTH);
    // 20 km from either, on the straight line from one to the other
    for (const [place, piece] of [[P(3900, -19_000), KUJU.at(-1)!], [P(4100, -21_000), ASO[0]!]] as const) {
      const m = nearestAlongM(BOTH, place);
      const on = pointAlong(BOTH, m)!;
      expect(Math.abs(lengthM([on, piece]))).toBeLessThan(2);
      expect(snapAlong(BOTH, place, undefined, 0, total)!.alongM).toBe(m);
    }
    // the second piece's own start reads as on the second piece, once rounded to a metre
    expect(lengthM([pointAlong(BOTH, nearestAlongM(BOTH, ASO[0]!))!, ASO[0]!])).toBeLessThan(2);
  });
});

describe("drawn", () => {
  it("as separate lines", () => {
    expect(lineFeature(KUJU).geometry.type).toBe("LineString");
    const both = lineFeature(BOTH).geometry;
    expect(both.type).toBe("MultiLineString");
    expect(both.coordinates).toHaveLength(2);
    expect((both.coordinates as number[][][])[1]![0]).toEqual([ASO[0]!.lon, ASO[0]!.lat]);
  });

  it("as separate strokes of the route's outline", () => {
    expect(routeOutline(KUJU)!.path(KUJU).match(/M/g)).toHaveLength(1);
    expect(routeOutline(BOTH)!.path(BOTH).match(/M/g)).toHaveLength(2);
  });
});

// Kuju climbs from 1,000 m to 1,300; Aso starts at 500 and climbs to 700
const LENGTHS = [lengthM(KUJU), lengthM(ASO)];
/** a steady 10% up from `from`, every CLIMB_SAMPLE_M over `m` metres and at its end */
const uphill = (from: number, m: number) => Array.from({ length: Math.ceil(m / CLIMB_SAMPLE_M) + 1 }, (_, i) => from + Math.min(m, i * CLIMB_SAMPLE_M) / 10);
const HEIGHTS = [uphill(1000, LENGTHS[0]!), uphill(500, LENGTHS[1]!)];
const TOTAL = LENGTHS[0]! + LENGTHS[1]!;
const JUMPS = [LENGTHS[0]!];

describe("its climb", () => {
  const ground = profileOfPieces(HEIGHTS, LENGTHS);
  const ranges = [
    { fromM: 0, toM: LENGTHS[0]! },
    { fromM: LENGTHS[0]!, toM: TOTAL },
  ];

  it("is each piece's own: the drop from one area to the next is nobody's", () => {
    expect(ground.ascentM).toBeGreaterThan(450);
    expect(ground.ascentM).toBeLessThanOrEqual(500);
    expect(ground.descentM).toBe(0);
    expect(ground.profile).toHaveLength(240);
    const days = dayClimbsForRanges(ground.profile, ranges, TOTAL, ground.ascentM, JUMPS);
    expect(days.map((d) => d.descentM)).toEqual([0, 0]);
    expect(days[0]!.ascentM + days[1]!.ascentM).toBeGreaterThan(440);
    expect(days[0]!.ascentM).toBeGreaterThan(days[1]!.ascentM);
    // read as one line, the same heights drop 800 m that nobody walks
    expect(dayClimbsForRanges(ground.profile, [{ fromM: 0, toM: TOTAL }], TOTAL, ground.ascentM)[0]!.descentM).toBeGreaterThan(500);
    expect(dayClimbsForRanges(ground.profile, [{ fromM: 0, toM: TOTAL }], TOTAL, ground.ascentM, JUMPS)[0]!.descentM).toBe(0);
  });

  it("has a height either side of the break and none between", () => {
    expect(elevationAt(ground.profile, TOTAL, JUMPS[0]!, JUMPS)).toBeGreaterThan(1290);
    expect(elevationAt(ground.profile, TOTAL, JUMPS[0]!, JUMPS, true)).toBeLessThan(510);
    expect(Math.min(...profileStretch(ground.profile, TOTAL, 0, JUMPS[0]!, JUMPS))).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...profileStretch(ground.profile, TOTAL, JUMPS[0]!, TOTAL, JUMPS))).toBeLessThan(705);
  });

  it("is as steep as each piece is, with no cliff at the break", () => {
    const steepest = (breaks?: ReadonlySet<number>) => Math.max(...gradeSeries(ground.profile, TOTAL, breaks).map(Math.abs));
    expect(steepest()).toBeGreaterThan(100);
    expect(steepest(pieceBreaks(240, JUMPS, TOTAL))).toBeLessThan(15);
  });

  it("gives each day its own camp, high point and steepest stretch", () => {
    const [one, two] = dayFactsForRanges(ground.profile, TOTAL, ranges, ground.ascentM, JUMPS);
    expect(one!.campM).toBeGreaterThan(1290);
    expect(one!.descent).toBeUndefined();
    expect(Math.abs(one!.steepest!.gradePct)).toBeLessThan(15);
    expect(two!.highM).toBeLessThan(705);
    expect(two!.descent).toBeUndefined();
    expect(Math.abs(two!.steepest!.gradePct)).toBeLessThan(15);
  });
});

const day = (id: string, over: Partial<TripDay> = {}): TripDay => ({ id, sortOrder: Number(id.slice(1)), ...over });

describe("a day with no distance of its own", () => {
  const [a, b] = LENGTHS.map(Math.round) as [number, number];
  const ranges = (days: Parameters<typeof tripDayRanges>[0], route = BOTH) =>
    tripDayRanges(days, route).map((r) => [Math.round(r.fromM), Math.round(r.toM), ...(r.piece ? ["piece"] : [])]);

  it("walks one piece, the next day the next", () => {
    expect(ranges([{}, {}, {}])).toEqual([
      [0, a, "piece"],
      [a, a + b, "piece"],
      [a + b, a + b],
    ]);
  });

  it("isn't a rest day, which walks none", () => {
    expect(ranges([{ rest: true }, {}, { rest: true }, {}])).toEqual([
      [0, 0],
      [0, a, "piece"],
      [a, a],
      [a, a + b, "piece"],
    ]);
  });

  it("walks the rest of a piece the day before stopped part-way along", () => {
    expect(ranges([{ distanceM: 1000 }, {}, {}])).toEqual([
      [0, 1000],
      [1000, a, "piece"],
      [a, a + b, "piece"],
    ]);
  });

  it("starts where the piece does after a day typed to the end of the one before, to the metre", () => {
    const [jump] = jumpsAlongM(BOTH) as [number];
    // a day's distance is whole metres and a piece's end isn't: a metre short, or over, is there
    for (const distanceM of [Math.floor(jump), Math.ceil(jump)]) {
      const [one, two] = tripDayRanges([{ distanceM }, {}], BOTH);
      expect(one!.toM).toBe(jump);
      expect(two!.fromM).toBe(jump);
      const facts = dayFactsForRanges(profileOfPieces(HEIGHTS, LENGTHS).profile, TOTAL, [one!, two!], 500, JUMPS);
      expect(facts[0]!.campM).toBeGreaterThan(1290);
      expect(facts[1]!.highM).toBeLessThan(705);
    }
  });

  it("starts on the next piece where the day before left only a sliver of its own, which is that day's", () => {
    expect(ranges([{ distanceM: a - 150 }, {}])).toEqual([
      [0, a],
      [a, a + b, "piece"],
    ]);
    // a day typed on across the sliver walks it itself
    expect(ranges([{ distanceM: a - 150 }, { distanceM: 1000 }])).toEqual([
      [0, a - 150],
      [a - 150, a + 850],
    ]);
  });

  it("still owns no ground on a route of one line", () => {
    expect(ranges([{}, {}], KUJU)).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("reads its distance and climb off its piece", () => {
    const { profile, ascentM } = profileOfPieces(HEIGHTS, LENGTHS);
    const days = [day("d1"), day("d2")];
    const stretches = hikeStretches(days, { main: BOTH, trailM: Math.round(TOTAL), routes: new Map() });
    const readings = hikeReadings(days, stretches, { main: { points: BOTH, trailM: Math.round(TOTAL), jumpsM: jumpsOnTrailM(BOTH, Math.round(TOTAL)), profile, ascentM }, routes: new Map() });
    expect(readings.map((r) => Math.round(r.distanceM! / 10) * 10)).toEqual(LENGTHS.map((m) => Math.round(m / 10) * 10));
    expect(readings[0]!.ascentM).toBeGreaterThan(250);
    expect(readings[1]!.ascentM).toBeLessThan(230);
    expect(readings.map((r) => r.descentM ?? 0)).toEqual([0, 0]);
  });
});

// "The Kuju on days 2 and 3, the Aso on day 4", which no one day's distance can say.
describe("days that say which segments they walk", () => {
  const TRIP = [{}, { pieces: [0] }, { pieces: [0] }, { pieces: [1] }];
  const ranges = (days: Parameters<typeof tripDayRanges>[0]) => tripDayRanges(days, BOTH).map((r) => [Math.round(r.fromM), Math.round(r.toM)]);
  const kuju = Math.round(lengthM(KUJU));
  const all = Math.round(lengthM(KUJU) + lengthM(ASO));

  it("share one between them, and a day that says none walks nothing", () => {
    expect(ranges(TRIP)).toEqual([[0, 0], [0, kuju / 2], [kuju / 2, kuju], [kuju, all]].map((r) => r.map(Math.round)));
  });

  it("share it by a distance typed on either day, never past its end", () => {
    expect(ranges([{}, { pieces: [0], distanceM: 1000 }, { pieces: [0] }, { pieces: [1] }])[2]).toEqual([1000, kuju]);
    expect(ranges([{}, { pieces: [0] }, { pieces: [0], distanceM: 1000 }, { pieces: [1] }])[1]).toEqual([0, kuju - 1000]);
    expect(ranges([{}, { pieces: [0], distanceM: 9000 }, {}, { pieces: [1] }])).toEqual([[0, 0], [0, kuju], [kuju, kuju], [kuju, all]]);
  });

  it("read back as each segment's days, said or worked out", () => {
    const spans = [{ fromM: 0, toM: kuju }, { fromM: kuju, toM: all }];
    expect(pieceDays(TRIP, spans, [])).toEqual([[1, 2], [3]]);
    const blank = [{}, {}];
    expect(pieceDays(blank, spans, tripDayRanges(blank, BOTH))).toEqual([[0], [1]]);
    expect(piecesOfDays([[1, 2], [3]], 4)).toEqual([[], [0], [0], [1]]);
    // written to the list: only the days it changes, the ones not stored yet made first
    const ops = pieceOps([[0, 1], [2]], { days: [{ id: "a", sortOrder: 0, pieces: [0] }, { id: "b", sortOrder: 1 }] });
    expect(ops).toEqual([
      { t: "addDay", day: { id: expect.any(String), sortOrder: 2 } },
      { t: "updateDay", id: "b", patch: { pieces: [0] } },
      { t: "updateDay", id: (ops[0] as { day: { id: string } }).day.id, patch: { pieces: [1] } },
    ]);
  });

  it("order the segments as they're walked, one with no day staying after the one it follows", () => {
    expect(daysOrder([[1, 2], [3]])).toEqual([0, 1]);
    expect(daysOrder([[3], [0], []])).toEqual([1, 2, 0]);
    expect(daysOrder([[], [], []])).toEqual([0, 1, 2]);
  });

  it("are kept with the list, and go with the line they were said of", () => {
    const made = applyOps({ ...blankState(), routeGeometry: GEO }, [
      { t: "addDay", day: { id: "d", sortOrder: 0 } },
      { t: "updateDay", id: "d", patch: { pieces: [1, 0, 1, -3, 2.5, 900] } },
    ]);
    expect(made.days![0]!.pieces).toEqual([0, 1]);
    expect(applyOps(structuredClone(made), [{ t: "setMeta", patch: { routeGeometry: GEO } }]).days![0]!.pieces).toEqual([0, 1]);
    expect(applyOps(structuredClone(made), [{ t: "setMeta", patch: { routeGeometry: encodePolyline(KUJU) } }]).days![0]!.pieces).toBeUndefined();
    expect(applyOps(structuredClone(made), [{ t: "updateDay", id: "d", patch: { pieces: [] } }]).days![0]!.pieces).toBeUndefined();
  });
});

describe("a day that walks in both areas", () => {
  it("has a chart that breaks between them, and is no steeper than either", () => {
    const { profile, ascentM } = profileOfPieces(HEIGHTS, LENGTHS);
    const main = mainLine({ routeGeometry: GEO, trailDistanceM: Math.round(TOTAL), trailProfile: profile.join(","), trailAscentM: ascentM })!;
    // the last 500 m of the first area and the first kilometre of the second
    const days = [day("d1", { distanceM: Math.round(LENGTHS[0]!) - 500 }), day("d2", { distanceM: 1500 })];
    const stretches = hikeStretches(days, { main: BOTH, trailM: main.trailM, routes: new Map() });
    const [one, two] = hikeReadings(days, stretches, { main, routes: new Map() }).map((r) => r.profile!);
    expect(one!.jumpsM).toEqual([]);
    expect(two!.jumpsM).toHaveLength(1);
    expect(two!.jumpsM[0]! / 500).toBeCloseTo(1, 1);
    const [length] = two!.lengthsM;
    const steepest = (breaks?: ReadonlySet<number>) => Math.max(...gradeSeries(two!.profile, length, breaks).map(Math.abs));
    expect(steepest()).toBeGreaterThan(100);
    expect(steepest(pieceBreaks(two!.profile.length, two!.jumpsM, length))).toBeLessThan(15);
  });
});

describe("a file of several tracks", () => {
  const pt = (tag: string) => (p: LatLon, ele: number) => `<${tag} lat="${p.lat}" lon="${p.lon}"><ele>${ele}</ele></${tag}>`;
  const trk = (...segs: string[]) => `<trk>${segs.map((s) => `<trkseg>${s}</trkseg>`).join("")}</trk>`;
  const kuju = KUJU.map((p, i) => pt("trkpt")(p, 1000 + i * 10));
  const aso = ASO.map((p, i) => pt("trkpt")(p, 500 + i * 10));
  const gpx = (body: string) => xml(`<gpx xmlns="http://www.topografix.com/GPX/1/1">${body}</gpx>`);

  it("is a route of as many pieces, its distance and climb without the way between", () => {
    const points = gpxPoints(gpx(trk(kuju.join("")) + trk(aso.join(""))));
    expect(routePieces(points)).toHaveLength(2);
    const stats = gpxStats(points)!;
    expect(stats.distanceM / TOTAL).toBeCloseTo(1, 2);
    expect(stats.ascentM).toBeGreaterThan(450);
    expect(stats.ascentM).toBeLessThanOrEqual(500);
    expect(stats.descentM).toBe(0);
  });

  it("keeps one track's own segments one line: a recorder paused is still the same walk", () => {
    const points = gpxPoints(gpx(trk(kuju.slice(0, 15).join(""), kuju.slice(15).join(""))));
    expect(routePieces(points)).toHaveLength(1);
    expect(points).toHaveLength(KUJU.length);
  });

  it("leaves out a track of one point, and joins none it has to", () => {
    expect(routePieces(gpxPoints(gpx(trk(kuju.join("")) + trk(aso[0]!) + trk(aso.join("")))))).toHaveLength(2);
    const many = Array.from({ length: MAX_ROUTE_PIECES + 5 }, (_, i) => trk(line(0, i * 1000, 200).map((p) => pt("trkpt")(p, 1)).join(""))).join("");
    const points = gpxPoints(gpx(many));
    expect(routePieces(points)).toHaveLength(MAX_ROUTE_PIECES);
    expect(points).toHaveLength((MAX_ROUTE_PIECES + 5) * 3);
  });

  it("is read from routes, from KML placemarks and from GeoJSON features alike", () => {
    const rte = (pts: LatLon[]) => `<rte>${pts.map((p) => pt("rtept")(p, 1)).join("")}</rte>`;
    expect(routePieces(gpxPoints(gpx(rte(KUJU) + rte(ASO))))).toHaveLength(2);
    const mark = (pts: LatLon[]) => `<Placemark><LineString><coordinates>${pts.map((p) => `${p.lon},${p.lat}`).join(" ")}</coordinates></LineString></Placemark>`;
    expect(routePieces(gpxPoints(xml(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${mark(KUJU)}${mark(ASO)}</Document></kml>`)))).toHaveLength(2);
    const feature = (coordinates: unknown, type = "LineString") => ({ type: "Feature", properties: {}, geometry: { type, coordinates } });
    const coords = (pts: LatLon[]) => pts.map((p) => [p.lon, p.lat]);
    const collection = (...features: unknown[]) => ({ type: "FeatureCollection", features });
    expect(routePieces(geoJsonPoints(collection(feature(coords(KUJU)), feature(coords(ASO)))))).toHaveLength(2);
    expect(routePieces(geoJsonPoints(collection(feature([coords(KUJU.slice(0, 9)), coords(KUJU.slice(9))], "MultiLineString"))))).toHaveLength(1);
  });
});

describe("the route pen", () => {
  const edit = (run: (ed: RouteEditor) => void, route = BOTH) => {
    const ed = new RouteEditor(route);
    ed.begin();
    run(ed);
    ed.commit();
    return ed;
  };
  const saved = (ed: RouteEditor) => reshape(ed.oldLine, ed.apart(), Math.round(lengthM(ed.oldLine)));
  const lengths = (geometry: string) => routePieces(decodePolyline(geometry)).map((p) => Math.round(lengthM(p) / 100) * 100);

  it("opens a route in pieces unchanged, and gives it back so", () => {
    const ed = new RouteEditor(BOTH);
    expect(ed.edited).toBe(false);
    expect(ed.ends()).toHaveLength(2);
    expect(saved(ed).geometry).toBe(GEO);
    expect(saved(ed).trailM).toBe(Math.round(TOTAL));
  });

  it("moves a piece's end without reaching for the other piece", () => {
    const { to } = new RouteEditor(BOTH).ends()[0]!;
    const ed = edit((e) => {
      const through = e.through(to, P(3200, 100));
      expect(through).toHaveLength(2);
      e.move(to, [{ points: through, onTrail: false }]);
    });
    const pieces = routePieces(decodePolyline(saved(ed).geometry));
    expect(pieces).toHaveLength(2);
    expect(near(pieces[0]!.at(-1), P(3200, 100))).toBe(true);
    expect(near(pieces[1]![0], ASO[0]!)).toBe(true);
    expect(ed.around(to)).toBeNull();
  });

  it("parts the route where a stretch rubbed out was left apart", () => {
    const ed = edit((e) => e.erase(1000, 2000));
    expect(ed.gaps).toBe(1);
    const r = saved(ed);
    expect(lengths(r.geometry)).toEqual([1000, 1000, 2000]);
    expect(r.trailM).toBeCloseTo(4000, -2);
    // a pin on each side stays where it stood, and one on the ground rubbed out goes to its edge
    const at = r.carry([500, 1500, 2500, 3500]);
    const places = at.map((m) => pointAlong(decodePolyline(r.geometry), m));
    expect(near(places[0], P(500, 0))).toBe(true);
    expect(lengthM([places[1]!, P(1000, 0)])).toBeLessThan(2);
    expect(lengthM([places[2]!, P(2500, 0)])).toBeLessThan(2);
    expect(lengthM([places[3]!, P(5500, -40_000)])).toBeLessThan(5);
  });

  it("takes a piece rubbed out whole off the route, and its break with it", () => {
    const first = edit((e) => e.erase(0, LENGTHS[0]!));
    expect(lengths(saved(first).geometry)).toEqual([2000]);
    const second = edit((e) => e.erase(LENGTHS[0]!, TOTAL));
    expect(lengths(saved(second).geometry)).toEqual([3000]);
    second.undo();
    expect(second.edited).toBe(false);
  });

  it("joins two pieces only by a line drawn between them", () => {
    const ed = edit((e) => {
      const [a, b] = e.ends() as [{ from: number; to: number }, { from: number; to: number }];
      e.replace(a.to, b.from, [{ points: [KUJU.at(-1)!, ASO[0]!], onTrail: false }]);
    });
    const r = saved(ed);
    expect(routePieces(decodePolyline(r.geometry))).toHaveLength(1);
    expect(r.trailM).toBeGreaterThan(40_000);
  });

  it("adds a line drawn clear of the route as a piece of its own", () => {
    const r = saved(edit((e) => e.addPiece([{ points: ASO, onTrail: true }]), KUJU));
    expect(lengths(r.geometry)).toEqual([3000, 2000]);
    // a day that ended where the route did still does
    expect(r.carryTrail(LENGTHS[0]!)).toBeCloseTo(LENGTHS[0]!, -1);
  });

  it("keeps each piece's heights through an edit to the other", () => {
    const { profile, ascentM, descentM } = profileOfPieces(HEIGHTS, LENGTHS);
    const ed = edit((e) => e.erase(0, 1000));
    const r = saved(ed);
    const out = spliceHeights(r, { profile, trailM: Math.round(TOTAL), ascentM, descentM }, r.runs.map(() => []), [[uphill(1000, 1000)]]);
    expect(out.descentM).toBe(0);
    expect(out.ascentM).toBeLessThan(ascentM - 80);
    expect(out.profile[0]).toBeCloseTo(1100, -1);
    expect(out.profile.at(-1)).toBeCloseTo(700, -1);
    // nothing between the two areas' heights
    expect(out.profile.filter((h) => h > 705 && h < 1095)).toEqual([]);
  });
});

describe("a route's segments", () => {
  const { profile, ascentM, descentM } = profileOfPieces(HEIGHTS, LENGTHS);
  const route = { routeGeometry: GEO, trailDistanceM: Math.round(TOTAL), trailProfile: profile.join(","), trailAscentM: ascentM, trailDescentM: descentM };

  it("are measured one by one, and one line is one of them", () => {
    const both = routeSegments(mainLine(route));
    expect(both.map((s) => Math.round((s.toM - s.fromM) / 100) * 100)).toEqual([3000, 2000]);
    expect(both.map((s) => s.descentM)).toEqual([0, 0]);
    const one = routeSegments(mainLine({ routeGeometry: encodePolyline(KUJU), trailDistanceM: 3100, trailAscentM: 301, trailDescentM: 7 }));
    expect(one).toMatchObject([{ fromM: 0, toM: 3100, ascentM: 301, descentM: 7 }]);
    expect(routeSegments(mainLine({}))).toEqual([]);
  });

  it("make the same route put back together, and another in another order", () => {
    const both = routeSegments(mainLine(route)).map((s, kept) => ({ ...s, kept }));
    const same = routeFromSegments(both)!;
    expect(same.routeGeometry).toBe(GEO);
    expect(same.trailDistanceM).toBe(route.trailDistanceM);
    expect(Math.abs(same.trailAscentM - ascentM)).toBeLessThanOrEqual(3);
    const turned = routeFromSegments([both[1]!, both[0]!])!;
    expect(near(decodePolyline(turned.routeGeometry)[0], ASO[0]!)).toBe(true);
    const heights = turned.trailProfile.split(",").map(Number);
    expect(heights[0]).toBeCloseTo(500, -1);
    expect(heights.at(-1)).toBeCloseTo(1300, -1);
  });

  it("carry the pins of those kept, and only those", () => {
    const pins: Waypoint[] = [
      { id: "wp-start", kind: "trailhead", alongM: 0, label: "Makinoto" },
      { id: "spring", kind: "water", alongM: 1200 },
      { id: "hut", kind: "camp", alongM: 3500 },
      { id: "wp-end", kind: "end", alongM: Math.round(TOTAL) },
    ];
    const both = routeSegments(mainLine(route));
    const turned = routeFromSegments([both[1]!, both[0]!])!.routeGeometry;
    const moved = pinsOnKept(GEO, turned, [1, 0], pins);
    // the ends are the new line's own
    expect(moved.map((p) => p.id)).toEqual(["spring", "hut"]);
    expect(lengthM([pointAlong(decodePolyline(turned), moved[0]!.alongM)!, P(1200, 0)])).toBeLessThan(3);
    expect(lengthM([pointAlong(decodePolyline(turned), moved[1]!.alongM)!, P(5500, -40_000)])).toBeLessThan(5);
    const first = pinsOnKept(GEO, encodePolyline(KUJU), [0], pins);
    expect(first.map((p) => p.id)).toEqual(["wp-start", "spring"]);
  });
});
