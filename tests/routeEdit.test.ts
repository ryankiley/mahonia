// Reshaping a route: the edit's legs and history, and where a reshaped line leaves the pins,
// the days and the climb placed along the old one.
import { describe, expect, it } from "vitest";
import { approxM, cumulativeM, decodePolyline, MAX_GEOMETRY_LEN, type LatLon } from "../shared/routeCodec";
// P: a point this many metres east and north of the helpers' corner, in the Alps
import { at as P, distToLine, east, lengthM } from "./helpers/trailTiles";
import { carryPlan, keptLegs, reshape, RouteEditor, spliceHeights } from "../shared/routeEdit";
import type { Waypoint } from "../shared/types";
import type { Stretch } from "../shared/trails/match";

describe("an edit's legs", () => {
  it("starts as the old line, cut every kilometre", () => {
    const legs = keptLegs(east(3000));
    expect(legs).toHaveLength(3);
    expect(legs.map((l) => l.kind === "kept" && [Math.round(l.from), Math.round(l.to)])).toEqual([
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

  it("doubles back the way it came, once, as one step to undo", () => {
    const ed = new RouteEditor(east(3000), [[0]]);
    ed.begin();
    ed.doubleBack();
    ed.commit();
    const line = ed.line();
    expect(lengthM(line)).toBeCloseTo(6000, -1);
    expect(approxM(line[0]!, line.at(-1)!)).toBeLessThan(1);
    // out to the far end and back, one segment still, on the day it was
    expect(Math.max(...line.map((p) => approxM(line[0]!, p)))).toBeCloseTo(3000, -1);
    expect(ed.days()).toEqual([[0]]);
    // the way out is the old line, untouched, and the walk is twice as long
    const { trailM, runs } = reshape(ed.oldLine, ed.legs, 3000);
    expect(trailM).toBeCloseTo(6000, -1);
    expect(runs).toHaveLength(1);
    // back at its start, it has no way back left to add
    expect(ed.canDoubleBack).toBe(false);
    ed.undo();
    expect(lengthM(ed.line())).toBeCloseTo(3000, -1);
    expect(ed.canDoubleBack).toBe(true);
  });

  it("doubles back only the last of several segments", () => {
    const ed = new RouteEditor(east(3000));
    ed.addPiece([{ points: [P(0, 5000), P(1000, 5000)], onTrail: false }]);
    ed.doubleBack();
    expect(ed.segments()).toHaveLength(2);
    expect(approxM(P(0, 5000), ed.line().at(-1)!)).toBeLessThan(1);
    expect(ed.legs.at(-1)!.kind).toBe("free");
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

  it("extends the walk from its end", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.extend([{ points: [P(3000, 0), P(3500, 0)], onTrail: true }], "end");
    ed.commit();
    expect(lengthM(ed.line())).toBeCloseTo(3500, -1);
    expect(reshape(east(3000), ed.legs, 3000).runs[0]).toMatchObject({ oldFrom: expect.closeTo(3000, -1), joinsStart: true, joinsEnd: false });
  });

  it("leads into the start", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.extend([{ points: [P(-400, 600), P(0, 0)], onTrail: true }], "start");
    ed.commit();
    expect(ed.anchors()[0]).toEqual(P(-400, 600));
    const r = reshape(east(3000), ed.legs, 3000);
    expect(r.runs[0]).toMatchObject({ oldFrom: 0, oldTo: 0, joinsStart: false, joinsEnd: true });
  });

  it("is the whole route, on a list that had none, from the first line drawn", () => {
    const ed = new RouteEditor([]);
    expect(ed.anchors()).toEqual([]);
    ed.begin();
    ed.extend([{ points: [P(0, 0), P(1000, 0)], onTrail: true }, { points: [P(1000, 0), P(1000, 500)], onTrail: false }], "end");
    ed.commit();
    expect(ed.edited).toBe(true);
    const r = reshape([], ed.legs, undefined);
    expect(decodePolyline(r.geometry)).toHaveLength(3);
    expect(r.trailM).toBeCloseTo(1500, -1);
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
    const out = spliceHeights(r, old, [run], [[replaced]]);
    expect(out.ascentM).toBeCloseTo(140, -1);
    expect(out.descentM).toBeCloseTo(140, -1);
    expect(out.profile).toHaveLength(240);
    expect(out.profile[0]).toBe(1000);
    expect(Math.max(...out.profile)).toBeCloseTo(1100, -1);
    expect(out.profile.at(-1)).toBe(1000);
  });
});

describe("rubbing out a stretch", () => {
  // east(3000) is a few metres off 3000 by the app's own measure: the ends are its own
  const END = lengthM(east(3000));
  /** where a place along the line is, to within the line's own metre */
  const near = (p: LatLon, q: LatLon) => approxM(p, q) < 4;
  it("leaves a gap in the middle, to be joined up again before the line is saved", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.erase(1200, 1700);
    ed.commit();
    expect(ed.gaps).toBe(1);
    expect(ed.edited).toBe(true);
    const gap = ed.legs.findIndex((l) => l.kind === "gap");
    expect(ed.legs[gap]!.points).toHaveLength(2);
    expect(near(ed.legs[gap]!.points[0]!, P(1200, 0))).toBe(true);
    expect(near(ed.legs[gap]!.points[1]!, P(1700, 0))).toBe(true);
    // and joined: a stretch drawn or routed between its two ends takes its place
    ed.begin();
    ed.replace(gap, gap + 1, [{ points: [P(1200, 0), P(1450, 300), P(1700, 0)], onTrail: true }]);
    ed.commit();
    expect(ed.gaps).toBe(0);
    expect(lengthM(ed.line())).toBeGreaterThan(3000);
    ed.undo();
    expect(ed.gaps).toBe(1);
  });

  it("says which gap a place along the line is in, and none for a place on the line itself", () => {
    const ed = new RouteEditor(east(3000));
    ed.erase(1200, 1700);
    const gap = ed.legs.findIndex((l) => l.kind === "gap");
    expect(ed.gapAt(1450)).toBe(gap);
    // its two ends are the gap's too, a press's width either side
    expect(ed.gapAt(1200)).toBe(gap);
    expect(ed.gapAt(1700.5)).toBe(gap);
    expect(ed.gapAt(600)).toBe(-1);
    expect(ed.gapAt(2400)).toBe(-1);
    // and asking leaves the line as it was
    expect(ed.legs.filter((l) => l.kind === "gap")).toHaveLength(1);
  });

  it("makes a gap wider where the rubbing reaches it, and never two side by side", () => {
    const ed = new RouteEditor(east(3000));
    ed.erase(1200, 1700);
    // 1700 m of the old line is 1700 m of the new one: the gap is drawn straight across
    ed.erase(1500, 2200);
    expect(ed.gaps).toBe(1);
    const gap = ed.legs.find((l) => l.kind === "gap")!;
    expect(near(gap.points[0]!, P(1200, 0))).toBe(true);
    expect(near(gap.points[1]!, P(2200, 0))).toBe(true);
  });

  it("counts a rub over what is already a gap as no step to undo", () => {
    const ed = new RouteEditor(east(3000));
    ed.begin();
    ed.erase(1200, 1700);
    ed.commit();
    ed.undo();
    expect(ed.canUndo).toBe(false);
    ed.redo();
    // inside the gap: nothing more to take, so nothing to step back to, and redo stays
    ed.begin();
    ed.erase(1300, 1600);
    ed.commit();
    ed.undo();
    expect(ed.gaps).toBe(0);
    expect(ed.canUndo).toBe(false);
  });

  it("shortens the walk where the rubbing reaches an end, and leaves no gap there", () => {
    const ed = new RouteEditor(east(3000));
    ed.erase(2400, END);
    expect(ed.gaps).toBe(0);
    expect(lengthM(ed.line())).toBeCloseTo(2400, -1);
    ed.erase(1000, 1500);
    // rubbing out from the gap to the start takes the gap with it
    ed.erase(0, 1200);
    expect(ed.gaps).toBe(0);
    expect(near(ed.anchors()[0]!, P(1500, 0))).toBe(true);
    expect(ed.edited).toBe(true);
  });

  it("can take the whole line, and a line all rubbed out is still a change", () => {
    const ed = new RouteEditor(east(3000));
    ed.erase(0, END);
    expect(ed.legs).toEqual([]);
    expect(ed.edited).toBe(true);
    expect(new RouteEditor([]).edited).toBe(false);
  });

  it("carries the pins on a stretch rubbed off the start to the new start, and the rest by their places", () => {
    const old = east(3000);
    const ed = new RouteEditor(old);
    ed.erase(0, 800);
    const r = reshape(old, ed.legs, 3000);
    expect(r.trailM).toBeCloseTo(2200, -1);
    expect(r.runs[0]).toMatchObject({ points: [], oldFrom: 0, oldTo: expect.closeTo(800, -1), joinsStart: false, joinsEnd: true });
    const [start, rubbed, kept, end] = r.carry([0, 500, 2000, 3000]);
    expect(start).toBe(0);
    expect(rubbed).toBe(0);
    expect(kept).toBeCloseTo(1200, -1);
    expect(end).toBeCloseTo(2200, -1);
  });

  it("carries the pins on a stretch rubbed off the end to the new end", () => {
    const old = east(3000);
    const ed = new RouteEditor(old);
    ed.erase(2000, END);
    const r = reshape(old, ed.legs, 3000);
    expect(r.runs.at(-1)).toMatchObject({ points: [], oldFrom: expect.closeTo(2000, -1), oldTo: END, joinsStart: true, joinsEnd: false });
    const [before, rubbed, end] = r.carry([1000, 2500, END]);
    expect(before).toBeCloseTo(1000, -1);
    expect(rubbed).toBe(end);
    expect(end).toBeCloseTo(2000, -1);
    expect(r.carryTrail(2500)).toBeCloseTo(2000, -1);
  });

  it("takes the climb of a stretch rubbed off an end away from the walk's", () => {
    const old = east(3000);
    const ed = new RouteEditor(old);
    ed.erase(2000, END);
    const r = reshape(old, ed.legs, 3000);
    // the last kilometre climbed 150 m and came down 50, by the ground's heights
    const profile = Array.from({ length: 240 }, (_, i) => (i < 160 ? 1000 : 1000 + Math.min(150, (i - 160) * 4)));
    const gone = [...Array.from({ length: 40 }, (_, i) => 1000 + (150 * i) / 39), ...Array.from({ length: 16 }, (_, i) => 1150 - (50 * (i + 1)) / 16)];
    const out = spliceHeights(r, { profile, trailM: 3000, ascentM: 400, descentM: 300 }, [[]], [[gone]]);
    // to within what the climb's smoothing makes of the ground's 150 m and 50 m
    expect(Math.abs(out.ascentM - 250)).toBeLessThan(15);
    expect(Math.abs(out.descentM - 250)).toBeLessThan(15);
    expect(out.profile).toHaveLength(240);
    expect(out.profile.every((h) => h === 1000)).toBe(true);
  });
});

describe("the stored line after an edit", () => {
  it("keeps every point of the stretches the edit left alone, and the new one as finely as the format holds", () => {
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
    const { geometry } = reshape(old, ed.legs, undefined);
    expect(geometry.length).toBeLessThanOrEqual(MAX_GEOMETRY_LEN);
    const stored = decodePolyline(geometry);
    const near = (p: LatLon) => Math.min(...stored.map((q) => approxM(p, q)));
    const untouched = old.filter((_, i) => cum[i]! < 10_000 || cum[i]! > 14_000);
    expect(untouched.every((p) => near(p) < 1.5)).toBe(true);
    // and the new stretch lies on its trail, as near as the stored format can say
    expect(Math.max(...trail.map((p) => distToLine(p, stored)))).toBeLessThan(0.35);
  });

  it("leaves every pin before the edit where it was, to the metre", () => {
    // a corner every kilometre, the spacing the edit cuts the line at, so each corner can fall
    // alone between two cuts, where a cut the stored line never had would leave it in a
    // stretch of its own to be thinned; and 25 km redrawn as a tightly winding trail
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
    expect(r.geometry.length).toBeLessThanOrEqual(MAX_GEOMETRY_LEN);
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
    expect(pins[2]!.alongM).toBe(Math.round(cumulativeM(decodePolyline(r.geometry)).at(-1)!));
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
