import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/forecast.get";
import { metForecast, metUrl } from "../server/utils/metForecast";
import { nwsForecast } from "../server/utils/nwsForecast";
import { shiftIsoDate } from "../shared/calendar";
import type { TypicalConditions } from "../shared/conditions";
import {
  forecastLine,
  forecastReach,
  forecastTip,
  inForecastRange,
  readMetForecast,
  readNwsForecast,
  type ForecastDay,
} from "../shared/forecastDays";
import { jsonResponse, makeEvent, stubFetch } from "./helpers/http";

// A trip day's forecast, for a day close enough to have one: the National Weather Service's
// inside the US and MET Norway's elsewhere (and when weather.gov fails), read into the days
// as they're lived where the camp is, and said in the day's line. The network is stubbed.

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
      source: "met",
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

/** weather.gov's gridpoint shape: series of [ISO interval, value], in its units. */
function nws({
  highs = [],
  lows = [],
  wet = [],
  tempUnit = "wmoUnit:degC",
}: {
  highs?: [string, number][];
  lows?: [string, number][];
  wet?: [string, number][];
  tempUnit?: string;
}) {
  const series = (uom: string, values: [string, number][]) => ({ uom, values: values.map(([validTime, value]) => ({ validTime, value })) });
  return {
    properties: {
      updateTime: "2027-07-12T13:41:02+00:00",
      maxTemperature: series(tempUnit, highs),
      minTemperature: series(tempUnit, lows),
      quantitativePrecipitation: series("wmoUnit:mm", wet),
    },
  };
}
// July 14 in the Sierra (Pacific daylight time, UTC-7): the night before's low, the day's high,
// and four six-hour periods of rain from local midnight
const JULY_14 = nws({
  lows: [["2027-07-14T02:00:00+00:00/PT14H", 4.2]],
  highs: [["2027-07-14T14:00:00+00:00/PT13H", 23.9]],
  wet: [
    ["2027-07-14T07:00:00+00:00/PT6H", 0],
    ["2027-07-14T13:00:00+00:00/PT6H", 0],
    ["2027-07-14T19:00:00+00:00/PT6H", 2.5],
    ["2027-07-15T01:00:00+00:00/PT6H", 0.5],
  ],
});

/** weather.gov's answer for a point: its grid cell and that cell's zone */
const NWS_POINT = { properties: { forecastGridData: "https://api.weather.gov/gridpoints/HNX/76,147", timeZone: "America/Los_Angeles" } };

describe("reading the National Weather Service's forecast into days", () => {
  it("takes the night's low on the morning it ends, the day's high, and what falls between local midnights", () => {
    expect(readNwsForecast(JULY_14, "America/Los_Angeles")).toEqual({
      source: "nws",
      madeAt: "2027-07-12T13:41:02+00:00",
      days: [{ date: "2027-07-14", lowC: 4.2, highC: 23.9, wetMm: 3 }],
    });
  });

  it("shares a period of rain over the hours it covers, across midnight", () => {
    const got = readNwsForecast(
      nws({
        lows: [
          ["2027-07-14T02:00:00+00:00/PT14H", 4],
          ["2027-07-15T02:00:00+00:00/PT14H", 5],
        ],
        highs: [
          ["2027-07-14T14:00:00+00:00/PT13H", 20],
          ["2027-07-15T14:00:00+00:00/PT13H", 21],
        ],
        // from local midnight on, the last six hours straddling the next midnight but one
        wet: [
          ["2027-07-14T07:00:00+00:00/P1DT3H", 0],
          ["2027-07-15T10:00:00+00:00/PT9H", 0],
          ["2027-07-15T19:00:00+00:00/PT9H", 0],
          ["2027-07-16T04:00:00+00:00/PT6H", 6],
        ],
      }),
      "America/Los_Angeles",
    );
    expect(got?.days).toEqual([
      { date: "2027-07-14", lowC: 4, highC: 20, wetMm: 0 },
      { date: "2027-07-15", lowC: 5, highC: 21, wetMm: 3 },
    ]);
  });

  it("leaves out the fragments at the forecast's edges and a day it has too few hours of rain for", () => {
    const got = readNwsForecast(
      nws({
        // a fragment of an afternoon and one of an evening, each of which would be the 15th's
        highs: [
          ["2027-07-15T14:00:00+00:00/PT13H", 21],
          ["2027-07-15T23:00:00+00:00/PT4H", 30],
          ["2027-07-16T14:00:00+00:00/PT13H", 22],
        ],
        lows: [
          ["2027-07-15T02:00:00+00:00/PT14H", 5],
          ["2027-07-16T02:00:00+00:00/PT3H", -10],
          ["2027-07-16T02:00:00+00:00/PT14H", 6],
        ],
        // the whole of July 15, and only six hours of July 16
        wet: [["2027-07-15T07:00:00+00:00/P1DT6H", 0]],
      }),
      "America/Los_Angeles",
    );
    expect(got?.days).toEqual([{ date: "2027-07-15", lowC: 5, highC: 21, wetMm: 0 }]);
  });

  it("reads nothing out of an answer in other units, or one that isn't an answer", () => {
    expect(readNwsForecast(nws({ tempUnit: "wmoUnit:degF" }), "America/Los_Angeles")).toBeNull();
    expect(readNwsForecast({ properties: {} }, "America/Los_Angeles")).toBeNull();
    expect(readNwsForecast(null, "UTC")).toBeNull();
  });
});

describe("which days ask", () => {
  it("are today to a week on where weather.gov forecasts, and to nine days on elsewhere", () => {
    const tuolumne = forecastReach({ lat: 37.87, lon: -119.36 });
    const chamonix = forecastReach({ lat: 45.92, lon: 6.87 });
    expect([tuolumne, chamonix]).toEqual([7, 9]);
    const within = (date: string, reach: number) => inForecastRange(date, "2027-07-10", shiftIsoDate, reach);
    expect(["2027-07-09", "2027-07-10", "2027-07-17", "2027-07-18"].map((d) => within(d, tuolumne))).toEqual([false, true, true, false]);
    expect(["2027-07-19", "2027-07-20"].map((d) => within(d, chamonix))).toEqual([true, false]);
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
    expect(forecastTip(day(), { source: "met", madeAt: "2027-07-12T05:17:11Z" }, "km", "1,560 m", typical)).toMatch(
      /^MET Norway’s forecast for July 14 where the day ends, at 1,560 m, made Jul 1[12],? (at )?\d{1,2}:\d\d\s[AP]M\. Usually 7–21°C, rain 1 day in 3 on this date\.$/,
    );
    expect(forecastTip(day(), { source: "met", madeAt: "2027-07-12T05:17:11Z" }, "km", null, null)).toMatch(
      /^MET Norway’s forecast for July 14 where the day ends, made [^.]+\.$/,
    );
    expect(forecastTip(day(), { source: "nws", madeAt: "2027-07-12T13:41:02+00:00" }, "mi", "8,690 ft", null)).toMatch(
      /^The National Weather Service’s forecast for July 14 where the day ends, at 8,690 ft, made [^.]+\.$/,
    );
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

describe("asking the National Weather Service", () => {
  it("finds the point's grid cell, reads its days in the cell's zone, and keeps the cell's Expires", async () => {
    const asked: { url: string; agent: string; accept: string }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      asked.push({ url, agent: h.get("user-agent") ?? "", accept: h.get("accept") ?? "" });
      const body = url.includes("/points/") ? NWS_POINT : JULY_14;
      return { ...jsonResponse(body), headers: new Headers({ expires: "Mon, 12 Jul 2027 14:41:02 GMT" }) } as Response;
    });
    const got = await nwsForecast({ lat: 37.87, lon: -119.36, heightM: 2650 });
    expect(asked.map((a) => a.url)).toEqual(["https://api.weather.gov/points/37.87,-119.36", "https://api.weather.gov/gridpoints/HNX/76,147"]);
    expect(asked.every((a) => /^Mahonia\/1\.0 \(\+https:\/\/mahonia\.app/.test(a.agent) && a.accept === "application/geo+json")).toBe(true);
    expect(got.forecast?.source).toBe("nws");
    expect(got.forecast?.days.map((d) => d.date)).toEqual(["2027-07-14"]);
    expect(got.expires).toBe(Date.parse("2027-07-12T14:41:02Z"));
  });

  it("follows a grid cell only on weather.gov, and fails a point it doesn't forecast", async () => {
    const fetched = stubFetch(() => jsonResponse({ properties: { forecastGridData: "https://elsewhere.example/gridpoints/HNX/76,147" } }));
    await expect(nwsForecast({ lat: 37.87, lon: -119.36 })).rejects.toThrow();
    expect(fetched).toHaveLength(1);
    stubFetch(() => ({ ...jsonResponse({ status: 404 }), ok: false, status: 404 }));
    await expect(nwsForecast({ lat: 37.87, lon: -119.36 })).rejects.toThrow();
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

  it("asks weather.gov about a point it forecasts, and MET Norway nothing", async () => {
    const fetched = stubFetch((url) => jsonResponse(url.includes("/points/") ? NWS_POINT : JULY_14));
    const got = await get("lat=37.8731&lon=-119.3577&height=2650").answer;
    expect(got.forecast?.source).toBe("nws");
    expect(fetched.length).toBe(2);
    expect(fetched.every((u) => u.startsWith("https://api.weather.gov/"))).toBe(true);
  });

  it("asks MET Norway when weather.gov fails or has no days, and never weather.gov elsewhere", async () => {
    const metDays = met({ from: "2027-07-13T22:00:00Z", hourly: 24 });
    const failing = stubFetch((url) => (url.startsWith("https://api.weather.gov/") ? null : jsonResponse(metDays)));
    expect((await get("lat=37.87&lon=-119.36&height=2650").answer).forecast?.source).toBe("met");
    expect(failing.at(-1)).toMatch(/^https:\/\/api\.met\.no\/.*altitude=2650/);
    const empty = stubFetch((url) => jsonResponse(url.includes("/points/") ? NWS_POINT : url.includes("weather.gov") ? nws({}) : metDays));
    expect((await get("lat=37.87&lon=-119.36").answer).forecast?.source).toBe("met");
    expect(empty).toHaveLength(3);
    const abroad = stubFetch(() => jsonResponse(metDays));
    await get("lat=45.85&lon=6.75").answer;
    expect(abroad.every((u) => u.startsWith("https://api.met.no/"))).toBe(true);
  });

  it("refuses a question without a point, and answers a failure with 502 and caches nothing", async () => {
    const fetched = stubFetch(() => null);
    await expect(get("lat=45.85").answer).rejects.toMatchObject({ statusCode: 400 });
    expect(fetched).toEqual([]);
    for (const qs of ["lat=45.85&lon=6.75", "lat=37.87&lon=-119.36"]) {
      const { event, answer } = get(qs);
      await expect(answer).rejects.toMatchObject({ statusCode: 502 });
      expect(event.node.res.getHeader("cache-control")).toBeUndefined();
    }
  });
});
