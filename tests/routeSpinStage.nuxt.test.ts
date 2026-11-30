import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import RouteSpin from "~/components/RouteSpin.vue";
import { GRACE_AFTER_HOLD_MS, pitchFor, spinAngle, spinModel } from "~~/shared/routeSpin";

// The save, as the stage sees it: work that goes on until it's called off through its signal,
// which is how leaving the page ends the real one (app/utils/spinVideo.ts). The job is kept, so
// a test can have it fall back to recording as it plays (onLive).
const saving = vi.hoisted(() => ({ job: null as { onLive?: () => void } | null }));
mockNuxtImport(
  "saveSpinVideo",
  () => (job: { signal: AbortSignal; onLive?: () => void }) => {
    saving.job = job;
    return new Promise<Blob>((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason)));
  },
);
// The GPU's drawing, stood in for (this file runs without WebGL): it keeps where each frame
// put the line, which is what the stage decides.
const gpu = vi.hoisted(() => ({ frames: [] as { pitch: number; scale: number; angle: number }[] }));
vi.mock("~~/shared/spinGl", () => ({
  spinGl: () => ({
    colorSpace: "srgb",
    draw: (_line: unknown, view: { pitch: number; scale: number; angle: number }) => gpu.frames.push(view),
    dispose() {},
  }),
}));

const model = spinModel([
  { lat: 45, lon: -121, ele: 100 },
  { lat: 45.01, lon: -121, ele: 300 },
  { lat: 45.01, lon: -120.99, ele: 200 },
])!;
const props = { model, label: "A route", ink: "#ffffff", ground: "#000000", reveal: "draw" as const, turns: 1 as const };

// the frames the stage asks for, run by hand at the times the test says
let asked: FrameRequestCallback[] = [];
const frame = (at: number) => asked.pop()?.(at);
const pitch = () => gpu.frames.at(-1)!.pitch;

beforeEach(() => {
  asked = [];
  gpu.frames.length = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => asked.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the stage, left while it saves", () => {
  it("asks for no more frames once it's gone", async () => {
    const stage = await mountSuspended(RouteSpin, { props });
    expect(asked.length).toBe(1); // spinning: it asked for its first frame

    const saved = (stage.vm as unknown as { record: (format: string, onProgress: () => void) => Promise<Blob> })
      .record("square", () => {})
      .then(
        () => "saved",
        () => "called off",
      );
    stage.unmount();
    expect(await saved).toBe("called off");
    // the save's end used to set the stage spinning again, with nothing left to draw on
    expect(asked.length).toBe(1);
  });
});

describe("the stage, while it saves", () => {
  // a stage 800 by 600, which a test's page has no layout to give it
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600);
  });
  const angle = () => gpu.frames.at(-1)!.angle;

  it("keeps turning while the frames are drawn one by one, and holds still once it records as it plays", async () => {
    const stage = await mountSuspended(RouteSpin, { props });
    frame(1000);
    void (stage.vm as unknown as { record: (format: string, onProgress: () => void) => Promise<Blob> })
      .record("square", () => {})
      .catch(() => {});
    frame(1016);
    const from = angle();
    for (let i = 1; i <= 60; i++) frame(1016 + 16 * i);
    // 960 ms on, as far round as it turns in 960 ms when nothing is saving
    expect(angle() - from).toBeCloseTo(spinAngle(960), 9);

    // the save falls back to recording as it plays: every frame the stage drew would be time
    // the recording might go without one
    saving.job!.onLive!();
    const still = angle();
    for (let i = 61; i <= 120; i++) frame(1016 + 16 * i);
    expect(angle()).toBe(still);
    expect(asked.length).toBe(0);
    stage.unmount();
  });
});

describe("the stage, tilted by hand", () => {
  // a stage 800 by 600, which a test's page has no layout to give it
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600);
    HTMLElement.prototype.setPointerCapture ??= () => {};
  });
  const own = pitchFor(model);
  const held = async (to: { x: number; y: number }) => {
    const stage = await mountSuspended(RouteSpin, { props });
    const room = stage.find(".spin");
    frame(1000);
    await room.trigger("pointerdown", { button: 0, clientX: 400, clientY: 200, pointerId: 1 });
    await room.trigger("pointermove", { clientX: 400 + to.x, clientY: 200 + to.y, pointerId: 1 });
    frame(1016);
    return { stage, room };
  };

  it("lifts the camera with a drag down: half the stage's height past the slop is a right angle", async () => {
    // 12 px of slop, then 150 of the stage's 600: a quarter of it, 45°
    await held({ x: 0, y: 12 + 150 });
    expect(pitch()).toBeCloseTo(own + Math.PI / 4, 9);
    // and it stays there while it's held
    frame(1900);
    expect(pitch()).toBeCloseTo(own + Math.PI / 4, 9);
  });

  it("doesn't stop: carried on, it goes over the top, and under the other way", async () => {
    // 12 px of slop, then 900 of the stage's 600: one and a half right angles past overhead
    const { room } = await held({ x: 0, y: 12 + 900 });
    expect(pitch()).toBeCloseTo(own + (3 * Math.PI) / 2, 9);
    await room.trigger("pointermove", { clientX: 400, clientY: 200 - 12 - 900, pointerId: 1 });
    frame(1032);
    expect(pitch()).toBeCloseTo(own - (3 * Math.PI) / 2, 9);
  });

  it("turns with the side nearest the camera following the finger, upside down too", async () => {
    const turned = async (y: number) => {
      const { room } = await held({ x: 0, y });
      const from = gpu.frames.at(-1)!.angle;
      await room.trigger("pointermove", { clientX: 400 + 80, clientY: 200 + y, pointerId: 1 });
      frame(1032);
      return gpu.frames.at(-1)!.angle - from;
    };
    // a drag right turns it back against its own spin (projectSpin), the near side going right
    expect(await turned(0)).toBeCloseTo(-Math.PI / 10, 9);
    // over the top (half a turn past its own height) the near side is the one that was far
    expect(await turned(12 + 600)).toBeCloseTo(Math.PI / 10, 9);
  });

  it("eases back the short way round, however many times it went over", async () => {
    // two whole turns over the top and a tenth of a right angle more: let go, it has only that
    // tenth to come back, not two turns to unwind
    const { room } = await held({ x: 0, y: 12 + 2400 + 30 });
    expect(pitch()).toBeCloseTo(own + 4 * Math.PI + Math.PI / 20, 9);
    await room.trigger("pointerup", { pointerId: 1 });
    for (let t = 1032; t < 2600; t += 16) {
      frame(t);
      expect(pitch()).toBeGreaterThanOrEqual(own - 1e-9);
      expect(pitch()).toBeLessThanOrEqual(own + Math.PI / 20 + 1e-9);
    }
    expect(pitch()).toBe(own);
  });

  it("lowers the camera past the horizon with a drag up, to look at the line from below", async () => {
    // 12 px of slop, then 300 of the stage's 600 up: a right angle down from its own height
    await held({ x: 0, y: -(12 + 300) });
    expect(pitch()).toBeCloseTo(own - Math.PI / 2, 9);
    expect(pitch()).toBeLessThan(0);
  });

  it("keeps the camera level through the drift of a hand that is turning the route", async () => {
    const before = gpu.frames.at(-1)?.angle ?? 0;
    await held({ x: 300, y: 10 });
    expect(pitch()).toBe(own);
    expect(gpu.frames.at(-1)!.angle).not.toBe(before);
  });

  it("eases back to its own height when let go: gently off, never past it, and there in about a second", async () => {
    const { room } = await held({ x: 0, y: 12 + 150 });
    await room.trigger("pointerup", { pointerId: 1 });
    const seen: number[] = [];
    for (let at = 1032; at <= 1032 + 1300; at += 16) {
      frame(at);
      seen.push(pitch());
    }
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]!).toBeLessThanOrEqual(seen[i - 1]!); // always coming down
      expect(seen[i]!).toBeGreaterThanOrEqual(own); // and never under where it belongs
    }
    expect(seen[0]).toBeCloseTo(own + Math.PI / 4, 9); // from where the hand left it
    expect(seen[0]! - seen[1]!).toBeLessThan(seen[1]! - seen[2]!); // setting off, not snapping
    expect(seen.at(-1)).toBe(own);
    // half way back in about a fifth of a second, nine tenths in about a half: a glide, not a snap
    const left = (ms: number) => (seen[Math.round(ms / 16)]! - own) / (Math.PI / 4);
    expect(left(208)).toBeGreaterThan(0.4);
    expect(left(208)).toBeLessThan(0.6);
    expect(left(512)).toBeGreaterThan(0.05);
    expect(left(512)).toBeLessThan(0.15);
  });

  it("can be caught on its way back, from where it had got to", async () => {
    const { room } = await held({ x: 0, y: 12 + 150 });
    await room.trigger("pointerup", { pointerId: 1 });
    for (const at of [1032, 1048, 1064, 1080, 1096]) frame(at);
    const caught = pitch();
    expect(caught).toBeLessThan(own + Math.PI / 4);
    expect(caught).toBeGreaterThan(own);
    await room.trigger("pointerdown", { button: 0, clientX: 400, clientY: 300, pointerId: 2 });
    frame(1112);
    frame(1500);
    expect(pitch()).toBe(caught);
  });

  it("saves from the line's own height, however it was tilted", async () => {
    const { stage } = await held({ x: 0, y: 12 + 150 });
    void (stage.vm as unknown as { record: (format: string, onProgress: () => void) => Promise<Blob> })
      .record("square", () => {})
      .catch(() => {});
    expect(pitch()).toBe(own);
    stage.unmount();
  });
});

describe("the stage, thrown by hand", () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800);
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600);
    HTMLElement.prototype.setPointerCapture ??= () => {};
  });
  const own = spinAngle(1);
  // A stage run `into` ms of its loop, then a drag `dx` across and `dy` down over 64 ms, let go
  // `still` ms after its last move: each frame for the five seconds after, its turn's speed
  // (radians a ms) and how much of the line it draws.
  const thrown = async ({ dx = 0, dy = 0, still = 0, into = 0 }) => {
    const clock = vi.spyOn(performance, "now");
    const stage = await mountSuspended(RouteSpin, { props });
    const room = stage.find(".spin");
    let at = 1000;
    for (; at <= 1000 + into; at += 16) frame(at);
    clock.mockReturnValue(at);
    await room.trigger("pointerdown", { button: 0, clientX: 400, clientY: 200, pointerId: 1 });
    for (let t = 16; t <= 64; t += 16) {
      clock.mockReturnValue(at + t);
      frame(at + t);
      await room.trigger("pointermove", { clientX: 400 + (dx * t) / 64, clientY: 200 + (dy * t) / 64, pointerId: 1 });
    }
    // held still, the frames going on as a browser's would
    const up = at + 64 + still;
    for (at += 80; at < up; at += 16) frame(at);
    at = up;
    clock.mockReturnValue(at);
    await room.trigger("pointerup", { pointerId: 1 });
    // the frame of letting go, which takes in the hand's last move
    frame(at);
    const seen: { speed: number; drawn: number }[] = [];
    for (let i = 0; i < 5000 / 16; i++) {
      const from = gpu.frames.at(-1)!.angle;
      frame((at += 16));
      const f = gpu.frames.at(-1)! as unknown as { angle: number; drawn: number };
      seen.push({ speed: (f.angle - from) / 16, drawn: f.drawn });
    }
    return seen;
  };
  const speeds = (seen: { speed: number }[]) => seen.map((f) => f.speed);

  it("thrown against its spin, coasts back, slows through a stop and turns its own way again", async () => {
    // 160 px right in 64 ms, against its spin: a fifth of a turn's worth a tenth of a second
    const seen = speeds(await thrown({ dx: 160 }));
    expect(-seen[0]!).toBeGreaterThan(5 * own);
    // always easing toward its own spin: never a jump the other way
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]! - 1e-12);
    // the stop comes a second or two after letting go, not at once
    const stop = seen.findIndex((s) => s > 0) * 16;
    expect(stop).toBeGreaterThan(1000);
    expect(stop).toBeLessThan(2000);
    // and five seconds on, it's turning its own way at its own speed, within a hair
    expect(Math.abs(seen.at(-1)! / own - 1)).toBeLessThan(0.01);
  });

  it("thrown with its spin, coasts on faster and slows to its own speed", async () => {
    const seen = speeds(await thrown({ dx: -160 }));
    expect(seen[0]!).toBeGreaterThan(5 * own);
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeLessThanOrEqual(seen[i - 1]! + 1e-12);
    expect(Math.abs(seen.at(-1)! / own - 1)).toBeLessThan(0.01);
  });

  it("throws nothing from a hand that stopped before letting go: it turns on its own way", async () => {
    for (const s of speeds(await thrown({ dx: 160, still: 300 }))) expect(s).toBeCloseTo(own, 9);
  });

  it("throws nothing from a flick up or down, however it drifts across on the way", async () => {
    // 200 px down in 64 ms, drifting 30 px right: a tilt, not a throw
    for (const s of speeds(await thrown({ dx: 30, dy: 200 }))) expect(s).toBeCloseTo(own, 9);
  });

  it("doesn't start the line again while a throw coasts: only two seconds after it settles", async () => {
    // thrown hard against its spin nearly a whole loop (10 s) in, the line long since drawn
    const seen = await thrown({ dx: 160, into: 9900 });
    const settledAt = seen.findIndex((f) => Math.abs(f.speed / own - 1) <= 0.05) * 16;
    const againAt = seen.findIndex((f) => f.drawn < 0.5) * 16;
    expect(settledAt).toBeGreaterThan(2000);
    expect(Math.abs(againAt - (settledAt + GRACE_AFTER_HOLD_MS))).toBeLessThanOrEqual(32);
    // a hand that stopped first threw nothing: the line starts again two seconds after letting go
    const stopped = await thrown({ dx: 160, still: 300, into: 9900 });
    expect(Math.abs(stopped.findIndex((f) => f.drawn < 0.5) * 16 - GRACE_AFTER_HOLD_MS)).toBeLessThanOrEqual(32);
  });
});
