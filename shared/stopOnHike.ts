import { clockMinutes } from "./clockTime";
import { guessDayTimes, type HikeHours, type HikePins } from "./dayTimes";
import { passesAlong, type Cum, type LatLon } from "./polyline";
import { AT_END_M, END_OFF_ROUTE_M } from "./tripDay";
import type { DayEntry } from "./types";

/** a day's hike, as a stop is put on it */
export interface HikeGround {
  /** the drawn line, and its distances */
  points: readonly LatLon[];
  cum: Cum;
  /** the days' metres per metre of that line (shared/polyline lineToTrail) */
  scale: number;
  /** the stretch the day walks and the pins on it, in the days' metres */
  hike: HikePins;
  /** the day's other rows and how long its hikes walk, which say when it gets where (dayTimes) */
  rows: readonly DayEntry[];
  hours?: HikeHours;
}

const PROBE = "stop";

/**
 * Where on its day's hike a stop goes, in the line's metres as a pin is placed (Ryan, 2026-12-23:
 * "Stop on the trail"), or null for one that isn't on the way: further off the day's stretch than
 * END_OFF_ROUTE_M, or at either end of it (AT_END_M), which is before or after the hike. Water is
 * on the hike at its ends too, since it counts toward the dry carry wherever it is.
 *
 * A hike that passes a place twice takes the pass nearest the stop's time, so a summit named for
 * after another on a loop is put after it; with no time, the first.
 */
export function stopOnHike(stop: LatLon & { water?: boolean; time?: string }, { points, cum, scale, hike, rows, hours }: HikeGround): number | null {
  const [from, to] = [hike.fromM / scale, hike.toM / scale];
  if (!(to > from)) return null;
  const passes = passesAlong(points, stop, cum, from, to);
  /** how far off the stop's time the hike would get to a pass of it */
  const offTime = (alongM: number) => {
    const pins = [...hike.pins, { id: PROBE, atM: alongM * scale }].sort((a, b) => a.atM - b.atM);
    const at = guessDayTimes(rows, hours, { ...hike, pins }).get(PROBE)?.time;
    return at ? Math.abs(clockMinutes(at) - clockMinutes(stop.time!)) : Infinity;
  };
  let pass = passes[0];
  if (stop.time && passes.length > 1) {
    const off = passes.map((p) => offTime(p.alongM));
    pass = passes[off.indexOf(Math.min(...off))];
  }
  if (!pass || pass.offM > END_OFF_ROUTE_M) return null;
  if (!stop.water && Math.min(pass.alongM - from, to - pass.alongM) < AT_END_M) return null;
  // where one day ends and the next begins is the next one's (shared/hikes pinsByDay): the spring
  // you camp at stays on the day that ends there
  return Math.max(Math.ceil(from), Math.min(pass.alongM, Math.ceil(to) - 1));
}
