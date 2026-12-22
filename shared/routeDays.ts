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
 * way along its line. Import-light: the save and the connector read it, and so does the editor's
 * first load, which is why the map's edit of the days has a file of its own (routeDaysEdit).
 */
import { uid } from "./id";
import type { Op } from "./ops";
import type { TripDay } from "./types";
import { bySortOrder } from "./weights";

/** One piece's days, by index from the trip's first; none for a piece nobody walks yet */
export type PieceDays = readonly number[];
type Assigned = Pick<TripDay, "pieces"> & Partial<Pick<TripDay, "rest">> | null | undefined;

/** whether the days say which pieces they walk */
export const saysPieces = (days: readonly Assigned[]): boolean => days.some((d) => d?.pieces?.length);

/** Each piece's days: as the days say, or, where none does, the days whose stretch walks more
 *  than a metre of it. `spans` is where each piece runs from and to, in the ranges' metres. */
export function pieceDays(
  days: readonly Assigned[],
  spans: readonly { fromM: number; toM: number }[],
  ranges: readonly { fromM: number; toM: number }[],
): number[][] {
  const walks = saysPieces(days)
    ? (i: number, k: number) => !days[i]?.rest && !!days[i]?.pieces?.includes(k)
    : (i: number, k: number) => Math.min(ranges[i]?.toM ?? 0, spans[k]!.toM) - Math.max(ranges[i]?.fromM ?? 0, spans[k]!.fromM) > 1;
  return spans.map((_, k) => days.flatMap((_d, i) => (walks(i, k) ? [i] : [])));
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

export const inOrder = (list: { days?: readonly TripDay[] }): TripDay[] => [...(list.days ?? [])].sort(bySortOrder);
/** The days in `order`, each patched to its place where it isn't there already. */
export const renumbered = (order: readonly Pick<TripDay, "id" | "sortOrder">[]): Op[] =>
  order.flatMap((d, i): Op[] => (d.sortOrder === i ? [] : [{ t: "updateDay", id: d.id, patch: { sortOrder: i } }]));

/** The list's days in order, with the blank ones its dates show made as far as index `furthest`:
 *  every one's id, and the ops that make those not stored yet. */
export function daysUpTo(list: { days?: readonly TripDay[] }, furthest: number): { stored: TripDay[]; ids: string[]; ops: Op[] } {
  const stored = inOrder(list);
  const ids = stored.map((d) => d.id);
  const ops: Op[] = [];
  let order = stored.reduce((max, d) => Math.max(max, d.sortOrder), -1);
  while (ids.length <= furthest) {
    const id = uid();
    ops.push({ t: "addDay", day: { id, sortOrder: ++order } });
    ids.push(id);
  }
  return { stored, ids, ops };
}

/** Each day told which pieces it walks, where it doesn't say so already. Read off the list with
 *  its new line in: a line set clears what the days said (setMeta). */
export function pieceOps(of: readonly PieceDays[], list: { days?: readonly TripDay[] }): Op[] {
  const { stored, ids, ops } = daysUpTo(list, Math.max(-1, ...of.flat()));
  piecesOfDays(of, ids.length).forEach((pieces, i) => {
    // a day given a line walks it, whatever it was marked before
    const walks = pieces.length && stored[i]?.rest ? { rest: false } : {};
    if (`${pieces}` !== `${stored[i]?.pieces ?? []}` || "rest" in walks) ops.push({ t: "updateDay", id: ids[i]!, patch: { pieces, ...walks } });
  });
  return ops;
}
