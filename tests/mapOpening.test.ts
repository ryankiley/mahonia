// Where the trip map opens on a list with no route and no place that knows where it is: at the
// trail, found by its name, and only where the place search's answer can't be the wrong place.
import { describe, expect, it } from "vitest";
import { trailHit, trailSearchName } from "~/utils/mapOpening";
import { PHOTON } from "./helpers/photonHits";

describe("the trail the place search found", () => {
  const found = (q: string) => trailHit(q, PHOTON[q]!);

  it("is the one place of exactly that name", () => {
    expect(found("Lost Coast Trail")).toEqual({ lat: 40.17805, lon: -124.24038 });
    // not "West Highland Way alternative", nor the stretch with its Gaelic name after it
    expect(found("West Highland Way")).toEqual({ lat: 56.42285, lon: -4.6782 });
  });

  it("is the first of a name's places that stand together, its case and hyphens aside", () => {
    // "Tour du Mont-Blanc" at Saint-Gervais and "tour du mont-blanc" at Les Contamines, 9 km apart
    expect(found("Tour du Mont Blanc")).toEqual({ lat: 45.86872, lon: 6.76103 });
    const at = { detail: "", lat: 42.6, lon: -5.6 };
    expect(trailHit("camino  frances", [{ name: "Camino Francés", ...at }])).toEqual({ lat: 42.6, lon: -5.6 });
  });

  it("is nowhere when the name stands in places far apart: streets of it in other states", () => {
    for (const q of ["Timberline Trail", "Wonderland Trail", "John Muir Trail", "Pacific Crest Trail"]) expect(found(q)).toBeNull();
  });

  it("is nowhere when nothing found has the name", () => {
    expect(found("Summer gear list")).toBeNull();
    expect(trailHit("Lost Coast Trail", [])).toBeNull();
  });
});

describe("the name it looks for", () => {
  const LOST_COAST = "https://www.alltrails.com/trail/us/california/lost-coast-trail";

  it("is the trail's, as read off its link", () => {
    expect(trailSearchName({ trailUrl: LOST_COAST, title: "Lost Coast, May" })).toBe("Lost Coast Trail");
  });

  it("is the owner's label for the trail, where it has one", () => {
    expect(trailSearchName({ trailUrl: "https://caltopo.com/m/ABC12", trailLabel: "Kings Range", title: "May trip" })).toBe("Kings Range");
  });

  it("is the list's title when the link names no trail, or there's no link", () => {
    // a link whose path says nothing is named by its host, which is no place
    expect(trailSearchName({ trailUrl: "https://caltopo.com/m/ABC12", title: "Lost Coast" })).toBe("Lost Coast");
    expect(trailSearchName({ title: "  Wonderland Trail " })).toBe("Wonderland Trail");
  });

  it("is a copied list's title without the copy's mark", () => {
    expect(trailSearchName({ title: "Lost Coast Trail (copy)" })).toBe("Lost Coast Trail");
    expect(trailSearchName({ title: "Lost Coast Trail (copy) (copy)" })).toBe("Lost Coast Trail");
  });

  it("is nothing for a list never named, or a name too short to search", () => {
    expect(trailSearchName({ title: "Untitled list" })).toBeNull();
    expect(trailSearchName({ title: "Untitled list (copy)" })).toBeNull();
    expect(trailSearchName({ title: "" })).toBeNull();
    expect(trailSearchName({})).toBeNull();
    expect(trailSearchName({ title: "LC" })).toBeNull();
  });

  it("leaves off the ellipsis a long name was cut with", () => {
    const long = `https://example.com/${"long-winding-ridge-".repeat(5)}trail`;
    const name = trailSearchName({ trailUrl: long })!;
    expect(name.endsWith("…")).toBe(false);
    expect(name.startsWith("Long Winding Ridge")).toBe(true);
  });
});
