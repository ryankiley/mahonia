import { parseClockSpan } from "../../shared/clockTime";
import { isLatLon } from "../../shared/coord";
import { uid } from "../../shared/id";
import { MAX_DAY_ENTRIES, MAX_LABEL_LEN, MAX_NOTE_LEN } from "../../shared/ops";
import { MAX_TRAIL_LABEL_LEN, MAX_TRAIL_URL_LEN, normalizeTrailUrl } from "../../shared/trailLink";
import { isWalk, placeByTime, WALK_LABEL } from "../../shared/tripDay";
import { DAY_WALK, PLACE_KINDS, type DayEntry, type HikeEnd } from "../../shared/types";

// A TRIP DAY'S ROWS, as the connector reads and writes them: the hike and the places
// around it, each in one shape that get_list answers with and edit_list takes back, so
// an assistant can build the day the Trip tab shows and change it by sending back what
// it read (Ryan, 2026-12-06: "test that all new edits to the mcp could make a list like
// the one we've been working on"). The connector's word for the day's walk is the app's,
// a hike, and its two ends are the Trailhead and Trail end rows.

const HIKE = "hike";
/** a row's kinds as the connector names them: the hike, then the kinds of place */
export const DAY_ROW_KINDS = [HIKE, ...PLACE_KINDS] as const;
const ROW_FIELDS = ["name", "kind", "place", "lat", "lon", "time", "until", "note", "trailhead", "trail_end", "trail_end_note", "trail_url", "trail_label"];
/** on the hike only, and the three a hike can't take */
const HIKE_ONLY = ["trailhead", "trail_end", "trail_end_note", "trail_url", "trail_label"];
const NOT_ON_HIKE = ["place", "lat", "lon"];

/** edit_list's schema for a day's rows: a few words a field, since every byte of it is
 *  in every conversation with the connector on; the lengths are refused by name
 *  (parseRow) rather than declared */
export const DAY_ROWS_SCHEMA = {
  type: "array",
  maxItems: MAX_DAY_ENTRIES,
  description: "The day’s rows in order, as get_list gives them, in place of the ones it has; [] clears. A timed row moves to where its time puts it.",
  items: {
    type: "object",
    properties: {
      name: { type: "string", description: "What it is: Breakfast, Check in, Bus to Courmayeur." },
      kind: { type: "string", enum: DAY_ROW_KINDS, description: "hike for the day’s walk, one a day; else the place’s kind, for its icon. Left out, read off the name." },
      place: { type: "string", description: "Where it is, by the map’s name; for transport, where you board." },
      lat: { type: "number", description: "Where place is, with lon." },
      lon: { type: "number", description: "With lat." },
      time: { type: "string", description: "24-hour, 07:30." },
      until: { type: "string", description: "A span’s end, after time." },
      note: { type: "string", description: "The booking, what’s included; on the hike, the trailhead’s." },
      trailhead: { type: "object", description: "The hike’s start, {name, lat, lon}; with both ends placed the day walks the route between them." },
      trail_end: { type: "object", description: "The hike’s end, {name, lat, lon}." },
      trail_end_note: { type: "string", description: "The hike’s trail end’s note." },
      trail_url: { type: "string", description: "The hike’s own trail page, an http(s) link such as AllTrails." },
      trail_label: { type: "string", description: "A name for it; left out, the site’s." },
    },
  },
};

const endOut = (p: HikeEnd | undefined) => p && { name: p.label, ...(p.lat != null ? { lat: p.lat, lon: p.lon } : {}) };

/** One row of a day as the connector answers with it: only what it has, the kind only
 *  when one was picked (left out, the app reads it off the name, and so does a write). */
export function describeDayRow(e: DayEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: e.label,
    kind: isWalk(e) ? HIKE : e.kind,
    place: e.place,
    lat: e.lat,
    lon: e.lon,
    time: e.time,
    until: e.until,
    note: e.note,
    trailhead: endOut(e.from),
    trail_end: endOut(e.to),
    trail_end_note: e.endNote,
    trail_url: e.trailUrl,
    trail_label: e.trailLabel,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/** Whether a day's stored row says anything a reader needs: the hike the day makes
 *  anyway, named Hike and holding nothing, doesn't. */
export const saysSomething = (e: DayEntry) =>
  !isWalk(e) || e.label !== WALK_LABEL || !!(e.from || e.to || e.time || e.note || e.endNote || e.trailUrl);

/**
 * A day's rows from a call, as the day stores them, or what's wrong with them. They
 * replace the day's rows in the order given, and a timed row then moves to where its
 * time puts it, as the Trip tab moves one (placeByTime). Each keeps a stored row's id,
 * the hike the stored hike's and the rest in order, so the rows get_list gave, sent back
 * unchanged, change nothing.
 */
export function dayRowsFrom(raw: unknown, stored: readonly DayEntry[] | undefined, day: number): DayEntry[] | string {
  if (!Array.isArray(raw)) return `Day ${day}'s rows must be an array of rows, or [] to clear them.`;
  if (raw.length > MAX_DAY_ENTRIES) return `A day holds at most ${MAX_DAY_ENTRIES} rows; day ${day}'s has ${raw.length}.`;
  const hikeId = stored?.find(isWalk)?.id ?? uid();
  const ids = (stored ?? []).filter((e) => !isWalk(e)).map((e) => e.id);
  const rows: DayEntry[] = [];
  for (const [j, r] of raw.entries()) {
    const row = parseRow(r, `Day ${day}'s row ${j + 1}`);
    if (typeof row === "string") return row;
    if (isWalk(row)) {
      if (rows.some(isWalk)) return `Day ${day} has two hikes; a day has one, its walk.`;
      rows.push({ ...row, id: hikeId });
    } else rows.push({ ...row, id: ids.shift() ?? uid() });
  }
  return rows.reduce((placed, e) => (e.time ? placeByTime(placed, e.id) : placed), rows);
}

/** one row of a call, without its id, or what's wrong with it */
function parseRow(raw: unknown, at: string): Omit<DayEntry, "id"> | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return `${at} must be an object with a name.`;
  const r = raw as Record<string, unknown>;
  const stray = Object.keys(r).filter((k) => !ROW_FIELDS.includes(k));
  if (stray.length) return `${at}: a row takes ${ROW_FIELDS.join(", ")}; ${stray.map((k) => `"${k}"`).join(", ")} isn’t one of them.`;
  if (r.kind !== undefined && !(DAY_ROW_KINDS as readonly unknown[]).includes(r.kind)) return `${at}: kind is one of ${DAY_ROW_KINDS.join(", ")}, or left out to read it off the name.`;
  const hike = r.kind === HIKE;
  const misplaced = Object.keys(r).filter((k) => r[k] != null && (hike ? NOT_ON_HIKE : HIKE_ONLY).includes(k));
  if (misplaced.length) return `${at}: ${misplaced.join(", ")} ${hike ? "goes on a place, not the hike; the hike’s ends are trailhead and trail_end" : "goes on the hike only (kind: hike)"}.`;

  const text = (key: string, max: number): string | undefined | Error => {
    const v = r[key];
    if (v == null || v === "") return undefined;
    if (typeof v !== "string") return new Error(`${at}: ${key} must be text.`);
    return v.length > max ? new Error(`${at}: ${key} holds at most ${max} characters; this one is ${v.length}.`) : v;
  };
  const name = text("name", MAX_LABEL_LEN);
  const place = text("place", MAX_LABEL_LEN);
  const note = text("note", MAX_NOTE_LEN);
  const endNote = text("trail_end_note", MAX_NOTE_LEN);
  const trailUrl = text("trail_url", MAX_TRAIL_URL_LEN);
  const trailLabel = text("trail_label", MAX_TRAIL_LABEL_LEN);
  for (const v of [name, place, note, endNote, trailUrl, trailLabel]) if (v instanceof Error) return v.message;
  if (!name && !hike) return `${at} needs a name: what it is on the day, such as Breakfast or Bus to Courmayeur.`;

  const href = trailUrl ? normalizeTrailUrl(trailUrl) : undefined;
  if (href === null) return `${at}: trail_url "${trailUrl as string}" isn’t an http(s) link.`;
  if (trailLabel && !href) return `${at}: trail_label names the hike’s trail_url, and there is none: send it too.`;

  const time = clock(r.time);
  const until = clock(r.until);
  if (time === null || until === null) return `${at}: a time is on the 24-hour clock, such as 07:30 or 16:45.`;
  if (until && (!time || until <= time)) return `${at}: until is a span’s end, after its time.`;
  const where = coords(r.lat, r.lon, at);
  if (typeof where === "string") return where;
  const from = hikeEnd(r.trailhead, `${at}'s trailhead`);
  const to = hikeEnd(r.trail_end, `${at}'s trail_end`);
  if (typeof from === "string") return from;
  if (typeof to === "string") return to;

  return {
    label: (name as string | undefined) ?? WALK_LABEL,
    ...(hike ? { kind: DAY_WALK } : r.kind ? { kind: r.kind as DayEntry["kind"] } : {}),
    ...(place ? { place: place as string } : {}),
    ...where,
    ...(note ? { note: note as string } : {}),
    ...(time ? { time } : {}),
    ...(until ? { until } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(endNote ? { endNote: endNote as string } : {}),
    ...(href ? { trailUrl: href } : {}),
    ...(trailLabel ? { trailLabel: trailLabel as string } : {}),
  };
}

/** a time as stored, undefined for none, null for one that isn't (a span is refused:
 *  its end is until) */
function clock(v: unknown): string | undefined | null {
  if (v == null || v === "") return undefined;
  const t = typeof v === "string" ? parseClockSpan(v) : null;
  return t && !t.until ? t.time : null;
}

function coords(lat: unknown, lon: unknown, at: string): { lat?: number; lon?: number } | string {
  if (lat == null && lon == null) return {};
  return isLatLon(lat, lon) ? { lat: lat as number, lon: lon as number } : `${at}: lat and lon go together, a latitude from -90 to 90 and a longitude from -180 to 180.`;
}

function hikeEnd(raw: unknown, at: string): HikeEnd | undefined | string {
  if (raw == null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) return `${at} must be an object with a name, and lat and lon when known.`;
  const e = raw as Record<string, unknown>;
  const stray = Object.keys(e).filter((k) => !["name", "lat", "lon"].includes(k));
  if (stray.length) return `${at} takes name, lat and lon; ${stray.map((k) => `"${k}"`).join(", ")} isn’t one of them.`;
  if (typeof e.name !== "string" || !e.name.trim()) return `${at} needs a name.`;
  if (e.name.length > MAX_LABEL_LEN) return `${at}'s name holds at most ${MAX_LABEL_LEN} characters.`;
  const where = coords(e.lat, e.lon, at);
  return typeof where === "string" ? where : { label: e.name, ...where };
}
