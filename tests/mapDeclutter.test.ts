// Which of the route map's pins stand as pins and which shrink to dots (Ryan, 2026-12-07,
// agreeing to it: "always show nights and hike ends, then your waypoints, then places, and
// shrink a lower-priority pin to a dot when it would overlap another"). Positions are the
// pins' tips in screen pixels, so the rule is the same at every zoom: what overlaps is what
// the map draws within a pin's width of another pin.
import { describe, expect, it } from "vitest";
import { pinsToDot } from "~/utils/mapDeclutter";

const PIN = 30;

describe("pinsToDot", () => {
  it("keeps every pin that stands clear of the others", () => {
    expect(pinsToDot([{ tier: 2, x: 0, y: 0 }, { tier: 1, x: 40, y: 0 }, { tier: 0, x: 0, y: 40 }], PIN)).toEqual([false, false, false]);
  });

  it("shrinks a place that would overlap a night, whichever came first", () => {
    expect(pinsToDot([{ tier: 2, x: 0, y: 0 }, { tier: 0, x: 10, y: 10 }], PIN)).toEqual([true, false]);
  });

  it("shrinks a waypoint under a hike end, and a place under the waypoint", () => {
    expect(pinsToDot([{ tier: 0, x: 0, y: 0 }, { tier: 1, x: 20, y: 0 }, { tier: 2, x: 60, y: 0 }, { tier: 1, x: 75, y: 0 }], PIN)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("never shrinks a night or a hike end, even on top of another", () => {
    expect(pinsToDot([{ tier: 0, x: 0, y: 0 }, { tier: 0, x: 5, y: 5 }], PIN)).toEqual([false, false]);
  });

  it("keeps the first of two pins of one kind, and a dot blocks nothing", () => {
    // the second place dots under the first; the third clears the first, and the dot
    // between them doesn't count against it
    expect(pinsToDot([{ tier: 2, x: 0, y: 0 }, { tier: 2, x: 20, y: 0 }, { tier: 2, x: 40, y: 0 }], PIN)).toEqual([false, true, false]);
  });
});
