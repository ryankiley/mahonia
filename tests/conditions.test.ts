import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/conditions.get";
import { archiveUrl, readArchive, typicalConditions } from "../server/utils/conditions";
import {
  conditionsAsk,
  conditionsLine,
  conditionsQuery,
  conditionsTip,
  conditionsWindow,
  conditionsYears,
  dateInYear,
  degrees,
  readConditionsAsk,
  summarizeConditions,
  wetWords,
  type DaySample,
  type TypicalConditions,
} from "../shared/conditions";
import { jsonResponse, makeEvent, stubFetch } from "./helpers/http";

// A trip day's typical conditions: what its date is usually like where it ends, from ten
// years of Open-Meteo's archive. The network is stubbed; what's under test is the question
// we ask, how the days are read down to the figures, and how the line says them.

vi.mock("../server/utils/rateLimit", () => ({ rateLimit: async () => {} }));

afterEach(() => vi.unstubAllGlobals());

const refugeDeMiage = { lat: 45.84661, lon: 6.75329 };
const typical = (over: Partial<TypicalConditions> = {}): TypicalConditions => ({
  from: 2016,
  to: 2025,
  lowC: 7.4,
  highC: 20.6,
  coldC: 3.2,
  wetShare: 0.33,
  ...over,
});

describe("the question", () => {
  it("is rounded to a kilometre, ten metres and a day of the year, and never carries the year", () => {
    const ask = conditionsAsk(refugeDeMiage, "2027-07-14", 1558.6);
    expect(ask).toEqual({ lat: 45.85, lon: 6.75, monthDay: "07-14", heightM: 1560 });
    expect(conditionsQuery(ask!)).toBe("lat=45.85&lon=6.75&height=1560&date=07-14");
  });

  it("goes without a height the route doesn't have, or one no camp could be at", () => {
    for (const h of [null, undefined, NaN, 12_000, -900]) {
      expect(conditionsAsk(refugeDeMiage, "2027-07-14", h)).toEqual({ lat: 45.85, lon: 6.75, monthDay: "07-14" });
    }
  });

  it("is read back by the route as it was sent, and refuses what isn't a point and a date", () => {
    expect(readConditionsAsk({ lat: "45.85", lon: "6.75", date: "07-14", height: "1560" })).toEqual({
      lat: 45.85,
      lon: 6.75,
      monthDay: "07-14",
      heightM: 1560,
    });
    expect(readConditionsAsk({ lat: "45.85", lon: "6.75", date: "07-14" })).toEqual({ lat: 45.85, lon: 6.75, monthDay: "07-14" });
    expect(readConditionsAsk({ lat: "91", lon: "6.75", date: "07-14" })).toBeNull();
    expect(readConditionsAsk({ lat: "", lon: "6.75", date: "07-14" })).toBeNull();
    expect(readConditionsAsk({ lat: "45.85", lon: "6.75", date: "02-30" })).toBeNull();
    expect(readConditionsAsk({ lat: "45.85", lon: "6.75", date: "2027-07-14" })).toBeNull();
    expect(readConditionsAsk({ lat: "45.85", lon: "6.75", date: "02-29" })).toMatchObject({ monthDay: "02-29" });
  });
});

describe("the days read", () => {
  it("are the last ten whole years", () => {
    expect(conditionsYears(new Date("2026-12-19T12:00:00Z"))).toEqual({ from: 2016, to: 2025 });
    expect(conditionsYears(new Date("2027-01-01T00:00:00Z"))).toEqual({ from: 2017, to: 2026 });
  });

  it("are the fifteen days around the date, across a month's or a year's end", () => {
    expect(conditionsWindow("07-14", 2024)).toEqual({ start: "2024-07-07", end: "2024-07-21" });
    expect(conditionsWindow("01-03", 2024)).toEqual({ start: "2023-12-27", end: "2024-01-10" });
    expect(conditionsWindow("12-30", 2024)).toEqual({ start: "2024-12-23", end: "2025-01-06" });
  });

  it("read February 29 as the 28th in a year that hasn't one", () => {
    expect(dateInYear("02-29", 2024)).toBe("2024-02-29");
    expect(dateInYear("02-29", 2025)).toBe("2025-02-28");
    expect(dateInYear("02-29", 2100)).toBe("2100-02-28");
    expect(conditionsWindow("02-29", 2025)).toEqual({ start: "2025-02-21", end: "2025-03-07" });
  });
});

describe("the figures", () => {
  const years = { from: 2016, to: 2025 };
  // 150 days: lows 0..14.9 and highs 10..24.9 in tenths, every third day wet
  const days: DaySample[] = Array.from({ length: 150 }, (_, i) => ({
    lowC: i / 10,
    highC: 10 + i / 10,
    wetMm: i % 3 === 0 ? 4 : 0.3,
  }));

  it("are the middle low and high, the low one night in ten went under, and how often a millimetre fell", () => {
    expect(summarizeConditions(days, years)).toEqual({
      from: 2016,
      to: 2025,
      lowC: 7.5,
      highC: 17.5,
      coldC: 1.5,
      wetShare: 0.33,
    });
  });

  it("don't count a reanalysis's drizzle as a wet day", () => {
    const dry = days.map((d) => ({ ...d, wetMm: 0.9 }));
    expect(summarizeConditions(dry, years)?.wetShare).toBe(0);
  });

  it("aren't given when fewer than half the days came back", () => {
    expect(summarizeConditions(days.slice(0, 74), years)).toBeNull();
    expect(summarizeConditions(days.slice(0, 75), years)).not.toBeNull();
  });
});

describe("in words", () => {
  it("says degrees in the list's system, with a minus sign", () => {
    expect(degrees(7.4, "km")).toBe("7°C");
    expect(degrees(7.4, "mi")).toBe("45°F");
    expect(degrees(-3.4, "km")).toBe("\u22123°C");
    expect(degrees(-0.4, "km")).toBe("0°C");
  });

  it("says the line: the usual range and how likely rain is", () => {
    expect(conditionsLine(typical(), "km")).toBe("Usually 7–21°C, chance of rain");
    expect(conditionsLine(typical(), "mi")).toBe("Usually 45–69°F, chance of rain");
    // a minus sign beside the range's dash reads as a second dash
    expect(conditionsLine(typical({ lowC: -4.2, highC: 3.1, wetShare: 0.2 }), "km")).toBe(
      "Usually \u22124 to 3°C, chance of rain or snow",
    );
    expect(conditionsLine(typical({ lowC: 20.2, highC: 19.8 }), "km")).toBe("Usually 20°C, chance of rain");
  });

  it("says how likely a wet day is, in a forecast's words", () => {
    const words = (wetShare: number, lowC = 8, highC = 20) => wetWords({ wetShare, lowC, highC });
    expect(words(0)).toBe("rain unlikely");
    expect(words(0.19)).toBe("rain unlikely");
    expect(words(0.2)).toBe("chance of rain");
    expect(words(0.49)).toBe("chance of rain");
    // likely from half the days (Ryan, 2026-12-20), ten points under weather.gov's 60
    expect(words(0.5)).toBe("rain likely");
    expect(words(0.53)).toBe("rain likely");
    expect(words(0.79)).toBe("rain likely");
    expect(words(0.8)).toBe("rain very likely");
    expect(words(1)).toBe("rain very likely");
    expect(words(0.33, 1)).toBe("chance of rain or snow");
    expect(words(0.6, 1)).toBe("rain or snow likely");
    // below freezing all day, it's snow, as the forecast says
    expect(words(0.33, -9, 0)).toBe("chance of snow");
    expect(words(0.02, -9, -2)).toBe("snow unlikely");
  });

  it("says in a tip, as a person would, which years, how often it was wet, and the cold end", () => {
    expect(conditionsTip(typical(), "km")).toBe(
      "From 2016 to 2025, it rained about one day in three around this date, and one night in ten dropped below 3°C.",
    );
    expect(conditionsTip(typical({ wetShare: 0.53 }), "mi")).toBe(
      "From 2016 to 2025, it rained about half the days around this date, and one night in ten dropped below 38°F.",
    );
    const wet = (wetShare: number, lowC = 8, highC = 20) =>
      conditionsTip(typical({ wetShare, lowC, highC }), "km").split(", ")[1];
    expect(wet(0.02)).toBe("it hardly ever rained around this date");
    expect(wet(0.1)).toBe("it rained about one day in ten around this date");
    expect(wet(0.64)).toBe("it rained about two days in three around this date");
    expect(wet(0.97)).toBe("it rained almost every day around this date");
    expect(wet(0.33, -9, 0)).toBe("it snowed about one day in three around this date");
    expect(wet(0.02, -9, -2)).toBe("it hardly ever snowed around this date");
    expect(wet(0.5, 1)).toBe("rain or snow fell about half the days around this date");
    expect(wet(0.02, 1)).toBe("rain or snow hardly ever fell around this date");
  });
});

// A year of the archive's answer: fifteen days, the same every year unless told otherwise.
const archiveYear = (over: Partial<Record<string, unknown[]>> = {}) => ({
  daily: {
    time: Array.from({ length: 15 }, (_, i) => `d${i}`),
    temperature_2m_min: Array.from({ length: 15 }, (_, i) => 5 + i / 5),
    temperature_2m_max: Array.from({ length: 15 }, (_, i) => 18 + i / 5),
    precipitation_sum: Array.from({ length: 15 }, (_, i) => (i % 5 === 0 ? 6 : 0)),
    ...over,
  },
});

describe("asking the archive", () => {
  it("asks for one year's fifteen days, the three figures, the day as lived there, at the camp's height", () => {
    const u = new URL(archiveUrl({ lat: 45.85, lon: 6.75, monthDay: "07-14", heightM: 1560 }, 2024));
    expect(u.origin + u.pathname).toBe("https://archive-api.open-meteo.com/v1/archive");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      latitude: "45.85",
      longitude: "6.75",
      start_date: "2024-07-07",
      end_date: "2024-07-21",
      daily: "temperature_2m_min,temperature_2m_max,precipitation_sum",
      timezone: "auto",
      elevation: "1560",
    });
    expect(new URL(archiveUrl({ lat: 45.85, lon: 6.75, monthDay: "07-14" }, 2024)).searchParams.has("elevation")).toBe(false);
  });

  it("reads a day only where all three figures are there", () => {
    const got = readArchive(archiveYear({ temperature_2m_min: [5, null, 6], temperature_2m_max: [18, 19, 20], precipitation_sum: [0, 0, 2] }));
    expect(got).toEqual([
      { lowC: 5, highC: 18, wetMm: 0 },
      { lowC: 6, highC: 20, wetMm: 2 },
    ]);
    expect(readArchive({ error: true })).toEqual([]);
    expect(readArchive(null)).toEqual([]);
  });

  const now = new Date("2026-12-19T00:00:00Z");
  const noWait = async () => {};
  const miage = { lat: 45.85, lon: 6.75, monthDay: "07-14", heightM: 1560 };

  it("asks each of ten years once and reads them down together", async () => {
    const fetched = stubFetch(() => jsonResponse(archiveYear()));
    const got = await typicalConditions(miage, { now, wait: noWait });
    expect(fetched.map((u) => new URL(u).searchParams.get("start_date"))).toEqual(
      Array.from({ length: 10 }, (_, i) => `${2016 + i}-07-07`),
    );
    expect(got).toEqual({ from: 2016, to: 2025, lowC: 6.4, highC: 19.4, coldC: 5.2, wetShare: 0.2 });
  });

  it("asks no more than three years at once, since the archive refuses a burst", async () => {
    let open = 0;
    let most = 0;
    vi.stubGlobal("fetch", async () => {
      most = Math.max(most, ++open);
      await new Promise((done) => setTimeout(done, 1));
      open--;
      return jsonResponse(archiveYear()) as Response;
    });
    await typicalConditions(miage, { now, wait: noWait });
    expect(most).toBe(3);
  });

  it("asks a refused year again after a pause, and gives up on the fourth refusal", async () => {
    const refusals = new Map<string, number>();
    const refuse = (year: string, times: number) => (u: string) => {
      const n = refusals.get(year) ?? 0;
      if (!u.includes(`${year}-`) || n >= times) return jsonResponse(archiveYear());
      refusals.set(year, n + 1);
      return { ok: false, status: 429 };
    };
    const waits: number[] = [];
    const wait = async (ms: number) => void waits.push(ms);

    const fetched = stubFetch(refuse("2019", 2));
    expect(await typicalConditions(miage, { now, wait })).toMatchObject({ lowC: 6.4 });
    expect(fetched).toHaveLength(12);
    expect(waits).toHaveLength(2);
    expect(waits[1]!).toBeGreaterThan(waits[0]! - 400);

    refusals.clear();
    stubFetch(refuse("2019", 9));
    await expect(typicalConditions(miage, { now, wait })).rejects.toThrow("429");
    expect(refusals.get("2019")).toBe(4);
  });

  it("fails whole when any year fails, rather than answering with part of the past", async () => {
    stubFetch((u) => (u.includes("2019-") ? { ok: false, status: 503 } : jsonResponse(archiveYear())));
    await expect(typicalConditions({ lat: 45.85, lon: 6.75, monthDay: "07-14" }, { now, wait: noWait })).rejects.toThrow("503");
  });
});

describe("the conditions route", () => {
  const get = (qs: string) => {
    const event = makeEvent(`/api/conditions?${qs}`);
    return { event, answer: handler(event) };
  };

  it("answers the typical conditions and keeps them at the edge for a month", async () => {
    const fetched = stubFetch(() => jsonResponse(archiveYear()));
    const { event, answer } = get("lat=45.8466&lon=6.7533&date=07-14&height=1558");
    expect((await answer).conditions).toMatchObject({ lowC: 6.4, highC: 19.4, wetShare: 0.2 });
    expect(fetched).toHaveLength(10);
    // rounded again here, whatever the browser sent
    const asked = new URL(fetched[0]!).searchParams;
    expect([asked.get("latitude"), asked.get("longitude"), asked.get("elevation")]).toEqual(["45.85", "6.75", "1560"]);
    expect(String(event.node.res.getHeader("cache-control"))).toContain("s-maxage=2592000");
  });

  it("refuses a question without a point and a date, and asks nothing", async () => {
    const fetched = stubFetch(() => jsonResponse(archiveYear()));
    await expect(get("lat=45.85&lon=6.75").answer).rejects.toMatchObject({ statusCode: 400 });
    await expect(get("date=07-14").answer).rejects.toMatchObject({ statusCode: 400 });
    expect(fetched).toEqual([]);
  });

  it("answers a failure with 502 and caches nothing", async () => {
    stubFetch(() => null);
    const { event, answer } = get("lat=45.85&lon=6.75&date=07-14");
    await expect(answer).rejects.toMatchObject({ statusCode: 502 });
    expect(event.node.res.getHeader("cache-control")).toBeUndefined();
  });
});
