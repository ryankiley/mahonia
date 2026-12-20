import { createError, defineEventHandler, getQuery, setHeader } from "h3";
import { readConditionsAsk } from "../../shared/conditions";
import { setNoIndex } from "../utils/http";
import { typicalConditions } from "../utils/conditions";
import { rateLimit } from "../utils/rateLimit";

// `?lat=&lon=&date=MM-DD&height=`: what that date is usually like there, from past years'
// weather (shared/conditions.ts), for a trip day's line. Public and read-only, like the
// place search: a list doesn't need an account or a server row to get it.
//
// A MONTH AT THE EDGE. Ten years of the past don't change from one day to the next, and
// every miss here is ten calls to a free service we're asked to be fair to, so the same
// point, height and date answer from the edge for thirty days. A failure is never cached:
// it answers 502, and the day shows nothing until it's asked again.
export default defineEventHandler(async (event) => {
  // before anything that sets a cache header, so a 429 is never cached at the edge
  await rateLimit(event, "conditions");
  setNoIndex(event);

  const ask = readConditionsAsk(getQuery(event));
  if (!ask) throw createError({ statusCode: 400, statusMessage: "A point and a date are needed" });

  let conditions;
  try {
    conditions = await typicalConditions(ask);
  } catch {
    throw createError({ statusCode: 502, statusMessage: "Past weather is unavailable" });
  }
  setHeader(event, "Cache-Control", "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=2592000");
  return { conditions };
});
