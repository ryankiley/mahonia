import { PLACE_QUERY_MIN, type PlaceHit } from "~~/shared/places";
import { haversineM } from "~~/shared/routeCodec";
import { parseTrailLink } from "~~/shared/trailLink";
import { listName } from "./listSummary";

// WHERE THE TRIP MAP OPENS on a list with no route and no place that knows where it is: at the
// trail, found by its name. Plain functions apart from the map, and light: the panel that names
// the trail (TrailPlanPanel) loads this without MapLibre.

type At = { lat: number; lon: number };

/** Where a found trail, or a pen pressed from far out, takes the map: close enough to see the
 *  paths the topo draws, and to draw along them. */
export const TRAILS_ZOOM = 13;
/** a flight's length, the map's own and the pen's zoom in alike, as the old raster map's was */
export const FLY_MS = 600;

/**
 * The name a map with nothing on it looks for: the trail's, as the list shows it (its label, or the
 * name read off its link), else the list's own. Null when neither names a place: a link whose path
 * says nothing is named by its bare host ("caltopo.com"), and a list never named names nothing.
 * Only the name: the link itself is never fetched (shared/trailLink says why it can't be).
 */
export function trailSearchName(meta: { trailUrl?: string; trailLabel?: string; title?: string }): string | null {
  const link = parseTrailLink(meta.trailUrl, meta.trailLabel);
  // a name cut short wears an ellipsis, which is no part of it
  const trail = link && link.name !== link.host ? link.name.replace(/…$/, "").trim() : "";
  const name = trail || listName(meta.title);
  return name.length >= PLACE_QUERY_MIN ? name : null;
}

/** a name as two are compared: its case and accents, and its hyphens, punctuation and spaces, folded */
const folded = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** how far apart the places of one name may be and still be the one trail */
const ONE_PLACE_M = 50_000;

/**
 * Where the place search found the trail called `name`, or null where its answer could be the
 * wrong place. Only places of exactly that name count, and only when they all stand near the
 * first: "Timberline Trail" answers streets in five states, and the first is no likelier the
 * trail than the rest.
 */
export function trailHit(name: string, hits: readonly PlaceHit[]): At | null {
  const want = folded(name);
  const same = hits.filter((h) => folded(h.name) === want);
  const first = same[0];
  if (!first || same.some((h) => haversineM(first, h) > ONE_PLACE_M)) return null;
  return { lat: first.lat, lon: first.lon };
}
