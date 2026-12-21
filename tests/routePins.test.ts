import { describe, expect, it } from "vitest";
import { pinKind } from "../shared/gpx";
import { LOOP_CLOSE_M, isLoop, routeGeometryFromPoints } from "../shared/polyline";
import { applyOps, type Op } from "../shared/ops";
import { blankState } from "./helpers/list";

// A pin's kind, read off what real exporters write, and which route a pin belongs to.
// Reading the pins out of a file is gpx.test.ts's.

describe("loop detection", () => {
  it("the threshold is loose on purpose", () => {
    // A there-and-back that doubles the last stretch of trail, and a track that reacquired
    // a few paces from where it started, should both read as "you finish where you began".
    const a = { lat: 45.33, lon: -121.71 };
    const near = { lat: 45.33 + 30 / 111_320, lon: -121.71 };
    const far = { lat: 45.33 + 300 / 111_320, lon: -121.71 };
    expect(isLoop([a, { lat: 45.4, lon: -121.8 }, near])).toBe(true);
    expect(isLoop([a, { lat: 45.4, lon: -121.8 }, far])).toBe(false);
    expect(LOOP_CLOSE_M).toBeGreaterThanOrEqual(25);
  });
});

describe("naming a pin's kind", () => {
  it("reads the NAME, because the real exporter gives nothing else", () => {
    // AllTrails writes no <sym> in GPX at all. Without the name fallback every pin on a
    // real route arrives as a landmark.
    expect(pinKind({ name: "Good Camp Area" })).toBe("camp");
    expect(pinKind({ name: "Elk Cove Camp" })).toBe("camp");
    expect(pinKind({ name: "Cairn Basin Shelter" })).toBe("camp");
    expect(pinKind({ name: "Wy East Basin Meadow with Good Campsites" })).toBe("camp");
    expect(pinKind({ name: "Viewpoint" })).toBe("landmark");
    expect(pinKind({ name: "Ramona Falls" })).toBe("landmark");
  });

  it("a lodge is not a campsite", () => {
    // The real Timberline route starts AT Timberline Lodge. `lodge` in the camp pattern
    // made the trailhead a campsite; `lodging` is what was meant.
    expect(pinKind({ name: "Timberline Lodge" })).toBe("landmark");
    expect(pinKind({ sym: "Lodging" })).toBe("camp");
  });

  it("ignores a sym that lists every category the exporter has", () => {
    // AllTrails' KML writes this IDENTICAL string as styleUrl on every placemark. Matched
    // as a substring it says "water" for every pin on the route — confidently, and wrongly.
    const enumerated =
      "#generic,summit,valley,mountainpass,water,food,danger,firstaid,sprint,straight,left,parking,campingground";
    expect(pinKind({ sym: enumerated, name: "Viewpoint" })).toBe("landmark");
    expect(pinKind({ sym: enumerated, name: "Elk Cove Camp" })).toBe("camp");
    // …while a genuine one-word sym is still trusted over the name
    expect(pinKind({ sym: "Water Source", name: "Unnamed" })).toBe("water");
  });

  it("prefers the specific over the general", () => {
    expect(pinKind({ sym: "trailhead parking" })).toBe("trailhead");
    expect(pinKind({ sym: "Parking Area" })).toBe("trailhead");
    expect(pinKind({ sym: "Drinking Water" })).toBe("water");
    expect(pinKind({})).toBe("landmark");
  });
});

describe("pins belong to the route they were placed on", () => {
  const A = routeGeometryFromPoints([
    { lat: 45.33, lon: -121.71 },
    { lat: 45.34, lon: -121.7 },
    { lat: 45.35, lon: -121.69 },
  ])!;
  const B = routeGeometryFromPoints([
    { lat: 47.6, lon: -122.3 },
    { lat: 47.61, lon: -122.29 },
    { lat: 47.62, lon: -122.28 },
  ])!;
  const withPins: Op[] = [
    { t: "setMeta", patch: { routeGeometry: A } },
    { t: "addWaypoint", waypoint: { id: "w1", kind: "camp", alongM: 500 } },
  ];

  it("a NEW route drops the old pins rather than re-pointing them", () => {
    // "Water at 6.2 miles" describes one route and describes nothing on another. Carried
    // over, it silently means whatever is now 6.2 miles in — which looks exactly like a
    // pin somebody placed.
    const s = applyOps(blankState(), [...withPins, { t: "setMeta", patch: { routeGeometry: B } }]);
    expect(s.waypoints!.some((w) => w.id === "w1")).toBe(false);
    expect(s.routeGeometry).toBe(B);
    // What IS there is the new route's own two ends, seeded by the same branch that
    // cleared the old pins — so this asserts the placed pin is gone, not that the list is
    // empty, which stopped being the same statement when routes started arriving with ends.
    expect(s.waypoints!.map((w) => w.id)).toEqual(["wp-start", "wp-end"]);
  });

  it("clearing the route clears them too", () => {
    const s = applyOps(blankState(), [...withPins, { t: "setMeta", patch: { routeGeometry: "" } }]);
    expect(s.waypoints).toEqual([]);
    expect("routeGeometry" in s).toBe(false);
  });

  it("but re-saving the SAME route keeps them", () => {
    // The geometry rides ordinary setMeta patches, so an unconditional clear would empty
    // the pins on any autosave that happened to carry it.
    const s = applyOps(blankState(), [...withPins, { t: "setMeta", patch: { routeGeometry: A } }]);
    expect(s.waypoints!.some((w) => w.id === "w1")).toBe(true);
  });

  it("and a patch that says nothing about the route leaves them alone", () => {
    const s = applyOps(blankState(), [...withPins, { t: "setMeta", patch: { title: "Renamed" } }]);
    expect(s.waypoints!.some((w) => w.id === "w1")).toBe(true);
  });
});
