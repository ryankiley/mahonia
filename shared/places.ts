import { landingDay, landingIdOf, LANDING_LABEL } from "./flights";
import type { LatLon } from "./polyline";
import { DAY_FLIGHT, DAY_WALK, type DayEntry, type HikeEnd, type NightKind, type PlaceKind, type Waypoint, type WaypointKind } from "./types";

// the coordinate checks live apart, in ./coord, so the ops that every editor loads can
// use them without bringing the place search and its kind words into the first load
export { isLatLon, storedCoord } from "./coord";

// A PLACE on a trip day: a hotel, a bus stop, a restaurant, found by name while it's typed
// into a day's "Add something" (Ryan, 2026-12-06: "similar to how typing into a gear list
// tries to figure out your gear item with each character").
//
// Found with Photon (photon.komoot.io), komoot's search over OpenStreetMap, through our
// own server (server/api/places.get.ts). Not Google's: Google's terms forbid showing its
// place results on a map that isn't Google's, and the trip's map is OpenStreetMap's. A
// place it finds still LINKS to Google Maps, because a link out is only a URL, and Maps
// is where Ryan wants a hotel to open.

/** One answer to a place search: what to call it, which one it is, and where. */
export interface PlaceHit {
  name: string;
  /** what tells two of the same name apart: its kind and its town, region and country
   *  ("Hotel · Courmayeur, Aosta Valley, Italy"); "" when there's nothing to add */
  detail: string;
  lat: number;
  lon: number;
  /** what kind of place OpenStreetMap says it is, where that's one of ours */
  kind?: PlaceKind;
  /** what it is, in a word or two ("Hotel", "Bus stop"), where the map says; the first
   *  part of `detail` */
  category?: string;
  /** the ground it covers, west, south, east and north, where it's more than a point: a town,
   *  an island, a country */
  box?: [number, number, number, number];
  /** an airport's code, "HND", and the city it's in, where a flight's end asked */
  code?: string;
  city?: string;
}

/** A place picked from the search, or typed by name, as the day's place field hands it on:
 *  where it is only when it was picked, and what kind of place the map says it is. */
export interface PickedPlace {
  label: string;
  lat?: number;
  lon?: number;
  kind?: PlaceKind;
  category?: string;
  city?: string;
}

/** The fewest characters a place search is sent for. One more than the gear menu's:
 *  every search here is a call to somebody else's free service, and two letters of a
 *  place name match half a country. */
export const PLACE_QUERY_MIN = 3;
/** The most a place search reads of what's typed. */
export const PLACE_QUERY_MAX = 100;


/**
 * Where a search leans, rounded to 2 places (about a kilometre). Enough to put the inn
 * in this valley above the one in the next country, and coarse enough that the search
 * service learns roughly where a trip goes rather than where its owner is standing. The
 * rounding also lets the same words near the same day share one cached answer.
 */
export function biasPoint(p: LatLon): LatLon {
  return { lat: Math.round(p.lat * 100) / 100, lon: Math.round(p.lon * 100) / 100 };
}


/**
 * A located place's link out: Google Maps, searching the place's NAME at its coordinate,
 * which opens the place itself (its card, its hours, its reviews) where the coordinate
 * alone dropped a bare pin (Ryan, 2026-12-06: "I don't like that the google maps just
 * goes to lat/long vs real places"). The coordinate stays in the link as where the map
 * looks, so a name that's common elsewhere still finds this one: "Hotel Saint Antoine"
 * at Les Houches opens that hotel. The documented `api=1` form takes a name OR a
 * coordinate but not one near the other, so this is the path Maps itself writes when
 * you search while looking at a place; it needs no key and opens the app on a phone.
 */
export function mapsHref(p: LatLon & { label: string }): string {
  const name = encodeURIComponent(p.label.trim()).replace(/%20/g, "+");
  return `https://www.google.com/maps/search/${name}/@${p.lat.toFixed(5)},${p.lon.toFixed(5)},17z`;
}

/**
 * A pin's link out: a landmark by its name, as any place's is, and anything else as the spot
 * it stands at. A spring's name is the owner's ("Spring", "last water"), so searching for it
 * would open some other spring.
 */
export function pinHref(p: LatLon & Pick<Waypoint, "kind" | "label">): string {
  const label = p.label?.trim();
  if (label && p.kind === "landmark") return mapsHref({ label, lat: p.lat, lon: p.lon });
  return `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

// THE KIND A PLACE'S OWN WORDS SAY, for one typed by name or stored before kinds were:
// "Bus from Argentière" is a way of getting about and "Hôtel de l'Arve" a place to stay,
// as a gear row's name picks its icon (app/utils/gearIcons.ts). The word said FIRST wins,
// since a name leads with what it is: "Bus back from Bivio Rifugio Bonatti" is a bus, not
// a hut, "Train or shuttle from Geneva" a train and "Bus or train back" a bus. Where two
// kinds' words start at the same letter, the list's order settles it. A word is a whole
// word in any script (a letter on neither side), so "bar" isn't read in "Barberine".
const KIND_WORDS: readonly [PlaceKind, string][] = [
  ["luggage", "luggage|baggage|bags|suitcases?"],
  ["lift", "cable car|gondola|chair ?lift|ski lift|funicular|aerial tram(?:way)?|t[ée]l[ée]ph[ée]rique|t[ée]l[ée]cabine|t[ée]l[ée]si[èe]ge"],
  ["train", "train|trains|railway"],
  // a flight is the trip's way in and out: "Flight in" lands, any other flight leaves
  ["arrival", "arrivals?|landing|flight in"],
  ["departure", "departures?|take-?off|flights?|planes?"],
  // never a bare "car" or "drive", which a cable car, a dining car and Skyline Drive all say
  ["ferry", "ferry|ferries|water taxi|boat (?:to|from|back)"],
  ["car", "taxi|rental car|hire car|car (?:rental|hire)|(?:drive|driving) (?:to|from|back|home)"],
  ["transport", "bus|shuttle|pick-?up|transfer|tram|metro|station"],
  // a camp, but not the "Base Camp Lodge" that is a hotel's name
  ["camp", "campsite|camp ?ground|camping|(?<!base )camp|bivouac|bivvy|bivy"],
  ["hut", "hut|refuge|rifugio|cabane|bothy|h[üu]tte|berghaus"],
  ["stay", "hotel|h[ôo]tel|lodge|chalet|hostel|g[îi]te|auberge|albergo|inn|b&b|guesthouse"],
  ["food", "dinner|lunch|breakfast|restaurant|ristorante|caf[ée]|bar|pub|pizzeria|trattoria|bakery|boulangerie|brasserie"],
  ["shop", "shop|supermarket|grocery|groceries|store|market|resupply|pharmacy"],
];
/** a pattern for any of `words` as a whole word, in any script, any case */
export const wholeWords = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");
const KIND_RES = KIND_WORDS.map(([kind, words]) => [kind, wholeWords(words)] as const);

/** The meals a row's name can say it is, the food kind's words that also say when. */
export type Meal = "breakfast" | "brunch" | "lunch" | "dinner";
const MEAL_RES: readonly [Meal, RegExp][] = [
  ["breakfast", wholeWords("breakfast")],
  ["brunch", wholeWords("brunch")],
  ["lunch", wholeWords("lunch")],
  ["dinner", wholeWords("dinner|supper")],
];
/** Which meal a row's name says it is, or undefined when it says none. */
export const mealOf = (label: string): Meal | undefined => MEAL_RES.find(([, re]) => re.test(label))?.[0];

/** The kind a place's name suggests, or undefined when it says none. */
export function guessPlaceKind(label: string): PlaceKind | undefined {
  let kind: PlaceKind | undefined;
  let at = Infinity;
  for (const [k, re] of KIND_RES) {
    const i = label.search(re);
    if (i >= 0 && i < at) [kind, at] = [k, i];
  }
  return kind;
}

// WORDS THAT NAME NO PLACE. "Lunch" and "Drive" say what happens on a day, and the place search
// answered them with a restaurant or a street called that, anywhere in the world. A word for a
// kind of place ("Hotel", "Supermarket") does find one near the day, so it's only as empty
// where the day has nowhere to look near.
const wordSet = (words: string) => new Set(words.split(" "));
const DOINGS = wordSet(
  "breakfast brunch lunch dinner supper snack snacks picnic meal meals food eat eating drink drinks " +
    "drive driving walk walking hike hiking travel traveling travelling bus train taxi shuttle ferry flight fly flying transfer pickup dropoff " +
    "luggage baggage bags pack packing unpack rest resting relax nap sleep shower swim laundry shopping groceries resupply explore exploring sightseeing " +
    "check checkin checkout arrive arrival depart departure leave leaving return home free time day morning afternoon evening night",
);
const KINDS_NEARBY = wordSet(
  "hotel hostel inn lodge hut camp campsite campground restaurant cafe café coffee bar pub bakery supermarket grocery store shop market pharmacy station stop airport parking",
);
const JOINING = wordSet("a an the to at in on out up off of for and or with from by back go get early late quick first last our my");

const wordsOf = (text: string) => text.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether what's typed names no place to search for: only words for what a day does, and
 * the small ones between them ("Lunch", "Drive to", "Pack up and check out"), or, with
 * nowhere to look near, for a kind of place ("Hotel"). One word more and it may be a name:
 * "Lunch Counter", "Bus to Chamonix".
 */
export function namesNoPlace(text: string, near: boolean): boolean {
  const words = wordsOf(text);
  return (
    words.some((w) => DOINGS.has(w) || KINDS_NEARBY.has(w)) &&
    words.every((w) => DOINGS.has(w) || JOINING.has(w) || (!near && KINDS_NEARBY.has(w)))
  );
}

// …and the map's words for what a place is, which its row may say under it (placeWhat)
const KINDS = wordSet(
  "accommodation airfield alpine aerodrome arch archaeological area art artwork attraction bay beach bench bicycle block boat bridge building cable camera cape car caravan castle cave " +
    "chalet chemist church city cliff climbing clothes convenience court department drinking entrance fast ferry field forest fountain fuel gallery garden gate gift glacier gondola guest halt hamlet historic hospital " +
    "house houses ice information interest island lake library lighthouse locality lodging marketplace memorial monument motel mountain museum national nature neighbourhood outdoor park " +
    "pass peak peninsula picnic pitch place platform playground position post office quarter railway region rental reserve reservation booking ridge river rock ruins saddle shelter shrine shower shrub sight site spring sports square stadium " +
    "stand stream suburb swimming table tap taxi temple terminal theatre toilets tourist tower town trailhead tram transport tree valley viewpoint village volcano water waterfall well wilderness wood worship zoo",
);
/** Whether a name says only what kind of thing it is, "Hotel", "Dinner", "Mountain pass", and
 *  nothing that's this one's own: "Meet Sam", "Dinner with Sam". */
export function isPlainKind(name: string): boolean {
  const words = wordsOf(name);
  return words.length > 0 && words.every((w) => DOINGS.has(w) || KINDS_NEARBY.has(w) || KINDS.has(w) || JOINING.has(w) || /^\d+$/.test(w));
}
// A ride is known by what it is, and its place is only where you board: "Piazzale Monte Bianco"
// over a bus read as where it goes. Not where rides are had from, which is a place.
const RIDES = wholeWords("bus|train|taxi|shuttle|ferry|drive|driving|transfer|pick-?up|tram|metro|car");
const RIDE_PLACES = wholeWords("stops?|station|halt|platform|position|stand|terminal|rental|parking|cable|luggage|baggage|bags");
/** Whether a name is a ride's, and says no more: "Bus", "Taxi back" */
export const isPlainRide = (name: string): boolean => isPlainKind(name) && RIDES.test(name) && !RIDE_PLACES.test(name);

/** What kind a place is: as picked, else as its name says, else just a place. */
export function placeKindOf(e: Pick<DayEntry, "label" | "kind">): PlaceKind {
  if (e.kind === DAY_FLIGHT) return "departure";
  return (e.kind !== DAY_WALK && e.kind) || guessPlaceKind(e.label) || "place";
}

// What the place search calls a sight, and water, in its words (PlaceHit.category: the
// server's Photon reader writes OpenStreetMap's tag value, server/utils/placeSearch.ts).
const SIGHTS = new Set([
  "Viewpoint", "Peak", "Volcano", "Saddle", "Mountain pass", "Ridge", "Cliff", "Arch",
  "Waterfall", "Water", "Lake", "Glacier", "Cave entrance", "Hot spring", "Beach", "Cape",
  "Attraction", "Artwork", "Monument", "Memorial", "Castle", "Ruins", "Archaeological site", "Lighthouse",
]);
const WATER = new Set(["Drinking water", "Spring", "Water point", "Water tap", "Water well"]);

/**
 * The pin a place picked from the search makes on the route, where the hike passes it: a
 * sight a landmark, drinking water or a spring water. Anything else, a town, a trailhead, a
 * bed, a meal, is somewhere you are on the day, and none.
 */
export function routePinKind(category: string | undefined): Extract<WaypointKind, "landmark" | "water"> | undefined {
  if (!category) return undefined;
  return SIGHTS.has(category) ? "landmark" : WATER.has(category) ? "water" : undefined;
}

/** What the walk's two ends are: what their rows ask for until each has a place, which is
 *  then the row's name, and what the map calls them (MapPlace.what) */
export const TRAILHEAD = "Trailhead";
export const TRAIL_END = "Trail end";
/** The id the walk's trail end goes by where it stands as a row of its own: its pin on the
 *  map, its note's field, its time. Stored on the walk's row, it has none of its own. */
export const trailEndIdOf = landingIdOf;

/**
 * A row's place, by the map's name and where it is: a place row's `place`. A row from before rows had a `place`, picked from the search, held the place's name as
 * its label and its position beside it: that is where it is.
 */
export function placeOf(e: DayEntry): HikeEnd | undefined {
  const located = e.lat != null && e.lon != null;
  const label = e.place ?? (located ? e.label : undefined);
  return label ? { label, ...(located ? { lat: e.lat, lon: e.lon } : {}) } : undefined;
}

/**
 * Whether a row is called by its place, over what it is, as a gear row's product is over its type
 * (Ryan, 2026-12-23). THE MORE SPECIFIC NAME LEADS: a hotel's or a restaurant's does over "Hotel"
 * and "Dinner", and somebody's own words, "Meet Sam", do over the café they meet at. A ride's does
 * too, however plain.
 */
export function placeLeads(e: DayEntry): boolean {
  const place = placeOf(e)?.label;
  return !!place && (place === e.label || (isPlainKind(e.label) && !isPlainRide(e.label)));
}
/** What a place's row is called, by that. The other of the two goes under it, where it's said at
 *  all: what it is (rowWhat), or where (placeOf). */
export const rowName = (e: DayEntry): string => (placeLeads(e) && placeOf(e)?.label) || e.label;
/** What a row called by its place is, said under that: "" where nothing says */
export const rowWhat = (e: DayEntry): string => (rowName(e) === e.label ? "" : e.label);

/** A place with a position, as the route map draws it: which day it's on, by number,
 *  and what kind it is, for its glyph. */
export interface MapPlace extends LatLon {
  id: string;
  /** the place, by the map's name for it */
  label: string;
  /** what it is on the day, under the place: "Breakfast", "Trailhead" */
  what: string;
  day: number;
  /** a place's kind, or which end of the day's walk it is */
  kind: PlaceKind | "trailhead" | "trailend";
  /** what a trail end's row says it is as well, for its glyph: the night spent there, or the
   *  walk's finish (useTrailPlanRoute's foldDays). Absent on a trail end that is only that. */
  end?: NightKind | "finish";
}

/**
 * Places this close are one spot on the map: a hotel and its own restaurant, the stop
 * outside a refuge. On the TMB the hotel and its restaurant (BC7) stand 25 m apart and the
 * refuge's shuttle stop 20 m from the hamlet, while the nearest two that are different
 * places, a trail's end and the hotel up its street in Courmayeur, stand 120 m apart.
 */
export const SAME_SPOT_M = 40;

/** One pin on the map for every place standing at one spot, and every visit to it. */
export interface MapStop extends LatLon {
  /** the first visit's id, a stable key */
  id: string;
  /** the leading visit's place name, and its kind for the glyph (see STOP_RANK) */
  label: string;
  kind: MapPlace["kind"];
  end?: MapPlace["end"];
  /** every place here, in day order */
  visits: MapPlace[];
}

/**
 * Which visit names a stop and draws its glyph: where you sleep, then where a walk starts
 * or ends, then how you arrive and travel, then what you do there. A hotel you check in
 * to, breakfast at and send your bag from is a bed on the map, not a fork or a suitcase.
 * A tie goes to the earlier visit.
 */
const STOP_RANK: Record<MapPlace["kind"], number> = {
  stay: 0,
  hut: 0,
  camp: 0,
  trailhead: 1,
  trailend: 1,
  departure: 2,
  arrival: 2,
  train: 3,
  lift: 3,
  car: 3,
  ferry: 3,
  transport: 3,
  place: 4,
  shop: 5,
  food: 5,
  luggage: 6,
};

/** metres between two points this close, flat-earth: plenty at the scale of a street */
function metresApart(a: LatLon, b: LatLon): number {
  const y = (b.lat - a.lat) * 111_320;
  const x = (b.lon - a.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(x, y);
}

/**
 * The map's place pins: every located place gathered into the spot it stands at (Ryan,
 * 2026-12-07: "hotel is only one map pin not 7"). A hotel used on five days was five
 * drops on one coordinate, and the topmost hid the rest. Each place joins the first stop
 * within SAME_SPOT_M of that stop's first place, so a run of places a few metres apart
 * can't chain into one pin across a town.
 */
export function mapStops(places: readonly MapPlace[]): MapStop[] {
  const stops: MapStop[] = [];
  for (const p of places) {
    const near = stops.find((s) => metresApart(s.visits[0]!, p) <= SAME_SPOT_M);
    if (near) near.visits.push(p);
    else stops.push({ id: p.id, label: p.label, kind: p.kind, lat: p.lat, lon: p.lon, visits: [p] });
  }
  for (const s of stops) {
    const lead = s.visits.reduce((a, b) => (STOP_RANK[b.kind] < STOP_RANK[a.kind] ? b : a));
    Object.assign(s, { label: lead.label, kind: lead.kind, end: lead.end, lat: lead.lat, lon: lead.lon });
  }
  return stops;
}

/** Every day's places that know where they are, in day order: the map's stars, and the
 *  ends of each day's walk where they were picked. A place typed by name alone has nowhere
 *  to stand on it. */
export function locatedPlaces(days: readonly ({ entries?: DayEntry[] } | null | undefined)[]): MapPlace[] {
  return days.flatMap((d, i) =>
    (d?.entries ?? []).flatMap((e): MapPlace[] => {
      const at = (p: HikeEnd | undefined, id: string, what: string, kind: MapPlace["kind"]): MapPlace[] =>
        p?.lat != null && p.lon != null ? [{ id, label: p.label, what, lat: p.lat, lon: p.lon, day: i + 1, kind }] : [];
      if (e.kind === DAY_FLIGHT)
        return [
          ...at(e.from, `${e.id}.from`, "Departure", "departure"),
          ...at(e.to, landingIdOf(e.id), LANDING_LABEL, "arrival").map((p) => ({ ...p, day: landingDay(e, i, days.length) + 1 })),
        ];
      return e.kind === DAY_WALK
        ? [...at(e.from, `${e.id}.from`, TRAILHEAD, "trailhead"), ...at(e.to, trailEndIdOf(e.id), TRAIL_END, "trailend")]
        : at(placeOf(e), e.id, e.label, placeKindOf(e));
    }),
  );
}

/** whether a row is a flight, by its kind or its words: "Flight home", "Landing" */
export function isFlight(e: Pick<DayEntry, "label" | "kind">): boolean {
  if (e.kind === DAY_WALK) return false;
  const kind = placeKindOf(e);
  return kind === "departure" || kind === "arrival";
}
