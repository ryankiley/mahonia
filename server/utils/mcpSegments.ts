// A list's route as the connector's segments: what get_list says of each, and the `segments`
// edit_list takes. A segment is one of the lines of a route in pieces (shared/routeSegments),
// two areas with no walk between them; a route of one line is one segment.

import { mainLine, type TrailLine } from "../../shared/hikes";
import { isRouteEnd, type Op } from "../../shared/ops";
import { MAX_ROUTE_PIECES } from "../../shared/polyline";
import { isRecord } from "../../shared/record";
import { pinsOnKept, routeFromSegments, routeSegments, type RouteSegment } from "../../shared/routeSegments";
import { MAX_TRAIL_URL_LEN } from "../../shared/trailLink";
import type { DayRange } from "../../shared/tripPlan";
import type { ListState } from "../../shared/types";
import { orRefuse, refuse } from "./mcpRefusal";
import { routeFromLink, type RouteMeta } from "./routeLink";

/** The most map files one call fetches: each can be megabytes, and the call waits on them all. */
const MAX_FILES = 10;

export const SEGMENTS_ARG = {
  type: "array",
  minItems: 1,
  maxItems: MAX_ROUTE_PIECES,
  description:
    "Instead of gpx_url: the whole route as separate lines in walking order, never joined to each other, such as one a day. Each entry is keep or gpx_url. A segment the route has now and no entry keeps is taken off, its pins with it.",
  items: {
    type: "object",
    properties: {
      keep: { type: "integer", minimum: 1, maximum: MAX_ROUTE_PIECES, description: "A segment the route has now, by its number in get_list." },
      gpx_url: { type: "string", maxLength: MAX_TRAIL_URL_LEN, description: `A map file, as in list.gpx_url; at most ${MAX_FILES} in a call.` },
    },
  },
} as const;

/** Each segment of a list's own trail: its number, its own length and climb, and the days that
 *  walk on it, by number, `days` being each one's stretch. No answer carries the line. */
export function describeSegments(line: TrailLine | undefined, days: readonly DayRange[]): Record<string, unknown>[] {
  return routeSegments(line).map((s, k) => {
    const walked = days.flatMap((r, i) => (Math.min(r.toM, s.toM) - Math.max(r.fromM, s.fromM) > 1 ? [i + 1] : []));
    return {
      segment: k + 1,
      distance_m: Math.round(s.toM - s.fromM),
      ascent_m: s.ascentM == null ? null : Math.round(s.ascentM),
      descent_m: s.descentM == null ? null : Math.round(s.descentM),
      ...(walked.length ? { days: walked } : {}),
    };
  });
}

/** An entry of `segments`: one to keep, by index, or those a map file held. */
type Entry = { keep: number } | { read: RouteSegment[] };

/** `segments` read, its files fetched. */
export async function readSegments(raw: unknown): Promise<Entry[]> {
  if (!Array.isArray(raw) || !raw.length) refuse("segments must be an array of at least one segment, each { keep } or { gpx_url }.");
  if (raw.length > MAX_ROUTE_PIECES) refuse(`A route holds at most ${MAX_ROUTE_PIECES} segments; this names ${raw.length}.`);
  const kept = new Set<number>();
  let files = 0;
  for (const [i, e] of raw.entries()) {
    const { keep, gpx_url, ...rest } = isRecord(e) ? e : ({} as Record<string, unknown>);
    if ((keep == null) === (gpx_url == null) || Object.keys(rest).length) refuse(`segments entry ${i + 1} must be { keep: a segment’s number } or { gpx_url: a link to a map file }, one of the two.`);
    if (gpx_url != null) {
      files++;
      continue;
    }
    if (!Number.isInteger(keep) || (keep as number) < 1) refuse(`segments entry ${i + 1}: keep is a segment’s number, 1 for the first.`);
    if (kept.has(keep as number)) refuse(`segments keeps segment ${keep} twice.`);
    kept.add(keep as number);
  }
  if (files > MAX_FILES) refuse(`segments takes at most ${MAX_FILES} map files in one call; add the rest in another, keeping these.`);
  const entries = await Promise.all(
    (raw as { keep?: number; gpx_url?: unknown }[]).map(async (e): Promise<Entry | string> => {
      if (e.keep != null) return { keep: e.keep - 1 };
      const route = await routeFromLink(e.gpx_url);
      return typeof route === "string" ? route : { read: routeSegments(mainLine(route)) };
    }),
  );
  // read once every file has answered, so what is said is about the first entry in order
  return entries.map((e) => orRefuse(e));
}

/** The route those entries make of the list's own, and the ops that put its pins back where
 *  they were on the segments kept, for after the new line is set (setMeta clears them). */
export function planSegments(entries: readonly Entry[], work: ListState): { route: RouteMeta; pins: (after: ListState) => Op[] } {
  const now = routeSegments(mainLine(work));
  const segments: RouteSegment[] = [];
  for (const e of entries) {
    if ("read" in e) {
      segments.push(...e.read);
      continue;
    }
    const s = now[e.keep];
    if (!s) refuse(now.length ? `This route has ${now.length} segment${now.length > 1 ? "s" : ""}; there is no segment ${e.keep + 1} to keep.` : "This list has no route yet, so there is no segment to keep; give each as a gpx_url.");
    segments.push({ ...s, kept: e.keep });
  }
  if (segments.length > MAX_ROUTE_PIECES) refuse(`A route holds at most ${MAX_ROUTE_PIECES} segments; these files make ${segments.length}.`);
  const route = routeFromSegments(segments);
  if (!route) refuse("Those segments don’t make a route this list can hold.");
  const before = work.routeGeometry ?? "";
  const pins =
    before && before !== route.routeGeometry
      ? pinsOnKept(before, route.routeGeometry, segments.map((s) => s.kept), (work.waypoints ?? []).filter((w) => !w.routeId))
      : [];
  return {
    route: route as RouteMeta,
    // the new line comes with a trailhead and a finish of its own: a kept one takes its place
    pins: (after) =>
      pins.flatMap((pin): Op[] => {
        const seeded = after.waypoints?.find((w) => !w.routeId && w.kind === pin.kind && isRouteEnd(w));
        return [...(seeded ? [{ t: "removeWaypoint" as const, id: seeded.id }] : []), { t: "addWaypoint", waypoint: pin }];
      }),
  };
}
