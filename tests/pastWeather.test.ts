import { afterEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/past-weather.get";
import { pastUrl, pastWeather } from "../server/utils/conditions";
import { shiftIsoDate } from "../shared/calendar";
import { readArchiveDays } from "../shared/forecastDays";
import { pastQuery, readPastAsk } from "../shared/pastWeather";
import { jsonResponse, makeEvent, stubFetch } from "./helpers/http";

// What a trip day that's over had where it ended: one question to Open-Meteo's archive, its
// hours read into the local day as a forecast's are, kept at the edge for a month once the
// archive's own figures are in.

vi.mock("../server/utils/rateLimit", () => ({ rateLimit: async () => {} }));
afterEach(() => vi.unstubAllGlobals());

/** the archive's hours for a local date, as it writes them with timezone=auto */
const hours = (date: string, at: (h: number) => { t: number | null; mm: number | null; cloud: number | null }, count = 24) => {
  const rows = Array.from({ length: count }, (_, h) => ({ time: `${date}T${String(h).padStart(2, "0")}:00`, ...at(h) }));
  return {
    time: rows.map((r) => r.time),
    temperature_2m: rows.map((r) => r.t),
    precipitation: rows.map((r) => r.mm),
    cloud_cover: rows.map((r) => r.cloud),
  };
};
// a cold day at the Miage refuge: −4 at midnight to 4 at noon, 6 mm over the evening,
// overcast in the daytime but for a clear morning
const COLD_DAY = (h: number) => ({ t: -4 + 8 * Math.sin((Math.PI * h) / 24), mm: h >= 18 ? 1 : 0, cloud: h < 10 ? 20 : 100 });
const DEC_19 = { hourly: hours("2026-12-19", COLD_DAY) };

describe("the question", () => {
  it("carries the rounded point, its height and the day's whole date, and refuses a date that isn't one", () => {
    const ask = readPastAsk({ lat: "45.8466", lon: "6.7533", height: "1558", date: "2026-12-19" });
    expect(ask).toEqual({ lat: 45.85, lon: 6.75, heightM: 1560, date: "2026-12-19" });
    expect(pastQuery(ask!)).toBe("lat=45.85&lon=6.75&height=1560&date=2026-12-19");
    expect(readPastAsk({ lat: "45.85", lon: "6.75", date: "2026-02-30" })).toBeNull();
    expect(readPastAsk({ lat: "45.85", lon: "6.75", date: "12-19" })).toBeNull();
    expect(readPastAsk({ date: "2026-12-19" })).toBeNull();
  });

  it("asks the archive for that one day, hour by hour, on the place's own clock and at the camp's height", () => {
    const u = new URL(pastUrl({ lat: 45.85, lon: 6.75, heightM: 1560, date: "2026-12-19" }));
    expect(u.host).toBe("archive-api.open-meteo.com");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      latitude: "45.85",
      longitude: "6.75",
      start_date: "2026-12-19",
      end_date: "2026-12-19",
      hourly: "temperature_2m,precipitation,cloud_cover",
      timezone: "auto",
      elevation: "1560",
    });
  });
});

describe("reading the archive's hours", () => {
  it("reads a local day's lowest and highest hour, what fell, and its daytime's cloud", () => {
    // 8 AM to 6 PM: two clear hours (8, 9) and eight overcast
    expect(readArchiveDays(DEC_19)).toEqual([{ date: "2026-12-19", lowC: -4, highC: 4, wetMm: 6, cloudPct: 84 }]);
  });

  it("leaves out a day it has too few hours of, and an hour it has no figure for", () => {
    const short = { hourly: hours("2026-12-19", () => ({ t: 3, mm: 0, cloud: 50 }), 6) };
    expect(readArchiveDays(short)).toEqual([]);
    const gappy = { hourly: hours("2026-12-19", (h) => ({ t: h === 3 ? null : 3, mm: h === 3 ? null : 0, cloud: null })) };
    expect(readArchiveDays(gappy)).toEqual([{ date: "2026-12-19", lowC: 3, highC: 3, wetMm: 0 }]);
  });

  it("reads nothing out of an answer that isn't one", () => {
    expect(readArchiveDays(null)).toEqual([]);
    expect(readArchiveDays({ hourly: { time: ["yesterday"], temperature_2m: [3] } })).toEqual([]);
    expect(readArchiveDays({ error: true, reason: "out of range" })).toEqual([]);
  });

  it("answers the day asked about, or null where the archive has none of it", async () => {
    const ask = { lat: 45.85, lon: 6.75, date: "2026-12-19" };
    stubFetch(() => jsonResponse(DEC_19));
    expect(await pastWeather(ask)).toMatchObject({ date: "2026-12-19", wetMm: 6 });
    stubFetch(() => jsonResponse({ hourly: hours("2026-12-18", () => ({ t: 3, mm: 0, cloud: 50 })) }));
    expect(await pastWeather(ask)).toBeNull();
  });

  it("asks again, a little later, when the archive refuses a burst", async () => {
    let calls = 0;
    stubFetch(() => (++calls === 1 ? { ok: false, status: 429, body: null } : jsonResponse(DEC_19)));
    const wait = vi.fn(async () => {});
    expect(await pastWeather({ lat: 45.85, lon: 6.75, date: "2026-12-19" }, { wait })).toMatchObject({ wetMm: 6 });
    expect([calls, wait.mock.calls.length]).toEqual([2, 1]);
  });
});

describe("the past-weather route", () => {
  const get = (qs: string) => {
    const event = makeEvent(`/api/past-weather?${qs}`);
    return { event, answer: handler(event) };
  };
  const edge = (event: ReturnType<typeof makeEvent>) => Number(/s-maxage=(\d+)/.exec(String(event.node.res.getHeader("cache-control")))?.[1]);
  const today = new Date().toISOString().slice(0, 10);
  // the archive's hours for whichever date was asked
  const answering = () => stubFetch((url) => jsonResponse({ hourly: hours(new URL(url).searchParams.get("start_date")!, COLD_DAY) }));

  it("keeps a day a month at the edge once the archive's own figures are in, and a recent one a day", async () => {
    answering();
    const old = get(`lat=45.85&lon=6.75&date=${shiftIsoDate(today, -30)}`);
    expect((await old.answer).day).toMatchObject({ lowC: -4, highC: 4, wetMm: 6 });
    expect(edge(old.event)).toBe(2_592_000);
    const recent = get(`lat=45.85&lon=6.75&date=${shiftIsoDate(today, -2)}`);
    expect((await recent.answer).day).not.toBeNull();
    expect(edge(recent.event)).toBe(86_400);
  });

  it("asks again within the hour about a day the archive has nothing for yet", async () => {
    stubFetch(() => jsonResponse({ hourly: hours("2020-01-01", COLD_DAY) }));
    const { event, answer } = get(`lat=45.85&lon=6.75&date=${shiftIsoDate(today, -30)}`);
    expect((await answer).day).toBeNull();
    expect(edge(event)).toBe(3_600);
  });

  it("refuses a question without a point and a date, and answers a failure with 502 and caches nothing", async () => {
    const fetched = stubFetch(() => null);
    await expect(get("lat=45.85&lon=6.75").answer).rejects.toMatchObject({ statusCode: 400 });
    await expect(get("date=2026-12-19").answer).rejects.toMatchObject({ statusCode: 400 });
    expect(fetched).toEqual([]);
    const failed = get("lat=45.85&lon=6.75&date=2026-12-19");
    await expect(failed.answer).rejects.toMatchObject({ statusCode: 502 });
    expect(failed.event.node.res.getHeader("cache-control")).toBeUndefined();
  });
});
