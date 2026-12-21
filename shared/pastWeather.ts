import { isCalendarDate } from "./calendar";
import { pointQuery, readPointAsk, type PointAsk } from "./conditions";

/**
 * WHAT A TRIP DAY'S WEATHER WAS, once the day is over: its low, its high, what fell and how
 * cloudy its daytime was where it ended, so a list kept after the trip still says what the
 * walk was like (Ryan, 2026-12-20: "I'd like to keep that weather listed on a trip after the
 * fact"). It takes the place of the day's typical line, as a forecast does the week before.
 * Asked each time the trip opens, never kept on the list: the past doesn't change, so the
 * edge answers it for a month (server/api/past-weather.get.ts).
 *
 * THE SOURCE is the same Open-Meteo archive as the typical line (server/utils/conditions.ts),
 * read hour by hour into the local day (shared/forecastDays.ts readArchiveDays). It runs right
 * up to today: its last few days are the weather models' own, until the ERA5 reanalysis takes
 * their place about five days on (asked on 2026-12-20, it answered for the 19th and the 20th),
 * so a day that has just ended has its weather the next morning, and its figures may move a
 * little once.
 *
 * Unlike the typical line's, this question carries the day's whole date, year and all, since
 * which day's weather is the question. It goes from our server, so the archive never sees
 * who asks.
 */

/** What is asked of a day that's over: where it ended, at what height, and its date. */
export interface PastAsk extends PointAsk {
  /** "2026-12-19" */
  date: string;
}

/** The ask as /api/past-weather's query. */
export function pastQuery(ask: PastAsk): string {
  return `${pointQuery(ask)}&date=${ask.date}`;
}

/** The route's side of pastQuery: the query read back, rounded again, or null. */
export function readPastAsk(query: Record<string, unknown>): PastAsk | null {
  const point = readPointAsk(query);
  return point && isCalendarDate(query.date) ? { ...point, date: query.date } : null;
}
