import { describe, expect, it } from "vitest";
import { spinExampleTrack } from "../app/data/spinExample";
import { haversineM, type TrackPoint } from "../shared/gpx";
import { M_PER_DEG } from "../shared/polyline";
import { DRAW_ON_MAX_MS, DRAW_ON_MS, drawnAt, drawSpin, faintInk, pitchFor, projectSpin, retraces, SPIN_PERIOD_MS, spinAngle, spinModel, spinTimeline, stageAfter, type SpinModel } from "../shared/routeSpin";

// A loop about 4.4 km across, highest at its north end and lowest at its south.
const loop = (relief: number | null, n = 400): TrackPoint[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    const p = { lat: 45.37 + 0.02 * Math.cos(a), lon: -121.7 + 0.028 * Math.sin(a) };
    return relief === null ? p : { ...p, ele: 1500 + (relief / 2) * Math.cos(a) };
  });

const radiusOf = (m: NonNullable<ReturnType<typeof spinModel>>) =>
  Math.max(...Array.from(m.e, (e, i) => Math.hypot(e, m.n[i]!)));

describe("spinModel", () => {
  it("measures the route in its own radius, about its middle", () => {
    const m = spinModel(loop(600))!;
    expect(radiusOf(m)).toBeCloseTo(1, 6);
    expect(Math.max(...m.e)).toBeCloseTo(-Math.min(...m.e), 3);
    expect(Math.max(...m.n)).toBeCloseTo(-Math.min(...m.n), 3);
  });

  it("turns about the centre of the smallest circle round the route, not the middle of its bounds", () => {
    // an equilateral triangle on the equator, 2 km a side, walked round its edges: the
    // middle of its bounds is half way up, the middle of its circle a third of the way
    const corners = [[0, 0], [0, 0.018], [0.0155885, 0.009]] as const;
    const track: TrackPoint[] = [];
    for (let k = 0; k < 3; k++) {
      const [a, b] = [corners[k]!, corners[(k + 1) % 3]!];
      for (let i = 0; i < 100; i++) track.push({ lat: a[0] + ((b[0] - a[0]) * i) / 100, lon: a[1] + ((b[1] - a[1]) * i) / 100 });
    }
    track.push({ lat: 0, lon: 0 });
    const m = spinModel(track)!;
    expect(radiusOf(m)).toBeCloseTo(1, 6);
    expect(Math.max(...m.n)).toBeCloseTo(1, 2);
    expect(Math.min(...m.n)).toBeCloseTo(-0.5, 2);
    expect(Math.max(...m.e)).toBeCloseTo(-Math.min(...m.e), 3);
  });

  it("draws a mountain's relief at the same share of its size, whatever its height", () => {
    const low = spinModel(loop(300))!;
    const high = spinModel(loop(900))!;
    expect(low.halfHeight).toBeCloseTo(0.55, 6);
    expect(high.halfHeight).toBeCloseTo(0.55, 6);
    expect(low.exaggeration).toBeCloseTo(3 * high.exaggeration, 6);
    // the north end is the top
    const top = m3Top(high);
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
});

function m3Top(m: NonNullable<ReturnType<typeof spinModel>>): number {
  let top = 0;
  for (let i = 1; i < m.u.length; i++) if (m.u[i]! > m.u[top]!) top = i;
  return top;
}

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
});

describe("spinModel on an out-and-back", () => {
  it("draws the way out once and leaves the way back undrawn", () => {
    const way: TrackPoint[] = Array.from({ length: 200 }, (_, i) => ({
      lat: 44.1 + i * 0.0002,
      lon: -121.77 + 0.0001 * Math.sin(i / 5),
      ele: 1700 + i * 4,
    }));
    const both = spinModel([...way, ...way.slice(0, -1).reverse()])!;
    const once = spinModel(way)!;
    // the way back is a single restart and nothing after it: within a few points of the
    // way out alone (the turnaround's own lag stays drawn)
    expect(both.e.length - once.e.length).toBeLessThan(15);
    expect(both.starts[0]).toBe(1);
    expect(Array.from(both.starts).filter(Boolean)).toHaveLength(2);
  });
});

describe("the stage, spinning and held", () => {
  it("spins on its own, and starts its loop again", () => {
    const s = stageAfter({ clock: 9000, angle: 1 }, 2000, 10_000, false);
    expect(s.clock).toBe(1000);
    expect(s.angle).toBeCloseTo(1 + spinAngle(2000), 12);
  });

  it("goes on drawing the line on while held, the turn left to the hand", () => {
    const s = stageAfter({ clock: 2000, angle: 1 }, 500, 10_000, true);
    expect(s.clock).toBe(2500);
    expect(s.angle).toBe(1);
    expect(drawnAt("draw", s.clock)).toBeGreaterThan(drawnAt("draw", 2000));
  });

  it("waits at the loop's end while held, rather than starting again under the hand", () => {
    const held = stageAfter({ clock: 9800, angle: 1 }, 500, 10_000, true);
    expect(held.clock).toBe(10_000);
    expect(drawnAt("draw", held.clock)).toBe(1);
    // and starts again once let go
    expect(stageAfter(held, 100, 10_000, false).clock).toBe(100);
  });
});

describe("the way it turns", () => {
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

describe("retraces, on a way back that wanders", () => {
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

  it("times an out-and-back as two walks at one pace: the way out drawn, then inked in walking back", () => {
    const way: TrackPoint[] = Array.from({ length: 200 }, (_, i) => ({
      lat: 44.1 + i * 0.0002,
      lon: -121.77 + 0.0001 * Math.sin(i / 5),
      ele: 1700 + i * 4,
    }));
    const m = spinModel([...way, ...way.slice(0, -1).reverse()])!;
    expect(m.along[0]).toBe(0);
    expect(m.along[m.along.length - 1]).toBe(1);
    for (let i = 1; i < m.along.length; i++) expect(m.along[i]!).toBeGreaterThanOrEqual(m.along[i - 1]!);
    // the way back is the lift at the end: half the time, give or take the turnaround's few points
    const lift = m.starts.lastIndexOf(1);
    expect(lift).toBe(m.e.length - 1);
    expect(m.along[lift - 1]).toBeCloseTo(0.5, 1);
    // and the draw would take twice as long, so the way out went down at the pace it would
    // alone, but takes no longer than DRAW_ON_MAX_MS
    expect(m.drawOnMs).toBe(DRAW_ON_MAX_MS);
    // and it inks the way out from the turnaround back to the start, ending as the walk does
    const inked = m.inked!;
    expect(Math.max(...inked.filter((t) => !Number.isNaN(t)))).toBeCloseTo(1, 9);
    for (let i = 2; i < lift - 15; i++) {
      expect(inked[2 * i]).toBeGreaterThan(inked[2 * i + 1]!);
      expect(inked[2 * i + 1]).toBeCloseTo(inked[2 * (i + 1)]!, 9);
      expect(inked[2 * i + 1]).toBeGreaterThan(m.along[i]!);
    }
  });

  it("draws a short way back solid, adding no time, and still joins it to the line", () => {
    // out east 40 units, then a lift whose way back covers only the first of them (5% of the line is 2)
    const e = Float64Array.from({ length: 42 }, (_, i) => (i < 41 ? i : 0.5));
    const parts = { e, n: new Float64Array(42), u: new Float64Array(42), starts: Uint8Array.from({ length: 42 }, (_, i) => (i === 0 || i === 41 ? 1 : 0)) };
    const short = spinTimeline(parts, [[41, 1, 0]]);
    expect(short.inked).toBeUndefined();
    expect(short.along[41]).toBe(short.along[40]);
    expect(short.reinks).toEqual([[41, 1, 0]]);
    expect(short.drawOnMs).toBeUndefined();
    // the same lift going back over five of them is inked in, and the draw grows by that
    // much: 40 units of new ground still take DRAW_ON_MS
    const five = spinTimeline(parts, [[41, 5, 0]]);
    expect(five.inked).toBeDefined();
    expect(five.drawOnMs).toBeCloseTo((DRAW_ON_MS * 45) / 40, 9);
  });

  it("adds no time where the line lifts with nothing to ink in, and leaves a walk that never goes back solid", () => {
    const parts = { e: Float64Array.of(0, 1, 5, 6), n: new Float64Array(4), u: new Float64Array(4), starts: Uint8Array.of(1, 0, 1, 0) };
    const { along, inked } = spinTimeline(parts, []);
    expect(Array.from(along)).toEqual([0, 0.5, 0.5, 1]);
    expect(inked).toBeUndefined();
    expect(spinModel(loop(600))!.inked).toBeUndefined();
  });

  // the calls drawSpin makes on its canvas, the points in order
  const recorder = () => {
    type Op = { op: "move" | "line"; x: number; y: number };
    const path: Op[] = [];
    let current: Op[] = [];
    const stroked: { alpha: number; style: string; path: Op[] }[] = [];
    const grounds: string[] = [];
    const ctx = {
      globalAlpha: 1,
      strokeStyle: "",
      fillRect: () => grounds.push("fill"),
      clearRect: () => grounds.push("clear"),
      beginPath: () => (current = []),
      moveTo: (x: number, y: number) => [path, current].forEach((p) => p.push({ op: "move", x, y })),
      lineTo: (x: number, y: number) => [path, current].forEach((p) => p.push({ op: "line", x, y })),
      stroke: () => stroked.push({ alpha: ctx.globalAlpha, style: ctx.strokeStyle, path: current }),
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, path, grounds, strokes: () => stroked.length, stroked };
  };
  // three points due east, evenly spaced, the camera's angle 0 looking north at them
  const straight = {
    e: Float64Array.of(-1, 0, 1),
    n: Float64Array.of(0, 0, 0),
    u: Float64Array.of(0, 0, 0),
    halfHeight: 0,
    exaggeration: 0,
    starts: Uint8Array.of(1, 0, 0),
    along: Float64Array.of(0, 0.5, 1),
  };
  const frame = { width: 200, height: 200, ink: "#ffffff", ground: "#000000", fit: { width: 200, height: 200 } };

  it("ends the line part way between two points, where the pen has got to", () => {
    const { ctx, path } = recorder();
    drawSpin(ctx, straight, 0, { ...frame, drawn: 0.75 });
    expect(path.map((p) => p.op)).toEqual(["move", "line", "line"]);
    // from x 0 (the left end) through 100 (the middle), and stopping half way to 200
    expect(path.map((p) => Math.round(p.x))).toEqual([0, 100, 150]);
  });

  it("fills the frame with the ground (the video), or clears it when told to (the stage)", () => {
    const video = recorder();
    drawSpin(video.ctx, straight, 0, frame);
    expect(video.grounds).toEqual(["fill"]);
    const stage = recorder();
    drawSpin(stage.ctx, straight, 0, { ...frame, clear: true });
    expect(stage.grounds).toEqual(["clear"]);
    expect(stage.path.map((p) => Math.round(p.x))).toEqual([0, 100, 200]);
  });

  // out east from -1 to 1, then back the way it came, to a start at -1: the way back is a
  // lift with the way out to ink in, from its far end (point 2) to its near one (point 0), at
  // the same pace: the way out's two segments end at a quarter and a half, the inking at 1
  const outAndBack = (() => {
    const parts = { e: Float64Array.of(-1, 0, 1, -1), n: new Float64Array(4), u: new Float64Array(4), starts: Uint8Array.of(1, 0, 0, 1) };
    return { ...parts, halfHeight: 0, exaggeration: 0, ...spinTimeline(parts, [[3, 2, 0]]) };
  })();
  const xs = (ops: { x: number }[]) => ops.map((p) => Math.round(p.x));

  it("draws a way out faint, while the pen is still on it, in a solid colour of its own", () => {
    const { ctx, stroked } = recorder();
    drawSpin(ctx, outAndBack, 0, { ...frame, drawn: 0.25 });
    expect(stroked).toHaveLength(1);
    // the white ink 30% of the way in from the black ground, opaque: nothing shows through it
    expect(stroked[0]!.style).toBe("#4d4d4d");
    expect(stroked[0]!.alpha).toBe(1);
    expect(xs(stroked[0]!.path)).toEqual([0, 100]);
  });

  it("mixes the faint colour from the ground, as the ink at 30% would look over it, from either way of writing a colour", () => {
    expect(faintInk("#ffffff", "#000000")).toBe("#4d4d4d");
    expect(faintInk("rgb(255, 0, 0)", "rgb(0 0 0 / 1)")).toBe("#4d0000");
    // a picked line on a picked background: 30% of the way from the paper to the ink
    expect(faintInk("#1a2b3c", "#f0e0d0")).toBe("#b0aaa4");
  });

  it("inks the way out in on the way back, from the turnaround, over the faint line", () => {
    const { ctx, stroked } = recorder();
    // half way back from the turnaround: point 2 (200) to a quarter of the way to point 0
    drawSpin(ctx, outAndBack, 0, { ...frame, drawn: 0.625 });
    const [faint, solid] = stroked;
    expect(faint!.style).toBe(faintInk(frame.ink, frame.ground));
    expect(xs(faint!.path)).toEqual([0, 100, 150]);
    expect(solid!.style).toBe(frame.ink);
    // and the turnaround joined to the way out: here, the same place
    expect(xs(solid!.path)).toEqual([150, 200, 200]);
  });

  it("draws an out-and-back whole as one solid line, the same as one drawn on to its end", () => {
    for (const drawn of [1, undefined]) {
      const { ctx, stroked } = recorder();
      drawSpin(ctx, outAndBack, 0, { ...frame, drawn });
      expect(stroked).toHaveLength(1);
      expect(stroked[0]!.style).toBe(frame.ink);
      // the way out, then the lift's two ends joined to it: at the turnaround, and back at the start
      expect(xs(stroked[0]!.path)).toEqual([0, 100, 200, 200, 0, 0]);
    }
  });

  it("joins a way back's ends to the way out, so the line doesn't break where the walk left it", () => {
    // out east to 1, back along it to 0, then on north from beside it: the start the line
    // picks up at sits a little off the way out, as a recorded way back does
    const parts = { e: Float64Array.of(-1, 0, 1, 0.05, 0.05), n: Float64Array.of(0, 0, 0, 0.05, 1), u: new Float64Array(5), starts: Uint8Array.of(1, 0, 0, 1, 0) };
    const m = { ...parts, halfHeight: 0, exaggeration: 0, ...spinTimeline(parts, [[3, 2, 1]]) };
    const { ctx, stroked } = recorder();
    drawSpin(ctx, m, 0, { ...frame, drawn: 1 });
    const ops = stroked[0]!.path.map((p) => `${p.op} ${Math.round(p.x)}`);
    // from the way out's point 1 (x 100) to the start at x 105: one line, no jump
    expect(ops).toContain("move 100");
    expect(ops.at(ops.indexOf("move 100") + 1)).toBe("line 105");
  });

  it("draws nothing at all before the pen sets off, and every point once it has finished", () => {
    const none = recorder();
    drawSpin(none.ctx, straight, 0, { ...frame, drawn: 0 });
    expect(none.path).toHaveLength(0);
    expect(none.strokes()).toBe(0);
    const all = recorder();
    drawSpin(all.ctx, straight, 0, frame);
    expect(all.path.map((p) => Math.round(p.x))).toEqual([0, 100, 200]);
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

describe("joining a short way back that sits on a longer one", () => {
  // out east 40 units; a short way back near its end (under the share that's inked in), the
  // walk coming back west a little to the north, and at the end the long way back over the
  // whole way out
  const e = [...Array.from({ length: 41 }, (_, i) => i), ...Array.from({ length: 20 }, (_, i) => 38 - i), 0];
  const n = [...Array(41).fill(0), ...Array(20).fill(0.5), 0];
  const starts = e.map((_, i) => (i === 0 || i === 41 || i === 61 ? 1 : 0));
  const parts = { e: Float64Array.from(e), n: Float64Array.from(n), u: new Float64Array(62), starts: Uint8Array.from(starts) };
  const m = { ...parts, halfHeight: 0, exaggeration: 0, ...spinTimeline(parts, [[41, 39, 37], [61, 40, 0]]) };
  const solidRows = (drawn: number) => {
    const rows = new Set<number>();
    let pass = 0;
    const ctx = {
      strokeStyle: "",
      fillRect() {},
      clearRect() {},
      beginPath: () => pass++,
      moveTo: (_x: number, y: number) => ctx.strokeStyle === "#000000" && rows.add(Math.round(y)),
      lineTo: (_x: number, y: number) => ctx.strokeStyle === "#000000" && rows.add(Math.round(y)),
      stroke() {},
    };
    drawSpin(ctx as unknown as CanvasRenderingContext2D, m, 0, { width: 400, height: 400, ink: "#000000", ground: "#ffffff", fit: { width: 400, height: 400 }, drawn });
    return rows;
  };
  const row = (k: number) => {
    const rows = solidRows(1);
    return [...rows].sort((a, b) => a - b)[k]!;
  };

  it("leaves its joins off the faint way out until that is inked in", () => {
    // just after the short way back: the way out (the near row) is still faint
    const early = solidRows(m.along[45]!);
    expect(early.has(row(0)) || early.has(row(1))).toBe(true); // the walk on, drawn solid
    const wayOutRow = Math.max(...solidRows(1)); // n = 0 sits lower on screen than n = 0.5
    expect(early.has(wayOutRow)).toBe(false);
    // and once the long way back has inked it, the joins are there
    expect(solidRows(1).has(wayOutRow)).toBe(true);
  });
});

describe("an out-and-back that ends across the car park from where it set out", () => {
  // The first 6 km of the real Timberline Trail (the page's example), out and back: the way back
  // a few metres to one side of the way out, as a recorded one is, leaving it 100 m short of the
  // start to finish 30 m from it. A watch's day up a mountain and back to the car ends like that
  // (a Coros track up San Gorgonio, 2026-11-28, finished 28 m from where it began).
  const trail = spinExampleTrack();
  const walked = [0];
  for (let i = 1; i < trail.length; i++) walked.push(walked[i - 1]! + haversineM(trail[i - 1]!, trail[i]!));
  const at = (m: number) => walked.findIndex((w) => w >= m);
  const moved = (p: TrackPoint, north: number, east = 0): TrackPoint => ({
    ...p,
    lat: p.lat + north / M_PER_DEG,
    lon: p.lon + east / (M_PER_DEG * Math.cos((p.lat * Math.PI) / 180)),
  });
  /** out 6 km and back as far as `leaveM` from the start, then off the trail to `end` */
  const outAndBack = (leaveM: number, end: TrackPoint) => {
    const back = trail.slice(at(leaveM), at(6000)).reverse().map((p) => moved(p, 4));
    return spinModel([...trail.slice(0, at(6000) + 1), ...back, end])!;
  };
  const ink = "#000000";
  const ground = "#ffffff";
  /** the colour of each stroke drawSpin makes, `drawn` into the line's drawing on */
  const strokes = (m: SpinModel, drawn: number) => {
    const styles: string[] = [];
    const ctx = { strokeStyle: "", fillRect() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke: () => styles.push(ctx.strokeStyle) };
    drawSpin(ctx as unknown as CanvasRenderingContext2D, m, 0, { width: 400, height: 400, ink, ground, drawn });
    return styles;
  };

  it("draws its first stretch faint with the rest of the way out, not as a solid tick at the faint line's end", () => {
    const m = outAndBack(100, moved(trail[0]!, -30));
    // a quarter of the way in, the pen well up the way out and past the stretch the way back missed
    expect(strokes(m, 0.25)).toEqual([faintInk(ink, ground)]);
  });

  it("inks that stretch last, as the pen walking back gets to the start", () => {
    const m = outAndBack(100, moved(trail[0]!, -30));
    const lift = m.starts.lastIndexOf(1);
    // segment 1, from the start: inked as the pen passes the start, when the way back is done
    expect(m.inked![2]).toBeCloseTo(m.along[lift]!, 9);
    expect(strokes(m, 1)).toEqual([ink]);
  });

  it("keeps a stretch walked once from the first frame when the way back leaves the way out a kilometre short of the start", () => {
    // back to 1 km, then off up another trail: the kilometre before is ground walked once, not
    // the far side of a car park
    const m = outAndBack(1000, moved(trail[at(1000)]!, 0, 300));
    expect(strokes(m, 0.1)).toEqual([faintInk(ink, ground), ink]);
  });
});
