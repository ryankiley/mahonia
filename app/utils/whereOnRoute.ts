import { DAY_MS, utcMidnight } from "~~/shared/calendar";
import { haversineM, pointAlong, snapAlong, type LatLon } from "~~/shared/polyline";
import { formatCount } from "~~/shared/tidyText";
import { formatDistance, heightWithUnit, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import type { DayRange } from "~~/shared/tripPlan";
import { daysAlong } from "./mapFocus";

// WHERE YOU ARE IN THE PLAN, from where the phone says you are (Ryan, 2026-12-07: "Yeah
// I'm interested. What about for when I'm far away. Eg my TMB trip but I'm in portland").
//
// A position answers one of three ways, by how far it is from the route's line:
//   ON it:   placed on the route, with the day's progress: "Day 2 · 6.2 km done · 4.8 km
//            and 350 m up to Refuge Bonatti".
//   NEAR it: the hotel in the valley, a detour, an alternate variant. Where you are and
//            the nearest point on the route, and no progress: guessed from off the line,
//            "km done" is how it would mislead.
//   FAR:     Portland, for the Mont Blanc. One line, and the map doesn't move.
//
// Nothing here keeps a position or sends one anywhere: it is worked out and drawn, on the
// device, while the map is open (app/composables/useHere.ts).

/** Within this of the line you're on the route. A phone outdoors is good to 5–20 m, and the
 *  line is a simplified track that wandered when it was recorded. */
export const ON_ROUTE_M = 200;
/** Within this, near it: the hotel below the night's col, a detour, the variant. */
export const NEAR_ROUTE_M = 5000;
/** How much nearer the rest of the route has to be before the day you're expected on
 *  (the picked chip, or today's date) gives you up: an out-and-back passes every point
 *  twice, and only the day can say which pass you're on. */
const DAY_PREFERENCE_M = 150;
/** Under this from a day's end you've arrived, and under this from its start you've only
 *  set out: "0.1 km done" is noise. */
const ARRIVED_M = 100;
/** A climb this small left in the day isn't worth a clause. */
const CLIMB_WORTH_M = 10;

export interface RouteFix {
  kind: "on" | "near" | "far";
  /** how far you are from the line, in metres */
  offM: number;
  /** the nearest point on the route, in the trail's metres (the days', the profile's) */
  alongM: number;
  /** the same point in the line's own metres, to draw it (shared/polyline lineToTrail) */
  lineM: number;
  /** the day whose stretch that point is, by index; null on ground no day walks */
  day: number | null;
}

/**
 * Where `at` is against the route: on it, near it or far from it, the nearest point on it,
 * and that point's day.
 *
 * `hint` is the day you're expected on: the chip picked under the map, or today's on a
 * dated trip (dayOfTrip). Its stretch wins whenever it passes about as near as the rest of
 * the route does, so on an out-and-back the way back is the way back. Without one, the
 * first pass within reach wins (snapAlong), and a point where two days meet is the later
 * day's: standing at a hut, the day ahead is the one worth reading.
 */
export function whereOnRoute(
  points: readonly LatLon[],
  at: LatLon,
  {
    cum,
    scale = 1,
    ranges = [],
    hint = null,
  }: { cum?: readonly number[]; scale?: number; ranges?: readonly DayRange[]; hint?: number | null } = {},
): RouteFix | null {
  const all = snapAlong(points, at, cum);
  if (!all) return null;
  let best = all;
  let day: number | null = null;
  const r = hint == null ? undefined : ranges[hint];
  if (r && r.toM > r.fromM) {
    const inDay = snapAlong(points, at, cum, r.fromM / scale, r.toM / scale);
    if (inDay && inDay.offM <= all.offM + DAY_PREFERENCE_M) {
      best = inDay;
      day = hint;
    }
  }
  const alongM = Math.round(best.alongM * scale);
  day ??= daysAlong(ranges, alongM).at(-1) ?? null;
  const kind = best.offM <= ON_ROUTE_M ? "on" : best.offM <= NEAR_ROUTE_M ? "near" : "far";
  // Far off, the flat earth snapAlong measures on is no longer near enough: Portland to the
  // Mont Blanc read 10,000 km on it, 8,600 on the globe. The point it found is still the
  // nearest (a few km either way, at that range, is the same point), so it's the distance
  // to that point that is measured again, on the sphere.
  const nearest = kind === "far" ? pointAlong(points, best.alongM, cum) : null;
  const offM = nearest ? Math.round(haversineM(at, nearest)) : best.offM;
  return { kind, offM, alongM, lineM: best.alongM, day };
}

/**
 * Which day of the trip `today` is, by index, from the list's start date; null on a list
 * with no dates, and before or after the trip. Both are calendar days, "2027-07-14": the
 * phone's own today, wherever it is, which on a walk is where the walk is.
 */
export function dayOfTrip(startDate: string | undefined, today: string, dayCount: number): number | null {
  if (!startDate) return null;
  const i = Math.round((utcMidnight(today) - utcMidnight(startDate)) / DAY_MS);
  return Number.isInteger(i) && i >= 0 && i < dayCount ? i : null;
}

export interface HereContext {
  unit: DisplayDistanceUnit;
  ranges: readonly DayRange[];
  /** where day `i`'s walk ends, by name ("Refuge Bonatti"), when the day says */
  endName?: (day: number) => string | null | undefined;
  /** the climb between two points of the route, in the trail's metres (the profile's,
   *  read as the day rows read theirs) */
  climb?: (fromM: number, toM: number) => number;
  /** the day picked under the map, by index: its chip already names it, so the line doesn't
   *  (Ryan, 2026-12-22: "maybe we don't need to say day 1 here") */
  picked?: number | null;
}

/** A distance a long way off, grouped: "8,600 km" rather than "8600 km". */
function farDistance(m: number, unit: DisplayDistanceUnit): string {
  const n = m / (unit === "mi" ? 1609.344 : 1000);
  return n >= 100 ? `${formatCount(Math.round(n))} ${unit}` : formatDistance(m, unit);
}

/** The one line a fix reads as, under the map. */
export function hereLine(fix: RouteFix, { unit, ranges, endName, climb, picked }: HereContext): string {
  const dist = (m: number) => formatDistance(Math.max(0, m), unit);
  if (fix.kind === "far") return `You’re ${farDistance(fix.offM, unit)} from this route.`;
  const r = fix.day == null ? undefined : ranges[fix.day];
  if (fix.kind === "near") {
    const off = `${dist(fix.offM)} from the route`;
    return r ? `${off}, nearest Day ${fix.day! + 1} at ${dist(fix.alongM - r.fromM)} in` : off;
  }
  if (!r) return `On the route, ${dist(fix.alongM)} from its start`;
  const name = endName?.(fix.day!)?.trim() || null;
  const done = fix.alongM - r.fromM;
  const left = r.toM - fix.alongM;
  let ahead: string;
  if (left < ARRIVED_M) ahead = name ? `at ${name}` : "at the day’s end";
  else {
    const up = climb?.(fix.alongM, r.toM) ?? 0;
    const way = up >= CLIMB_WORTH_M ? `${dist(left)} and ${heightWithUnit(up, unit)} up` : dist(left);
    ahead = name ? `${way} to ${name}` : `${way} to go`;
  }
  return [fix.day === picked ? null : `Day ${fix.day! + 1}`, done >= ARRIVED_M ? `${dist(done)} done` : null, ahead].filter(Boolean).join(" · ");
}
