import { createError, defineEventHandler, getQuery, setHeader } from "h3";
import { readPointAsk, type PointAsk } from "../../shared/conditions";
import { inNwsCoverage } from "../../shared/forecast";
import type { Forecast } from "../../shared/forecastDays";
import { setNoIndex } from "../utils/http";
import { metForecast } from "../utils/metForecast";
import { nwsForecast } from "../utils/nwsForecast";
import { rateLimit } from "../utils/rateLimit";

// `?lat=&lon=&height=`: the forecast where a trip day ends, by local day
// (shared/forecastDays.ts), for the days close enough to have one. Public and read-only,
// like the conditions beside it.
//
// WHOSE FORECAST. The National Weather Service's where weather.gov forecasts the point (the
// same test the day's forecast link uses, shared/forecast.ts), MET Norway's everywhere else,
// and MET Norway's too whenever weather.gov fails or has no days, so a US day still gets a
// forecast on weather.gov's bad afternoons. The answer says whose it is.
//
// AT THE EDGE UNTIL IT EXPIRES. Both say how long an answer holds (MET Norway asks that a
// point not be asked about again before then), half an hour to a few hours on, so that is
// how long the edge keeps it, and never less than half an hour. A failure is never cached:
// it answers 502, and the day keeps its typical line. A US point's answer carries the
// warnings in force there too (server/utils/nwsForecast.ts); one whose warnings didn't come,
// weather.gov's alerts failing or its forecast falling back to MET Norway's, is kept only the
// half hour, so a warning missed is asked about again soon.
const MIN_EDGE_S = 1_800;
const MAX_EDGE_S = 10_800;

async function forecastAt(ask: PointAsk): Promise<{ forecast: Forecast | null; expires: number | null; alertsFailed: boolean }> {
  if (inNwsCoverage(ask)) {
    try {
      const nws = await nwsForecast(ask);
      if (nws.forecast?.days.length) return nws;
    } catch {
      // MET Norway's, below
    }
    // a US point answered without weather.gov has no warnings, which it may well have
    return { ...(await metForecast(ask)), alertsFailed: true };
  }
  return { ...(await metForecast(ask)), alertsFailed: false };
}

export default defineEventHandler(async (event) => {
  // before anything that sets a cache header, so a 429 is never cached at the edge
  await rateLimit(event, "forecast");
  setNoIndex(event);

  const ask = readPointAsk(getQuery(event));
  if (!ask) throw createError({ statusCode: 400, statusMessage: "A point is needed" });

  let answer;
  try {
    answer = await forecastAt(ask);
  } catch {
    throw createError({ statusCode: 502, statusMessage: "The forecast is unavailable" });
  }
  const untilExpires = answer.expires == null ? 0 : Math.ceil((answer.expires - Date.now()) / 1000);
  const edge = answer.alertsFailed ? MIN_EDGE_S : Math.min(MAX_EDGE_S, Math.max(MIN_EDGE_S, untilExpires));
  setHeader(event, "Cache-Control", `public, max-age=600, s-maxage=${edge}`);
  return { forecast: answer.forecast };
});
