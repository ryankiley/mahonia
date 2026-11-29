import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import RouteSpin from "~/components/RouteSpin.vue";
import { spinModel } from "~~/shared/routeSpin";

// The save, as the stage sees it: work that goes on until it's called off through its signal,
// which is how leaving the page ends the real one (app/utils/spinVideo.ts).
mockNuxtImport(
  "saveSpinVideo",
  () => (job: { signal: AbortSignal }) =>
    new Promise<Blob>((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason))),
);

const model = spinModel([
  { lat: 45, lon: -121, ele: 100 },
  { lat: 45.01, lon: -121, ele: 300 },
  { lat: 45.01, lon: -120.99, ele: 200 },
])!;

describe("the stage, left while it saves", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("asks for no more frames once it's gone", async () => {
    // the frames the stage asks for, never run: the test only counts the asking
    const asked: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => asked.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const stage = await mountSuspended(RouteSpin, {
      props: { model, label: "A route", ink: "#ffffff", ground: "#000000", reveal: "draw", turns: 1 },
    });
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
