// A waypoint's kind is read from a list, which can come from a file, and looked up in a
// plain object. Every plain object answers to "constructor" and "toString" as well as to
// its own keys, and what it answers with is no kind: a pin with no glyph and no name.
import { describe, expect, it } from "vitest";
import { WAYPOINT_KIND_META, isWaypointKind, waypointKindMeta } from "../app/utils/waypointKinds";

describe("waypointKindMeta", () => {
  it("gives each of the five kinds its own entry", () => {
    for (const kind of ["water", "camp", "landmark", "trailhead", "end"] as const) {
      expect(isWaypointKind(kind)).toBe(true);
      expect(waypointKindMeta(kind)).toBe(WAYPOINT_KIND_META[kind]);
    }
  });

  it("reads anything else as a landmark, a name every object inherits included", () => {
    for (const kind of ["__proto__", "constructor", "toString", "hasOwnProperty", "summit", ""]) {
      expect(isWaypointKind(kind), kind).toBe(false);
      expect(waypointKindMeta(kind), kind).toBe(WAYPOINT_KIND_META.landmark);
    }
  });
});
