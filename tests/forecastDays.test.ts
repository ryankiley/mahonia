import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/forecast.get";
import { metForecast, metUrl } from "../server/utils/metForecast";
import { shiftIsoDate } from "../shared/calendar";
import type { TypicalConditions } from "../shared/conditions";
import { forecastLine, forecastTip, inForecastRange, readMetForecast, type ForecastDay } from "../shared/forecastDays";
import { jsonResponse, makeEvent, stubFetch } from "./helpers/http";

// A trip day's forecast, for a day close enough to have one: MET Norway's point forecast
// read into the days as they're lived where the camp is, and said in the day's line. The
// network is stubbed.

vi.mock("../server/utils/rateLimit", () => ({ rateLimit: async () => {} }));

afterEach(() => vi.unstubAllGlobals());

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");

/** MET Norway's shape: `hourly` steps an hour apart from `from`, then six-hourly ones. */
function met({
  from,
  hourly,
  sixHourly = 0,
  temp = (_i: number) => 10,
  rain = (_i: number) => 0,
}: {
  from: string;
  hourly: number;
  sixHourly?: number;
  temp?: (i: number) => number;
  rain?: (i: number) => number;
}) {
  const start = Date.parse(from);
  const steps: unknown[] = [];
  for (let i = 0; i < hourly; i++) {
    steps.push({
      time: iso(start + i * HOUR),
      data: {
        instant: { details: { air_temperature: temp(i) } },
        next_1_hours: { details: { precipitation_amount: rain(i) } },
        // an hourly step carries its next six hours too, which must not be counted again
        next_6_hours: { details: { air_temperature_min: -40, air_temperature_max: 40, precipitation_amount: 99 } },
      },
    });
  }
  for (let j = 0; j < sixHourly; j++) {
    const at = start + hourly * HOUR + j * 6 * HOUR;
    steps.push({
      time: iso(at),
      data: {
        instant: { details: { air_temperature: 0 } },
        next_6_hours: { details: { air_temperature_min: 2 + j, air_temperature_max: 12 + j, precipitation_amount: 1.5 } },
      },
    });
  }
  return { properties: { meta: { updated_at: "2027-07-12T05:17:11Z" }, timeseries: steps } };
}

describe("reading MET Norway's forecast into days", () => {
  it("makes a day of the hours as they're lived where the camp is", () => {
    // midnight to midnight in Chamonix in July is 22:00 to 22:00 in Greenwich
    const got = readMetForecast(
      met({ from: "2027-07-13T22:00:00Z", hourly: 24, temp: (i) => 6 + i / 2, rain: (i) => (i < 4 ? 0.5 : 0) }),
      "Europe/Paris",
    );
    expect(got).toEqual({
      madeAt: "2027-07-12T05:17:11Z",
      days: [{ date: "2027-07-14", lowC: 6, highC: 17.5, wetMm: 2 }],
    });
  });

  it("takes a six-hour step's own low, high and rain, on the date its middle falls on", () => {
    // four six-hour steps from local midnight (UTC 22:00), the whole local day
    const got = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 0, sixHourly: 4 }), "Europe/Paris");
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 2, highC: 15, wetMm: 6 }]);
  });

  it("goes from the hourly steps to the six-hourly ones without counting an hour twice", () => {
    const got = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 12, sixHourly: 2, rain: () => 0.25 }), "Europe/Paris");
    // twelve hours of 0.25 mm, then two six-hour steps of 1.5 mm; the hourly steps' own
    // next-six-hours (99 mm, 40°C) never come into it
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 2, highC: 13, wetMm: 6 }]);
  });

  it("leaves out a day it covers less than half of, rather than guess at it", () => {
    const got = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 35 }), "Europe/Paris");
    expect(got?.days.map((d) => d.date)).toEqual(["2027-07-14"]);
    const more = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 36 }), "Europe/Paris");
    expect(more?.days.map((d) => d.date)).toEqual(["2027-07-14", "2027-07-15"]);
  });

  it("reads days in Greenwich where the zone is unknown, and nothing out of an answer that isn't one", () => {
    expect(readMetForecast(met({ from: "2027-07-14T00:00:00Z", hourly: 24 }), "Not/AZone")?.days.map((d) => d.date)).toEqual([
      "2027-07-14",
    ]);
    expect(readMetForecast({ properties: { timeseries: [] } }, "UTC")).toBeNull();
    expect(readMetForecast(null, "UTC")).toBeNull();
  });
});

describe("which days ask", () => {
  it("are today to nine days on", () => {
    const within = (date: string) => inForecastRange(date, "2027-07-10", shiftIsoDate);
    expect(["2027-07-09", "2027-07-10", "2027-07-19", "2027-07-20"].map(within)).toEqual([false, true, true, false]);
  });
});

describe("in words", () => {
  const day = (over: Partial<ForecastDay> = {}): ForecastDay => ({ date: "2027-07-14", lowC: 5.2, highC: 14.4, wetMm: 6.3, ...over });

  it("says the forecast's range and what will fall, in the list's system", () => {
    expect(forecastLine(day(), "km")).toBe("Forecast 5–14°C, 6 mm of rain");
    expect(forecastLine(day(), "mi")).toBe("Forecast 41–58°F, 0.2 in of rain");
    expect(forecastLine(day({ wetMm: 0.8 }), "km")).toBe("Forecast 5–14°C, dry");
    expect(forecastLine(day({ wetMm: 1.1 }), "mi")).toBe("Forecast 41–58°F, 0.1 in of rain");
    expect(forecastLine(day({ lowC: -2, highC: 3 }), "km")).toBe("Forecast \u22122 to 3°C, 6 mm of rain or snow");
  });

  it("says whose forecast it is, for when and where, when it was made, and what the date usually is", () => {
    const typical: TypicalConditions = { from: 2016, to: 2025, lowC: 7.4, highC: 20.6, coldC: 3.2, wetShare: 0.33 };
    expect(forecastTip(day(), "2027-07-12T05:17:11Z", "km", "1,560 m", typical)).toMatch(
      /^MET Norway’s forecast for July 14 where the day ends, at 1,560 m, made Jul 1[12],? (at )?\d{1,2}:\d\d\s[AP]M\. Usually 7–21°C, rain 1 day in 3 on this date\.$/,
    );
    expect(forecastTip(day(), "2027-07-12T05:17:11Z", "km", null, null)).toMatch(/^MET Norway’s forecast for July 14 where the day ends, made [^.]+\.$/);
  });
});

describe("asking MET Norway", () => {
  it("asks for a point at its height, to two decimals", () => {
    const u = new URL(metUrl({ lat: 45.85, lon: 6.75, heightM: 1560 }));
    expect(u.origin + u.pathname).toBe("https://api.met.no/weatherapi/locationforecast/2.0/complete");
    expect(Object.fromEntries(u.searchParams)).toEqual({ lat: "45.85", lon: "6.75", altitude: "1560" });
    expect(new URL(metUrl({ lat: 45.85, lon: 6.75 })).searchParams.has("altitude")).toBe(false);
  });

  it("says who is asking, reads the days where the point is, and keeps the answer's Expires", async () => {
    let agent = "";
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      agent = new Headers(init.headers).get("user-agent") ?? "";
      return { ...jsonResponse(met({ from: "2027-07-13T22:00:00Z", hourly: 24 })), headers: new Headers({ expires: "Mon, 12 Jul 2027 06:00:00 GMT" }) } as Response;
    });
    const got = await metForecast({ lat: 45.85, lon: 6.75, heightM: 1560 });
    expect(agent).toMatch(/^Mahonia\/1\.0 \(\+https:\/\/mahonia\.app/);
    expect(got.forecast?.days.map((d) => d.date)).toEqual(["2027-07-14"]);
    expect(got.expires).toBe(Date.parse("2027-07-12T06:00:00Z"));
  });
});

describe("the forecast route", () => {
  const get = (qs: string) => {
    const event = makeEvent(`/api/forecast?${qs}`);
    return { event, answer: handler(event) };
  };
  const answering = (expires: number) =>
    vi.stubGlobal("fetch", async () => ({
      ...jsonResponse(met({ from: "2027-07-13T22:00:00Z", hourly: 24 })),
      headers: new Headers({ expires: new Date(expires).toUTCString() }),
    }));

  it("answers the days and keeps them at the edge until the forecast expires", async () => {
    answering(Date.now() + 2 * HOUR);
    const { event, answer } = get("lat=45.8466&lon=6.7533&height=1558");
    expect((await answer).forecast?.days).toHaveLength(1);
    const edge = Number(/s-maxage=(\d+)/.exec(String(event.node.res.getHeader("cache-control")))?.[1]);
    expect(edge).toBeGreaterThan(7_100);
    expect(edge).toBeLessThanOrEqual(7_200);
  });

  it("keeps an answer at least half an hour and at most three", async () => {
    answering(Date.now() - HOUR);
    const soon = get("lat=45.85&lon=6.75");
    await soon.answer;
    expect(String(soon.event.node.res.getHeader("cache-control"))).toContain("s-maxage=1800");
    answering(Date.now() + 24 * HOUR);
    const late = get("lat=45.85&lon=6.75");
    await late.answer;
    expect(String(late.event.node.res.getHeader("cache-control"))).toContain("s-maxage=10800");
  });

  it("asks at the point rounded again here, whatever the browser sent", async () => {
    const fetched = stubFetch(() => jsonResponse(met({ from: "2027-07-13T22:00:00Z", hourly: 24 })));
    await get("lat=45.8466&lon=6.7533&height=1558").answer;
    expect(Object.fromEntries(new URL(fetched[0]!).searchParams)).toEqual({ lat: "45.85", lon: "6.75", altitude: "1560" });
  });

  it("refuses a question without a point, and answers a failure with 502 and caches nothing", async () => {
    const fetched = stubFetch(() => null);
    await expect(get("lat=45.85").answer).rejects.toMatchObject({ statusCode: 400 });
    expect(fetched).toEqual([]);
    const { event, answer } = get("lat=45.85&lon=6.75");
    await expect(answer).rejects.toMatchObject({ statusCode: 502 });
    expect(event.node.res.getHeader("cache-control")).toBeUndefined();
  });
});
