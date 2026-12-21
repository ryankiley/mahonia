// A trip day's forecast inside the United States (shared/forecastDays.ts says when one is
// shown and why), asked of the National Weather Service: api.weather.gov, free, keyless and
// public domain. Its forecast is made on a 2.5 km grid by the office that covers the ground,
// fine enough that a camp's cell sits at about the camp's own height, so it takes no height
// from us; and it is what the day's forecast link opens there (shared/forecast.ts).
//
// Two questions: /points turns the position into the office's grid cell and its time zone,
// then the cell's gridpoint data gives the highs, lows, what falls, the sky cover and the
// weather (its thunderstorms) as series over periods. A third, asked beside them, is the
// alerts in force at the point (shared/forecastDays.ts readNwsAlerts says which are kept); a
// failure there costs only the alerts, and the answer then says no Expires, so the route
// keeps it at the edge no longer than it must.
// Its terms ask only for a User-Agent that says who is asking. The cell's answer carries an
// Expires (about an hour on), which the route keeps at the edge. A failure here is not the
// route's failure: the route asks MET Norway instead (server/api/forecast.get.ts). Asked
// from OUR server, never the browser, so `connect-src 'self'` holds.

import { readNwsAlerts, readNwsForecast, type Forecast } from "../../shared/forecastDays";
import type { PointAsk } from "../../shared/conditions";
import { readResponseCapped } from "./http";

const POINTS = "https://api.weather.gov/points/";
const GRIDPOINTS = "https://api.weather.gov/gridpoints/";
const ALERTS = "https://api.weather.gov/alerts/active?point=";
const USER_AGENT = "Mahonia/1.0 (+https://mahonia.app; https://github.com/ryankiley/mahonia)";
// for all three questions together, so a slow weather.gov leaves time to ask MET Norway
const TIMEOUT_MS = 6_000;
// A cell's gridpoint data is about 250 KB; a server answering with more than this is
// answering something else.
const MAX_BYTES = 1024 * 1024;

async function askWeatherGov(url: string, signal: AbortSignal): Promise<{ json: unknown; expires: number | null }> {
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/geo+json" }, signal });
  if (!res.ok) throw new Error(`weather.gov answered ${res.status}`);
  const read = await readResponseCapped(res, MAX_BYTES, "reject");
  if (!read.ok || !read.body) throw new Error("weather.gov’s answer was unreadable");
  const expires = Date.parse(res.headers?.get("expires") ?? "");
  return { json: JSON.parse(read.body.toString("utf8")), expires: Number.isNaN(expires) ? null : expires };
}

/**
 * A point's forecast from the National Weather Service, read into the cell's local days with
 * the alerts in force there, and until when its answer holds: its Expires, or null when it
 * has none or the alerts failed to come. Throws on any failed answer about the forecast, and
 * on a point weather.gov doesn't forecast (it answers 404 off its grids), so the route can
 * ask MET Norway instead.
 */
export async function nwsForecast(at: PointAsk): Promise<{ forecast: Forecast | null; expires: number | null }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // weather.gov takes at most four decimals, and ours are two
  const where = `${at.lat},${at.lon}`;
  // asked first and beside the rest, its failure caught here so it can't fail the forecast
  const alerts = askWeatherGov(`${ALERTS}${where}`, signal).then(
    (a) => a.json,
    () => null,
  );
  const point = await askWeatherGov(`${POINTS}${where}`, signal);
  const props = (point.json as { properties?: { forecastGridData?: unknown; timeZone?: unknown } } | null)?.properties;
  const cell = typeof props?.forecastGridData === "string" ? props.forecastGridData : "";
  // the cell's address comes from the answer, so it is only followed on weather.gov's own grid
  if (!cell.startsWith(GRIDPOINTS)) throw new Error("weather.gov named no grid cell");
  const zone = typeof props?.timeZone === "string" ? props.timeZone : "UTC";
  const grid = await askWeatherGov(cell, signal);
  const forecast = readNwsForecast(grid.json, zone);
  const alertsJson = await alerts;
  const read = alertsJson == null ? [] : readNwsAlerts(alertsJson, zone);
  return {
    forecast: forecast && read.length ? { ...forecast, alerts: read } : forecast,
    expires: alertsJson == null ? null : grid.expires,
  };
}
