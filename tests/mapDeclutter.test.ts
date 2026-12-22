// Which of the route map's pins stand as pins and which shrink to dots (Ryan, 2026-12-07,
// agreeing to it: "always show nights and hike ends, then your waypoints, then places, and
// shrink a lower-priority pin to a dot when it would overlap another"; then, of a hike end
// landing on a night's pin, "night wins"). Positions are the pins' tips in screen pixels,
// so the rule is the same at every zoom: what overlaps is what the map draws within a pin's
// width of another pin. Tiers: 0 a night, 1 a hike end, 2 a waypoint, 3 a place.
import { describe, expect, it } from "vitest";
import { namesToShow, pinsToDot } from "~/utils/mapDeclutter";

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

  // the finish as a picked place and as the route's end are one row: one flag
  it("shrinks the finish's place under the route's own end, and no other hike end", () => {
    const route = { tier: 1, end: "route" as const, x: 0, y: 0 };
    expect(pinsToDot([route, { tier: 1, end: "finish", x: 5, y: 0 }], PIN)).toEqual([false, true]);
    expect(pinsToDot([route, { tier: 1, end: "finish", x: 50, y: 0 }], PIN)).toEqual([false, false]);
    expect(pinsToDot([route, { tier: 1, x: 5, y: 0 }], PIN)).toEqual([false, false]);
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

// A pin's name beside it, to the right and level with its disc, or to its left where the right
// is taken (Ryan, 2026-12-08: "don't [they] put the label off of the icon, too?"), and only
// where it covers nothing.
describe("namesToShow", () => {
  const SHAPE = { disc: 36, gap: 4, dot: 10 };
  const NAME = { w: 80, h: 16 };

  it("names a pin that stands alone, on its right", () => {
    expect(namesToShow([{ tier: 3, x: 0, y: 0, name: NAME }], [false], SHAPE)).toEqual(["right"]);
  });

  it("leaves a pin without a name, or not yet measured, unnamed", () => {
    expect(namesToShow([{ tier: 2, x: 0, y: 0 }, { tier: 2, x: 0, y: 200, name: { w: 0, h: 0 } }], [false, false], SHAPE)).toEqual([null, null]);
  });

  it("puts the name on the left where another pin stands on the right", () => {
    const marks = [
      { tier: 3, x: 0, y: 0, name: NAME },
      { tier: 3, x: 70, y: 0 },
    ];
    expect(namesToShow(marks, [false, false], SHAPE)).toEqual(["left", null]);
  });

  it("drops a name with pins on both sides", () => {
    const marks = [
      { tier: 3, x: 0, y: 0, name: NAME },
      { tier: 3, x: 70, y: 0 },
      { tier: 3, x: -70, y: 0 },
    ];
    expect(namesToShow(marks, [false, false, false], SHAPE)).toEqual([null, null, null]);
  });

  it("gives way to a dot, too", () => {
    expect(namesToShow([{ tier: 2, x: 0, y: 0, name: NAME }, { tier: 3, x: 60, y: 0 }], [false, true], SHAPE)).toEqual(["left", null]);
  });

  it("gives the right to the pin that comes first, where two names would cross", () => {
    const marks = [
      { tier: 3, x: 0, y: 0, name: NAME },
      { tier: 0, x: 0, y: 10, name: NAME },
    ];
    // the night's name goes down first, on the right, and the place's, 10 px above it, goes left
    expect(namesToShow(marks, [false, false], SHAPE)).toEqual(["left", "right"]);
  });

  it("names nothing on a pin shrunk to its dot", () => {
    expect(namesToShow([{ tier: 3, x: 0, y: 0, name: NAME }], [true], SHAPE)).toEqual([null]);
  });

  it("gives way to the whole of a marker centred on its spot, the half below its middle too", () => {
    const MARKER = { disc: 22, gap: 5, dot: 10 };
    // the other marker's middle 16 above this one's: only its lower half reaches the name's line
    const marks = [
      { tier: 3, x: 0, y: 0, name: NAME },
      { tier: 3, x: 40, y: -16 },
    ];
    expect(namesToShow(marks, [false, false], MARKER)).toEqual(["left", null]);
  });

  // (Ryan, 2026-12-08: "fit won't always fit names inside"): a day's last hotel at the map's edge
  it("turns a name to the pin's left at the map's right edge, and hides one with room on neither side", () => {
    const FRAME = { w: 300, h: 200 };
    const marks = [
      { tier: 0, x: 280, y: 100, name: NAME },
      { tier: 0, x: 60, y: 40, name: { w: 260, h: 16 } },
    ];
    expect(namesToShow(marks, [false, false], SHAPE, FRAME)).toEqual(["left", null]);
  });

  it("keeps a name out from under the map's buttons", () => {
    const marks = [{ tier: 3, x: 150, y: 50, name: NAME }];
    // a bar standing where the name would go on the right
    expect(namesToShow(marks, [false], SHAPE, { w: 400, h: 300, keepOut: [{ x: 200, y: 10, w: 36, h: 72 }] })).toEqual(["left"]);
  });
});
