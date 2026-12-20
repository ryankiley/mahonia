import { PLACE_QUERY_MAX, PLACE_QUERY_MIN } from "~~/shared/places";
import { parseTrailLink } from "~~/shared/trailLink";
import { boxOf, type LngLatBox } from "./mapGeo";

// WHERE THE TRIP MAP OPENS, on a list that has little or nothing to show on it yet.
//
// A list with no route opened its map on the whole world (a first-time walkthrough, 2026-12-20:
// "Draw the route on the map" opened on the globe, and the pen panned it at county zoom). The map
// has more to go on than that: a day's places that know where they are, and failing those the
// trail's own name, which the place search can find. Here as plain functions, apart from the map,
// and light: the panel that names the trail (TrailPlanPanel) loads this without MapLibre.

type At = { lat: number; lon: number };

/** Where the map's own paths show, most of them (shared/trails/tiles: z13 holds a good part of
 *  z14's footpaths, and the topo layer draws them from 10): close enough to see a trail to draw. */
export const TRAILS_ZOOM = 13;

/**
 * What the map frames, first that it has:
 *   - the route (or the day picked under it), as RouteMap's trackView and dayView box it, no
 *     closer than `routeZoom`;
 *   - with no route, the places that know where they are, no closer than `nearZoom`, which is
 *     where a lone hotel is framed;
 *   - with none of those, the trail the place search `found` by its name, at TRAILS_ZOOM;
 *   - and with nothing at all, null: the whole world.
 */
export type MapView = { fit: LngLatBox; maxZoom: number } | { at: At; zoom: number } | null;
export function mapView(o: { route: LngLatBox | null; routeZoom: number; places: readonly At[]; nearZoom: number; found: At | null }): MapView {
  if (o.route) return { fit: o.route, maxZoom: o.routeZoom };
  const placed = boxOf(o.places);
  if (placed) return { fit: placed, maxZoom: o.nearZoom };
  if (o.found) return { at: o.found, zoom: TRAILS_ZOOM };
  return null;
}

/**
 * The name a map with nothing on it looks for (mapView's `found`): the trail's, as the list
 * shows it (its label, or the name read off its link), else the list's own title. Null when
 * neither names a place: a link whose path says nothing is named by its bare host
 * ("caltopo.com"), which is no place, and nor is a list never named. Long enough for the place
 * search to answer (PLACE_QUERY_MIN), and no longer than it reads.
 *
 * Only the name. The link itself is never fetched (shared/trailLink says why it can't be).
 */
export function trailSearchName(meta: { trailUrl?: string; trailLabel?: string; title?: string }): string | null {
  const link = parseTrailLink(meta.trailUrl, meta.trailLabel);
  // a name cut short wears an ellipsis, which is no part of it
  const trail = link && link.name !== link.host ? link.name.replace(/…$/, "").trim() : "";
  const title = meta.title?.trim() ?? "";
  const name = (trail || (title === "Untitled list" ? "" : title)).slice(0, PLACE_QUERY_MAX).trim();
  return name.length >= PLACE_QUERY_MIN ? name : null;
}
