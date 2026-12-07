import type { DayRange } from "~~/shared/tripPlan";

/**
 * Which days a point this far along the route falls in, by index, for the day chips under
 * the map (Ryan, 2026-12-07: "have the map only show that one day"). A pin stores only its
 * distance, so its day is the stretch that distance lands in. Where one day hands over to
 * the next, the point is both days': the night between them is where one ends and the
 * other starts. Ground no day walks (the bus between two days, the tail past the last)
 * is nobody's, and a day with no ground of its own claims no point, not even the one it
 * sits on.
 *
 * `atM` and the ranges in the same metres: the trail's.
 */
export function daysAlong(ranges: readonly DayRange[], atM: number, slackM = 1): number[] {
  return ranges.flatMap((r, i) => (r.toM > r.fromM && atM >= r.fromM - slackM && atM <= r.toM + slackM ? [i] : []));
}

/** Whether a mark of these days stands while `focus` is the picked day (null: all of them). */
export const inFocus = (days: readonly number[], focus: number | null) => focus == null || days.includes(focus);
