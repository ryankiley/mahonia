// A trip day's forecast outside the United States, and inside it whenever weather.gov fails
// (shared/forecastDays.ts says when one is shown and why), asked of MET Norway's
// Locationforecast: api.met.no, free and keyless, commercial use allowed,
// data CC BY 4.0 / NLOD ("Data from MET Norway", on the Legal page and in the line's tip).
//
// Its terms, which shape this: a User-Agent that says who is asking and how to reach them,
// coordinates to at most four decimals (ours are two), at most 20 requests a second, and
// never the same question again before its answer's Expires. The route keeps each answer at
// the edge until then, so one point is asked about once however many people look. Asked
// from OUR server, never the browser, so `connect-src 'self'` holds.

import tzLookup from "@photostructure/tz-lookup";
import { readMetForecast, type Forecast } from "../../shared/forecastDays";
import type { PointAsk } from "../../shared/conditions";
import { readResponseCapped } from "./http";

const LOCATIONFORECAST = "https://api.met.no/weatherapi/locationforecast/2.0/complete";
const USER_AGENT = "Mahonia/1.0 (+https://mahonia.app; https://github.com/ryankiley/mahonia)";
const TIMEOUT_MS = 6_000;
// The complete forecast for a point is about 60 KB; a server answering with more than this
// is answering something else.
const MAX_BYTES = 512 * 1024;

/** MET Norway's URL for a point's forecast, the temperatures corrected to its height. */
export function metUrl(at: PointAsk): string {
  const u = new URL(LOCATIONFORECAST);
  u.searchParams.set("lat", String(at.lat));
  u.searchParams.set("lon", String(at.lon));
  if (at.heightM != null) u.searchParams.set("altitude", String(Math.round(at.heightM)));
  return u.toString();
}

/** the zone where a point is, for its local days; UTC where the table has none */
function zoneAt(lat: number, lon: number): string {
  try {
    return tzLookup(lat, lon);
  } catch {
    return "UTC";
  }
}

/**
 * A point's forecast, read into local days, and until when MET Norway asks that it not be
 * asked again (its Expires, or null). Throws on a failed answer, so the route answers 502.
 */
export async function metForecast(at: PointAsk): Promise<{ forecast: Forecast | null; expires: number | null }> {
  const res = await fetch(metUrl(at), {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`met.no answered ${res.status}`);
  const read = await readResponseCapped(res, MAX_BYTES, "reject");
  if (!read.ok || !read.body) throw new Error("met.no’s answer was unreadable");
  const expires = Date.parse(res.headers?.get("expires") ?? "");
  return {
    forecast: readMetForecast(JSON.parse(read.body.toString("utf8")), zoneAt(at.lat, at.lon)),
    expires: Number.isNaN(expires) ? null : expires,
  };
}
