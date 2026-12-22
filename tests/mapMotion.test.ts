import { describe, expect, it } from "vitest";
import { springEase } from "~/utils/mapMotion";

// The map's camera glides on the move spring for 630ms, where the spring itself is still a
// thousandth short. MapLibre's last frame is the target whatever the easing says, so what was
// left was jumped in that frame: a pixel, on a map that had all but stopped.
describe("the map's camera on the move spring", () => {
  it("arrives at its target instead of jumping the last of the way", () => {
    const ease = springEase(630);
    const frame = 1000 / 60 / 630;
    expect(ease(0)).toBeCloseTo(0, 10);
    expect(ease(1)).toBe(1);
    // the last frame's step is no longer than the one before it
    expect(1 - ease(1 - frame)).toBeLessThan(ease(1 - frame) - ease(1 - 2 * frame));
  });
});
