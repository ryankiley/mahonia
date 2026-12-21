import { profileOfPieces } from "~~/shared/profile";
import { cutAt, jumpsOnTrailM, type LatLon, routePieces } from "~~/shared/polyline";
import { heightsOnMapTerrain } from "~/utils/trails";

/**
 * A whole route's profile and climb off the map's own ground, `trailM` long.
 *
 * Each piece of a route in pieces (shared/routeCodec's PIECES) is read on its own, so its climb
 * is what is walked there and not the difference between one area's height and the next one's.
 * Rejects when the elevation tiles can't be had, as heightsOnMapTerrain does.
 */
export async function routeHeights(origin: string, line: readonly LatLon[], trailM: number) {
  const series = await Promise.all(routePieces(line).map((piece) => heightsOnMapTerrain(origin, piece)));
  return profileOfPieces(
    series,
    cutAt(0, jumpsOnTrailM(line, trailM), trailM).map(([from, to]) => to - from),
  );
}
