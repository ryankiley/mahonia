// A list's route as the connector's segments: what get_list says of each, and what edit_list
// takes. A segment is one of the lines of a route in pieces (shared/routeSegments), two areas
// with no walk between them; a route of one line is one segment.
//
// edit_list takes them two ways. `list.segments` is the whole route, each segment one it has or
// a map file's. Its own `segments` part is a change to it: a line by its coordinates added, put
// in another's place or taken off, and the days that walk each, every segment not named left as
// it is.

import { MAP_ELEVATION_ORIGIN } from "../../config/security";
import { isLatLon } from "../../shared/coord";
import { dayRangesOf, hikeStretches, mainLine, trailLines, type TrailLine } from "../../shared/hikes";
import { uid } from "../../shared/id";
import { isRouteEnd, MAX_DAYS, type Op } from "../../shared/ops";
import { cumulativeM, type LatLon } from "../../shared/routeCodec";
import { daysOrder, pieceDays, piecesOfDays, saysPieces, type PieceDays } from "../../shared/routeDays";
import { shownDayCount } from "../../shared/tripDay";
import { tripDays } from "../../shared/foodPlan";
import { TOO_LONG } from "../../shared/trails/limits";
import { Terrain } from "../../shared/trails/terrain";
import { bySortOrder } from "../../shared/weights";
import { MAX_ROUTE_PIECES } from "../../shared/polyline";
import { isRecord } from "../../shared/record";
import { pinsOnKept, routeFromSegments, routeSegments, segmentOf, type RouteSegment } from "../../shared/routeSegments";
import { MAX_TRAIL_URL_LEN } from "../../shared/trailLink";
import type { DayRange } from "../../shared/tripPlan";
import type { ListState, TripDay } from "../../shared/types";
import { routeFromLink, type RouteMeta } from "./routeLink";
import { decodeWebpLossless } from "./webpLossless";

/** The most map files one call fetches: each can be megabytes, and the call waits on them all. */
const MAX_FILES = 10;
/** the most lines one call draws by coordinates, each read against the ground's heights */
const MAX_LINES = 10;
/** and the points of one: a long day's track, at a point every few metres */
const MAX_POINTS = 5000;
const TILE_TIMEOUT_MS = 10_000;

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

/** edit_list's own `segments`: a change to the route, a segment at a time. */
export const SEGMENT_EDITS_ARG = {
  type: "array",
  maxItems: MAX_ROUTE_PIECES,
  description:
    "Changes to the mapped route one segment at a time; the rest stay as they are. Points alone add a segment, joined to nothing. A number with points replaces that segment, with days says who walks it, with remove takes it off. Applied after days; numbers are get_list’s before this call, and segments then sort by the days that walk them.",
  items: {
    type: "object",
    properties: {
      segment: { type: "integer", minimum: 1, maximum: MAX_ROUTE_PIECES, description: "A segment the route has now. Left out, a new one." },
      points: {
        type: "array",
        minItems: 2,
        maxItems: MAX_POINTS,
        description: `The line as [latitude, longitude] pairs in walking order, joined by straight lines as given: send the trail’s own bends. Climb is read off the ground. At most ${MAX_LINES} lines in a call.`,
        items: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } },
      },
      days: { type: "array", maxItems: MAX_DAYS, items: { type: "integer", minimum: 1, maximum: MAX_DAYS }, description: "The day numbers that walk it, all of them; they share it out. Empty for none." },
      remove: { type: "boolean", description: "True to take it off, its pins with it." },
    },
  },
} as const;

/** Each segment of a list's own trail: its number, its own length and climb, and the days that
 *  walk on it, by number: as `days` say, or by each one's stretch. No answer carries the line. */
export function describeSegments(line: TrailLine | undefined, days: readonly TripDay[], ranges: readonly DayRange[]): Record<string, unknown>[] {
  const segments = routeSegments(line);
  const of = pieceDays(days, segments, ranges);
  return segments.map((s, k) => {
    const walked = of[k]!.map((i) => i + 1);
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

/** `segments` read, its files fetched, or the sentence that says what is wrong with it. */
export async function readSegments(raw: unknown): Promise<Entry[] | string> {
  if (!Array.isArray(raw) || !raw.length) return "segments must be an array of at least one segment, each { keep } or { gpx_url }.";
  if (raw.length > MAX_ROUTE_PIECES) return `A route holds at most ${MAX_ROUTE_PIECES} segments; this names ${raw.length}.`;
  const kept = new Set<number>();
  let files = 0;
  for (const [i, e] of raw.entries()) {
    const { keep, gpx_url, ...rest } = isRecord(e) ? e : ({} as Record<string, unknown>);
    if ((keep == null) === (gpx_url == null) || Object.keys(rest).length) return `segments entry ${i + 1} must be { keep: a segment’s number } or { gpx_url: a link to a map file }, one of the two.`;
    if (gpx_url != null) {
      files++;
      continue;
    }
    if (!Number.isInteger(keep) || (keep as number) < 1) return `segments entry ${i + 1}: keep is a segment’s number, 1 for the first.`;
    if (kept.has(keep as number)) return `segments keeps segment ${keep} twice.`;
    kept.add(keep as number);
  }
  if (files > MAX_FILES) return `segments takes at most ${MAX_FILES} map files in one call; add the rest in another, keeping these.`;
  const entries = await Promise.all(
    (raw as { keep?: number; gpx_url?: unknown }[]).map(async (e): Promise<Entry | string> => {
      if (e.keep != null) return { keep: e.keep - 1 };
      const route = await routeFromLink(e.gpx_url);
      return typeof route === "string" ? route : { read: routeSegments(mainLine(route)) };
    }),
  );
  return entries.find((e) => typeof e === "string") ?? (entries as Entry[]);
}

/** The route those entries make of the list's own, and the ops that put its pins back where
 *  they were on the segments kept, for after the new line is set (setMeta clears them). */
export function planSegments(entries: readonly Entry[], work: ListState): PlannedRoute | string {
  const now = routeSegments(mainLine(work));
  const segments: RouteSegment[] = [];
  for (const e of entries) {
    if ("read" in e) {
      segments.push(...e.read);
      continue;
    }
    const s = now[e.keep];
    if (!s) return now.length ? `This route has ${now.length} segment${now.length > 1 ? "s" : ""}; there is no segment ${e.keep + 1} to keep.` : "This list has no route yet, so there is no segment to keep; give each as a gpx_url.";
    segments.push({ ...s, kept: e.keep });
  }
  if (segments.length > MAX_ROUTE_PIECES) return `A route holds at most ${MAX_ROUTE_PIECES} segments; these files make ${segments.length}.`;
  // the days a kept segment was given stay its own; a new one's fall to be said
  const of = saysPieces(work.days ?? []) ? daysNow(work, now) : null;
  return routeOf(segments, work, of && segments.map((s) => (s.kept == null ? [] : of[s.kept]!)));
}

/** A route planned: its fields, and the ops that go after it is set (setMeta clears the pins and
 *  the days' segments): the pins of the segments kept, back where they were, and the days. */
export interface PlannedRoute {
  route: RouteMeta;
  after: (work: ListState) => Op[];
}

function routeOf(segments: readonly RouteSegment[], work: ListState, of: readonly PieceDays[] | null): PlannedRoute | string {
  const route = routeFromSegments(segments);
  if (!route) return "Those segments don’t make a route this list can hold.";
  const before = work.routeGeometry ?? "";
  const pins =
    before && before !== route.routeGeometry
      ? pinsOnKept(before, route.routeGeometry, segments.map((s) => s.kept), (work.waypoints ?? []).filter((w) => !w.routeId))
      : [];
  return {
    route: route as RouteMeta,
    // the new line comes with a trailhead and a finish of its own: a kept one takes its place
    after: (now) => [
      ...pins.flatMap((pin): Op[] => {
        const seeded = now.waypoints?.find((w) => !w.routeId && w.kind === pin.kind && isRouteEnd(w));
        return [...(seeded ? [{ t: "removeWaypoint" as const, id: seeded.id }] : []), { t: "addWaypoint", waypoint: pin }];
      }),
      ...(of ? sayDays(of, now) : []),
    ],
  };
}

const storedDays = (work: ListState) => [...(work.days ?? [])].sort(bySortOrder);

/** the days that walk each segment as the list stands, the blank days its dates show among them */
function daysNow(work: ListState, segments: readonly RouteSegment[]): number[][] {
  const stored = storedDays(work);
  const days = Array.from({ length: shownDayCount(work, stored.length) }, (_, i) => stored[i] ?? null);
  const line = mainLine(work);
  const stretches = hikeStretches(days, { main: line?.points ?? [], trailM: work.trailDistanceM, routes: trailLines(work.routes) });
  return pieceDays(days, segments, dayRangesOf(stretches, days.length));
}

/** Each day told which segments it walks, where it doesn't say so already; a day not stored yet
 *  is made, with the blank ones before it, as the `days` part makes them. */
function sayDays(of: readonly PieceDays[], work: ListState): Op[] {
  const stored = storedDays(work);
  const ops: Op[] = [];
  const ids = stored.map((d) => d.id);
  let order = stored.reduce((max, d) => Math.max(max, d.sortOrder), -1);
  while (ids.length <= Math.max(-1, ...of.flat())) {
    const id = uid();
    ops.push({ t: "addDay", day: { id, sortOrder: ++order } });
    ids.push(id);
  }
  piecesOfDays(of, ids.length).forEach((pieces, i) => {
    if (`${pieces}` !== `${stored[i]?.pieces ?? []}`) ops.push({ t: "updateDay", id: ids[i]!, patch: { pieces } });
  });
  return ops;
}

/** One change to a segment: the one it names, by index, or none for a new one. */
interface SegmentEdit {
  at?: number;
  line?: RouteSegment;
  days?: number[];
  remove?: true;
}
const EDIT_FIELDS = ["segment", "points", "days", "remove"];

/** edit_list's `segments` read, the ground's heights along each new line with it, or the
 *  sentence that says what is wrong with it. */
export async function readSegmentEdits(raw: readonly unknown[]): Promise<SegmentEdit[] | string> {
  if (raw.length > MAX_ROUTE_PIECES) return `A route holds at most ${MAX_ROUTE_PIECES} segments; this changes ${raw.length}.`;
  const edits: (SegmentEdit & { points?: LatLon[] })[] = [];
  for (const [i, entry] of raw.entries()) {
    const e = isRecord(entry) ? entry : {};
    const which = `segments entry ${i + 1}`;
    const stray = Object.keys(e).filter((k) => !EDIT_FIELDS.includes(k));
    if (stray.length) return `A segment takes ${EDIT_FIELDS.join(", ")}; ${stray.map((k) => `"${k}"`).join(", ")} isn’t one of them. A map file goes in list.segments.`;
    const edit: (typeof edits)[number] = {};
    if (e.segment != null) {
      if (!Number.isInteger(e.segment) || (e.segment as number) < 1) return `${which}: segment is a segment’s number, 1 for the first.`;
      edit.at = (e.segment as number) - 1;
      if (edits.some((o) => o.at === edit.at)) return `Segment ${e.segment} is named twice; give each one’s changes in one entry.`;
    }
    if (e.remove != null && typeof e.remove !== "boolean") return "remove must be true or false.";
    if (e.remove === true) {
      if (edit.at == null) return `${which}: remove needs the segment’s number.`;
      if (e.points != null || e.days != null) return `${which} removes segment ${e.segment}, so it takes no points or days.`;
      edits.push({ ...edit, remove: true });
      continue;
    }
    if (e.points == null && edit.at == null) return `${which} names no segment, so it adds one: give its points, or the segment it changes.`;
    if (e.points == null && e.days == null) return `${which}: nothing to change on segment ${e.segment}. Give it points or days, or remove: true.`;
    if (e.points != null) {
      const points = pointsFrom(e.points);
      if (typeof points === "string") return `${which}: ${points}`;
      edit.points = points;
    }
    if (e.days != null) {
      if (!Array.isArray(e.days) || e.days.some((d) => !Number.isInteger(d) || d < 1 || d > MAX_DAYS)) return `${which}: days is a list of day numbers from 1 to ${MAX_DAYS}, or an empty list for none.`;
      edit.days = [...new Set(e.days as number[])].sort((a, b) => a - b).map((d) => d - 1);
    }
    edits.push(edit);
  }
  const lines = edits.filter((e) => e.points);
  if (lines.length > MAX_LINES) return `segments draws at most ${MAX_LINES} lines in one call; send the rest in another.`;
  const terrain = new Terrain({
    origin: MAP_ELEVATION_ORIGIN,
    decode: async (bytes) => decodeWebpLossless(bytes),
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(TILE_TIMEOUT_MS) }),
  });
  // one after another: a line's tiles are held decoded while it is read, a megabyte each
  for (const e of lines) {
    const { points } = e;
    try {
      e.line = segmentOf(points!, await terrain.heightsAlong(points!));
    } catch (err) {
      return err instanceof Error && err.message === TOO_LONG
        ? `segments entry ${edits.indexOf(e) + 1} is too long a line to read the climb of; send it as shorter ones.`
        : `Couldn’t read the ground’s heights along segments entry ${edits.indexOf(e) + 1}, so nothing was changed. Check its points are [latitude, longitude] and on land, then try again in a moment.`;
    }
  }
  return edits.map(({ points: _points, ...e }) => e);
}

/** a line's points as sent, or what's wrong with them */
function pointsFrom(raw: unknown): LatLon[] | string {
  if (!Array.isArray(raw) || raw.length < 2) return "points must be at least two [latitude, longitude] pairs.";
  if (raw.length > MAX_POINTS) return `a segment takes at most ${MAX_POINTS.toLocaleString("en-US")} points; this has ${raw.length.toLocaleString("en-US")}.`;
  const bad = raw.findIndex((p) => !Array.isArray(p) || p.length !== 2 || !isLatLon(p[0], p[1]));
  if (bad >= 0) return `point ${bad + 1} isn’t a [latitude, longitude] pair in degrees, latitude first.`;
  const points = (raw as [number, number][]).map(([lat, lon]) => ({ lat, lon }));
  return cumulativeM(points).at(-1)! < 1 ? "its points are all in one place." : points;
}

/**
 * Those changes made to the list's own route. The segments not named keep their line point for
 * point, their pins and their days, written down where the list had left them to fall out of
 * the days (shared/routeDays). Null where only the days change, and there's no line to set.
 */
export function planSegmentEdits(edits: readonly SegmentEdit[], work: ListState): (Omit<PlannedRoute, "route"> & { route: RouteMeta | null }) | string {
  const now = routeSegments(mainLine(work));
  const count = shownDayCount(work, work.days?.length ?? 0);
  const dated = tripDays(work.startDate, work.endDate) != null;
  const stored = storedDays(work);
  for (const e of edits) {
    if (e.at != null && !now[e.at]) return now.length ? `This route has ${now.length} segment${now.length > 1 ? "s" : ""}; there is no segment ${e.at + 1}.` : "This list has no route yet, so there is no segment to change; leave segment out to add one.";
    if (e.days?.length && work.routes?.length) return "This trip’s days each follow a trail of their own, so its route’s segments take no days.";
    for (const d of e.days ?? []) {
      if (dated && d >= count) return `The trip’s dates (${work.startDate} to ${work.endDate}) make it ${count} days, so there is no day ${d + 1} to walk a segment. To add days, move end_date in list in the same call.`;
      if (stored[d]?.rest) return `Day ${d + 1} is a day with no walking (rest), so it can’t walk a segment; set its rest to false in days in the same call.`;
    }
  }
  const of = daysNow(work, now);
  const segments: { s: RouteSegment; days: PieceDays }[] = now.flatMap((s, k) => {
    const e = edits.find((o) => o.at === k);
    return e?.remove ? [] : [{ s: e?.line ?? { ...s, kept: k }, days: e?.days ?? of[k]! }];
  });
  for (const e of edits) if (e.at == null) segments.push({ s: e.line!, days: e.days ?? [] });
  if (!segments.length) return "That would take off the route’s last segment. To clear the whole route, set list.trail_url to an empty string.";
  if (segments.length > MAX_ROUTE_PIECES) return `A route holds at most ${MAX_ROUTE_PIECES} segments; this would make ${segments.length}.`;
  // days are written down once the list or this call says any
  if (!saysPieces(work.days ?? []) && !edits.some((e) => e.days)) return routeOf(segments.map((x) => x.s), work, null);
  const order = daysOrder(segments.map((x) => x.days));
  const sorted = order.map((k) => segments[k]!);
  const days = sorted.map((x) => x.days);
  if (sorted.length === now.length && sorted.every((x, k) => x.s.kept === k)) return { route: null, after: (w) => sayDays(days, w) };
  return routeOf(sorted.map((x) => x.s), work, days);
}
