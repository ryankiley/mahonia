// Reshaping a route: the edit's legs and history, and where a reshaped line leaves the pins,
// the days and the climb placed along the old one.
import { describe, expect, it } from "vitest";
import { approxM, cumulativeM, decodePolyline, type LatLon } from "../shared/routeCodec";
import { carryPlan, keptLegs, reshape, RouteEditor, spliceHeights } from "../shared/routeEdit";
import type { Waypoint } from "../shared/types";
import type { Stretch } from "../shared/trails/match";

/** a point this many metres east and north of a spot in the Alps */
const P = (e: number, n: number): LatLon => ({ lat: 46 + n / 111_195, lon: 7 + e / (111_195 * Math.cos((46 * Math.PI) / 180)) });
const lengthM = (pts: readonly LatLon[]) => cumulativeM(pts).at(-1)!;
/** a straight line east, a point every `step` metres */
const east = (toM: number, step = 50) => Array.from({ length: toM / step + 1 }, (_, i) => P(i * step, 0));

describe("an edit's legs", () => {
  it("starts as the old line, cut every kilometre", () => {
    const legs = keptLegs(east(3000));
    expect(legs).toHaveLength(3);
    // to the nearest 10 m: this file's metres are a sphere's, the line's a little different
    expect(legs.map((l) => [Math.round(l.from! / 10) * 10, Math.round(l.to! / 10) * 10])).toEqual([
      [0, 1000],
      [1000, 2000],
      [2000, 3000],
    ]);
    const ed = new RouteEditor(east(3000));
    expect(ed.anchors()).toHaveLength(4);
    expect(lengthM(ed.line())).toBeCloseTo(3000, -1);
    expect(ed.edited).toBe(false);
  });

  it("takes hold of the line between two anchors and moves only what lies between them", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    const k = ed.insertAt(1500);
    expect(k).toBe(2);
    // a press alone changes nothing about the line
    expect(lengthM(ed.line())).toBeCloseTo(3000, -1);
    const p = P(1500, 300);
    expect(ed.through(k, p)).toHaveLength(3);
    // the router's answer: out to the trail 300 m north and back
    const routed: Stretch[] = [
      { points: [P(1000, 0), P(1000, 300), P(1500, 300)], onTrail: true },
      { points: [P(1500, 300), P(2000, 300), P(2000, 0)], onTrail: true },
    ];
    ed.move(k, routed);
    ed.commit();
    expect(ed.edited).toBe(true);
    expect(lengthM(ed.line())).toBeCloseTo(3000 + 600, -1);
    expect(ed.anchors()[k]).toEqual(P(1500, 300));
    // the kilometres either side are the old line, untouched
    expect(ed.legs[0]!.kind).toBe("kept");
    expect(ed.legs.at(-1)!.kind).toBe("kept");
  });

  it("undoes and redoes a whole drag as one step, and a cancelled one leaves no trace", () => {
    const ed = new RouteEditor(east(3000));
    const before = ed.line();
    ed.begin();
    const k = ed.insertAt(1500);
    ed.move(k, [
      { points: [P(1000, 0), P(1500, 300)], onTrail: false },
      { points: [P(1500, 300), P(2000, 0)], onTrail: false },
    ]);
    ed.commit();
    const after = ed.line();
    ed.undo();
    expect(ed.line()).toEqual(before);
    expect(ed.legs).toHaveLength(3);
    ed.redo();
    expect(ed.line()).toEqual(after);

    ed.begin();
    ed.insertAt(500);
    ed.cancel();
    expect(ed.line()).toEqual(after);
    expect(ed.canRedo).toBe(false);
  });

  it("takes an anchor out by routing its two neighbours together, and never an end", () => {
    const ed = new RouteEditor(east(3000));
    expect(ed.around(0)).toBeNull();
    expect(ed.around(3)).toBeNull();
    expect(ed.around(1)).toEqual([ed.anchors()[0], ed.anchors()[2]]);
    ed.begin();
    ed.remove(1, { points: [P(0, 0), P(1000, 200), P(2000, 0)], onTrail: true });
    ed.commit();
    expect(ed.legs).toHaveLength(2);
    expect(ed.legs[0]!.kind).toBe("trail");
  });
});

describe("a line drawn by hand into the route", () => {
  it("replaces the stretch between the two places it starts and ends on the line", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    const ka = ed.insertAt(700);
    const kb = ed.insertAt(2300);
    ed.replace(ka, kb, [{ points: [P(700, 0), P(1500, 400), P(2300, 0)], onTrail: true }]);
    ed.commit();
    const r = reshape(east(3000), ed.legs, 3000);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0]).toMatchObject({ oldFrom: expect.closeTo(700, -1), oldTo: expect.closeTo(2300, -1) });
    const drawn = 700 + 2 * Math.hypot(800, 400) + 700;
    expect(Math.abs(r.trailM - drawn) / drawn).toBeLessThan(0.005);
  });

  it("extends the walk from its end, and redraws what lay past where it left the line", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.extend([{ points: [P(3000, 0), P(3500, 0)], onTrail: true }], "end");
    ed.commit();
    expect(lengthM(ed.line())).toBeCloseTo(3500, -1);
    expect(reshape(east(3000), ed.legs, 3000).runs[0]).toMatchObject({ oldFrom: expect.closeTo(3000, -1), joinsStart: true, joinsEnd: false });

    ed.begin();
    ed.truncate(ed.insertAt(1500), "after");
    ed.extend([{ points: [P(1500, 0), P(1500, 800)], onTrail: false }], "end");
    ed.commit();
    expect(lengthM(ed.line())).toBeCloseTo(2300, -1);
    expect(ed.legs.at(-1)!.kind).toBe("free");
  });

  it("leads into the start, the route before where it joins redrawn", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.truncate(ed.insertAt(500), "before");
    ed.extend([{ points: [P(0, 600), P(500, 0)], onTrail: true }], "start");
    ed.commit();
    expect(ed.anchors()[0]).toEqual(P(0, 600));
    const r = reshape(east(3000), ed.legs, 3000);
    expect(r.runs[0]).toMatchObject({ oldFrom: 0, oldTo: expect.closeTo(500, -1), joinsStart: false, joinsEnd: true });
  });
});

describe("a reshaped line", () => {
  // the middle kilometre of three swung 300 m north
  function swung() {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    const k = ed.insertAt(1500);
    ed.move(k, [
      { points: [P(1000, 0), P(1000, 300), P(1500, 300)], onTrail: true },
      { points: [P(1500, 300), P(2000, 300), P(2000, 0)], onTrail: true },
    ]);
    ed.commit();
    return ed;
  }

  it("is stored as one line, its length the trail's", () => {
    const old = east(3000);
    const r = reshape(old, swung().legs, 3000);
    expect(lengthM(decodePolyline(r.geometry))).toBeCloseTo(3600, -1);
    expect(r.trailM).toBeCloseTo(3600, -1);
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0]).toMatchObject({ oldFrom: expect.closeTo(1000, -1), oldTo: expect.closeTo(2000, -1), joinsStart: true, joinsEnd: true });
  });

  it("keeps the kept stretches at the old trail's scale", () => {
    // a stored line that measures 3 km of a trail the file measured at 3.3
    const r = reshape(east(3000), swung().legs, 3300);
    expect(r.trailM).toBeCloseTo(2000 * 1.1 + 1600, -1);
  });

  it("carries a place along it: the same before the change, moved on by it after, onto it within", () => {
    const r = reshape(east(3000), swung().legs, 3000);
    const [before, within, after, end] = r.carry([500, 1500, 2500, 3000]);
    expect(before).toBeCloseTo(500, -1);
    // the middle of the old kilometre is nearest the middle of the swing, 300 m out and halfway across
    expect(within).toBeCloseTo(1000 + 300 + 500, -1);
    expect(after).toBeCloseTo(2500 + 600, -1);
    expect(end).toBeCloseTo(3600, -1);
  });

  it("carries places in order, never one back past the one before", () => {
    const r = reshape(east(3000), swung().legs, 3000);
    const out = r.carry([900, 1000, 1100, 1900, 2000, 2100]);
    expect([...out].sort((a, b) => a - b)).toEqual(out);
  });

  it("knows a run that moved the start joins nothing before it", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.move(0, [{ points: [P(-400, 0), P(1000, 0)], onTrail: true }]);
    ed.commit();
    const r = reshape(east(3000), ed.legs, 3000);
    expect(r.runs[0]).toMatchObject({ oldFrom: 0, oldTo: expect.closeTo(1000, -1), joinsStart: false, joinsEnd: true });
    expect(r.trailM).toBeCloseTo(3400, -1);
    expect(r.carry([0])[0]).toBe(0);
  });

  it("keeps the file's climb outside the change and measures the change on the ground", () => {
    const r = reshape(east(3000), swung().legs, 3000);
    const old = { profile: Array.from({ length: 240 }, () => 1000), trailM: 3000, ascentM: 40, descentM: 40 };
    // the swing goes over a 100 m knoll the old line skirted; the terrain sits 20 m under the
    // file's heights, which the splice lifts it to meet
    const run = Array.from({ length: 90 }, (_, i) => 980 + 100 * Math.sin((Math.PI * i) / 89));
    const replaced = Array.from({ length: 56 }, () => 980);
    const out = spliceHeights(r, old, [run], [replaced]);
    expect(out.ascentM).toBeCloseTo(140, -1);
    expect(out.descentM).toBeCloseTo(140, -1);
    expect(out.profile).toHaveLength(240);
    expect(out.profile[0]).toBe(1000);
    expect(Math.max(...out.profile)).toBeCloseTo(1100, -1);
    expect(out.profile.at(-1)).toBe(1000);
  });
});

describe("the stored line after an edit", () => {
  it("keeps every point of the stretches the edit left alone, and fits the new one into the rest", () => {
    // a 100 km line of 500 points, each a small corner, and 4 km of it redrawn as a dense,
    // winding 800-point trail: thinning the whole line again to fit would cost those corners,
    // and so would counting the hundred places the edit cut it into legs as stored points
    const old = Array.from({ length: 500 }, (_, i) => P(i * 200, i % 2 ? 8 : 0));
    const cum = cumulativeM(old);
    const ed = new RouteEditor(old);
    ed.begin();
    const ka = ed.insertAt(10_000);
    const kb = ed.insertAt(14_000);
    const [a, b] = [ed.anchors()[ka]!, ed.anchors()[kb]!];
    const trail = Array.from({ length: 801 }, (_, i) => {
      const f = i / 800;
      const north = i === 0 || i === 800 ? 0 : 100 * Math.sin(i / 8);
      return { lat: a.lat + (b.lat - a.lat) * f + north / 111_195, lon: a.lon + (b.lon - a.lon) * f };
    });
    ed.replace(ka, kb, [{ points: trail, onTrail: true }]);
    ed.commit();
    const stored = decodePolyline(reshape(old, ed.legs, undefined).geometry);
    expect(stored.length).toBeLessThanOrEqual(512);
    const near = (p: LatLon) => Math.min(...stored.map((q) => approxM(p, q)));
    const untouched = old.filter((_, i) => cum[i]! < 10_000 || cum[i]! > 14_000);
    expect(untouched.every((p) => near(p) < 1.5)).toBe(true);
    // and the new stretch has the rest of the budget, not two ends and a straight line
    expect(stored.length - untouched.length).toBeGreaterThan(15);
  });

  it("leaves every pin before the edit where it was, to the metre", () => {
    // a corner every kilometre, the spacing the edit cuts the line at, so each corner can fall
    // alone between two cuts; and 25 km redrawn as a trail winding so tightly that it has to
    // be thinned by more than the corners are deep to fit
    const old = Array.from({ length: 200 }, (_, i) => P(i * 1000, i % 2 ? 40 : 0));
    const total = lengthM(old);
    const ed = new RouteEditor(old);
    ed.begin();
    const ka = ed.insertAt(total - 30_000);
    const kb = ed.insertAt(total - 5_000);
    const [a, b] = [ed.anchors()[ka]!, ed.anchors()[kb]!];
    const trail = Array.from({ length: 5001 }, (_, i) => {
      const f = i / 5000;
      const north = i === 0 || i === 5000 ? 0 : 200 * Math.sin(i / 5);
      return { lat: a.lat + (b.lat - a.lat) * f + north / 111_195, lon: a.lon + (b.lon - a.lon) * f };
    });
    ed.replace(ka, kb, [{ points: trail, onTrail: true }]);
    ed.commit();
    const r = reshape(old, ed.legs, undefined);
    expect(decodePolyline(r.geometry).length).toBeLessThanOrEqual(512);
    const before = Array.from({ length: 40 }, (_, i) => Math.round(((total - 31_000) * (i + 1)) / 41));
    const drift = r.carry(before).map((m, i) => Math.abs(m - before[i]!));
    expect(Math.max(...drift)).toBeLessThanOrEqual(1);
  });
});

describe("the plan carried onto a reshaped line", () => {
  // a 3 km line whose trail is 10% longer than it, a detour drawn 400 m north between
  // 1 km and 2 km, and two typed days, the first ending inside the detour
  const old = east(3000);
  const ed = new RouteEditor(old);
  ed.begin();
  const k = ed.insertAt(1500);
  ed.move(k, [
    { points: [P(1000, 0), P(1500, 400)], onTrail: true },
    { points: [P(1500, 400), P(2000, 0)], onTrail: true },
  ]);
  ed.commit();
  const r = reshape(old, ed.legs, 3300);
  const pin = (id: string, alongM: number): Waypoint => ({ id, kind: "water", alongM }) as Waypoint;

  it("keeps each pin where it was, and the ends at the ends", () => {
    const { pins } = carryPlan(r, [pin("end", lengthM(old)), pin("a", 500), pin("start", 0)], []);
    expect(pins.map((p) => p.id)).toEqual(["start", "a", "end"]);
    expect(pins[0]!.alongM).toBe(0);
    expect(pins[1]!.alongM).toBeCloseTo(500, -1);
    expect(pins[2]!.alongM).toBe(Math.round(r.lineM));
  });

  it("gives a redrawn day the new stretch's length, and leaves the next day its own", () => {
    const detour = 2 * Math.hypot(500, 400) - 1000;
    const { days } = carryPlan(r, [], [
      { id: "d1", fromM: 0, toM: 2200 },
      { id: "d2", fromM: 2200, toM: 3300 },
    ]);
    // day 1 runs through the whole detour: its old 2.2 km, less the 1.1 km of trail the
    // detour replaced, plus the detour as drawn
    expect(Math.abs(days[0]!.distanceM - (2200 + detour - 100)) / 2200).toBeLessThan(0.005);
    expect(Math.abs(days[1]!.distanceM - 1100)).toBeLessThan(15);
  });
});
