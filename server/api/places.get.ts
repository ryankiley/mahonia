import { createError, defineEventHandler, getQuery, setHeader } from "h3";
import { biasPoint, isLatLon, PLACE_QUERY_MAX, PLACE_QUERY_MIN } from "../../shared/places";
import { queryString, setNoIndex } from "../utils/http";
import { withAirports } from "../utils/airports";
import { PLACE_LIMIT, searchPlaces } from "../utils/placeSearch";
import { rateLimit } from "../utils/rateLimit";

// `?q=` (and `lat`, `lon` to lean toward): up to six places for a trip day's "Add something"
// menu, or with `wide=1` for the map's "Where are you going?", from Photon (server/utils/placeSearch.ts), and
// with `air=1` for a flight's end, airports found by code too. Public and read-only, like the
// catalog's search: a list doesn't need an account or a server row to get a place.
//
// A DAY AT THE EDGE. A place's name and position don't change from one keystroke to the
// next, and every miss here is a call to a free service we're asked to be fair to, so
// the same words near the same kilometre answer from the edge for a day. A failure is
// never cached: it answers 502, and the menu keeps what it last showed.
export default defineEventHandler(async (event) => {
  // before anything that sets a cache header, so a 429 is never cached at the edge
  await rateLimit(event, "place-search");
  setNoIndex(event);

  const q = queryString(event, "q", PLACE_QUERY_MAX).trim();
  if (q.length < PLACE_QUERY_MIN) return { places: [] };
  const query = getQuery(event);
  // a blank or repeated value is no bias, not a bias toward 0° 0°
  const num = (v: unknown) => (typeof v === "string" && v.trim() ? Number(v) : NaN);
  const lat = num(query.lat);
  const lon = num(query.lon);
  const near = isLatLon(lat, lon) ? biasPoint({ lat, lon }) : null;

  let places;
  try {
    places = await searchPlaces(q, near, query.wide === "1");
    if (query.air === "1") places = withAirports(q, places, PLACE_LIMIT);
  } catch {
    throw createError({ statusCode: 502, statusMessage: "Place search is unavailable" });
  }
  setHeader(event, "Cache-Control", "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800");
  return { places };
});
