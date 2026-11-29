import { afterEach, describe, expect, it, vi } from "vitest";
import { spinModel } from "~~/shared/routeSpin";
import { saveSpinVideo } from "~/utils/spinVideo";

// The GPU's drawing, stood in for: this file runs without WebGL, and what's under test is what
// the save does with its painter, not what the painter draws.
const gpu = vi.hoisted(() => ({ disposed: 0 }));
vi.mock("~~/shared/spinGl", () => ({
  spinGl: () => ({ colorSpace: "srgb", draw() {}, dispose: () => gpu.disposed++ }),
}));

const model = spinModel([
  { lat: 45, lon: -121, ele: 100 },
  { lat: 45.01, lon: -121, ele: 300 },
  { lat: 45.01, lon: -120.99, ele: 200 },
])!;
const job = () => ({
  model,
  format: "square" as const,
  from: 0,
  turns: 1 as const,
  reveal: "whole" as const,
  ink: "#ffffff",
  ground: "#000000",
  onProgress: () => {},
});

describe("saving as it plays, in a browser with no video encoder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
    gpu.disposed = 0;
  });

  it("lets the stream's track and the GPU go when the recorder has already stopped itself", async () => {
    // A recorder that fails part way: it goes inactive and says it stopped, as a real one does
    // after an error, and from then on stop() throws, as the real one's does.
    class Recorder {
      static isTypeSupported = () => true;
      state = "inactive";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
        setTimeout(() => {
          this.state = "inactive";
          this.onstop?.();
        });
      }
      stop() {
        if (this.state === "inactive") throw new DOMException("not recording", "InvalidStateError");
        this.state = "inactive";
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    vi.stubGlobal("VideoEncoder", undefined);
    const track = { stop: vi.fn() };
    (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream = () => ({ getTracks: () => [track] });
    // every frame lands a whole video later, so the recording's time is up on the first one
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => setTimeout(() => f(performance.now() + 60_000), 5));

    await expect(saveSpinVideo(job())).rejects.toThrow(/gave no data/);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(gpu.disposed).toBe(1);
  });
});
