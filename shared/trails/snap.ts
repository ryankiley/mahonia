/**
 * The trail engine's front door: the tiles around a line, read into a network, and the line
 * matched onto it. Pure TypeScript with the fetch passed in, so the browser can run it in a
 * worker and the server can run it for a linked file.
 */
import type { LatLon } from "../routeCodec";
import { fetchTiles, tilesAlong, tileTemplate } from "./tiles";
import { buildNetwork, type TrailNetwork } from "./network";
import { matchLine, TRACK, type Matched, type MatchPreset } from "./match";

/** Under this share of its length on the trails, a snapped line isn't worth offering over
 *  the file's own: whatever the file is of, the map doesn't have it. */
export const MIN_COVERAGE = 0.5;

/** Past a candidate's reach, the margin of network a match may route through. */
const MARGIN_M = 100;

export interface TrailFetch {
  /** the tile host's origin, MAP_STYLE_ORIGIN */
  origin: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/** The network within `reachM` of a line. */
export async function networkAlong(points: readonly LatLon[], reachM: number, opts: TrailFetch): Promise<TrailNetwork> {
  const fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  const template = await tileTemplate(opts.origin, fetchFn, opts.signal);
  const ways = await fetchTiles(template, tilesAlong(points, reachM), fetchFn, opts.signal);
  return buildNetwork(ways.flat());
}

/** A line onto the trails of the map's own tiles. Throws when the tiles can't be had. */
export async function snapToTrails(
  points: readonly LatLon[],
  opts: TrailFetch & { preset?: MatchPreset },
): Promise<Matched> {
  const preset = opts.preset ?? TRACK;
  const net = await networkAlong(points, preset.reachM + MARGIN_M, opts);
  return matchLine(net, points, preset);
}
