// Daylight — how much light a calendar day has at a place, from the Sun's position.
//
// Pure arithmetic: a coordinate and a `YYYY-MM-DD` in, hours of daylight out. No
// network, no timezone. The Trip tab estimates how long a day's walk takes; this says
// how much light there is to walk it in, and both come from what a list already holds
// once a route file is imported (the geometry) and the dates are set. Nothing is
// fetched, which is the posture the whole map feature keeps (config/security.ts).
//
// ── THE EQUATIONS ──────────────────────────────────────────────────────────────
//
// NOAA's solar calculator, which is Jean Meeus's "Astronomical Algorithms" (1991)
// reduced to the low-precision series: the Sun's mean longitude and anomaly as
// polynomials in Julian centuries from J2000, the equation of centre, the apparent
// longitude (aberration and nutation folded in), the obliquity of the ecliptic, and
// from those the declination. Sunrise and sunset are where the Sun's centre stands
// 0.833° below the horizon: 0.5667° of atmospheric refraction plus its 0.2667°
// semidiameter, so the moment the upper limb appears rather than the centre. That is
// the convention every published sunrise table uses, and why a day at the equator is
// 12 h 7 min rather than exactly twelve. Good to about a minute; the series holds
// that for a few centuries either side of 2000.
//
// CLOCK TIMES NEED A ZONE. The length of a day needs none: it is twice the hour angle
// at sunrise, and an hour angle is a fraction of the Earth's turn. Sunrise and sunset
// as moments need only the equation of time on top (when the Sun crosses a meridian),
// and are kept as moments, UTC milliseconds. Read off a clock, they need the zone the
// place keeps, which a coordinate does not carry (a longitude gives a solar offset, not
// a political zone: Chamonix's clocks run two hours ahead of Greenwich in July, its Sun
// half of one). So the caller names the zone, and this never guesses one.

import { DAY_MS, utcMidnight } from "./calendar";
import type { LatLon } from "./polyline";

const DEG = Math.PI / 180;
/** the horizon for sunrise: refraction (0.5667°) plus the Sun's semidiameter (0.2667°) */
const SUNRISE_ZENITH_DEG = 90.833;
/** the Julian day at 2000-01-01T12:00Z, the epoch the series count from */
const J2000 = 2451545.0;
/** the Julian day at the Unix epoch, 1970-01-01T00:00Z */
const JD_UNIX_EPOCH = 2440587.5;

/** The Sun at a Julian day: its declination, in degrees, and the equation of time, in
 *  minutes (how far a sundial runs ahead of the mean clock). */
function sunAt(julianDay: number): { declDeg: number; eqTimeMin: number } {
  const t = (julianDay - J2000) / 36525; // Julian centuries from J2000
  const meanLongitude = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const meanAnomaly = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * DEG;
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const centre =
    Math.sin(meanAnomaly) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * meanAnomaly) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * meanAnomaly) * 0.000289;
  const trueLongitude = meanLongitude + centre;
  const omega = (125.04 - 1934.136 * t) * DEG;
  const apparentLongitude = trueLongitude - 0.00569 - 0.00478 * Math.sin(omega);
  const meanObliquity = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega);
  const declDeg = Math.asin(Math.sin(obliquity * DEG) * Math.sin(apparentLongitude * DEG)) / DEG;
  const y = Math.tan((obliquity / 2) * DEG) ** 2;
  const l0 = meanLongitude * DEG;
  const eqTimeMin =
    (4 / DEG) *
    (y * Math.sin(2 * l0) -
      2 * eccentricity * Math.sin(meanAnomaly) +
      4 * eccentricity * y * Math.sin(meanAnomaly) * Math.cos(2 * l0) -
      0.5 * y * y * Math.sin(4 * l0) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly));
  return { declDeg, eqTimeMin };
}

/**
 * The Sun's declination, in degrees, at a Julian day. Positive north: about +23.44°
 * at the June solstice, −23.44° at the December one, zero at the equinoxes.
 */
export function solarDeclinationDeg(julianDay: number): number {
  return sunAt(julianDay).declDeg;
}

/** A place's day of sun: how long it's up, and when it rises and sets, as moments (UTC
 *  milliseconds). Both null in polar night (0 hours) and under a midnight sun (24). */
export interface SunDay {
  hours: number;
  rise: number | null;
  set: number | null;
}

/**
 * The Sun's day at a place on a calendar day: from its upper limb rising to it setting.
 * Null for a string that isn't a date, so a caller can decline rather than compute on
 * garbage.
 *
 * Evaluated at the place's own solar noon rather than at noon in Greenwich: the
 * declination moves up to 0.4° a day, and a place twelve hours from Greenwich would
 * otherwise be read half a day off. Under a minute either way, but it's the honest
 * reading and it costs a subtraction.
 */
export function sunDay(at: LatLon, iso: string): SunDay | null {
  const ms = utcMidnight(iso);
  if (Number.isNaN(ms)) return null;
  // this date's noon in Greenwich, moved to the place's own noon: a degree of
  // longitude is 1/360 of a day, and the Sun reaches the east first
  const jd = ms / DAY_MS + JD_UNIX_EPOCH + 0.5 - at.lon / 360;
  const { declDeg, eqTimeMin } = sunAt(jd);
  const decl = declDeg * DEG;
  const lat = at.lat * DEG;
  const cosHourAngle =
    Math.cos(SUNRISE_ZENITH_DEG * DEG) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl);
  if (cosHourAngle >= 1) return { hours: 0, rise: null, set: null }; // the Sun never clears the horizon
  if (cosHourAngle <= -1) return { hours: 24, rise: null, set: null }; // …or never dips below it
  const hourAngleDeg = Math.acos(cosHourAngle) / DEG;
  // the Sun crosses the place's meridian 4 minutes later per degree west, and the
  // equation of time early or late of that; it rises and sets 4 minutes per degree of
  // hour angle either side
  const noonMin = 720 - 4 * at.lon - eqTimeMin;
  return {
    hours: (2 * hourAngleDeg) / 15,
    rise: ms + (noonMin - 4 * hourAngleDeg) * 60_000,
    set: ms + (noonMin + 4 * hourAngleDeg) * 60_000,
  };
}

/** Hours of daylight at a place on a calendar day: 0 in polar night, 24 under a
 *  midnight sun, null for a string that isn't a date. */
export function daylightHours(at: LatLon, iso: string): number | null {
  return sunDay(at, iso)?.hours ?? null;
}

/**
 * The margin a walking estimate has to leave before the light runs out, in hours.
 *
 * Two, because the walking figure is moving time only (no breaks, no camp chores) and
 * is itself good to about ±20%: a day that walks up to its last hour of light is one
 * that finishes in the dark for many of the people who will walk it. Pitching a tent
 * by headlamp is the thing this exists to flag a week beforehand.
 */
export const DAYLIGHT_MARGIN_H = 2;

/** True when the walking estimate runs past the day's light, less the margin. */
export function lightIsShort(walkingHours: number | undefined, daylight: number | null | undefined): boolean {
  if (walkingHours == null || daylight == null) return false;
  return walkingHours > daylight - DAYLIGHT_MARGIN_H;
}

/**
 * The tip beside a day's sunrise and sunset, as a person says it: where the times are read,
 * how long the light lasts, what they leave out, and, on a walk that runs close to the end of
 * the light (lightIsShort), that it may end in the dark. A day the Sun never sets or never
 * rises on has no length to give.
 */
export function daylightTip(daylight: number | null | undefined, short: boolean): string {
  const lasts = daylight != null && daylight > 0 && daylight < 24 ? `, with ${formatDaylight(daylight)} of daylight` : "";
  const base = `Local times, halfway along the walk${lasts}. Hills and cloud can make it dark sooner.`;
  return short
    ? `${base} The walk leaves under ${DAYLIGHT_MARGIN_H} hours of daylight to spare, so you may finish in the dark.`
    : base;
}

/**
 * "15 h 41 min", to the minute. Not a band like the walking estimate's: this figure
 * is arithmetic on a date and a place, and rounding it would hide precision it has.
 */
export function formatDaylight(hours: number): string {
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
/**
 * "5:58 AM", or "05:58", on the clocks of `timeZone` (an IANA name). The 12- or 24-hour
 * clock is the READER'S, from their locale (Ryan, 2026-12-06: "can we auto do 12/24hr
 * clock for user preference?"): `locale` is left out in the app so the browser's own
 * says, and named in a test so it reads the same everywhere.
 */
export function formatClock(ms: number, timeZone: string, locale?: string): string {
  const key = `${locale ?? ""}|${timeZone}`;
  let f = clocks.get(key);
  if (!f) clocks.set(key, (f = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone })));
  return f.format(ms);
}

/** A day's sunrise and sunset read off the place's clocks, or null when the Sun neither
 *  rises nor sets (polarDay says which). */
export function sunClock(day: SunDay, timeZone: string, locale?: string): { rise: string; set: string } | null {
  if (day.rise == null || day.set == null) return null;
  return { rise: formatClock(day.rise, timeZone, locale), set: formatClock(day.set, timeZone, locale) };
}

/** What a day with no sunrise or no sunset is. */
export const polarDay = (day: SunDay) => (day.hours > 0 ? "Sun up all day" : "No sunrise");

/**
 * A day's sunrise and sunset on the place's clocks: "5:58 AM – 9:24 PM". The two
 * times are what a day is planned around (when to leave, when to be in), where a
 * length of light had to be subtracted from something to mean anything (Ryan,
 * 2026-12-06: "I think we should just do sunrise and sunset times"). Polar days say
 * what they are.
 */
export function formatSunTimes(day: SunDay, timeZone: string, locale?: string): string {
  const c = sunClock(day, timeZone, locale);
  return c ? `${c.rise} – ${c.set}` : polarDay(day);
}
