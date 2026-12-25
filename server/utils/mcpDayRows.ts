import { parseClockSpan } from "../../shared/clockTime";
import { isLatLon } from "../../shared/coord";
import { uid } from "../../shared/id";
import { MAX_DAY_ENTRIES, MAX_LABEL_LEN, MAX_NOTE_LEN } from "../../shared/ops";
import { MAX_TRAIL_LABEL_LEN, MAX_TRAIL_URL_LEN, normalizeTrailUrl } from "../../shared/trailLink";
import type { TimeGuess } from "../../shared/dayTimes";
import { trailEndIdOf } from "../../shared/places";
import { isRecord } from "../../shared/record";
import { sameText } from "../../shared/tidyText";
import { dayTimeline, isWalk, placeByTime, placeNewRow, WALK_LABEL, walkIdOf } from "../../shared/tripDay";
import { DAY_WALK, PLACE_KINDS, type DayEntry, type HikeEnd } from "../../shared/types";
import { refuse } from "./mcpRefusal";

// A TRIP DAY'S ROWS, as the connector reads and writes them: the hike, the stops, the rides and
// where you sleep, each in one shape that get_list answers with and edit_list takes back, so
// an assistant can build the day the Trip tab shows and change it by sending back what
// it read (Ryan, 2026-12-06: "test that all new edits to the mcp could make a list like
// the one we've been working on"). The connector's word for the day's walk is the app's,
// a hike, and its two ends are the Trailhead and Trail end rows.

const HIKE = "hike";
const kindWord = (e: DayEntry) => (isWalk(e) ? HIKE : e.kind);
/** a row's kinds as the connector names them: the hike, a stop, a ride, then where you sleep */
export const DAY_ROW_KINDS = [HIKE, ...PLACE_KINDS] as const;
/** what a call hears for a row a day doesn't list (Ryan, 2026-12-23: "Put it in the note") */
const NOT_LISTED = "a day lists its hike (kind hike), stops (stop: anywhere else you go, such as a shop, a temple or a restaurant), rides (ride: a bus, shuttle, train, ferry, taxi or cable car) and where you sleep (stay, hut or camp). Put anything else, such as a flight or where the luggage goes, in the day’s note, and tell the person that’s where it went";
/** on the hike only, and the three a hike can't take */
const HIKE_ONLY = ["trailhead", "trail_end", "trail_end_note", "trail_url", "trail_label"];
const NOT_ON_HIKE = ["place", "lat", "lon"];
/** what get_list says of a row that isn't the row's to set: the page's guesses at its times.
 *  Taken back without a word, so rows sent back as read aren't refused, and never stored */
const ESTIMATES = ["estimated_time", "estimated_end"];

/** edit_list's schema for a day's rows: a few words a field, since every byte of it is
 *  in every conversation with the connector on; the lengths are refused by name
 *  (parseRow) rather than declared */
export const DAY_ROWS_SCHEMA = {
  type: "array",
  maxItems: MAX_DAY_ENTRIES,
  description: "The day’s rows in order, as get_list gives them, in place of the ones it has; [] clears. Kept in the order sent. Only the hike, stops, rides and where you sleep: anything else, such as a flight, goes in the day’s note; tell the person so.",
  items: {
    type: "object",
    properties: {
      id: { type: "string", description: "get_list’s, on a row the day already has." },
      name: { type: "string", description: "What it is: Check in, Bus to Courmayeur." },
      kind: { type: "string", enum: DAY_ROW_KINDS, description: "hike for the day’s walk, one a day; stop for anywhere else you go, a shop, a temple, a restaurant (only the app puts one at its mile on the trail); ride for any bus, shuttle, train, ferry, taxi or cable car; stay, hut or camp for where you sleep. Needed on a new row." },
      place: { type: "string", description: "Where it is, by the map’s name; for a ride, where you board." },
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

/** the fields a row takes, apart from its id */
const ROW_FIELDS = Object.keys(DAY_ROWS_SCHEMA.items.properties).filter((k) => k !== "id");

/** edit_list's schema for changes to single rows. The fields are DAY_ROWS_SCHEMA's, said in
 *  words: a second copy of them would be in every conversation too */
export const DAY_ROW_EDITS_SCHEMA = {
  type: "array",
  maxItems: MAX_DAY_ENTRIES,
  description: "Instead of rows, to change some and leave the rest: each {id} from get_list with only the fields to change, null clearing one, or {id, remove: true}; without an id, a new row. A new time moves its row to match. Fields as in rows.",
  items: { type: "object" },
};

/** an object without its empty fields */
const compact = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));

const endOut = (p: HikeEnd | undefined) => p && { name: p.label, ...(p.lat != null ? { lat: p.lat, lon: p.lon } : {}) };

/** One row of a day as the connector answers with it: its id, only what it has, and,
 *  from `guesses`, the times the page shows behind a "~" where none was typed: when it
 *  happens, and when a hike reaches its trail end. */
export function describeDayRow(e: DayEntry, guesses?: ReadonlyMap<string, TimeGuess>): Record<string, unknown> {
  return compact({
    id: e.id,
    name: e.label,
    kind: kindWord(e),
    place: e.place,
    lat: e.lat,
    lon: e.lon,
    time: e.time,
    estimated_time: guesses?.get(e.id)?.time,
    until: e.until,
    estimated_end: e.until ? undefined : guesses?.get(trailEndIdOf(e.id))?.time,
    note: e.note,
    trailhead: endOut(e.from),
    trail_end: endOut(e.to),
    trail_end_note: e.endNote,
    trail_url: e.trailUrl,
    trail_label: e.trailLabel,
  });
}

/** Whether a day's stored row says anything a reader needs: the hike the day makes
 *  anyway, named Hike and holding nothing, doesn't. */
export const saysSomething = (e: DayEntry) =>
  !isWalk(e) || e.label !== WALK_LABEL || !!(e.from || e.to || e.time || e.note || e.endNote || e.trailUrl);

/**
 * A day's rows from a call, as the day stores them, or a refusal saying what's wrong. They
 * replace the day's rows in the order given, which stands whatever their times say, as a row
 * dragged on the Trip tab does: sorting them undid any order set by hand. A row naming a stored row's id is
 * that row, and then one with no id is new; where none names any, the stored ids are handed
 * out in order, the hike's to the hike. So the rows get_list gave, sent back unchanged,
 * change nothing.
 */
export function dayRowsFrom(raw: unknown, stored: readonly DayEntry[] | undefined, day: number): DayEntry[] {
  if (!Array.isArray(raw)) refuse(`Day ${day}'s rows must be an array of rows, or [] to clear them.`);
  if (raw.length > MAX_DAY_ENTRIES) refuse(`A day holds at most ${MAX_DAY_ENTRIES} rows; day ${day}'s has ${raw.length}.`);
  const left = [...(stored ?? [])];
  const take = (fits: (e: DayEntry) => boolean) => {
    const k = left.findIndex(fits);
    return k < 0 ? undefined : left.splice(k, 1)[0];
  };
  const parsed = raw.map((r, j) => {
    const { id, ...fields } = objectOf(r, `Day ${day}'s row ${j + 1}`);
    // a row it already has needn't say again what it is
    const known = fields.kind == null && stored?.find((e) => e.id === id);
    const row = parseRow(known ? { ...fields, kind: kindWord(known) } : fields, `Day ${day}'s row ${j + 1}`);
    return { row, was: take((e) => e.id === id && isWalk(e) === isWalk(row)) };
  });
  const hikes = parsed.filter((p) => isWalk(p.row));
  if (hikes.length > 1 && hikes.some((p) => !p.was)) refuse(`Day ${day} has two hikes; a day has one, its walk.`);
  const named = parsed.some((p) => p.was);
  const rows: DayEntry[] = [];
  for (const { row, was } of parsed) {
    const kept = was ?? (isWalk(row) ? take(isWalk) : named ? undefined : take((e) => !isWalk(e)));
    rows.push({ ...unsaid(kept), ...row, id: kept?.id ?? uid() });
  }
  return rows;
}

/**
 * A day's rows with single ones changed, added or taken off (edit_rows), the rest as they
 * are stored. A row named by id takes only the fields given; what a changed field makes
 * untrue goes with it (a new place's old pin, a cleared time's end, a new link's old name).
 * A row given a time moves to where that puts it, and a new one goes where the Trip tab
 * would put it (placeNewRow).
 */
export function editDayRows(raw: unknown, stored: readonly DayEntry[] | undefined, dayId: string | undefined, day: number): DayEntry[] {
  if (!Array.isArray(raw)) refuse(`Day ${day}'s edit_rows must be an array of changes, each naming a row by its id, or a new row.`);
  let rows = [...(stored ?? [])];
  const seen = new Set<unknown>();
  for (const [j, r] of raw.entries()) {
    const at = `Day ${day}'s edit_rows entry ${j + 1}`;
    const { id, remove, ...fields } = objectOf(r, at);
    if (remove !== undefined && typeof remove !== "boolean") refuse(`${at}: remove must be true or false.`);
    if (id == null) {
      if (remove) refuse(`${at}: name the row to remove by its id, from get_list.`);
      const row: DayEntry = { ...parseRow(fields, at), id: uid() };
      if (isWalk(row) && rows.some(isWalk)) refuse(`Day ${day} already has a hike; change it by its id, from get_list.`);
      rows = placeNewRow(rows, row);
      continue;
    }
    if (seen.has(id)) refuse(`${at}: row "${String(id)}" is named twice; give its changes in one entry.`);
    seen.add(id);
    // the hike a day has before anybody touches it isn't stored; a change to it stores it
    // where it stood, as the Trip tab does
    if (dayId && id === walkIdOf(dayId) && !rows.some(isWalk)) {
      if (remove) refuse(`${at}: that hike is there because the day has a distance or a climb; clear distance_km and ascent_m, or set rest: true.`);
      rows = dayTimeline(rows, dayId, true);
    }
    const was = rows.find((e) => e.id === id);
    if (!was) refuse(`Day ${day} has no row "${String(id)}". ${rows.length ? `Its rows are ${rows.map((e) => `${e.label} (${e.id})`).join(", ")}.` : "It has no rows."}`);
    if (remove) {
      rows = rows.filter((e) => e !== was);
      continue;
    }
    if (!Object.keys(fields).length) refuse(`${at}: nothing to change on "${was.label}": give the fields to change, or remove: true.`);
    if (fields.kind != null && (fields.kind === HIKE) !== isWalk(was)) refuse(`${at}: "${was.label}" is ${isWalk(was) ? "the hike and can’t become another row" : "not the hike and can’t become it"}; remove it and add the other.`);
    const { id: _id, ...now } = describeDayRow(was);
    const changes = (key: string) => key in fields && !sameText(String(fields[key] ?? ""), String(now[key] ?? ""));
    if (changes("place")) {
      delete now.lat;
      delete now.lon;
    }
    if (!fields.time && "time" in fields) delete now.until;
    if (changes("trail_url")) delete now.trail_label;
    const merged = compact({ ...now, ...fields, ...(isWalk(was) ? { kind: HIKE } : {}) });
    const row: DayEntry = { ...unsaid(was), ...parseRow(merged, at), id: was.id };
    rows = rows.map((e) => (e === was ? row : e));
    if (row.time !== was.time) rows = placeByTime(rows, row.id);
  }
  if (rows.length > MAX_DAY_ENTRIES) refuse(`A day holds at most ${MAX_DAY_ENTRIES} rows; that would make day ${day}'s ${rows.length}.`);
  return rows;
}

/** what a stored hike holds that the connector's rows don't say, kept through a write: its
 *  trail on a trip of several, and figures of its own */
function unsaid(e: DayEntry | undefined): Partial<DayEntry> {
  const { routeId, distanceM, ascentM, descentM } = e ?? {};
  return compact({ routeId, distanceM, ascentM, descentM });
}

/** a row of a call, without the page's guesses at its times (ESTIMATES) */
function objectOf(raw: unknown, at: string): Record<string, unknown> {
  if (!isRecord(raw)) refuse(`${at} must be an object with a name.`);
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !ESTIMATES.includes(k)));
}

/** one row of a call, without its id */
function parseRow(r: Record<string, unknown>, at: string): Omit<DayEntry, "id"> {
  const stray = Object.keys(r).filter((k) => !ROW_FIELDS.includes(k));
  if (stray.length) refuse(`${at}: a row takes ${ROW_FIELDS.join(", ")}; ${stray.map((k) => `"${k}"`).join(", ")} isn’t one of them.`);
  if (!(DAY_ROW_KINDS as readonly unknown[]).includes(r.kind)) refuse(`${at} ${r.kind == null ? "needs a kind" : `can’t be of kind "${String(r.kind)}"`}: ${NOT_LISTED}.`);
  const hike = r.kind === HIKE;
  const misplaced = Object.keys(r).filter((k) => r[k] != null && (hike ? NOT_ON_HIKE : HIKE_ONLY).includes(k));
  if (misplaced.length) refuse(`${at}: ${misplaced.join(", ")} ${hike ? "goes on a stop, a ride or where you sleep, not the hike; the hike’s ends are trailhead and trail_end" : "goes on the hike only (kind: hike)"}.`);

  const text = (key: string, max: number): string | undefined => {
    const v = r[key];
    if (v == null || v === "") return undefined;
    if (typeof v !== "string") refuse(`${at}: ${key} must be text.`);
    if (v.length > max) refuse(`${at}: ${key} holds at most ${max} characters; this one is ${v.length}.`);
    return v;
  };
  const name = text("name", MAX_LABEL_LEN);
  const place = text("place", MAX_LABEL_LEN);
  const note = text("note", MAX_NOTE_LEN);
  const endNote = text("trail_end_note", MAX_NOTE_LEN);
  const trailUrl = text("trail_url", MAX_TRAIL_URL_LEN);
  const trailLabel = text("trail_label", MAX_TRAIL_LABEL_LEN);
  if (!name && !hike) refuse(`${at} needs a name: what it is on the day, such as Check in or Bus to Courmayeur.`);

  const href = trailUrl ? normalizeTrailUrl(trailUrl) : undefined;
  if (href === null) refuse(`${at}: trail_url "${trailUrl}" isn’t an http(s) link.`);
  if (trailLabel && !href) refuse(`${at}: trail_label names the hike’s trail_url, and there is none: send it too.`);

  const time = clock(r.time);
  const until = clock(r.until);
  if (time === null || until === null) refuse(`${at}: a time is on the 24-hour clock, such as 07:30 or 16:45.`);
  if (until && (!time || until <= time)) refuse(`${at}: until is a span’s end, after its time.`);
  const where = coords(r.lat, r.lon, at);
  const from = hikeEnd(r.trailhead, `${at}'s trailhead`);
  const to = hikeEnd(r.trail_end, `${at}'s trail_end`);

  return {
    label: name ?? WALK_LABEL,
    kind: hike ? DAY_WALK : (r.kind as DayEntry["kind"]),
    ...(place ? { place } : {}),
    ...where,
    ...(note ? { note } : {}),
    ...(time ? { time } : {}),
    ...(until ? { until } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(endNote ? { endNote } : {}),
    ...(href ? { trailUrl: href } : {}),
    ...(trailLabel ? { trailLabel } : {}),
  };
}

/** a time as stored, undefined for none, null for one that isn't (a span is refused:
 *  its end is until) */
function clock(v: unknown): string | undefined | null {
  if (v == null || v === "") return undefined;
  const t = typeof v === "string" ? parseClockSpan(v) : null;
  return t && !t.until ? t.time : null;
}

function coords(lat: unknown, lon: unknown, at: string): { lat?: number; lon?: number } {
  if (lat == null && lon == null) return {};
  return isLatLon(lat, lon) ? { lat: lat as number, lon: lon as number } : refuse(`${at}: lat and lon go together, a latitude from -90 to 90 and a longitude from -180 to 180.`);
}

function hikeEnd(raw: unknown, at: string): HikeEnd | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) refuse(`${at} must be an object with a name, and lat and lon when known.`);
  const e = raw as Record<string, unknown>;
  const stray = Object.keys(e).filter((k) => !["name", "lat", "lon"].includes(k));
  if (stray.length) refuse(`${at} takes name, lat and lon; ${stray.map((k) => `"${k}"`).join(", ")} isn’t one of them.`);
  if (typeof e.name !== "string" || !e.name.trim()) refuse(`${at} needs a name.`);
  if (e.name.length > MAX_LABEL_LEN) refuse(`${at}'s name holds at most ${MAX_LABEL_LEN} characters.`);
  return { label: e.name, ...coords(e.lat, e.lon, at) };
}
