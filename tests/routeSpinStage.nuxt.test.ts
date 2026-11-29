import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import RouteSpin from "~/components/RouteSpin.vue";
import { pitchFor, spinModel } from "~~/shared/routeSpin";

// The save, as the stage sees it: work that goes on until it's called off through its signal,
// which is how leaving the page ends the real one (app/utils/spinVideo.ts).
mockNuxtImport(
  "saveSpinVideo",
  () => (job: { signal: AbortSignal }) =>
    new Promise<Blob>((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason))),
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

  it("stops at straight overhead, and straight underneath the other way", async () => {
    const { room } = await held({ x: 0, y: 900 });
    expect(pitch()).toBeCloseTo(Math.PI / 2, 9);
    await room.trigger("pointermove", { clientX: 400, clientY: 200 - 900, pointerId: 1 });
    frame(1032);
    expect(pitch()).toBeCloseTo(-Math.PI / 2, 9);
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
