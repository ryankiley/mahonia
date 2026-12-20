import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/forecast.get";
import { metForecast, metUrl } from "../server/utils/metForecast";
import { nwsForecast } from "../server/utils/nwsForecast";
import { shiftIsoDate } from "../shared/calendar";
import {
  alertLine,
  forecastFalls,
  forecastLine,
  forecastLook,
  forecastShownLine,
  forecastReach,
  inForecastRange,
  readMetForecast,
  readNwsAlerts,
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
  cloud,
  symbol = () => "cloudy",
  sixCloud,
  sixSymbol = () => "cloudy",
}: {
  from: string;
  hourly: number;
  sixHourly?: number;
  temp?: (i: number) => number;
  rain?: (i: number) => number;
  /** an hourly step's cloud cover, percent; none given, none in the answer */
  cloud?: (i: number) => number;
  symbol?: (i: number) => string;
  sixCloud?: (j: number) => number;
  sixSymbol?: (j: number) => string;
}) {
  const start = Date.parse(from);
  const steps: unknown[] = [];
  for (let i = 0; i < hourly; i++) {
    steps.push({
      time: iso(start + i * HOUR),
      data: {
        instant: { details: { air_temperature: temp(i), ...(cloud ? { cloud_area_fraction: cloud(i) } : {}) } },
        next_1_hours: { summary: { symbol_code: symbol(i) }, details: { precipitation_amount: rain(i) } },
        // an hourly step carries its next six hours too, which must not be counted again
        next_6_hours: {
          summary: { symbol_code: "heavyrainandthunder" },
          details: { air_temperature_min: -40, air_temperature_max: 40, precipitation_amount: 99 },
        },
      },
    });
  }
  for (let j = 0; j < sixHourly; j++) {
    const at = start + hourly * HOUR + j * 6 * HOUR;
    steps.push({
      time: iso(at),
      data: {
        instant: { details: { air_temperature: 0, ...(sixCloud ? { cloud_area_fraction: sixCloud(j) } : {}) } },
        next_6_hours: {
          summary: { symbol_code: sixSymbol(j) },
          details: { air_temperature_min: 2 + j, air_temperature_max: 12 + j, precipitation_amount: 1.5 },
        },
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

  // from local midnight in Chamonix, so an hourly step's index is its hour there
  it("reads a day's sky over its daytime, 8 AM to 6 PM, and its thunder in any hour", () => {
    const got = readMetForecast(
      met({
        from: "2027-07-13T22:00:00Z",
        hourly: 24,
        // clear from 8 to 1, overcast from 1 to 6, and overcast all night, which isn't counted
        cloud: (i) => (i >= 8 && i < 13 ? 0 : 100),
        symbol: (i) => (i === 21 ? "rainshowersandthunder_night" : "cloudy"),
      }),
      "Europe/Paris",
    );
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 10, highC: 10, wetMm: 0, cloudPct: 50, thunder: true }]);
  });

  it("holds a six-hour step's cloud until the next, and reads its thunder from its own six hours", () => {
    // steps at local midnight, 6 AM, noon and 6 PM: 8 to noon is the 6 AM step's, noon to 6 the noon step's
    const got = readMetForecast(
      met({
        from: "2027-07-13T22:00:00Z",
        hourly: 0,
        sixHourly: 4,
        sixCloud: (j) => [100, 20, 40, 100][j]!,
        sixSymbol: (j) => (j === 2 ? "lightrainandthunder" : "partlycloudy_day"),
      }),
      "Europe/Paris",
    );
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 2, highC: 15, wetMm: 6, cloudPct: 32, thunder: true }]);
  });

  it("gives a day no sky when the forecast covers too little of its daytime", () => {
    // from local midnight, to 1 PM (five daytime hours) and to noon (four)
    const five = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 13, cloud: () => 70 }), "Europe/Paris");
    expect(five?.days.map((d) => d.cloudPct)).toEqual([70]);
    const four = readMetForecast(met({ from: "2027-07-13T22:00:00Z", hourly: 12, cloud: () => 70 }), "Europe/Paris");
    expect(four?.days).toEqual([{ date: "2027-07-14", lowC: 10, highC: 10, wetMm: 0 }]);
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
  sky,
  skyUnit = "wmoUnit:percent",
  weather = [],
}: {
  highs?: [string, number][];
  lows?: [string, number][];
  wet?: [string, number][];
  tempUnit?: string;
  sky?: [string, number][];
  skyUnit?: string;
  weather?: [string, { coverage: string | null; weather: string | null }[]][];
}) {
  const series = <T>(uom: string | undefined, values: [string, T][]) => ({ uom, values: values.map(([validTime, value]) => ({ validTime, value })) });
  return {
    properties: {
      updateTime: "2027-07-12T13:41:02+00:00",
      maxTemperature: series(tempUnit, highs),
      minTemperature: series(tempUnit, lows),
      quantitativePrecipitation: series("wmoUnit:mm", wet),
      ...(sky ? { skyCover: series(skyUnit, sky) } : {}),
      weather: series(undefined, weather),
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

  // July 14 in the Sierra: 8 AM there is 15:00 in Greenwich
  const JULY_14_SKY = {
    lows: [["2027-07-14T02:00:00+00:00/PT14H", 4.2]] as [string, number][],
    highs: [["2027-07-14T14:00:00+00:00/PT13H", 23.9]] as [string, number][],
    wet: [["2027-07-14T07:00:00+00:00/P1D", 0]] as [string, number][],
    // overcast till 8, a few clouds till 1, then mostly cloudy
    sky: [
      ["2027-07-14T07:00:00+00:00/PT8H", 100],
      ["2027-07-14T15:00:00+00:00/PT5H", 10],
      ["2027-07-14T20:00:00+00:00/PT5H", 90],
    ] as [string, number][],
  };

  it("reads a day's sky over its daytime, and thunderstorms at least as likely as not", () => {
    const got = readNwsForecast(
      nws({
        ...JULY_14_SKY,
        weather: [
          ["2027-07-14T07:00:00+00:00/PT14H", [{ coverage: null, weather: null }]],
          [
            "2027-07-14T21:00:00+00:00/PT6H",
            [
              { coverage: "patchy", weather: "fog" },
              { coverage: "chance", weather: "thunderstorms" },
            ],
          ],
        ],
      }),
      "America/Los_Angeles",
    );
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 4.2, highC: 23.9, wetMm: 0, cloudPct: 50, thunder: true }]);
  });

  it("leaves out a slight chance or isolated storm, and a sky in another unit, but keeps the day", () => {
    const got = readNwsForecast(
      nws({
        ...JULY_14_SKY,
        skyUnit: "wmoUnit:okta",
        weather: [
          ["2027-07-14T21:00:00+00:00/PT3H", [{ coverage: "slight_chance", weather: "thunderstorms" }]],
          ["2027-07-15T00:00:00+00:00/PT3H", [{ coverage: "isolated", weather: "thunderstorms" }]],
        ],
      }),
      "America/Los_Angeles",
    );
    expect(got?.days).toEqual([{ date: "2027-07-14", lowC: 4.2, highC: 23.9, wetMm: 0 }]);
  });

  // Ryan, 2026-12-20, "Fill them in": Gray and Caribou in Maine and Marquette in Michigan
  // forecast what falls three days out and their temperatures and sky seven
  it("keeps a day past the end of what falls with its temperatures, saying nothing of rain", () => {
    const got = readNwsForecast(
      nws({
        lows: [
          ["2027-07-14T02:00:00+00:00/PT14H", 4.2],
          ["2027-07-15T02:00:00+00:00/PT14H", 6],
        ],
        highs: [
          ["2027-07-14T14:00:00+00:00/PT13H", 23.9],
          ["2027-07-15T14:00:00+00:00/PT13H", 21],
        ],
        // what falls covers July 14 and stops there; the sky covers both days, and half of July 16
        wet: [["2027-07-14T07:00:00+00:00/P1D", 2]],
        sky: [["2027-07-14T07:00:00+00:00/P2DT12H", 20]],
      }),
      "America/Los_Angeles",
    );
    expect(got?.days).toEqual([
      { date: "2027-07-14", lowC: 4.2, highC: 23.9, wetMm: 2, cloudPct: 20 },
      { date: "2027-07-15", lowC: 6, highC: 21, wetMm: null, cloudPct: 20 },
    ]);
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

  it("says the forecast's range and what will fall, in the list's system, in as few words as it takes", () => {
    expect(forecastLine(day(), "km")).toBe("Forecast 5–14°C, 6 mm rain");
    expect(forecastLine(day(), "mi")).toBe("Forecast 41–58°F, 0.2 in rain");
    expect(forecastLine(day({ wetMm: 0.8 }), "km")).toBe("Forecast 5–14°C, dry");
    expect(forecastLine(day({ wetMm: 1.1 }), "mi")).toBe("Forecast 41–58°F, 0.1 in rain");
  });

  it("shows only what the glyph doesn't: the range, a rain's amount, and dry beside a thermometer", () => {
    expect(forecastShownLine(day(), "km")).toBe("5–14°C, 6 mm");
    expect(forecastShownLine(day({ thunder: true }), "mi")).toBe("41–58°F, 0.2 in");
    expect(forecastShownLine(day({ lowC: -14.4, highC: -9.4 }), "mi")).toBe("6–15°F");
    expect(forecastShownLine(day({ wetMm: 0, cloudPct: 5 }), "km")).toBe("5–14°C");
    expect(forecastShownLine(day({ wetMm: 0, thunder: true }), "km")).toBe("5–14°C");
    expect(forecastShownLine(day({ wetMm: 0 }), "km")).toBe("5–14°C, dry");
  });

  it("says a day's temperatures alone, beside a thermometer, where the forecast doesn't yet say what falls", () => {
    const later = day({ wetMm: null, cloudPct: 5 });
    expect(forecastFalls(later)).toBeNull();
    expect(forecastLook(later)).toBeNull();
    expect(forecastShownLine(later, "km")).toBe("5–14°C");
    expect(forecastLine(later, "mi")).toBe("Forecast 41–58°F");
    // thunder, which weather.gov forecasts all week, still shows
    expect(forecastLook(day({ wetMm: null, thunder: true }))).toBe("thunder");
  });

  it("names snow without an amount, which is of water and would read as its depth", () => {
    expect(forecastLine(day({ lowC: -2, highC: 3 }), "km")).toBe("Forecast \u22122 to 3°C, rain or snow");
    expect(forecastLine(day({ lowC: -14.4, highC: -9.4 }), "mi")).toBe("Forecast 6–15°F, snow");
  });

  it("says what falls the way the glyph shows it: dry, rain, rain or snow near freezing, snow below it", () => {
    expect([day({ wetMm: 0.9 }), day(), day({ lowC: 1 }), day({ lowC: -5, highC: 0 })].map(forecastFalls)).toEqual([
      "dry",
      "rain",
      "rain or snow",
      "snow",
    ]);
  });

  it("looks like thunder wherever it's forecast, then what falls, then a dry day's sky in weather.gov's bands", () => {
    expect(forecastLook(day({ thunder: true }))).toBe("thunder");
    expect(forecastLook(day({ thunder: true, wetMm: 0 }))).toBe("thunder");
    expect(forecastLook(day({ cloudPct: 0 }))).toBe("rain");
    expect(forecastLook(day({ lowC: -1, cloudPct: 0 }))).toBe("rain or snow");
    expect(forecastLook(day({ lowC: -9, highC: -2, cloudPct: 0 }))).toBe("snow");
    const dry = (cloudPct: number) => forecastLook(day({ wetMm: 0, cloudPct }));
    expect([0, 37, 38, 62, 63, 100].map(dry)).toEqual(["sunny", "sunny", "partly cloudy", "partly cloudy", "cloudy", "cloudy"]);
  });

  it("claims no sky for a dry day whose forecast doesn't say how cloudy", () => {
    expect(forecastLook(day({ wetMm: 0 }))).toBeNull();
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

/** weather.gov's shape for an alert in force, as /alerts/active?point= answers it */
const alert = (p: Record<string, unknown>) => ({
  properties: { status: "Actual", messageType: "Update", category: "Met", severity: "Severe", event: "Winter Storm Warning", ...p },
});
// the one weather.gov had in force at Lyell Canyon on 2026-12-20, as it gave it
const WINTER_STORM = alert({ onset: "2026-12-20T11:17:00-08:00", ends: "2026-12-21T16:00:00-08:00", expires: "2026-12-20T20:00:00-08:00" });

describe("reading weather.gov's alerts into the days they touch", () => {
  // Ryan, 2026-12-20: "can we pull in significant weather events?"
  it("runs a warning from its onset to its end on the zone's own dates, and says when it ends", () => {
    expect(readNwsAlerts({ features: [WINTER_STORM] }, "America/Los_Angeles")).toEqual([
      { event: "Winter Storm Warning", from: "2026-12-20", to: "2026-12-21", until: Date.parse("2026-12-22T00:00:00Z"), zone: "America/Los_Angeles" },
    ]);
  });

  it("keeps only the severe and extreme ones of weather or fire, actually issued and not cancelled", () => {
    const kept = readNwsAlerts(
      {
        features: [
          WINTER_STORM,
          alert({ event: "Winter Weather Advisory", severity: "Moderate", onset: "2026-12-20T11:00:00-08:00", ends: "2026-12-21T16:00:00-08:00" }),
          alert({ event: "Red Flag Warning", category: "Fire", onset: "2026-12-20T11:00:00-08:00", ends: "2026-12-20T20:00:00-08:00" }),
          alert({ event: "Child Abduction Emergency", category: "Rescue", severity: "Extreme", onset: "2026-12-20T11:00:00-08:00", ends: "2026-12-21T11:00:00-08:00" }),
          alert({ event: "Flash Flood Warning", status: "Test", onset: "2026-12-20T11:00:00-08:00", ends: "2026-12-21T11:00:00-08:00" }),
          alert({ event: "High Wind Warning", messageType: "Cancel", onset: "2026-12-20T11:00:00-08:00", ends: "2026-12-21T11:00:00-08:00" }),
        ],
      },
      "America/Los_Angeles",
    );
    expect(kept.map((a) => a.event)).toEqual(["Red Flag Warning", "Winter Storm Warning"]);
  });

  it("makes one of a warning given for two zones, over both, and runs one ending at midnight to the end of the day before", () => {
    const [one] = readNwsAlerts(
      {
        features: [
          WINTER_STORM,
          alert({ onset: "2026-12-20T09:00:00-08:00", ends: "2026-12-22T00:00:00-08:00", expires: "2026-12-20T20:00:00-08:00" }),
        ],
      },
      "America/Los_Angeles",
    );
    expect(one).toMatchObject({ from: "2026-12-20", to: "2026-12-21", until: null });
  });

  it("shows a warning with no end to when its message expires, without saying until", () => {
    const [open] = readNwsAlerts({ features: [alert({ onset: "2026-12-20T11:17:00-08:00", ends: null, expires: "2026-12-21T08:00:00-08:00" })] }, "America/Los_Angeles");
    expect(open).toMatchObject({ from: "2026-12-20", to: "2026-12-21", until: null });
  });

  it("reads nothing out of an answer that isn't one, or an alert with no time it holds", () => {
    expect(readNwsAlerts(null, "America/Los_Angeles")).toEqual([]);
    expect(readNwsAlerts({ features: "none" }, "America/Los_Angeles")).toEqual([]);
    expect(readNwsAlerts({ features: [alert({ onset: "soon" }), alert({ onset: "2026-12-21T11:00:00-08:00", ends: "2026-12-20T11:00:00-08:00" })] }, "America/Los_Angeles")).toEqual([]);
  });

  it("names a day's warnings in the order they began, with the time on the day one ends, on the place's clocks", () => {
    const alerts = readNwsAlerts(
      { features: [WINTER_STORM, alert({ event: "High Wind Warning", onset: "2026-12-21T04:00:00-08:00", ends: "2026-12-21T10:30:00-08:00" })] },
      "America/Los_Angeles",
    );
    expect(alertLine(alerts, "2026-12-20", "en-US")).toBe("Winter Storm Warning");
    expect(alertLine(alerts, "2026-12-21", "en-US")).toBe("Winter Storm Warning until 4:00 PM, High Wind Warning until 10:30 AM");
    expect(alertLine(alerts, "2026-12-22", "en-US")).toBeNull();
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
    expect(asked.map((a) => a.url)).toEqual([
      "https://api.weather.gov/alerts/active?point=37.87,-119.36",
      "https://api.weather.gov/points/37.87,-119.36",
      "https://api.weather.gov/gridpoints/HNX/76,147",
    ]);
    expect(asked.every((a) => /^Mahonia\/1\.0 \(\+https:\/\/mahonia\.app/.test(a.agent) && a.accept === "application/geo+json")).toBe(true);
    expect(got.forecast?.source).toBe("nws");
    expect(got.forecast?.days.map((d) => d.date)).toEqual(["2027-07-14"]);
    expect(got.expires).toBe(Date.parse("2027-07-12T14:41:02Z"));
  });

  it("follows a grid cell only on weather.gov, and fails a point it doesn't forecast", async () => {
    const fetched = stubFetch(() => jsonResponse({ properties: { forecastGridData: "https://elsewhere.example/gridpoints/HNX/76,147" } }));
    await expect(nwsForecast({ lat: 37.87, lon: -119.36 })).rejects.toThrow();
    expect(fetched.filter((u) => !u.includes("/alerts/"))).toHaveLength(1);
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
    expect(fetched.length).toBe(3);
    expect(fetched.every((u) => u.startsWith("https://api.weather.gov/"))).toBe(true);
  });

  it("asks MET Norway when weather.gov fails or has no days, and never weather.gov elsewhere", async () => {
    const metDays = met({ from: "2027-07-13T22:00:00Z", hourly: 24 });
    const failing = stubFetch((url) => (url.startsWith("https://api.weather.gov/") ? null : jsonResponse(metDays)));
    expect((await get("lat=37.87&lon=-119.36&height=2650").answer).forecast?.source).toBe("met");
    expect(failing.at(-1)).toMatch(/^https:\/\/api\.met\.no\/.*altitude=2650/);
    const empty = stubFetch((url) => jsonResponse(url.includes("/points/") ? NWS_POINT : url.includes("weather.gov") ? nws({}) : metDays));
    expect((await get("lat=37.87&lon=-119.36").answer).forecast?.source).toBe("met");
    expect(empty).toHaveLength(4);
    const abroad = stubFetch(() => jsonResponse(metDays));
    await get("lat=45.85&lon=6.75").answer;
    expect(abroad.every((u) => u.startsWith("https://api.met.no/"))).toBe(true);
  });

  it("carries the warnings in force at a US point, and keeps an answer whose warnings didn't come only half an hour", async () => {
    const answeringNws = (alerts: Partial<Response> | null) =>
      vi.stubGlobal("fetch", async (url: string) => {
        if (url.includes("/alerts/")) return alerts;
        return { ...jsonResponse(url.includes("/points/") ? NWS_POINT : JULY_14), headers: new Headers({ expires: new Date(Date.now() + 2 * HOUR).toUTCString() }) };
      });
    answeringNws(jsonResponse({ features: [alert({ onset: "2027-07-14T09:00:00-07:00", ends: "2027-07-14T18:00:00-07:00" })] }));
    const warned = get("lat=37.87&lon=-119.36");
    expect((await warned.answer).forecast?.alerts?.map((a) => [a.event, a.from])).toEqual([["Winter Storm Warning", "2027-07-14"]]);
    expect(String(warned.event.node.res.getHeader("cache-control"))).not.toContain("s-maxage=1800");
    answeringNws({ ...jsonResponse({}), ok: false, status: 503 });
    const unwarned = get("lat=37.87&lon=-119.36");
    const got = await unwarned.answer;
    expect(got.forecast?.days).toHaveLength(1);
    expect(got.forecast?.alerts).toBeUndefined();
    expect(String(unwarned.event.node.res.getHeader("cache-control"))).toContain("s-maxage=1800");
    // weather.gov down altogether: MET Norway's forecast, and no warnings for long either
    answering(Date.now() + 2 * HOUR);
    const fellBack = get("lat=37.87&lon=-119.36");
    await fellBack.answer;
    expect(String(fellBack.event.node.res.getHeader("cache-control"))).toContain("s-maxage=1800");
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
