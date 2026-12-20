import { createError, defineEventHandler, getQuery, setHeader } from "h3";
import { readPointAsk } from "../../shared/conditions";
import { setNoIndex } from "../utils/http";
import { metForecast } from "../utils/metForecast";
import { rateLimit } from "../utils/rateLimit";

// `?lat=&lon=&height=`: the next nine days' forecast where a trip day ends, by local day
// (shared/forecastDays.ts), for the days close enough to have one. Public and read-only,
// like the conditions beside it.
//
// AT THE EDGE UNTIL IT EXPIRES. MET Norway asks that a point not be asked about again
// before its answer's Expires (half an hour to a few hours on), so that is how long the
// edge keeps it, and never less than half an hour. A failure is never cached: it answers
// 502, and the day keeps its typical line.
const MIN_EDGE_S = 1_800;
const MAX_EDGE_S = 10_800;

export default defineEventHandler(async (event) => {
  // before anything that sets a cache header, so a 429 is never cached at the edge
  await rateLimit(event, "forecast");
  setNoIndex(event);

  const ask = readPointAsk(getQuery(event));
  if (!ask) throw createError({ statusCode: 400, statusMessage: "A point is needed" });

  let answer;
  try {
    answer = await metForecast(ask);
  } catch {
    throw createError({ statusCode: 502, statusMessage: "The forecast is unavailable" });
  }
  const untilExpires = answer.expires == null ? 0 : Math.ceil((answer.expires - Date.now()) / 1000);
  const edge = Math.min(MAX_EDGE_S, Math.max(MIN_EDGE_S, untilExpires));
  setHeader(event, "Cache-Control", `public, max-age=600, s-maxage=${edge}`);
  return { forecast: answer.forecast };
});
