// A trip's dates changed, and what that does to its days.
//
// The days are counted from the start (shared/tripDay), so moving the start alone used to slide
// every plan onto another date. The dates say which was meant: the START MOVED ALONE is a trip
// that begins earlier or later, so days are added or taken off at the front and the rest keep
// their dates; BOTH ENDS MOVED is the whole trip on other dates, its days as they were. The end
// moved alone only shows more or fewer days, as ever (shownDayCount).
//
// Fetched by ListHead with the calendar, so it's off the editor's first load.

import { DAY_MS, tripDays, utcMidnight } from "./calendar";
import { mainLine, walksOf } from "./hikes";
import { uid } from "./id";
import { DAY_KEYS } from "./localList";
import { MAX_DAYS, type Op } from "./ops";
import { saysPieces } from "./routeDays";
import { routeSegments } from "./routeSegments";
import { counted } from "./tidyText";
import { walkIdOf } from "./tripDay";
import type { ListState, TripDay } from "./types";
import { bySortOrder } from "./weights";

export interface TripDates {
  startDate: string;
  endDate: string;
}

export interface DatesChange {
  ops: Op[];
  /** what puts the days and the dates back, read off the list as it is by then */
  back: (list: Pick<ListState, "days">) => Op[];
  /** what the undo bar says; none where no day holds anything, and nothing visibly moved */
  said?: { verb: string; label: string; tail: string };
  /** how many days come off the front */
  removed: number;
  /** the numbers of those with something in them, to ask about first */
  loses: number[];
}

const inOrder = (list: Pick<ListState, "days">) => [...(list.days ?? [])].sort(bySortOrder);

/** Whether a day has anything in it. Marked as not walking isn't something, nor is the hike a
 *  day was once given unasked (walkIdOf) with nothing said on it. */
export function dayHolds(d: TripDay): boolean {
  if (d.pieces?.length) return true;
  return DAY_KEYS.some((k) => {
    if (k === "rest") return false;
    if (k !== "entries") return d[k] != null;
    const blank = new Set(walksOf(d).filter((w) => w.id === walkIdOf(d.id) && !w.from && !w.to && !w.time && !w.note && !w.endNote && !w.trailUrl && !w.routeId));
    return !!d.entries?.some((e) => !blank.has(e));
  });
}

/** The days in `order`, each patched to its place where it isn't there already. */
const renumbered = (order: readonly TripDay[]): Op[] =>
  order.flatMap((d, i): Op[] => (d.sortOrder === i ? [] : [{ t: "updateDay", id: d.id, patch: { sortOrder: i } }]));

export function datesChange(
  list: Parameters<typeof mainLine>[0] & Pick<ListState, "days">,
  was: TripDates,
  next: TripDates,
): DatesChange {
  const days = inOrder(list);
  const dates = (patch: TripDates): Op => ({ t: "setMeta", patch: { startDate: patch.startDate, endDate: patch.endDate } });
  const plain: DatesChange = { ops: [dates(next)], back: () => [dates(was)], removed: 0, loses: [] };
  const later = Math.round((utcMidnight(next.startDate) - utcMidnight(was.startDate)) / DAY_MS);
  // nothing planned yet, so no day to keep on its date
  if (!later || !tripDays(was.startDate, was.endDate) || !tripDays(next.startDate, next.endDate) || !days.some(dayHolds)) return plain;
  const n = Math.abs(later);

  if (next.endDate !== was.endDate) {
    return { ...plain, said: { verb: "Moved", label: "the trip", tail: ` ${counted(n, "day")} ${later > 0 ? "later" : "earlier"}` } };
  }

  const label = n === 1 ? "a day" : counted(n, "day");
  if (later < 0) {
    // more days than a trip holds: the dates move, and no plan is dropped to make room
    if (days.length + n > MAX_DAYS) return plain;
    // on a route in pieces that no day has claimed, a blank day walks the next piece
    // (tripDayRanges), and would take day one's: these say they walk nowhere until told
    const rest = !saysPieces(days) && routeSegments(mainLine(list)).length > 1 ? { rest: true as const } : {};
    const added = Array.from({ length: n }, (_, i): TripDay => ({ id: uid(), sortOrder: i, ...rest }));
    const ids = new Set(added.map((d) => d.id));
    return {
      ops: [
        dates(next),
        ...days.map((d, i): Op => ({ t: "updateDay", id: d.id, patch: { sortOrder: i + n } })),
        ...added.map((day): Op => ({ t: "addDay", day })),
      ],
      back: (now) => [
        ...added.map((d): Op => ({ t: "removeDay", id: d.id })),
        ...renumbered(inOrder(now).filter((d) => !ids.has(d.id))),
        dates(was),
      ],
      said: { verb: "Added", label, tail: " at the start" },
      removed: 0,
      loses: [],
    };
  }

  const gone = days.slice(0, n);
  return {
    ops: [...gone.map((d): Op => ({ t: "removeDay", id: d.id })), ...renumbered(days.slice(n)), dates(next)],
    back: (now) => [
      ...inOrder(now).map((d, i): Op => ({ t: "updateDay", id: d.id, patch: { sortOrder: i + gone.length } })),
      ...gone.map((day, i): Op => ({ t: "addDay", day: { ...day, sortOrder: i } })),
      dates(was),
    ],
    said: { verb: "Removed", label, tail: " at the start" },
    removed: n,
    loses: gone.flatMap((d, i) => (dayHolds(d) ? [i + 1] : [])),
  };
}
