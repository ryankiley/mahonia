// THE EMPTY DAYS IN THE MIDDLE OF A TRIP: a hike on Monday, a hike on Friday, and three days
// between them the calendar counts and nobody planned (Ryan, 2026-12-25: "doesn't want to put
// days in between of "no walking" but it's still one trip in their mind").
//
// The days stay the trip's, numbered and dated as ever; only how they're drawn changes. The
// editor folds each run of them into one line, and the share page leaves them out and says how
// much later the next day is. Only days BETWEEN two that hold something: a day at either end is
// one the dates were set to include, and a trip with nothing on it yet shows every day to fill.

import { DAY_MS, tripDays, utcMidnight } from "./calendar";
import type { ListMeta } from "./types";

/** a run of empty days, by index, both ends in it */
export interface DayGap {
  from: number;
  to: number;
  folded: boolean;
}

/**
 * The runs of empty days, given which days hold something. A day `folded` says is folded stays
 * in a run whatever becomes of the days around it, and never shares one with a day that isn't:
 * clearing a figure to type another would otherwise unfold days above the field being typed in.
 */
export function dayGaps(holds: readonly boolean[], folded: (i: number) => boolean = () => false): DayGap[] {
  const first = holds.indexOf(true);
  const last = holds.lastIndexOf(true);
  const gaps: DayGap[] = [];
  holds.forEach((held, i) => {
    const isFolded = folded(i);
    if (held || !(isFolded || (first >= 0 && i > first && i < last))) return;
    const run = gaps.at(-1);
    if (run?.to === i - 1 && run.folded === isFolded) run.to = i;
    else gaps.push({ from: i, to: i, folded: isFolded });
  });
  return gaps;
}

/** Whether a trip's days can have a gap: with no dates, each day is one somebody added. */
export const hasDayGaps = (meta: Pick<ListMeta, "startDate" | "endDate">) => tripDays(meta.startDate, meta.endDate) != null;

/** A run of days as its line reads: "Tuesday", "Tuesday and Wednesday", "Tuesday to Thursday",
 *  and by date from a week up, where a weekday names two of them. */
export function gapLabel({ from, to }: Pick<DayGap, "from" | "to">, startDate: string): string {
  const start = utcMidnight(startDate);
  const said = (i: number) => (to - from < 6 ? WEEKDAY : MONTH_DAY).format(start + i * DAY_MS);
  if (from === to) return said(from);
  return `${said(from)} ${to - from === 1 ? "and" : "to"} ${said(to)}`;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
