// Place search for a trip day's "Add something", asked of Photon (photon.komoot.io): see
// shared/places.ts for why it's this service and not Google's.
//
// Photon's public server is free, keyless and fair-use ("please be fair - extensive usage
// will be throttled"), so this is built to ask it as little as it can: the client waits
// for three characters and a pause in the typing, the route is rate-limited per address,
// and an answer is cached at the edge for a day, keyed on the words and a bias point
// rounded to a kilometre. Asked from OUR server, never the browser, so the site's
// `connect-src 'self'` holds and Photon never sees who is typing.

import { storedCoord, type PlaceHit } from "../../shared/places";
import type { PlaceKind } from "../../shared/types";
import type { LatLon } from "../../shared/polyline";
import { readServiceJson } from "./http";

const PHOTON = "https://photon.komoot.io/api/";
const USER_AGENT = "Mahonia place-search/1.0 (+https://mahonia.app)";
const TIMEOUT_MS = 4_000;
/** answers asked for: a menu's worth, with room for the ones dropped as duplicates */
const ASK = 8;
/** and for the map's own search, whose roads are dropped and whose park may be far down */
const ASK_WIDE = 20;
/** answers shown */
export const PLACE_LIMIT = 6;
// Six features of GeoJSON run to a few KB; a server answering with more than this is
// answering something else.
const MAX_BYTES = 256 * 1024;

/** Photon's search URL for `q`, leaning toward `near` when there is one. `wide`: where a trip
 *  goes, not a place on one of its days (seekable). */
export function photonUrl(q: string, near?: LatLon | null, wide = false): string {
  const u = new URL(PHOTON);
  u.searchParams.set("q", q);
  u.searchParams.set("limit", String(wide ? ASK_WIDE : ASK));
  // In English, as the site is: unasked, Photon answers in each place's own language, and
  // "Makinoto Pass" was a menu of kanji. A place with no English name keeps its own.
  u.searchParams.set("lang", "en");
  if (near) {
    u.searchParams.set("lat", String(near.lat));
    u.searchParams.set("lon", String(near.lon));
    // Leaning HARD. At Photon's own 0.4, a place's prominence still outweighs its
    // distance, and "bouton" near Courmayeur answered a village in Iowa first; at 0.1
    // "hotel" answers Courmayeur's hotels and "refuge" the huts around Chamonix, which
    // is what a day's place is (tried 2026-12-06 against 0.4, and 0.1 to 0.2 at zoom 10
    // to 16; a tighter zoom only let prominent places elsewhere back in).
    u.searchParams.set("location_bias_scale", "0.1");
  }
  return u.toString();
}

// OpenStreetMap's tag keys whose value names what a place IS ("hotel", "bus_stop",
// "alpine_hut", "lighthouse", "waterfall"), so it can go in the line under the name, and
// say a sight or water the hike passes (shared/places routePinKind). A building's or a road's value
// says nothing a person would read ("yes", "residential").
const KIND_KEYS = new Set([
  "aerialway",
  "aeroway",
  "amenity",
  "historic",
  "leisure",
  "man_made",
  "mountain_pass",
  "natural",
  "place",
  "public_transport",
  "railway",
  "shop",
  "tourism",
  "waterway",
]);

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function kindOf(key: string, value: string): string {
  // a pass is tagged by its key alone (mountain_pass=yes)
  if (key === "mountain_pass") return "Mountain pass";
  if (!KIND_KEYS.has(key) || !value || value === "yes") return "";
  const words = value.replace(/_/g, " ");
  return words[0]!.toUpperCase() + words.slice(1);
}

// Which of a day's kinds of place (shared/types PLACE_KINDS) an OpenStreetMap tag is, for
// the ones that clearly are one; anything else is left for the name to say (placeKindOf).
const STAY = new Set(["hotel", "hostel", "guest_house", "chalet", "motel", "apartment"]);
const HUT = new Set(["alpine_hut", "wilderness_hut"]);
const CAMP = new Set(["camp_site", "caravan_site"]);
const FOOD = new Set(["restaurant", "cafe", "bar", "pub", "fast_food", "biergarten", "food_court", "ice_cream"]);
const TRANSPORT = new Set(["bus_station", "bus_stop", "station", "halt", "tram_stop", "stop_position", "platform"]);
export function placeKindOfTag(key: string, value: string): PlaceKind | undefined {
  if (key === "tourism" && STAY.has(value)) return "stay";
  if (key === "tourism" && HUT.has(value)) return "hut";
  if (key === "tourism" && CAMP.has(value)) return "camp";
  if (key === "amenity" && FOOD.has(value)) return "food";
  if (key === "aerialway") return "lift";
  if (key === "railway" && (value === "station" || value === "halt")) return "train";
  if (key === "amenity" && value === "ferry_terminal") return "ferry";
  if (key === "amenity" && (value === "taxi" || value === "car_rental")) return "car";
  if (key === "public_transport") return "transport";
  if ((key === "amenity" || key === "highway" || key === "railway") && TRANSPORT.has(value)) return "transport";
  if (key === "shop") return "shop";
  return undefined;
}

/** Photon's `extent`, which runs west, north, east, south, as a hit's `box`. */
function boxOfExtent(extent: unknown): Pick<PlaceHit, "box"> {
  if (!Array.isArray(extent) || extent.length !== 4 || !extent.every((n) => Number.isFinite(n))) return {};
  const [w, n, e, s] = (extent as number[]).map(storedCoord) as [number, number, number, number];
  return w < e && s < n ? { box: [w, s, e, n] } : {};
}

// WHERE A TRIP GOES, which the map's "Where are you going?" asks. Not a street: "kyushu" answered
// its expressway twice, and "timberline trail" six cul-de-sacs. A way walked on stays, since
// that's how a trail is mapped.
const WALKED = new Set(["path", "footway", "track", "bridleway", "steps"]);
type Tags = { osm_key?: unknown; osm_value?: unknown; name?: unknown };
const isRoad = (p: Tags) => p.osm_key === "highway" && !WALKED.has(text(p.osm_value));
// And the park before a small place of the same name: "zion" answered a town in Illinois and
// five hamlets. A city, a region or a country keeps its place ahead of a park named for it.
const LARGE = new Set(["city", "island", "archipelago", "region", "county", "state", "province", "country", "continent"]);
function parkFirst<F extends { properties?: Tags } | null>(features: F[], q: string): F[] {
  const first = features[0]?.properties;
  if (!first || (first.osm_key === "place" && LARGE.has(text(first.osm_value)))) return features;
  const park = features.find((f) => {
    const name = text(f?.properties?.name).toLowerCase();
    return name.startsWith(q.trim().toLowerCase()) && name.includes("national park");
  });
  return park ? [park, ...features.filter((f) => f !== park)] : features;
}

/**
 * Photon's GeoJSON → the menu's rows. A feature with no name or no usable point is
 * dropped, and so is one that reads exactly like an earlier one (the same hotel mapped
 * as a node and as its building). `goingTo`: the words asked, of the map's own search.
 */
export function readPhoton(body: unknown, goingTo?: string): PlaceHit[] {
  let features = (body as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  if (goingTo != null) features = parkFirst(features.filter((f) => !isRoad(f?.properties ?? {})), goingTo);
  const out: PlaceHit[] = [];
  const seen = new Set<string>();
  for (const f of features as unknown[]) {
    if (out.length >= PLACE_LIMIT) break;
    const p = (f as { properties?: Record<string, unknown> } | null)?.properties ?? {};
    const at = (f as { geometry?: { coordinates?: unknown } } | null)?.geometry?.coordinates;
    if (!Array.isArray(at)) continue;
    const [lon, lat] = at;
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const street = [text(p.street), text(p.housenumber)].filter(Boolean).join(" ");
    const name = text(p.name) || street;
    if (!name) continue;
    // where it is, broadest last, without repeating the name ("Courmayeur" the town
    // doesn't sit over "Courmayeur") or itself ("Chamonix, Chamonix")
    const where: string[] = [];
    for (const part of [text(p.city) || text(p.district) || text(p.locality), text(p.state), text(p.country)])
      if (part && part !== name && !where.includes(part)) where.push(part);
    const kind = kindOf(text(p.osm_key), text(p.osm_value));
    const detail = [kind, where.join(", ")].filter(Boolean).join(" · ");
    const key = `${name}|${detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const placeKind = placeKindOfTag(text(p.osm_key), text(p.osm_value));
    out.push({
      name,
      detail,
      lat: storedCoord(lat),
      lon: storedCoord(lon),
      ...(placeKind ? { kind: placeKind } : {}),
      ...(kind ? { category: kind } : {}),
      ...boxOfExtent(p.extent),
    });
  }
  return out;
}

/** Ask Photon. Throws when it can't be reached or answers with something unreadable,
 *  so the route can say so rather than cache an empty menu. */
export async function searchPlaces(q: string, near?: LatLon | null, wide = false): Promise<PlaceHit[]> {
  const res = await fetch(photonUrl(q, near, wide), {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return readPhoton((await readServiceJson(res, "photon", MAX_BYTES)).json, wide ? q : undefined);
}
