// Switching between Gear and Packing opens and closes lines between a list's folders: what
// was at the top of the screen stays where it was (utils/holdPlace). The DOM here has no
// layout, so each element is told where it stands.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { holdPlace } from "~/utils/holdPlace";

const stand = (y: number, height = 40) => {
  const el = document.createElement("div");
  const to = (top: number, h = height) => (el.getBoundingClientRect = () => ({ top, bottom: top + h, height: h }) as DOMRect);
  to(y);
  return { el, to };
};
const at = (scrollY: number) => vi.spyOn(window, "scrollY", "get").mockReturnValue(scrollY);
const scrolled = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
let frames: FrameRequestCallback[] = [];
const frame = () => frames.splice(0).forEach((run) => run(0));

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
  at(900);
  scrolled.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("your place, across a switch", () => {
  it("is the first row under the toolbar, put back every frame until the page is still", async () => {
    const [a, b] = [stand(20), stand(70)];
    let moving = true;
    holdPlace([a.el, b.el], 60, () => moving);
    b.to(90);
    await nextTick();
    expect(scrolled).toHaveBeenLastCalledWith({ top: 20, behavior: "instant" });
    // the switch's timer is up and the page still moves: a slow first frame started it late
    moving = false;
    for (const y of [75, 80, 85]) {
      b.to(y);
      frame();
      expect(scrolled).toHaveBeenLastCalledWith({ top: y - 70, behavior: "instant" });
    }
    b.to(70);
    for (let i = 0; i < 20; i++) frame();
    expect(frames).toHaveLength(0);
  });

  it("lets go when you scroll, and when it's told to", async () => {
    const a = stand(70);
    holdPlace([a.el], 60, () => true);
    const letGo = holdPlace([a.el], 60, () => true);
    window.dispatchEvent(new Event("wheel"));
    letGo();
    a.to(300);
    await nextTick();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("leaves the top of the page alone", async () => {
    at(0);
    const a = stand(70);
    holdPlace([a.el], 60, () => false);
    a.to(300);
    await nextTick();
    expect(scrolled).not.toHaveBeenCalled();
  });
});
