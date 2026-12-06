// A list's route from a link to its map file: the connector's gpx_url, on create_list and
// edit_list. The Trip tab gets a route only from a file somebody picks in the browser
// (useGpxImport), and an assistant has no file to pick; what it has is a link, to a GPX a
// trail's page offers for download or one OpenStreetMap's hiking map exports. So the server
// fetches it, through the same guard as every outbound fetch (ssrf.ts), and reads it with
// the browser's own reader (readRouteFile, shared/gpx.ts) given an XML parser of the
// server's (xmlTree.ts). What it sets is what the import sets, field for field.

import { MAX_GPX_BYTES, readRouteFile } from "../../shared/gpx";
import { routeGeometryFromPoints } from "../../shared/polyline";
import { profileToString } from "../../shared/profile";
import type { ListMeta } from "../../shared/types";
import { readResponseCapped } from "./http";
import { safeGet, validateExternalUrl } from "./ssrf";
import { readXmlTree } from "./xmlTree";

/** The list's fields a map file gives: the ones the Trip tab's import sets. */
export type RouteMeta = Required<Pick<ListMeta, "trailDistanceM" | "trailProfile" | "routeGeometry" | "trailAscentM" | "trailDescentM">>;

// Longer than the favicon's 5 s: a long trail's file runs to megabytes, and the call
// that waits on it is a person's, once, not a sweep's.
const FETCH = { maxRedirects: 5, timeoutMs: 15_000, headers: { "user-agent": "Mahonia route-file/1.0 (+https://mahonia.app)" } };

/**
 * The route in the map file a link points at, as the list's fields, or the sentence that
 * says why there isn't one: the link isn't a public one, the file didn't come, it's over
 * the import's 10 MB, or no track could be read out of it. The file's own pins are left,
 * as the import leaves them until somebody says yes; its ends come with the route, from
 * the line (seedRouteEnds).
 */
export async function routeFromLink(raw: unknown): Promise<RouteMeta | string> {
  if (typeof raw !== "string" || !raw.trim()) return "gpx_url must be an http(s) link to a map file.";
  const url = validateExternalUrl(raw.trim());
  if (!url) return `"${raw}" isn't a public http(s) link; gpx_url takes a link anyone could open.`;
  const res = await safeGet(url, FETCH).catch(() => null);
  const body = res && (await readResponseCapped(res, MAX_GPX_BYTES, "reject").catch(() => null));
  if (!body) return `Couldn't fetch ${url.href}: it didn't answer in time, answered with an error, or sent the request somewhere private.`;
  if (!body.ok) return `${url.href} is over ${MAX_GPX_BYTES / 1_000_000} MB, more than the map file import takes.`;
  const read = body.body && (await readRouteFile(new Blob([new Uint8Array(body.body)]), readXmlTree).catch(() => null));
  const line = read && read !== "too-big" ? routeGeometryFromPoints(read.points) : undefined;
  if (!read || read === "too-big" || !line) {
    return `No route could be read from ${url.href}. gpx_url takes a GPX, KML, KMZ, TCX, FIT or GeoJSON file with a track in it, the file itself rather than a page about it.`;
  }
  return {
    trailDistanceM: read.stats.distanceM,
    trailProfile: profileToString(read.stats.profile) ?? "",
    routeGeometry: line,
    trailAscentM: read.stats.ascentM,
    trailDescentM: read.stats.descentM,
  };
}
