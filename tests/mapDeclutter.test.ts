// Which of the route map's pins stand as pins and which shrink to dots (Ryan, 2026-12-07,
// agreeing to it: "always show nights and hike ends, then your waypoints, then places, and
// shrink a lower-priority pin to a dot when it would overlap another"; then, of a hike end
// landing on a night's pin, "night wins"). Positions are the pins' tips in screen pixels,
// so the rule is the same at every zoom: what overlaps is what the map draws within a pin's
// width of another pin. Tiers: 0 a night, 1 a hike end, 2 a waypoint, 3 a place.
import { describe, expect, it } from "vitest";
import { pinsToDot } from "~/utils/mapDeclutter";

const PIN = 30;

describe("pinsToDot", () => {
  it("keeps every pin that stands clear of the others", () => {
    expect(pinsToDot([{ tier: 3, x: 0, y: 0 }, { tier: 2, x: 40, y: 0 }, { tier: 0, x: 0, y: 40 }], PIN)).toEqual([false, false, false]);
  });

  it("shrinks a place that would overlap a night, whichever came first", () => {
    expect(pinsToDot([{ tier: 3, x: 0, y: 0 }, { tier: 0, x: 10, y: 10 }], PIN)).toEqual([true, false]);
  });

  it("shrinks a waypoint under a hike end, and a place under the waypoint", () => {
    expect(pinsToDot([{ tier: 1, x: 0, y: 0 }, { tier: 2, x: 20, y: 0 }, { tier: 3, x: 60, y: 0 }, { tier: 2, x: 75, y: 0 }], PIN)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it("never shrinks a night, even on top of another", () => {
    expect(pinsToDot([{ tier: 0, x: 0, y: 0 }, { tier: 0, x: 5, y: 5 }], PIN)).toEqual([false, false]);
  });

  // the trail end and the hotel in one town: the hotel is the town's pin
  it("shrinks a hike end that lands on a night", () => {
    expect(pinsToDot([{ tier: 1, x: 0, y: 0 }, { tier: 0, x: 12, y: 0 }], PIN)).toEqual([true, false]);
  });

  // a day's trail end and the next day's trailhead, a bus ride apart in one valley
  it("keeps two hike ends that overlap each other", () => {
    expect(pinsToDot([{ tier: 1, x: 0, y: 0 }, { tier: 1, x: 12, y: 0 }], PIN)).toEqual([false, false]);
  });

  it("keeps the first of two pins of one kind, and a dot blocks nothing", () => {
    // the second place dots under the first; the third clears the first, and the dot
    // between them doesn't count against it
    expect(pinsToDot([{ tier: 3, x: 0, y: 0 }, { tier: 3, x: 20, y: 0 }, { tier: 3, x: 40, y: 0 }], PIN)).toEqual([false, true, false]);
  });
});
