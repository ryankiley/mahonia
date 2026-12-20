// A trip day's typical conditions (shared/conditions.ts says what they are and why), and what
// a day that's over had (shared/pastWeather.ts), read from Open-Meteo's archive of past
// weather: archive-api.open-meteo.com, free and keyless for a non-commercial app, data CC BY
// 4.0 (credited on the Legal page).
//
// The archive answers one run of dates a question, and bills a run longer than two weeks
// as several calls, so ten years are ten questions of fifteen days. It refuses a burst
// ("Too many concurrent requests": ten at once had four of them refused, 2026-12-19), so
// they go three at a time, and a refusal is asked again after a pause. All ten or none: a
// typical figure missing a year would be cached at the edge for a month as if it were
// whole. Asked from OUR server, never the browser, so the site's `connect-src 'self'`
// holds and the archive never sees who is looking.

import {
  conditionsWindow,
  conditionsYears,
  summarizeConditions,
  type ConditionsAsk,
  type DaySample,
  type PointAsk,
  type TypicalConditions,
} from "../../shared/conditions";
import { readArchiveDays, type ForecastDay } from "../../shared/forecastDays";
import type { PastAsk } from "../../shared/pastWeather";
import { readResponseCapped } from "./http";

const ARCHIVE = "https://archive-api.open-meteo.com/v1/archive";
const USER_AGENT = "Mahonia conditions/1.0 (+https://mahonia.app)";
const TIMEOUT_MS = 8_000;
/** years asked at once */
const AT_ONCE = 3;
/** a refused year is asked again this many times, a little later each time */
const RETRIES = 3;
const RETRY_MS = 400;
// Fifteen days of three figures is about a kilobyte; a server answering with more than
// this is answering something else.
const MAX_BYTES = 64 * 1024;

/** The archive's URL for a point's dates, first to last, and the series asked. */
function archiveQuestion(at: PointAsk, start: string, end: string, series: ["daily" | "hourly", string]): string {
  const u = new URL(ARCHIVE);
  u.searchParams.set("latitude", String(at.lat));
  u.searchParams.set("longitude", String(at.lon));
  u.searchParams.set("start_date", start);
  u.searchParams.set("end_date", end);
  u.searchParams.set(...series);
  // the day as it's lived there, midnight to midnight local, not in Greenwich
  u.searchParams.set("timezone", "auto");
  // the camp's height, which the archive corrects its temperatures to; without it, the
  // archive's own terrain at the point
  if (at.heightM != null) u.searchParams.set("elevation", String(at.heightM));
  return u.toString();
}

/** The archive's URL for one year's fifteen days around the date. */
export function archiveUrl(ask: ConditionsAsk, year: number): string {
  const { start, end } = conditionsWindow(ask.monthDay, year);
  return archiveQuestion(ask, start, end, ["daily", "temperature_2m_min,temperature_2m_max,precipitation_sum"]);
}

/** The archive's URL for a day that's over, hour by hour (shared/forecastDays.ts readArchiveDays). */
export function pastUrl(ask: PastAsk): string {
  return archiveQuestion(ask, ask.date, ask.date, ["hourly", "temperature_2m,precipitation,cloud_cover"]);
}

/** The archive's answer read into days, a day missing any of its three figures left out. */
export function readArchive(json: unknown): DaySample[] {
  const daily = (json as { daily?: Record<string, unknown> } | null)?.daily;
  const col = (k: string) => (Array.isArray(daily?.[k]) ? (daily[k] as unknown[]) : []);
  const lows = col("temperature_2m_min");
  const highs = col("temperature_2m_max");
  const wet = col("precipitation_sum");
  const out: DaySample[] = [];
  for (let i = 0; i < lows.length; i++) {
    const [lowC, highC, wetMm] = [lows[i], highs[i], wet[i]];
    if (typeof lowC === "number" && typeof highC === "number" && typeof wetMm === "number") out.push({ lowC, highC, wetMm });
  }
  return out;
}

type Wait = (ms: number) => Promise<void>;
const sleep: Wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** One question to the archive, its answer parsed; a refusal is asked again a little later. */
async function askArchive(url: string, wait: Wait): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429 && attempt < RETRIES) {
      await res.body?.cancel();
      // spread out, so the years refused together aren't asked again together
      await wait(RETRY_MS * (attempt + 1) + Math.random() * RETRY_MS);
      continue;
    }
    if (!res.ok) throw new Error(`open-meteo answered ${res.status}`);
    const read = await readResponseCapped(res, MAX_BYTES, "reject");
    if (!read.ok || !read.body) throw new Error("open-meteo’s answer was unreadable");
    return JSON.parse(read.body.toString("utf8"));
  }
}

const archiveYear = async (ask: ConditionsAsk, year: number, wait: Wait): Promise<DaySample[]> =>
  readArchive(await askArchive(archiveUrl(ask, year), wait));

/**
 * What a day that's over had where it ended (shared/pastWeather.ts), or null where the archive
 * has too little of it: one question, its hours read into the local day. Throws when the
 * question fails, so the route can answer 502.
 */
export async function pastWeather(ask: PastAsk, { wait = sleep }: { wait?: Wait } = {}): Promise<ForecastDay | null> {
  return readArchiveDays(await askArchive(pastUrl(ask), wait)).find((d) => d.date === ask.date) ?? null;
}

/**
 * The typical conditions for a day, or null where the archive has too little to say. Throws
 * when any year's question fails, so the route can answer 502 rather than cache a part.
 */
export async function typicalConditions(
  ask: ConditionsAsk,
  { now = new Date(), wait = sleep }: { now?: Date; wait?: Wait } = {},
): Promise<TypicalConditions | null> {
  const years = conditionsYears(now);
  const asks = Array.from({ length: years.to - years.from + 1 }, (_, i) => () => archiveYear(ask, years.from + i, wait));
  return summarizeConditions((await inTurns(AT_ONCE, asks)).flat(), years);
}

/** Every job, at most `n` running at once, the answers in the jobs' order. The first
 *  failure fails the whole, as Promise.all does, and starts nothing more. */
async function inTurns<T>(n: number, jobs: readonly (() => Promise<T>)[]): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      try {
        out[i] = await jobs[i]!();
      } catch (e) {
        next = jobs.length;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}
