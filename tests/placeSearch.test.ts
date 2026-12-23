import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/places.get";
import { photonUrl, readPhoton, searchPlaces } from "../server/utils/placeSearch";
import { biasPoint, guessPlaceKind, locatedPlaces, mapsHref, mapStops, namesNoPlace, pinHref, placeKindOf, routePinKind, type MapPlace } from "../shared/places";
import { jsonResponse, makeEvent, stubFetch } from "./helpers/http";

// A trip day's "Add something" search: Photon's GeoJSON read into the menu's rows, and the
// route that asks for it. The network is stubbed; what's under test is what we ask
// Photon, what we make of its answer, and what the route caches.

vi.mock("../server/utils/rateLimit", () => ({ rateLimit: async () => {} }));

const feature = (properties: Record<string, unknown>, coordinates: unknown = [6.9644, 45.7922]) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties,
});

afterEach(() => vi.unstubAllGlobals());

describe("reading Photon's answer", () => {
  it("names a place, says what and where it is, and keeps its point to the metre", () => {
    const got = readPhoton({
      features: [
        feature(
          { name: "Hotel Bouton d'Or", osm_key: "tourism", osm_value: "hotel", city: "Courmayeur", state: "Aosta Valley", country: "Italy" },
          [6.96443218, 45.79221987],
        ),
      ],
    });
    expect(got).toEqual([
      {
        name: "Hotel Bouton d'Or",
        detail: "Hotel · Courmayeur, Aosta Valley, Italy",
        lat: 45.79222,
        lon: 6.96443,
        kind: "stay",
        category: "Hotel",
      },
    ]);
  });

  it("says a kind only where the tag names one, and doesn't repeat the name as its town", () => {
    const got = readPhoton({
      features: [
        feature({ name: "Courmayeur", osm_key: "place", osm_value: "town", city: "Courmayeur", country: "Italy" }),
        feature({ name: "Maison Vieille", osm_key: "building", osm_value: "yes", state: "Aosta Valley", country: "Italy" }),
        feature({ name: "Les Houches", osm_key: "public_transport", osm_value: "bus_stop", country: "France" }),
      ],
    });
    expect(got.map((p) => p.detail)).toEqual(["Town · Italy", "Aosta Valley, Italy", "Bus stop · France"]);
    // the word is the place's type, on its row; a kind only where it's one of a day's
    expect(got.map((p) => [p.category, p.kind])).toEqual([
      ["Town", undefined],
      [undefined, undefined],
      ["Bus stop", "transport"],
    ]);
  });

  it("answers where a trip goes with no streets, and the park before a small place of its name", () => {
    const place = (name: string, osm_value: string, osm_key = "place") => feature({ name, osm_key, osm_value, state: name + osm_value });
    const names = (q: string, ...features: unknown[]) => readPhoton({ features }, q).map((p) => p.name);
    const zion = place("Zion National Park", "nature_reserve", "leisure");
    expect(names("zion", place("Zion", "town"), place("Zion", "hamlet"), zion)).toEqual(["Zion National Park", "Zion", "Zion"]);
    expect(names("aso", place("Aso", "city"), place("Aso Kuju National Park", "nature_reserve", "leisure"))).toEqual(["Aso", "Aso Kuju National Park"]);
    // a trail is mapped as the ways it walks; a road that borrows its name isn't one
    const road = place("Timberline Trail", "residential", "highway");
    const trail = place("Timberline Trail", "path", "highway");
    expect(names("timberline", road, trail)).toHaveLength(1);
    // a day's place may be a street, and keeps the service's order
    expect(readPhoton({ features: [road, zion] }).map((p) => p.name)).toEqual(["Timberline Trail", "Zion National Park"]);
  });

  it("asks for more where the answers are to be picked over", () => {
    expect(photonUrl("zion", null, true)).toContain("limit=20");
    expect(photonUrl("zion")).toContain("limit=8");
  });

  it("keeps the ground a place covers, and none that reads as nothing", () => {
    const box = (extent: unknown) => readPhoton({ features: [feature({ name: "Japan", extent })] })[0]!.box;
    // Photon's runs west, north, east, south
    expect(box([122.7, 45.7, 154.2, 20.2])).toEqual([122.7, 20.2, 154.2, 45.7]);
    expect(box([122.7, 45.7])).toBeUndefined();
    expect(box(undefined)).toBeUndefined();
  });

  it("reads a lift, a restaurant and a shop as the kinds a day's places come in", () => {
    const got = readPhoton({
      features: [
        feature({ name: "Télécabine du Prarion", osm_key: "aerialway", osm_value: "gondola" }),
        feature({ name: "La Boërne", osm_key: "amenity", osm_value: "restaurant" }),
        feature({ name: "Super U", osm_key: "shop", osm_value: "supermarket" }),
        feature({ name: "Beppu Port", osm_key: "amenity", osm_value: "ferry_terminal" }),
        feature({ name: "Toyota Rent a Car", osm_key: "amenity", osm_value: "car_rental" }),
        feature({ name: "Col de Balme", osm_key: "natural", osm_value: "saddle" }),
      ],
    });
    expect(got.map((p) => [p.category, p.kind])).toEqual([
      ["Gondola", "lift"],
      ["Restaurant", "food"],
      ["Supermarket", "shop"],
      ["Ferry terminal", "ferry"],
      ["Car rental", "car"],
      ["Saddle", undefined],
    ]);
  });

  // what a day's "Add something" puts on the route when the hike passes it (TrailPlanPanel pinOnRoute)
  it("reads a sight as a landmark the route passes, drinking water as water, and a town or a trailhead as neither", () => {
    const pins = (features: Record<string, unknown>[]) => readPhoton({ features: features.map((f) => feature(f)) }).map((p) => [p.category, routePinKind(p.category)]);
    expect(
      pins([
        { name: "Mirror Lake viewpoint", osm_key: "tourism", osm_value: "viewpoint" },
        { name: "Mont Blanc", osm_key: "natural", osm_value: "peak" },
        { name: "Col de la Seigne", osm_key: "mountain_pass", osm_value: "yes" },
        { name: "Ramona Falls", osm_key: "waterway", osm_value: "waterfall" },
        { name: "Cape Blanco Lighthouse", osm_key: "man_made", osm_value: "lighthouse" },
      ]),
    ).toEqual([
      ["Viewpoint", "landmark"],
      ["Peak", "landmark"],
      ["Mountain pass", "landmark"],
      ["Waterfall", "landmark"],
      ["Lighthouse", "landmark"],
    ]);
    expect(
      pins([
        { name: "Fontaine", osm_key: "amenity", osm_value: "drinking_water" },
        { name: "Source du Lac", osm_key: "natural", osm_value: "spring" },
        { name: "Les Houches", osm_key: "place", osm_value: "village" },
        { name: "Timberline trailhead", osm_key: "highway", osm_value: "trailhead" },
        { name: "Refuge Bonatti", osm_key: "tourism", osm_value: "alpine_hut" },
      ]),
    ).toEqual([
      ["Drinking water", "water"],
      ["Spring", "water"],
      ["Village", undefined],
      [undefined, undefined],
      ["Alpine hut", undefined],
    ]);
  });

  it("names a nameless address by its street, and drops what has no name or no point", () => {
    const got = readPhoton({
      features: [
        feature({ street: "Rue du Lac", housenumber: "12", city: "Chamonix" }),
        feature({ osm_key: "tourism", osm_value: "hotel" }),
        feature({ name: "Nowhere" }, ["6.9", 45.8]),
        { properties: { name: "No geometry" } },
      ],
    });
    expect(got.map((p) => p.name)).toEqual(["Rue du Lac 12"]);
  });

  it("drops a second place that reads exactly like the first, and shows at most six", () => {
    const hotel = { name: "Refuge de Bellachat", osm_key: "tourism", osm_value: "alpine_hut", country: "France" };
    expect(readPhoton({ features: [feature(hotel), feature(hotel, [6.8, 45.9])] })).toHaveLength(1);
    // a mountain hut is a hut, and a campsite a camp, not a hotel
    expect(readPhoton({ features: [feature(hotel)] })[0]?.kind).toBe("hut");
    expect(readPhoton({ features: [feature({ name: "Camping Les Arolles", osm_key: "tourism", osm_value: "camp_site" })] })[0]?.kind).toBe("camp");
    const many = Array.from({ length: 8 }, (_, k) => feature({ name: `Place ${k}` }));
    expect(readPhoton({ features: many })).toHaveLength(6);
  });

  it("reads anything that isn't a feature collection as no places", () => {
    expect(readPhoton(null)).toEqual([]);
    expect(readPhoton({ features: "none" })).toEqual([]);
  });
});

describe("asking Photon", () => {
  it("sends the words, and leans toward a point when there is one", () => {
    const u = new URL(photonUrl("bouton d'or", { lat: 45.79, lon: 6.96 }));
    expect(u.origin + u.pathname).toBe("https://photon.komoot.io/api/");
    expect(u.searchParams.get("q")).toBe("bouton d'or");
    expect(u.searchParams.get("lang")).toBe("en");
    expect([u.searchParams.get("lat"), u.searchParams.get("lon")]).toEqual(["45.79", "6.96"]);
    // hard: a hotel down the road over a famous place of the same name elsewhere
    expect(u.searchParams.get("location_bias_scale")).toBe("0.1");
    const anywhere = new URL(photonUrl("chamonix")).searchParams;
    expect(anywhere.has("lat") || anywhere.has("location_bias_scale")).toBe(false);
  });

  it("throws on a failed answer rather than reading it as no places", async () => {
    stubFetch(() => ({ ok: false, status: 503 }));
    await expect(searchPlaces("chamonix")).rejects.toThrow();
    stubFetch(() => null);
    await expect(searchPlaces("chamonix")).rejects.toThrow();
  });
});

describe("the place search route", () => {
  const get = (qs: string) => {
    const event = makeEvent(`/api/places?${qs}`);
    return { event, answer: handler(event) };
  };

  it("asks nothing for fewer than three letters", async () => {
    const fetched = stubFetch(() => jsonResponse({ features: [] }));
    expect(await get("q=ch").answer).toEqual({ places: [] });
    expect(fetched).toEqual([]);
  });

  it("leans toward the day, rounded to a kilometre, and caches the answer at the edge", async () => {
    const fetched = stubFetch(() => jsonResponse({ features: [feature({ name: "Chamonix", osm_key: "place", osm_value: "town" })] }));
    const { event, answer } = get("q=chamonix&lat=45.923456&lon=6.869111");
    expect((await answer).places.map((p) => p.name)).toEqual(["Chamonix"]);
    const asked = new URL(fetched[0]!);
    expect([asked.searchParams.get("lat"), asked.searchParams.get("lon")]).toEqual(["45.92", "6.87"]);
    expect(String(event.node.res.getHeader("cache-control"))).toContain("s-maxage=86400");
  });

  it("takes a blank or nonsense point as no lean, not a lean toward 0° 0°", async () => {
    const fetched = stubFetch(() => jsonResponse({ features: [] }));
    await get("q=chamonix&lat=&lon=").answer;
    await get("q=chamonix&lat=91&lon=6").answer;
    expect(fetched.map((u) => new URL(u).searchParams.has("lat"))).toEqual([false, false]);
  });

  it("answers a failure with 502 and caches nothing", async () => {
    stubFetch(() => null);
    const { event, answer } = get("q=chamonix");
    await expect(answer).rejects.toMatchObject({ statusCode: 502 });
    expect(event.node.res.getHeader("cache-control")).toBeUndefined();
  });
});

describe("a located place's links", () => {
  it("opens in Google Maps by its name, looking at its coordinate", () => {
    expect(mapsHref({ label: "Hotel Bouton d'Or", lat: 45.79222, lon: 6.96443 })).toBe(
      "https://www.google.com/maps/search/Hotel+Bouton+d'Or/@45.79222,6.96443,17z",
    );
    // a name is a path segment, so its own slash can't end it early
    expect(mapsHref({ label: "Bus 1/2", lat: 1, lon: 2 })).toBe("https://www.google.com/maps/search/Bus+1%2F2/@1.00000,2.00000,17z");
    // a landmark by its name; water, whose name is only the owner's word for it, at its spot
    expect(pinHref({ kind: "landmark", label: "Mount Kuju", lat: 1, lon: 2 })).toBe("https://www.google.com/maps/search/Mount+Kuju/@1.00000,2.00000,17z");
    expect(pinHref({ kind: "water", label: "Spring", lat: 1, lon: 2 })).toBe("https://www.google.com/maps/search/?api=1&query=1.00000,2.00000");
  });

  it("leans a search toward a point no finer than a kilometre", () => {
    expect(biasPoint({ lat: 45.923456, lon: -6.869111 })).toEqual({ lat: 45.92, lon: -6.87 });
  });
});

describe("locatedPlaces", () => {
  it("is every day's places that know where they are, in day order, each with its day's number", () => {
    const days = [
      { entries: [{ id: "a", label: "Bus", lat: 45.9, lon: 6.8 }, { id: "b", label: "Bakery" }] },
      null,
      { entries: [{ id: "c", label: "Hotel", place: "Hôtel de l'Arve", lat: 45.79, lon: 6.96 }] },
    ];
    expect(locatedPlaces(days)).toEqual([
      { id: "a", label: "Bus", what: "Bus", lat: 45.9, lon: 6.8, day: 1, kind: "transport" },
      { id: "c", label: "Hôtel de l'Arve", what: "Hotel", lat: 45.79, lon: 6.96, day: 3, kind: "stay" },
    ]);
  });

  it("marks a hike's picked ends, as the trailhead and the trail end, and not the hike", () => {
    const days = [
      {
        entries: [
          { id: "w", label: "Hike", kind: "walk" as const, from: { label: "Les Houches", lat: 45.89, lon: 6.8 }, to: { label: "Les Contamines" } },
        ],
      },
      { entries: [{ id: "v", label: "Hike", kind: "walk" as const, from: { label: "A", lat: 45.8, lon: 6.7 }, to: { label: "B", lat: 45.7, lon: 6.9 } }] },
    ];
    expect(locatedPlaces(days)).toEqual([
      { id: "w.from", label: "Les Houches", what: "Trailhead", lat: 45.89, lon: 6.8, day: 1, kind: "trailhead" },
      { id: "v.from", label: "A", what: "Trailhead", lat: 45.8, lon: 6.7, day: 2, kind: "trailhead" },
      { id: "v.to", label: "B", what: "Trail end", lat: 45.7, lon: 6.9, day: 2, kind: "trailend" },
    ]);
  });
});

describe("mapStops", () => {
  const at = (id: string, day: number, what: string, label: string, lat: number, lon: number, kind: MapPlace["kind"]): MapPlace => ({ id, day, what, label, lat, lon, kind });

  it("draws a place visited on several rows and days as one stop, named and drawn by where you sleep", () => {
    const places = [
      at("a", 9, "Check in", "Hôtel de l’Arve", 45.92587, 6.87102, "stay"),
      at("b", 9, "Dinner", "Chamonix", 45.9231, 6.87, "food"),
      at("c", 10, "Breakfast", "Hôtel de l’Arve", 45.92587, 6.87102, "food"),
      at("d", 10, "Luggage transfer", "Hôtel de l’Arve", 45.92587, 6.87102, "luggage"),
    ];
    const stops = mapStops(places);
    expect(stops.map((s) => [s.label, s.kind, s.visits.map((v) => v.id)])).toEqual([
      ["Hôtel de l’Arve", "stay", ["a", "c", "d"]],
      ["Chamonix", "food", ["b"]],
    ]);
  });

  it("takes in a place a few metres off, and its name, glyph and position are the leading place's", () => {
    // Les Chapieux: the day's trail end, the shuttle 20 m off outside the refuge, the bus
    const stops = mapStops([
      at("s", 3, "Shuttle", "Refuge de la Nova", 45.69661, 6.73381, "transport"),
      at("e", 3, "Trail end", "Les Chapieux", 45.69668, 6.73358, "trailend"),
      at("b", 4, "Bus", "Les Chapieux", 45.69668, 6.73358, "transport"),
    ]);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ label: "Les Chapieux", kind: "trailend", lat: 45.69668, lon: 6.73358 });
    expect(stops[0]!.visits.map((v) => v.id)).toEqual(["s", "e", "b"]);
  });

  it("keeps two places apart that only share a street, a trail's end and the hotel up it", () => {
    const stops = mapStops([
      at("e", 4, "Trail end", "Courmayeur", 45.78742, 6.97306, "trailend"),
      at("h", 4, "Check in", "Cresta et Duc", 45.78837, 6.97238, "stay"),
    ]);
    expect(stops).toHaveLength(2);
  });
});

describe("words that name no place", () => {
  it("are what a day does, with or without the small words between", () => {
    for (const t of ["Lunch", "dinner", "Drive", "drive to", "Pack up and check out", "Early breakfast", "Free day", "Bus back"]) expect([t, namesNoPlace(t, true)]).toEqual([t, true]);
  });

  it("aren't, once anything else is said", () => {
    for (const t of ["Bus to Chamonix", "Lunch Counter", "Driv", "Kyoto", "The", "昼食", ""]) expect([t, namesNoPlace(t, true)]).toEqual([t, false]);
  });

  it("are a kind of place too, only with nowhere to look near", () => {
    for (const t of ["Hotel", "supermarket", "Dinner restaurant"]) expect([t, namesNoPlace(t, true), namesNoPlace(t, false)]).toEqual([t, false, true]);
    expect(namesNoPlace("Hotel Saint Antoine", false)).toBe(false);
  });
});

describe("a place's kind", () => {
  it("is read off its name where the name says one, the word said first winning", () => {
    expect(guessPlaceKind("Bus back from Bivio Rifugio Bonatti")).toBe("transport");
    expect(guessPlaceKind("Télécabine de Bellevue")).toBe("lift");
    expect(guessPlaceKind("Planpraz cable car station")).toBe("lift");
    expect(guessPlaceKind("Ferry to Beppu")).toBe("ferry");
    expect(guessPlaceKind("Boat back to Queenstown")).toBe("ferry");
    expect(guessPlaceKind("Boat Shed Cafe")).toBe("food");
    expect(guessPlaceKind("Taxi to the trailhead")).toBe("car");
    expect(guessPlaceKind("Pick up the rental car")).toBe("car");
    expect(guessPlaceKind("Drive home")).toBe("car");
    expect(guessPlaceKind("Skyline Drive viewpoint")).toBeUndefined();
    // the word said first: a name leads with what it is
    expect(guessPlaceKind("Train or shuttle from Geneva")).toBe("train");
    expect(guessPlaceKind("Bus or train back from Les Houches")).toBe("transport");
    expect(guessPlaceKind("Hôtel de l'Arve")).toBe("stay");
    expect(guessPlaceKind("Gîte Le Pontet")).toBe("stay");
    // where you sleep is a hotel, a hut or a camp (Ryan, 2026-12-06: "how do we handle
    // campsite as an option?"), and a lodge called Base Camp is a hotel
    expect(guessPlaceKind("Rifugio Bonatti")).toBe("hut");
    expect(guessPlaceKind("Refuge de la Croix du Bonhomme")).toBe("hut");
    expect(guessPlaceKind("Camping Les Arolles")).toBe("camp");
    expect(guessPlaceKind("Campsite")).toBe("camp");
    expect(guessPlaceKind("Camp by the lake")).toBe("camp");
    expect(guessPlaceKind("Base Camp Lodge Les Arcs")).toBe("stay");
    expect(guessPlaceKind("Dinner at Le Serpolet")).toBe("food");
    expect(guessPlaceKind("Resupply in Courmayeur")).toBe("shop");
    // the bag that goes on ahead, before the word for how it goes
    expect(guessPlaceKind("Luggage transfer")).toBe("luggage");
    expect(guessPlaceKind("Bags to Champex")).toBe("luggage");
    // the flight in lands; any other flight takes off, and the shuttle to it is a shuttle
    expect(guessPlaceKind("Flight in")).toBe("arrival");
    expect(guessPlaceKind("Arrival")).toBe("arrival");
    expect(guessPlaceKind("Flight home")).toBe("departure");
    expect(guessPlaceKind("Departure")).toBe("departure");
    expect(guessPlaceKind("Shuttle to the flight")).toBe("transport");
    // a whole word, in any script: "bar" isn't in Barberine, nor "inn" in Innsbruck
    expect(guessPlaceKind("Barberine")).toBeUndefined();
    expect(guessPlaceKind("Innsbruck")).toBeUndefined();
    expect(guessPlaceKind("Col de Balme")).toBeUndefined();
  });

  it("is as picked over what the name says, and a plain place when neither says", () => {
    expect(placeKindOf({ label: "Hotel Bouton d'Or", kind: "food" })).toBe("food");
    expect(placeKindOf({ label: "Hotel Bouton d'Or" })).toBe("stay");
    expect(placeKindOf({ label: "Lac Blanc" })).toBe("place");
  });
});
