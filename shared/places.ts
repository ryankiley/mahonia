import type { LatLon } from "./polyline";
import { DAY_WALK, type DayEntry, type PlaceKind } from "./types";

// the coordinate checks live apart, in ./coord, so the ops that every editor loads can
// use them without bringing the place search and its kind words into the first load
export { isLatLon, storedCoord } from "./coord";

// A PLACE on a trip day: a hotel, a bus stop, a restaurant, found by name while it's typed
// into a day's "Add a place" (Ryan, 2026-12-06: "similar to how typing into a gear list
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
  ["transport", "bus|shuttle|taxi|pick-?up|transfer|ferry|tram|metro|station"],
  ["stay", "hotel|h[ôo]tel|hut|refuge|rifugio|cabane|lodge|chalet|hostel|g[îi]te|auberge|albergo|inn|b&b|guesthouse|campsite|camping"],
  ["food", "dinner|lunch|breakfast|restaurant|ristorante|caf[ée]|bar|pub|pizzeria|trattoria|bakery|boulangerie|brasserie"],
  ["shop", "shop|supermarket|grocery|groceries|store|market|resupply|pharmacy"],
];
const KIND_RES = KIND_WORDS.map(([kind, words]) => [kind, new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu")] as const);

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

/** What kind a place is: as picked, else as its name says, else just a place. */
export function placeKindOf(e: Pick<DayEntry, "label" | "kind">): PlaceKind {
  return (e.kind !== DAY_WALK && e.kind) || guessPlaceKind(e.label) || "place";
}

/** The common names of the walk's two rows, its two ends: what each IS on the day, as
 *  "Breakfast" is, with the place it's at after it (DayEntry.place) */
export const TRAILHEAD = "Trailhead";
export const TRAIL_END = "Trail end";

/**
 * A row's place, by the map's name and where it is: a place row's `place`, the walk's
 * trailhead. What the row is called, its common name, comes first and this after it
 * (Ryan, 2026-12-06: "common name of row, then a maps named location too").
 */
export function placeOf(e: DayEntry): { label: string; lat?: number; lon?: number } | undefined {
  if (e.kind === DAY_WALK) return e.from;
  return e.place ? { label: e.place, ...(e.lat != null && e.lon != null ? { lat: e.lat, lon: e.lon } : {}) } : undefined;
}

/** A place with a position, as the route map draws it: which day it's on, by number,
 *  and what kind it is, for its glyph. */
export interface MapPlace extends LatLon {
  id: string;
  /** the place, by the map's name for it */
  label: string;
  /** what it is on the day, its row's common name: "Breakfast", "Trailhead" */
  what: string;
  day: number;
  /** a place's kind, or which end of the day's walk it is */
  kind: PlaceKind | "trailhead" | "trailend";
}

/** Every day's places that know where they are, in day order: the map's stars, and the
 *  ends of each day's walk where they were picked. A place typed by name alone has nowhere
 *  to stand on it. */
export function locatedPlaces(days: readonly ({ entries?: DayEntry[] } | null | undefined)[]): MapPlace[] {
  return days.flatMap((d, i) =>
    (d?.entries ?? []).flatMap((e): MapPlace[] => {
      if (e.kind === DAY_WALK) {
        const ends: MapPlace[] = [];
        if (e.from?.lat != null && e.from.lon != null)
          ends.push({ id: `${e.id}.from`, label: e.from.label, what: TRAILHEAD, lat: e.from.lat, lon: e.from.lon, day: i + 1, kind: "trailhead" });
        if (e.to?.lat != null && e.to.lon != null)
          ends.push({ id: `${e.id}.to`, label: e.to.label, what: TRAIL_END, lat: e.to.lat, lon: e.to.lon, day: i + 1, kind: "trailend" });
        return ends;
      }
      return e.lat != null && e.lon != null
        ? [{ id: e.id, label: e.place ?? e.label, what: e.label, lat: e.lat, lon: e.lon, day: i + 1, kind: placeKindOf(e) }]
        : [];
    }),
  );
}
