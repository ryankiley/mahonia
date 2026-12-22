// A TIME ON A TRIP DAY'S ROW: the shuttle at 4:30 PM, the taxi between 8:00 and 8:20, the
// walk away at 8:30 (Ryan, 2026-12-06: "a time on any row"). Kept as the wall clock of the
// place it happens in, "16:30", and nothing else: a day's row is somewhere, and its time
// is that place's own, so there is no zone to store or convert. Shown on the reader's 12- or
// 24-hour clock, as the sunrise and sunset are (shared/daylight formatClock).

/** "HH:MM" on the 24-hour clock, as a row stores it. */
export const isClock = (s: unknown): s is string => typeof s === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);

const pad = (n: number) => String(n).padStart(2, "0");

/** A stored time as minutes after midnight: "08:30" is 510. */
export const clockMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Minutes after midnight as a row stores a time: 510 is "08:30". */
export const minutesClock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

/** One typed time: "4:30 pm", "16:30", "8", "8h30", "noon". The meridiem is null when none
 *  was typed, so a range can lend its end's to its start. */
function readOne(raw: string): { h: number; m: number; meridiem: "am" | "pm" | null } | null {
  const s = raw.trim().toLowerCase();
  if (s === "noon") return { h: 12, m: 0, meridiem: "pm" };
  if (s === "midnight") return { h: 0, m: 0, meridiem: null };
  const t = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|a|p)?$/.exec(s);
  if (!t) return null;
  const h = Number(t[1]);
  const m = t[2] ? Number(t[2]) : 0;
  const meridiem = t[3] ? (t[3].startsWith("a") ? "am" : "pm") : null;
  if (m > 59 || (meridiem ? h < 1 || h > 12 : h > 23)) return null;
  return { h, m, meridiem };
}

/** a typed time as minutes after midnight, on the half of the day given */
const minutesOf = ({ h, m }: { h: number; m: number }, meridiem: "am" | "pm" | null) =>
  (meridiem === "am" ? h % 12 : meridiem === "pm" ? (h % 12) + 12 : h) * 60 + m;

/**
 * What was typed into a row's time: a time, or a span ("8:00 to 8:20 AM", "8-8:20am",
 * "11 to 1 pm"). "" clears it; null is something that isn't a time, which the field puts
 * back rather than storing a guess. With no AM or PM it reads as the 24-hour clock, "4:30"
 * as 04:30, since that is what the figures say; the field shows it back on the reader's
 * clock, where a wrong half of the day shows. A span's start with no AM or PM of its own
 * takes its end's, unless that puts it after the end ("11 to 1 pm" starts at 11 AM).
 */
export function parseClockSpan(raw: string): { time: string; until?: string } | "" | null {
  const s = raw.trim();
  if (!s) return "";
  const parts = s.split(/\s*(?:\bto\b|\buntil\b|[–—-])\s*/i).filter(Boolean);
  if (parts.length > 2) return null;
  const a = readOne(parts[0]!);
  const b = parts[1] != null ? readOne(parts[1]) : undefined;
  if (!a || b === null) return null;
  if (!b) return { time: minutesClock(minutesOf(a, a.meridiem)) };
  let from = minutesOf(a, a.meridiem ?? b.meridiem);
  const to = minutesOf(b, b.meridiem);
  if (!a.meridiem && b.meridiem === "pm" && from > to) from -= 12 * 60;
  const time = minutesClock(from);
  return to > from ? { time, until: minutesClock(to) } : { time };
}

/**
 * What was typed into the hike's end time, which is after its `start`: "4 pm", or a bare "4"
 * on a hike from six, which is the afternoon's. "" clears it; null is something that isn't a
 * time, or isn't after the start.
 */
export function parseClockEnd(raw: string, start: string): string | null {
  const read = parseClockSpan(raw);
  if (!read) return read;
  const end = read.until ?? read.time;
  if (end > start) return end;
  const later = clockMinutes(end) + 12 * 60;
  const bare = !/[ap]\.?\s*m?\.?\s*$|noon|midnight/i.test(raw);
  return bare && later < 24 * 60 && minutesClock(later) > start ? minutesClock(later) : null;
}

let clock: Intl.DateTimeFormat | undefined;
let clockLocale: string | undefined;
function clockFormat(locale?: string): Intl.DateTimeFormat {
  if (!clock || clockLocale !== locale) {
    clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
    clockLocale = locale;
  }
  return clock;
}
const partsOf = (hhmm: string, locale?: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return clockFormat(locale).formatToParts(Date.UTC(2000, 0, 1, h, m));
};

/** "16:30" on the reader's clock: "4:30 PM", or "16:30". `locale` is left out in the app
 *  so the browser's own says which (formatClock's reason), and named in a test. */
export function formatClockTime(hhmm: string, locale?: string): string {
  return partsOf(hhmm, locale)
    .map((p) => p.value)
    .join("");
}

/**
 * A row's time as it reads: "4:30 PM", or a span, "8:00 to 8:20 AM", saying the AM or PM
 * once when both ends share it ("11:30 AM to 1:00 PM" when they don't). In words, not a
 * dash, as the app's prose is.
 */
export function formatClockSpan(time: string, until?: string, locale?: string): string {
  if (!until) return formatClockTime(time, locale);
  const a = partsOf(time, locale);
  const b = partsOf(until, locale);
  const period = (ps: Intl.DateTimeFormatPart[]) => ps.find((p) => p.type === "dayPeriod")?.value;
  const shared = period(a) != null && period(a) === period(b);
  const start = (shared ? a.filter((p) => p.type !== "dayPeriod") : a)
    .map((p) => p.value)
    .join("")
    .trim();
  return `${start} to ${b.map((p) => p.value).join("")}`;
}
