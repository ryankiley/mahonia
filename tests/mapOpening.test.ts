// Where the trip map opens on a list with little or nothing on it yet (a first-time walkthrough,
// 2026-12-20: "Draw the route on the map" opened on the whole world). First that it has: the
// route, the day's places that know where they are, the trail found by its name, the world.
import { describe, expect, it } from "vitest";
import { mapView, trailSearchName, TRAILS_ZOOM } from "~/utils/mapOpening";
import type { LngLatBox } from "~/utils/mapGeo";

const ROUTE: LngLatBox = [
  [-121.7, 45.37],
  [-121.67, 45.39],
];
const HOTEL = { lat: 45.92, lon: 6.87 };
const BUS = { lat: 45.79, lon: 6.97 };
const FOUND = { lat: 40.1, lon: -124.0 };
const view = (o: { route?: LngLatBox | null; places?: { lat: number; lon: number }[]; found?: { lat: number; lon: number } | null }) =>
  mapView({ route: o.route ?? null, routeZoom: 17, places: o.places ?? [], nearZoom: 14, found: o.found ?? null });

describe("where the map opens", () => {
  it("frames the route when there is one, whatever else there is", () => {
    expect(view({ route: ROUTE, places: [HOTEL], found: FOUND })).toEqual({ fit: ROUTE, maxZoom: 17 });
  });

  it("with no route, frames the places that know where they are, no closer than near", () => {
    expect(view({ places: [HOTEL, BUS], found: FOUND })).toEqual({
      fit: [
        [6.87, 45.79],
        [6.97, 45.92],
      ],
      maxZoom: 14,
    });
    // one place: a box of no size, which a fit takes as close in as it may go
    expect(view({ places: [HOTEL] })).toEqual({ fit: [[6.87, 45.92], [6.87, 45.92]], maxZoom: 14 });
  });

  it("with no route and no places, stands over the trail its name found, where the paths show", () => {
    expect(view({ found: FOUND })).toEqual({ at: FOUND, zoom: TRAILS_ZOOM });
    expect(TRAILS_ZOOM).toBe(13);
  });

  it("with nothing at all, is the world", () => {
    expect(view({})).toBeNull();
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

  it("is nothing for a list never named, or a name too short to search", () => {
    expect(trailSearchName({ title: "Untitled list" })).toBeNull();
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
