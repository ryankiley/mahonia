import { describe, expect, it } from "vitest";
import type { TrackPoint } from "../shared/gpx";
import { contrast, mix, rgbOf } from "../shared/contrast";
import { p3FromSrgb } from "../shared/spinGl";
import { DRAW_ON_MAX_MS, DRAW_ON_MS, drawnAt, heartStops, metresPerDegree, pitchFor, projectSpin, GRACE_AFTER_HOLD_MS, retraces, SPIN_PERIOD_MS, spinAngle, spinModel, spinTimeline, spinView, stageAfter, type SpinModel } from "../shared/routeSpin";

// A loop about 4.4 km across, highest at its north end and lowest at its south.
const loop = (relief: number | null, n = 400): TrackPoint[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    const p = { lat: 45.37 + 0.02 * Math.cos(a), lon: -121.7 + 0.028 * Math.sin(a) };
    return relief === null ? p : { ...p, ele: 1500 + (relief / 2) * Math.cos(a) };
  });

const radiusOf = (m: SpinModel) => Math.max(...Array.from(m.e, (e, i) => Math.hypot(e, m.n[i]!)));
/** the model's highest point */
function topOf(m: SpinModel): number {
  let top = 0;
  for (let i = 1; i < m.u.length; i++) if (m.u[i]! > m.u[top]!) top = i;
  return top;
}

// An equilateral triangle on the equator, 2 km a side on the ground, walked round its edges, a
// point every 20 m: 0.018° of longitude across its foot, and its top 1,735 m north, which on
// the ellipsoid is 0.0156935° of latitude (a degree of latitude there is 110,574 m, of longitude
// 111,319 m). Its corners are points 0, 100 and 200.
const triangle = (): TrackPoint[] => {
  const corners = [[0, 0], [0, 0.018], [0.01569352, 0.009]] as const;
  const track: TrackPoint[] = [];
  for (let k = 0; k < 3; k++) {
    const [a, b] = [corners[k]!, corners[(k + 1) % 3]!];
    for (let i = 0; i < 100; i++) track.push({ lat: a[0] + ((b[0] - a[0]) * i) / 100, lon: a[1] + ((b[1] - a[1]) * i) / 100 });
  }
  track.push({ lat: 0, lon: 0 });
  return track;
};

/** A point on the WGS84 ellipsoid as a position from the Earth's centre, in metres: the
 *  standard conversion, worked out apart from the model's degree lengths to check them. */
function fromCentre(lat: number, lon: number): [number, number, number] {
  const [phi, lam] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180];
  const [a, e2] = [6_378_137, 0.006_694_379_990_14];
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return [n * Math.cos(phi) * Math.cos(lam), n * Math.cos(phi) * Math.sin(lam), n * (1 - e2) * Math.sin(phi)];
}

describe("spinModel", () => {
  it("measures the route in its own radius, about its middle", () => {
    const m = spinModel(loop(600))!;
    expect(radiusOf(m)).toBeCloseTo(1, 6);
    expect(Math.max(...m.e)).toBeCloseTo(-Math.min(...m.e), 3);
    expect(Math.max(...m.n)).toBeCloseTo(-Math.min(...m.n), 3);
  });

  it("turns about the centre of the smallest circle round the route, not the middle of its bounds", () => {
    // the middle of the triangle's bounds is half way up, the middle of its circle a third of the way
    const m = spinModel(triangle())!;
    expect(radiusOf(m)).toBeCloseTo(1, 6);
    expect(Math.max(...m.n)).toBeCloseTo(1, 2);
    expect(Math.min(...m.n)).toBeCloseTo(-0.5, 2);
    expect(Math.max(...m.e)).toBeCloseTo(-Math.min(...m.e), 3);
  });

  it("draws a route in its true proportions: an equilateral triangle on the ground stays one", () => {
    // on a sphere's degrees its two climbing sides came out half a percent longer than its foot
    const m = spinModel(triangle())!;
    const side = (a: number, b: number) => Math.hypot(m.e[a]! - m.e[b]!, m.n[a]! - m.n[b]!);
    expect(side(100, 200) / side(0, 100)).toBeCloseTo(1, 5);
    expect(side(200, 0) / side(0, 100)).toBeCloseTo(1, 5);
  });

  it("measures a degree as long as it is on the ellipsoid, from the equator to the poles", () => {
    const step = 0.001;
    for (const lat of [0, 20.7, 45, 64, 89]) {
      const north = Math.hypot(...fromCentre(lat + step / 2, 10).map((v, k) => v - fromCentre(lat - step / 2, 10)[k]!)) / step;
      const east = Math.hypot(...fromCentre(lat, 10 + step / 2).map((v, k) => v - fromCentre(lat, 10 - step / 2)[k]!)) / step;
      expect(metresPerDegree(lat).north / north).toBeCloseTo(1, 7);
      expect(metresPerDegree(lat).east / east).toBeCloseTo(1, 7);
    }
    // the figures a sphere of 111,320 m a degree had for both
    expect(metresPerDegree(0).north).toBeCloseTo(110_574.3, 1);
    expect(metresPerDegree(0).east).toBeCloseTo(111_319.5, 1);
  });

  it("draws a mountain's relief at the same share of its size, whatever its height", () => {
    const low = spinModel(loop(300))!;
    const high = spinModel(loop(900))!;
    expect(low.halfHeight).toBeCloseTo(0.55, 6);
    expect(high.halfHeight).toBeCloseTo(0.55, 6);
    expect(low.exaggeration).toBeCloseTo(3 * high.exaggeration, 6);
    // the north end is the top
    const top = topOf(high);
    expect(high.n[top]).toBeGreaterThan(0.9);
  });

  it("keeps a flat route flat rather than stretching its GPS noise into peaks", () => {
    const m = spinModel(loop(3))!;
    expect(m.exaggeration).toBe(12);
    expect(m.halfHeight).toBeLessThan(0.01);
  });

  it("smooths a jittering elevation before drawing it tall: one point's spike stands under half its height", () => {
    const smooth = spinModel(loop(3))!;
    const spiky = spinModel(loop(3).map((p, i) => (i === 100 ? { ...p, ele: p.ele! + 20 } : p)))!;
    // the relief in the route's own radius, before it is drawn tall
    const relief = (m: typeof smooth) => (2 * m.halfHeight) / m.exaggeration;
    expect(relief(spiky) / relief(smooth)).toBeLessThan(1 + 10 / 3);
  });

  it("looks down on a flat route, further the flatter it is, and keeps a mountain's low camera", () => {
    const degrees = (h: number) => (pitchFor({ halfHeight: h }) * 180) / Math.PI;
    expect(degrees(spinModel(loop(600))!.halfHeight)).toBeCloseTo(4, 9);
    expect(degrees(0)).toBeCloseTo(35, 9);
    const flat = degrees(spinModel(loop(3))!.halfHeight);
    expect(flat).toBeGreaterThan(30);
    expect(flat).toBeLessThan(35);
    // from flat to mountain with no step between
    let before = degrees(0);
    for (let h = 0.01; h <= 0.6; h += 0.01) {
      const now = degrees(h);
      expect(now).toBeLessThanOrEqual(before);
      expect(before - now).toBeLessThan(1.5);
      before = now;
    }
  });

  it("lies flat and is looked down on when the file has no elevation", () => {
    const flat = spinModel(loop(null))!;
    expect(flat.exaggeration).toBe(0);
    expect(flat.halfHeight).toBe(0);
    expect(Math.max(...flat.u.map(Math.abs))).toBe(0);
    expect(pitchFor(flat)).toBeGreaterThan(pitchFor(spinModel(loop(600))!));
  });

  it("has no line to draw for a single place", () => {
    expect(spinModel([{ lat: 45, lon: -121 }])).toBeNull();
    expect(spinModel([{ lat: 45, lon: -121, ele: 10 }, { lat: 45, lon: -121, ele: 20 }])).toBeNull();
  });

  it("thins a dense track to what a screen can show", () => {
    const m = spinModel(loop(600, 100_000))!;
    expect(m.e.length).toBeGreaterThan(1000);
    expect(m.e.length).toBeLessThan(10_000);
  });

  it("drops a point that sits on the one before it, but never the last", () => {
    const a = { lat: 45, lon: -121, ele: 100 };
    const b = { lat: 45.01, lon: -121, ele: 200 };
    const nearB = { lat: 45.01, lon: -121.000001, ele: 200 };
    const c = { lat: 45.01, lon: -120.99, ele: 150 };
    expect(spinModel([a, b, nearB, c])!.e.length).toBe(3);
    expect(spinModel([a, b, nearB])!.e.length).toBe(3);
  });
});

describe("projectSpin", () => {
  const m = spinModel(loop(600))!;

  it("sees the map the right way up from straight overhead, facing north", () => {
    const xy = projectSpin(m, 0, Math.PI / 2);
    for (let i = 0; i < m.e.length; i += 37) {
      expect(xy[2 * i]).toBeCloseTo(m.e[i]!, 9);
      expect(xy[2 * i + 1]).toBeCloseTo(m.n[i]!, 9);
    }
  });

  it("holds every height still as it turns, seen from the horizon", () => {
    const a = projectSpin(m, 0, 0);
    const b = projectSpin(m, 1.3, 0);
    for (let i = 0; i < m.e.length; i += 37) {
      expect(a[2 * i + 1]).toBeCloseTo(m.u[i]!, 9);
      expect(b[2 * i + 1]).toBeCloseTo(m.u[i]!, 9);
    }
  });

  it("comes round to where it started once a period", () => {
    expect(spinAngle(SPIN_PERIOD_MS)).toBeCloseTo(2 * Math.PI, 12);
    const start = projectSpin(m, 0.4, pitchFor(m));
    const round = projectSpin(m, 0.4 + spinAngle(SPIN_PERIOD_MS), pitchFor(m));
    for (let i = 0; i < start.length; i++) expect(round[i]).toBeCloseTo(start[i]!, 9);
  });

  it("turns clockwise seen from above: the far side travels right, the near side left", () => {
    // one point due north (the far side, at angle 0) and one due south (the near side)
    const m = { e: Float64Array.of(0, 0), n: Float64Array.of(1, -1), u: Float64Array.of(0, 0), halfHeight: 0, exaggeration: 0, starts: Uint8Array.of(1, 0), along: Float64Array.of(0, 1) };
    const now = projectSpin(m, 0, 0.07);
    const later = projectSpin(m, 0.1, 0.07);
    expect(later[0]! - now[0]!).toBeGreaterThan(0); // far side, rightward
    expect(later[2]! - now[2]!).toBeLessThan(0); // near side, leftward
    // and the far side is the higher on screen, a camera above the horizon looking at it
    expect(now[1]!).toBeGreaterThan(now[3]!);
  });
});

describe("retraces", () => {
  // Tracks in metres, a point every 10 m, so the shapes are easy to reason about.
  type Track = { x: number[]; y: number[]; z: number[] };
  const walk = (steps: [number, number, number][]): Track => ({
    x: steps.map((s) => s[0]),
    y: steps.map((s) => s[1]),
    z: steps.map((s) => s[2]),
  });
  // 1 km east, climbing 100 m, with a wiggle so it isn't a ruler line
  const out: [number, number, number][] = Array.from({ length: 101 }, (_, i) => [i * 10, 8 * Math.sin(i / 4), i]);
  const back = (shift: [number, number, number] = [0, 0, 0]) =>
    out
      .slice(0, -1)
      .reverse()
      .map(([x, y, z]) => [x + shift[0], y + shift[1], z + shift[2]] as [number, number, number]);

  it("finds the way back of an out-and-back, running to the end of the track", () => {
    const t = walk([...out, ...back()]);
    const runs = retraces(t.x, t.y, t.z);
    expect(runs).toHaveLength(1);
    const [first, last] = runs[0]!;
    expect(last).toBe(t.x.length - 1);
    // the turnaround's own few points stay drawn: they're within the lag of themselves
    expect(first).toBeGreaterThan(100);
    expect(first).toBeLessThan(110);
  });

  it("finds it on a recorded track, whose way back wanders a few metres off the way out", () => {
    const t = walk([...out, ...back([0, 5, 3])]);
    expect(retraces(t.x, t.y, t.z)).toHaveLength(1);
  });

  it("finds it under trees, where the way back strays twenty metres off the way out", () => {
    const t = walk([...out, ...back([0, 20, 3])]);
    const runs = retraces(t.x, t.y, t.z);
    expect(runs).toHaveLength(1);
    expect(runs[0]![1]).toBe(t.x.length - 1);
  });

  it("says which stretch of the way out it went back along, and that it went back the way it came", () => {
    const t = walk([...out, ...back()]);
    const [first, , from, to] = retraces(t.x, t.y, t.z)[0]!;
    // from the way out's point beside the first retraced point, back to the start
    expect(Math.abs(from - (200 - first))).toBeLessThanOrEqual(3);
    expect(to).toBeLessThanOrEqual(1);
  });

  it("finds it with no elevation to compare", () => {
    const t = walk([...out, ...back()]);
    expect(retraces(t.x, t.y, null)).toHaveLength(1);
  });

  it("keeps switchbacks, whose legs sit ten metres apart but metres above one another", () => {
    // six 150 m legs, ten metres apart, climbing 15% along the path
    const steps: [number, number, number][] = [];
    let z = 0;
    for (let leg = 0; leg < 6; leg++) {
      for (let k = 0; k <= 15; k++) {
        const x = leg % 2 ? 150 - k * 10 : k * 10;
        if (steps.length) z += 1.5;
        steps.push([x, leg * 10, z]);
      }
    }
    const t = walk(steps);
    expect(retraces(t.x, t.y, t.z)).toEqual([]);
  });

  it("keeps a loop, and a figure of eight that crosses itself", () => {
    const loop = walk(Array.from({ length: 315 }, (_, i) => [500 * Math.cos(i / 50), 500 * Math.sin(i / 50), 0]));
    expect(retraces(loop.x, loop.y, loop.z)).toEqual([]);
    const eight = walk(
      Array.from({ length: 629 }, (_, i) => [400 * Math.sin(i / 100), 200 * Math.sin(i / 50), 50 * Math.sin(i / 100)]),
    );
    expect(retraces(eight.x, eight.y, eight.z)).toEqual([]);
  });

  it("finds the stem of a lollipop on the way back down it, and only that", () => {
    const stem: [number, number, number][] = Array.from({ length: 51 }, (_, i) => [i * 10, 0, i * 2]);
    const loop: [number, number, number][] = Array.from({ length: 189 }, (_, i) => {
      const a = (i / 188) * 2 * Math.PI;
      return [800 - 300 * Math.cos(a), 300 * Math.sin(a), 100];
    });
    const down = stem.slice(0, -1).reverse();
    const t = walk([...stem, ...loop, ...down]);
    const runs = retraces(t.x, t.y, t.z);
    expect(runs).toHaveLength(1);
    // it starts where the loop closes back onto the top of the stem, a point or two early
    expect(runs[0]![0]).toBeGreaterThanOrEqual(stem.length + loop.length - 4);
    expect(runs[0]![1]).toBe(t.x.length - 1);
  });

  it("joins two retraced stretches a brief wander apart, rather than leaving a stray dash", () => {
    // 1 km out; back along it, but 45 m off for 60 m in the middle (beyond the 25 m reach)
    const out: [number, number, number][] = Array.from({ length: 101 }, (_, i) => [i * 10, 0, i]);
    const back = out
      .slice(0, -1)
      .reverse()
      .map(([x, y, z]) => [x, x > 470 && x < 530 ? y + 45 : y, z] as [number, number, number]);
    const all = [...out, ...back];
    const runs = retraces(all.map((p) => p[0]), all.map((p) => p[1]), all.map((p) => p[2]));
    expect(runs).toHaveLength(1);
    expect(runs[0]![1]).toBe(all.length - 1);
  });
});

/** A climb 200 points north (about 4.4 km, 800 m up), and back down it to the start; then,
 *  when `on` says, that many points walked on east from the start, so the way back was a spur
 *  in the middle of the walk rather than how it ended. */
const northAndBack = (on = 0): TrackPoint[] => {
  const way: TrackPoint[] = Array.from({ length: 200 }, (_, i) => ({
    lat: 44.1 + i * 0.0002,
    lon: -121.77 + 0.0001 * Math.sin(i / 5),
    ele: 1700 + i * 4,
  }));
  const east = Array.from({ length: on }, (_, i) => ({ lat: 44.1, lon: -121.77 + (i + 1) * 0.00028, ele: 1700 }));
  return [...way, ...way.slice(0, -1).reverse(), ...east];
};

describe("spinModel on an out-and-back", () => {
  /** the model point nearest a place on the map, among points from..to */
  const nearest = (m: SpinModel, e: number, n: number, from: number, to: number) => {
    let at = from;
    for (let i = from; i < to; i++) if (Math.hypot(m.e[i]! - e, m.n[i]! - n) < Math.hypot(m.e[at]! - e, m.n[at]! - n)) at = i;
    return at;
  };

  it("draws the way back on its own path, lifted just above the way out, as one line", () => {
    const m = spinModel(northAndBack())!;
    const up = spinModel(northAndBack().slice(0, 200))!;
    // no break: the pen goes up and comes back down, as long again as the way up
    expect(Array.from(m.starts).filter(Boolean)).toHaveLength(1);
    expect(m.e.length / up.e.length).toBeGreaterThan(1.8);
    // half way along, the way back sits over the way out, an eighth of the radius up
    const half = Math.floor(m.e.length / 2);
    const out = Math.floor(half / 2);
    const back = nearest(m, m.e[out]!, m.n[out]!, half, m.e.length);
    expect(Math.hypot(m.e[back]! - m.e[out]!, m.n[back]! - m.n[out]!)).toBeLessThan(0.02);
    expect(m.u[back]! - m.u[out]!).toBeCloseTo(0.13, 2);
    // and lands back on the line where the walk ends, at the start
    expect(m.u.at(-1)).toBeCloseTo(m.u[0]!, 6);
  });

  it("lifts a spur in the middle of a walk the same, and sets it down where the walk goes on", () => {
    const m = spinModel(northAndBack(60))!;
    expect(Array.from(m.starts).filter(Boolean)).toHaveLength(1);
    // the walk on east, after the spur, is on the ground: at the height it started at, give or
    // take the smoothing (the lift is 0.13)
    const start = m.u[0]!;
    expect(m.u.at(-1)).toBeCloseTo(start, 2);
    expect(Math.max(...m.u)).toBeGreaterThan(Math.max(...spinModel(northAndBack(60).slice(0, 200))!.u));
  });

  it("lifts a loop's stem on the way down, and leaves the loop on the ground", () => {
    // up a stem 100 points north, round a loop of 440 m about a point north of its top, and
    // back down the stem
    const stem: TrackPoint[] = Array.from({ length: 100 }, (_, i) => ({ lat: 44.1 + i * 0.0002, lon: -121.77, ele: 1700 + i * 4 }));
    const top = stem.at(-1)!;
    const r = 0.004;
    const loop: TrackPoint[] = Array.from({ length: 150 }, (_, i) => {
      const a = ((i + 1) / 150) * 2 * Math.PI;
      return { lat: top.lat + r - r * Math.cos(a), lon: top.lon + (r * Math.sin(a)) / Math.cos((44.1 * Math.PI) / 180), ele: top.ele! };
    });
    const m = spinModel([...stem, ...loop, ...stem.slice(0, -1).reverse()])!;
    expect(Array.from(m.starts).filter(Boolean)).toHaveLength(1);
    // a point half way down the stem on the way back, over the same point on the way up
    const mid = 50;
    const back = nearest(m, m.e[mid]!, m.n[mid]!, Math.floor(m.e.length * 0.7), m.e.length);
    expect(m.u[back]! - m.u[mid]!).toBeCloseTo(0.13, 2);
  });

  it("measures its height with the lift in, and keeps it in the middle of the turn", () => {
    const m = spinModel(northAndBack())!;
    expect(Math.max(...m.u)).toBeCloseTo(m.halfHeight, 6);
    expect(Math.min(...m.u)).toBeCloseTo(-m.halfHeight, 6);
  });
});

describe("spinModel on ground walked more than twice", () => {
  /** a walk straight from place to place, in thousandths of a degree east and north, on the flat */
  const past = (...places: [number, number][]): TrackPoint[] =>
    places.slice(1).flatMap(([e, n], k) => {
      const [e0, n0] = places[k]!;
      const at = (t: number) => ({ lat: 44.1 + (n0 + (n - n0) * t) / 1000, lon: -121.77 + (e0 + (e - e0) * t) / 1000, ele: 1700 });
      return Array.from({ length: 200 }, (_, i) => at((i + 1) / 200));
    });
  /** how high above the ground each walk is drawn as it passes half way between the walk's two ends, in the order walked */
  const heights = (m: SpinModel) => {
    const middle = (Math.min(...m.e) + Math.max(...m.e)) / 2;
    const passes = [...m.e.keys()].slice(1).filter((i) => m.e[i - 1]! < middle !== m.e[i]! < middle);
    return passes.map((i) => +(m.u[i]! - Math.min(...m.u)).toFixed(2));
  };

  it("draws each walk out and back on its own strand, above the one before it", () => {
    expect(heights(spinModel(past([0, 0], [40, 0], [0, 0], [40, 0], [0, 0]))!)).toEqual([0, 0.13, 0.26, 0.39]);
  });

  it("keeps a trunk's strands apart when new ground is walked between them", () => {
    // from home up a trunk to one top, home, up it again to another top, and home
    const m = spinModel(past([0, 0], [40, 0], [50, 20], [40, 0], [0, 0], [40, 0], [50, -20], [40, 0], [0, 0]))!;
    expect(heights(m)).toEqual([0, 0.13, 0.26, 0.39]);
  });

  it("stacks laps only so high", () => {
    const laps = Array.from({ length: 9 }, (_, i): [number, number] => (i % 2 ? [40, 0] : [0, 0]));
    expect(Math.max(...heights(spinModel(past(...laps))!))).toBe(0.52);
  });
});

describe("the stage's loop, running and held", () => {
  it("runs on its own, and starts again", () => {
    expect(stageAfter({ clock: 9000 }, 2000, 10_000, false).clock).toBe(1000);
  });

  it("goes on drawing the line on while held", () => {
    const s = stageAfter({ clock: 2000 }, 500, 10_000, true);
    expect(s.clock).toBe(2500);
    expect(drawnAt("draw", s.clock)).toBeGreaterThan(drawnAt("draw", 2000));
  });

  it("waits at the loop's end while held, rather than starting again under the hand", () => {
    const held = stageAfter({ clock: 9800 }, 500, 10_000, true);
    expect(held.clock).toBe(10_000);
    expect(drawnAt("draw", held.clock)).toBe(1);
  });

  it("let go at the loop's end, waits there through the grace before starting again", () => {
    let s = stageAfter({ clock: 9800 }, 500, 10_000, true);
    for (let t = 0; t < GRACE_AFTER_HOLD_MS - 100; t += 100) s = stageAfter(s, 100, 10_000, false);
    expect(s.clock).toBe(10_000);
    expect(s.grace).toBeGreaterThan(0);
    // the grace over, it starts its loop again
    s = stageAfter(s, 100, 10_000, false);
    expect(s.grace).toBe(0);
    expect(s.clock).toBe(100);
  });

  it("let go in the middle of the loop, goes on drawing", () => {
    let s = stageAfter({ clock: 2000 }, 100, 10_000, true);
    s = stageAfter(s, 500, 10_000, false);
    expect(s.clock).toBe(2600);
  });

  it("starts its loop again on time when let go with time to spare", () => {
    let s = stageAfter({ clock: 2000 }, 100, 10_000, true);
    for (let t = 0; t < 7900; t += 100) s = stageAfter(s, 100, 10_000, false);
    expect(s.clock).toBe(0);
  });
});

describe("drawing the line on", () => {
  it("draws none of it at the start, all of it after DRAW_ON_MS, and more each moment between", () => {
    expect(drawnAt("draw", 0)).toBe(0);
    expect(drawnAt("draw", DRAW_ON_MS / 2)).toBeCloseTo(0.5, 9);
    expect(drawnAt("draw", DRAW_ON_MS)).toBe(1);
    expect(drawnAt("draw", 25_000)).toBe(1);
    let before = 0;
    for (let ms = 100; ms <= DRAW_ON_MS; ms += 100) {
      const now = drawnAt("draw", ms);
      expect(now).toBeGreaterThan(before);
      before = now;
    }
    // easing: slower at the ends than through the middle
    expect(drawnAt("draw", DRAW_ON_MS * 0.1)).toBeLessThan(0.1);
  });

  it("draws on over the model's own time when it has one", () => {
    expect(drawnAt("draw", 4000, 8000)).toBeCloseTo(0.5, 9);
    expect(drawnAt("draw", 7000, 8000)).toBeLessThan(1);
    expect(drawnAt("draw", 8000, 8000)).toBe(1);
  });

  it("draws the whole line from the first frame when it appears whole", () => {
    expect(drawnAt("whole", 0)).toBe(1);
    expect(drawnAt("whole", 1234)).toBe(1);
  });

  it("draws a way back at the walk's own pace, and gives the draw longer for it, up to DRAW_ON_MAX_MS", () => {
    const m = spinModel(northAndBack())!;
    expect(m.along[0]).toBe(0);
    expect(m.along[m.along.length - 1]).toBe(1);
    for (let i = 1; i < m.along.length; i++) expect(m.along[i]!).toBeGreaterThanOrEqual(m.along[i - 1]!);
    // the way back is as long again as the way out: twelve seconds at the way out's pace
    expect(m.drawOnMs).toBe(DRAW_ON_MAX_MS);
    // ten units east, the last of them a way back: the nine of new ground still take DRAW_ON_MS
    const parts = { e: Float64Array.from({ length: 11 }, (_, i) => i), n: new Float64Array(11), u: new Float64Array(11), starts: Uint8Array.from({ length: 11 }, (_, i) => (i ? 0 : 1)) };
    const back = Uint8Array.from({ length: 11 }, (_, i) => (i === 10 ? 1 : 0));
    expect(spinTimeline(parts, back).drawOnMs).toBeCloseTo((DRAW_ON_MS * 10) / 9, 9);
    expect(spinTimeline(parts).drawOnMs).toBeUndefined();
  });

  it("leaves out a short way back, and joins its ends to the way out with points of its own", () => {
    // 200 points north, 12 back down the way (about 260 m, under a twentieth of the walk), then
    // 100 east from there
    const up = northAndBack().slice(0, 212);
    const turn = up.at(-1)!;
    const east = Array.from({ length: 100 }, (_, i): TrackPoint => ({ lat: turn.lat, lon: turn.lon + (i + 1) * 0.00028, ele: turn.ele }));
    const m = spinModel([...up, ...east])!;
    // nothing lifted, one break: the line picks up again on the way out
    expect(m.drawOnMs).toBeUndefined();
    const starts = Array.from(m.starts).flatMap((s, i) => (s ? [i] : []));
    expect(starts).toHaveLength(2);
    const [, again] = starts as [number, number];
    // where the line stops before the break, and where it starts again, both lie on the way out
    const onWayOut = (i: number) => Math.min(...Array.from({ length: again - 2 }, (_, j) => Math.hypot(m.e[i]! - m.e[j]!, m.n[i]! - m.n[j]!)));
    expect(onWayOut(again - 1)).toBeLessThan(0.01);
    expect(onWayOut(again)).toBeLessThan(0.01);
  });

  it("adds no time where the line breaks", () => {
    const parts = { e: Float64Array.of(0, 1, 5, 6), n: new Float64Array(4), u: new Float64Array(4), starts: Uint8Array.of(1, 0, 1, 0) };
    expect(Array.from(spinTimeline(parts).along)).toEqual([0, 0.5, 0.5, 1]);
  });
});

describe("spinView", () => {
  // three points due east, evenly spaced: 1 either side of the middle
  const straight = {
    e: Float64Array.of(-1, 0, 1),
    n: Float64Array.of(0, 0, 0),
    u: Float64Array.of(0, 0, 0),
    halfHeight: 0,
    exaggeration: 0,
    starts: Uint8Array.of(1, 0, 0),
    along: Float64Array.of(0, 0.5, 1),
  };

  it("puts the turn's middle where the frame says, as big as fits the box it's given", () => {
    const view = spinView(straight, { width: 200, height: 300, fit: { width: 200, height: 200 }, middleY: 120 });
    // the line reaches 1 either side of its middle: across the box's 200 is 100 to the unit
    expect(view).toMatchObject({ width: 200, height: 300, scale: 100, cx: 100, cy: 120 });
    // with no box, a share of the frame (the video's)
    expect(spinView(straight, { width: 1000, height: 1000 }).scale).toBeLessThan(500);
  });

  it("draws the line heavy enough to keep its colour in a video, and no thinner than the floor", () => {
    // three pixels or more at 1080: a video keeps colour at half its resolution, and a thinner
    // line had its colour averaged away with the ground beside it
    expect(spinView(straight, { width: 1080, height: 1920 }).lineWidth).toBeGreaterThanOrEqual(3);
    expect(spinView(straight, { width: 300, height: 300, minLine: 4 }).lineWidth).toBe(4);
  });

  it("sizes the turn for the camera it's given: looked down on, it stands taller and is drawn smaller", () => {
    const m = spinModel(loop(600))!;
    // a wide room, where the height is what limits the turn
    const wide = { width: 2000, height: 1000, fit: { width: 1800, height: 600 } };
    const own = spinView(m, wide);
    const overhead = spinView(m, { ...wide, pitch: Math.PI / 2 });
    expect(own.pitch).toBe(pitchFor(m));
    expect(overhead.pitch).toBe(Math.PI / 2);
    // from straight overhead the turn is its circle: a radius is half the box's height
    expect(overhead.scale).toBeCloseTo(300, 6);
    expect(overhead.scale).toBeLessThan(own.scale);
    // a tall room, where the width limits it: the camera's height changes nothing
    const tall = { width: 800, height: 2000, fit: { width: 600, height: 1600 } };
    expect(spinView(m, { ...tall, pitch: Math.PI / 2 }).scale).toBe(spinView(m, tall).scale);
  });

  it("sizes the turn seen upside down, over the top, as it does from as far short of it", () => {
    const m = spinModel(loop(600))!;
    const wide = { width: 2000, height: 1000, fit: { width: 1800, height: 600 } };
    for (const pitch of [0.1, 0.7, 1.3]) {
      expect(spinView(m, { ...wide, pitch: Math.PI - pitch }).scale).toBeCloseTo(spinView(m, { ...wide, pitch }).scale, 9);
      expect(spinView(m, { ...wide, pitch: pitch + 2 * Math.PI }).scale).toBeCloseTo(spinView(m, { ...wide, pitch }).scale, 9);
    }
  });

  it("sizes the turn seen from below the horizon as it does from as far above", () => {
    const m = spinModel(loop(600))!;
    const wide = { width: 2000, height: 1000, fit: { width: 1800, height: 600 } };
    for (const pitch of [0.3, 1, Math.PI / 2]) {
      expect(spinView(m, { ...wide, pitch: -pitch }).scale).toBeCloseTo(spinView(m, { ...wide, pitch }).scale, 9);
    }
    // and from below it still fits: the line's lowest and highest points on screen stay in the box
    const under = spinView(m, { ...wide, pitch: -1 });
    const ys = projectSpin(m, 0.4, -1).filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys.map(Math.abs)) * under.scale).toBeLessThanOrEqual(300 + 1e-9);
  });
});

describe("a route across the 180th meridian", () => {
  // a 10 km loop drawn once round longitude 0 and once round 180, where its longitudes jump
  // from 179.97 to -179.97: the two must come out the same shape
  const ring = (lon0: number): TrackPoint[] =>
    Array.from({ length: 200 }, (_, i) => {
      const a = (i / 200) * 2 * Math.PI;
      let lon = lon0 + 0.03 * Math.sin(a);
      if (lon > 180) lon -= 360;
      return { lat: -16.85 + 0.02 * Math.cos(a), lon, ele: 300 + 200 * Math.cos(a) };
    });

  it("is taken the short way round, not as wide as the world", () => {
    const across = spinModel(ring(180))!;
    const home = spinModel(ring(0))!;
    expect(across.e.length).toBe(home.e.length);
    across.e.forEach((e, i) => expect(e).toBeCloseTo(home.e[i]!, 6));
    across.n.forEach((n, i) => expect(n).toBeCloseTo(home.n[i]!, 6));
  });
});

describe("a line drawn in its heart rate", () => {
  /** the loop, its heart rate set point by point (undefined: no reading there) */
  const beating = (hr: (i: number) => number | undefined): TrackPoint[] =>
    loop(600).map((p, i) => {
      const beat = hr(i);
      return beat === undefined ? p : { ...p, hr: beat };
    });
  const isSorted = (v: ArrayLike<number>) => Array.from(v).every((x, i, all) => i === 0 || x >= all[i - 1]! - 1e-6);

  it("runs from 0 at its easiest heart rate to 1 at its hardest, read past the tails", () => {
    const m = spinModel(beating((i) => 100 + (60 * i) / 400))!;
    // the 5th and 95th percentile of a climb from 100 to 160, give or take the smoothing
    expect(m.heartRate!.low).toBeGreaterThanOrEqual(102);
    expect(m.heartRate!.low).toBeLessThanOrEqual(105);
    expect(m.heartRate!.high).toBeGreaterThanOrEqual(155);
    expect(m.heartRate!.high).toBeLessThanOrEqual(158);
    expect(m.heat![0]).toBe(0);
    expect(m.heat![m.heat!.length - 1]).toBe(1);
    expect(isSorted(m.heat!)).toBe(true);
  });

  it("can't be stretched by a strap that slipped for a moment", () => {
    const steady = spinModel(beating((i) => 100 + (60 * i) / 400))!;
    // five readings of 230 in a row, about 150 m of the walk
    const spiked = spinModel(beating((i) => (i >= 200 && i < 205 ? 230 : 100 + (60 * i) / 400)))!;
    // the readings it displaced move the percentiles a beat at most; the slip itself, not at all
    expect(Math.abs(spiked.heartRate!.high - steady.heartRate!.high)).toBeLessThanOrEqual(1);
    expect(Math.abs(spiked.heartRate!.low - steady.heartRate!.low)).toBeLessThanOrEqual(1);
  });

  it("draws a steady heart in the ramp's middle, not from one end of it to the other", () => {
    const m = spinModel(beating((i) => (i % 2 ? 122 : 118)))!;
    expect(m.heartRate).toEqual({ low: 110, high: 130 });
    for (const h of m.heat!) expect(h).toBeCloseTo(0.5, 1);
  });

  it("has none when the file has none, or too little of the line has a reading", () => {
    expect(spinModel(loop(600))!.heat).toBeUndefined();
    const m = spinModel(beating((i) => (i < 60 ? 130 : undefined)))!;
    expect(m.heat).toBeUndefined();
    expect(m.heartRate).toBeUndefined();
  });

  it("has no heat where there's no reading near, and carries a short gap across", () => {
    // points are about 35 m apart: a gap of two is bridged by the readings either side, one of
    // a hundred is not
    const m = spinModel(beating((i) => (i >= 100 && i < 200) || i === 300 || i === 301 ? undefined : 130 + (i % 7)))!;
    expect(Number.isNaN(m.heat![150])).toBe(true);
    expect(Number.isNaN(m.heat![300])).toBe(false);
    expect(Number.isNaN(m.heat![50])).toBe(false);
  });

  it("draws the way back in its own heart rate, not the way out's", () => {
    // an easy climb and a hard way back down it
    const m = spinModel(northAndBack().map((p, i) => ({ ...p, hr: i < 200 ? 100 : 160 })))!;
    const ground = m.u[0]!;
    const half = Math.floor(m.e.length / 2);
    // up on the lifted strand, the heat of the way back; down on the way out, the way out's
    for (let i = 5; i < half - 20; i++) expect(m.heat![i]).toBeLessThan(0.1);
    let lifted = 0;
    for (let i = half + 20; i < m.e.length - 20; i++) {
      if (m.u[i]! - ground > 0.1) lifted++;
      expect(m.heat![i]).toBeGreaterThan(0.9);
    }
    expect(lifted).toBeGreaterThan(0);
  });

  // the ramp as the GPU blends it: straight between each stop and the next
  const blended = (ground: string) => {
    const stops = heartStops(ground);
    return Array.from({ length: 49 }, (_, k) => {
      const x = (k / 48) * (stops.length - 1);
      const i = Math.min(Math.floor(x), stops.length - 2);
      return mix(stops[i]!, stops[i + 1]!, x - i);
    });
  };

  it("gets brighter as it gets hotter on black", () => {
    const black = rgbOf("#000000");
    expect(isSorted(heartStops("#000000").map((c) => contrast(c, black)))).toBe(true);
    // and blended, never falls visibly behind: between the first two stops, already within 5%
    // of each other, the straight blend sags 3% (2026-11-29), which no eye can see
    let brightest = 0;
    for (const c of blended("#000000")) {
      const now = contrast(c, black);
      expect(now).toBeGreaterThan(brightest * 0.95);
      brightest = Math.max(brightest, now);
    }
  });

  it("is more vivid on a P3 screen at every stop, the same hues in the same order", () => {
    const spread = (c: readonly number[]) => Math.max(...c) - Math.min(...c);
    for (const ground of ["#000000", "#ffffff"]) {
      const srgb = heartStops(ground);
      const p3 = heartStops(ground, "display-p3");
      expect(p3).toHaveLength(srgb.length);
      p3.forEach((c, i) => {
        // compared in P3's own numbers: the sRGB stop as P3 sees it, against the P3 stop
        const asP3 = p3FromSrgb(srgb[i]!);
        expect(spread(c.map((v) => v / 255))).toBeGreaterThan(spread(asP3));
        // and the same hue: its strongest channel is the same one
        expect(c.indexOf(Math.max(...c))).toBe(asP3.indexOf(Math.max(...asP3)));
      });
    }
  });

  it("is vivid all the way on either ground, never a pastel or a muddy dark", () => {
    for (const ground of ["#000000", "#ffffff"]) {
      for (const [r, g, b] of blended(ground)) {
        // how far its strongest channel stands from its weakest: grey is 0, a pure hue 255
        expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(140);
        // and lit: a deep red at half brightness was the mud
        expect(Math.max(r, g, b)).toBeGreaterThan(210);
      }
    }
  });
});
