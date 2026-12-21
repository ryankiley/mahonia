/**
 * WHICH DAYS WALK WHICH SEGMENT of a route in pieces (shared/routeCodec's PIECES).
 *
 * Until somebody says, it falls out of the days themselves: one with no distance walks the
 * next piece (shared/tripDay tripDayRanges). Said, it is kept on the days (TripDay.pieces), and
 * then every piece's days are: "Aso on day 4" says nothing of the Kuju, so the days it was
 * walked on until then are written down beside it rather than worked out afresh around it.
 *
 * Here a piece's days are a list of day indexes, one list a piece, in the route's order. The
 * pieces themselves are kept in the order they're walked (daysOrder), so the trip still runs one
 * way along its line. Import-light: the map's edit, the save and the connector all read it.
 */
import type { TripDay } from "./types";

/** One piece's days, by index from the trip's first; none for a piece nobody walks yet */
export type PieceDays = readonly number[];
type Assigned = Pick<TripDay, "pieces"> | null | undefined;

/** whether the days say which pieces they walk */
export const saysPieces = (days: readonly Assigned[]): boolean => days.some((d) => d?.pieces?.length);

/** Each piece's days: as the days say, or, where none does, the days whose stretch walks more
 *  than a metre of it. `spans` is where each piece runs from and to, in the ranges' metres. */
export function pieceDays(
  days: readonly Assigned[],
  spans: readonly { fromM: number; toM: number }[],
  ranges: readonly { fromM: number; toM: number }[],
): number[][] {
  const said = saysPieces(days);
  return spans.map((s, k) => {
    const walks = (i: number) => (said ? !!days[i]?.pieces?.includes(k) : Math.min(ranges[i]?.toM ?? 0, s.toM) - Math.max(ranges[i]?.fromM ?? 0, s.fromM) > 1);
    return days.flatMap((_, i) => (walks(i) ? [i] : []));
  });
}

/**
 * The order the pieces are walked in: by their first day, then their last. One with no day stays
 * after the piece it follows, and past every piece that shares a day with that one, so no day's
 * stretch runs over it. Already in order, it is 0, 1, 2 and so on.
 */
export function daysOrder(of: readonly PieceDays[]): number[] {
  let after = -1;
  const keys = of.map((days): [number, number] => {
    if (!days.length) return [after + 0.5, 0];
    after = Math.max(...days);
    return [Math.min(...days), after];
  });
  return of.map((_, k) => k).sort((a, b) => keys[a]![0] - keys[b]![0] || keys[a]![1] - keys[b]![1] || a - b);
}

/** the same, the other way about: what each of `count` days walks, by the piece's index */
export const piecesOfDays = (of: readonly PieceDays[], count: number): number[][] =>
  Array.from({ length: count }, (_, i) => of.flatMap((days, k) => (days.includes(i) ? [k] : [])));
