import { createError, defineEventHandler, getQuery, setHeader } from "h3";
import { shiftIsoDate } from "../../shared/calendar";
import { readPastAsk } from "../../shared/pastWeather";
import { pastWeather } from "../utils/conditions";
import { setNoIndex } from "../utils/http";
import { rateLimit } from "../utils/rateLimit";

// `?lat=&lon=&date=YYYY-MM-DD&height=`: what a trip day that's over had where it ended
// (shared/pastWeather.ts), for its line. Public and read-only, like the conditions beside it.
//
// A MONTH AT THE EDGE, once the archive's own figures are in: the past doesn't change. For
// the last SETTLING_DAYS the archive answers from the weather models until the ERA5
// reanalysis replaces them, so those answers are kept a day, and the new figures are read
// when they come. A day the archive has nothing for yet is asked again within the hour. A
// failure is never cached: it answers 502, and the day shows nothing until it's asked again.
const SETTLING_DAYS = 7;
const SETTLED = "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=2592000";
const SETTLING = "public, max-age=3600, s-maxage=86400";
const MISSING = "public, max-age=600, s-maxage=3600";

export default defineEventHandler(async (event) => {
  // before anything that sets a cache header, so a 429 is never cached at the edge
  await rateLimit(event, "past-weather");
  setNoIndex(event);

  const ask = readPastAsk(getQuery(event));
  if (!ask) throw createError({ statusCode: 400, statusMessage: "A point and a date are needed" });

  let day;
  try {
    day = await pastWeather(ask);
  } catch {
    throw createError({ statusCode: 502, statusMessage: "Past weather is unavailable" });
  }
  // today in Greenwich: a few hours either way don't matter over a week
  const settled = shiftIsoDate(ask.date, SETTLING_DAYS) < new Date().toISOString().slice(0, 10);
  setHeader(event, "Cache-Control", !day ? MISSING : settled ? SETTLED : SETTLING);
  return { day };
});
