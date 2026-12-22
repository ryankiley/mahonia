// Trail distance — how far the route in the trail link actually goes.
//
// TYPED, never fetched. The obvious alternative — read it off the linked page — is
// the same dead end trailLink.ts documents for names: alltrails.com answers a
// server-side GET with 403 whatever user-agent you send, its robots.txt disallows
// `//api/`, and there is no public API to ask instead. A slug carries a name; it
// never carries a distance. So the number comes from the one source that always
// has it — the person who just read it off the page they linked.
//
// Stored in METRES, the way weight is stored in milligrams: one canonical unit, the
// entry unit is a display concern. It is the trip's length, typed with or without a
// link, so removing the link leaves it (CLEARS_WITH_LINK, shared/trailLink.ts).
//
// This file is only the LENGTH. Elevation, gradient, the per-day itinerary and the burn
// model all exist now and all live elsewhere — shared/gpx.ts reads the route's shape,
// shared/tripPlan.ts turns it into time and calories. What stays out of here is anything
// that needs more than a number and a unit.

// tidyText.ts pins the locale numbers are grouped in (heights render on the
// server-rendered share views too) and typedNumber.ts is the rule a typed number is read
// by; neither imports anything itself, and trailLink.ts nothing that comes back here, so nothing can cycle.
import { shownDays } from "./calendar";
import { formatCount } from "./tidyText";
import { trailCount } from "./trailLink";
import { parseNumberToken, TYPED_NUMBER } from "./typedNumber";
import { DAY_WALK, type ListData, type ListMeta, type TripDay } from "./types";

/** Metres per distance unit: the one place each conversion factor is written. */
const M_PER_UNIT = {
  m: 1,
  km: 1000,
  mi: 1609.344,
  ft: 0.3048,
} as const;

/** Every unit the PARSER understands — "800 m" and "2000 ft" are things people type. */
export type DistanceUnit = keyof typeof M_PER_UNIT;

/**
 * The units a list can be SET to. Only two, because this is the choice "which system
 * does this trip read in", not "which of four units". Metres and feet stay typeable —
 * a 900 m approach is a real thing to enter — they're just not a mode a whole list
 * sits in, and offering them as one would mean a list that renders a 12 km hike as
 * "12000 m".
 */
export const DISPLAY_DISTANCE_UNITS = ["km", "mi"] as const;
export type DisplayDistanceUnit = (typeof DISPLAY_DISTANCE_UNITS)[number];

// The stored bound, applied INSIDE the parser for the same reason trailLink.ts
// clamps there: this is the only limit there is. 10,000 km is longer than the
// longest thru-hike on earth and still nowhere near a float that misbehaves.
export const MAX_DISTANCE_M = 10_000_000;

/** One unit word → the unit it names, or null when the word isn't a unit we know. */
function unitFromToken(token: string): DistanceUnit | null {
  const u = token.replace(/[. ]/g, "");
  if (u === "km" || u === "kms" || u.startsWith("kilomet")) return "km";
  if (u === "m" || u === "mtr" || u.startsWith("met")) return "m";
  // "mi"/"mile"/"miles" only — a bare "m" is metres, and guessing miles from it
  // would silently multiply a route by 1609.
  if (u === "mi" || u.startsWith("mile")) return "mi";
  if (u === "ft" || u === "feet" || u === "foot") return "ft";
  return null;
}

// A fresh regex per call because /g carries lastIndex state.
const distanceScan = () => new RegExp(String.raw`(${TYPED_NUMBER})\s*([a-z]+)?`, "g");

type Candidate = { metres: number; unit: DistanceUnit | null };

/**
 * Parse a human distance into metres. Takes what someone TYPES ("7.5", "7.5 mi",
 * "12km", "12,5 km") and also what they PASTE off the page they linked
 * ("Length: 7.5 mi", "7.5 mi • 3,159 ft • Out & back"), because the number is on
 * that page and retyping it is the step worth removing.
 *
 * A bare number is read in the caller's fallback unit (see resolveDistanceUnit),
 * which is what makes "12" mean 12 km on a km list and 12 miles elsewhere.
 *
 * WHICH number, when a paste holds several: a stats line pairs a LENGTH in km/mi with
 * a GAIN in m/ft, so a lone km/mi candidate is the length whatever order they came in
 * — that's what makes "7.5 mi • 3,159 ft" and "3,159 ft • 7.5 mi" both read 7.5 mi.
 * Failing that it takes the first, and a number qualified by a word that ISN'T a unit
 * ("10 furlongs") is rejected outright rather than quietly read as a bare number.
 *
 * Returns null for anything unparseable, non-positive, or past the bound.
 */
export function parseDistanceM(raw: string, fallbackUnit: DistanceUnit): number | null {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;

  const candidates: Candidate[] = [];
  // A typed number, then the word attached to it if there is one. The number is read by
  // the one rule (shared/typedNumber), which is what tells the two commas in a pasted
  // stats line apart: "3,159 ft" is three thousand, "12,5 km" twelve and a half. A space
  // groups thousands too ("12 000 m"): taken as the end of the number, that parsed as a
  // bare "12" and became twelve MILES on an imperial list.
  const scan = distanceScan();
  for (let m = scan.exec(s); m; m = scan.exec(s)) {
    // A leading minus belongs to the number, and a negative distance is not one.
    // Checked from the source rather than captured, so "7.5 mi • -3 ft" still works.
    if (s[m.index - 1] === "-") continue;
    // ",9" opens with a decimal comma, but straight after a word the comma or full stop
    // is the sentence's: "Out & back,12 km" is twelve.
    const afterWord = /^[.,]/.test(m[1]!) && /\p{L}/u.test(s[m.index - 1] ?? "");
    const value = parseNumberToken(afterWord ? m[1]!.slice(1) : m[1]!);
    if (!Number.isFinite(value) || value <= 0) continue;
    const word = m[2];
    if (!word) {
      candidates.push({ metres: value * M_PER_UNIT[fallbackUnit], unit: null });
      continue;
    }
    const unit = unitFromToken(word);
    // qualified by something we don't understand — decline this candidate rather than
    // pretend the qualifier wasn't there
    if (unit == null) continue;
    candidates.push({ metres: value * M_PER_UNIT[unit], unit });
  }
  if (!candidates.length) return null;

  const routeScale = candidates.filter((c) => c.unit === "km" || c.unit === "mi");
  const chosen = routeScale.length === 1 ? routeScale[0]! : candidates[0]!;

  const metres = Math.round(chosen.metres);
  return metres > 0 && metres <= MAX_DISTANCE_M ? metres : null;
}

/** One of `list`'s members, or undefined for anything else — the shape every
 *  stored-enum normalizer here takes (unit fields round-trip through storage). */
function oneOf<T>(list: readonly T[], raw: unknown): T | undefined {
  return list.includes(raw as T) ? (raw as T) : undefined;
}

/** A stored distance unit, or undefined when it isn't one of the two. */
export function normalizeDistanceUnit(raw: unknown): DisplayDistanceUnit | undefined {
  return oneOf(DISPLAY_DISTANCE_UNITS, raw);
}

/**
 * The unit a list's distance actually reads in: the owner's explicit pick, else MILES.
 *
 * The fallback USED to follow the weight unit, on the reasoning that a gram list is a
 * metric list. It doesn't any more, because the two choices turned out not to travel
 * together: the app's default weight unit is grams because that's the useful unit for
 * gear, and plenty of people weigh a pack in grams and walk in miles — trail signs,
 * guidebooks and the pages people paste from all say miles for most of this app's
 * users. Having the distance flip units because someone switched to ounces was a
 * surprise rather than a convenience.
 *
 * An explicit pick still wins and is still remembered, which is the part that matters.
 */
export function resolveDistanceUnit(explicit: string | undefined): DisplayDistanceUnit {
  return normalizeDistanceUnit(explicit) ?? "mi";
}

/**
 * The formatDistance figure with its decimal ALWAYS shown — "11.0 mi", never "11 mi".
 *
 * For distances that form a COLUMN. A whole number that drops its decimal is a character
 * narrower than the rows above and below it, so the unit slides left and the column stops
 * being a column. The day fields already pad for exactly this reason; the waypoint rows
 * sit in the same lists and have to agree.
 *
 * Separate from formatDistance rather than an option on it, because most callers want the
 * shorter reading — a sentence saying "11 mi" should not say "11.0 mi".
 */
export function formatDistancePadded(metres: number, unit: DisplayDistanceUnit): string {
  const n = metres / M_PER_UNIT[unit];
  return `${n.toFixed(1)} ${unit}`;
}

/** A tidy label for a distance in metres: "7.5 mi", "12.1 km", "800 m". */
export function formatDistance(metres: number, unit: DisplayDistanceUnit): string {
  if (unit === "mi") {
    return `${Number.parseFloat((metres / M_PER_UNIT.mi).toFixed(1))} mi`;
  }
  // Under a kilometre, kilometres read as "0.4 km" — true, but metres are what a
  // sign at the trailhead would say.
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${Number.parseFloat((metres / M_PER_UNIT.km).toFixed(1))} km`;
}

/**
 * The unit a HEIGHT reads in beside a distance in `unit`: feet on a miles list, metres on
 * a kilometres one, which is how the two systems are actually spoken — nobody says "12
 * miles and 900 metres of climb".
 *
 * Here rather than in each component because four of them ask the same question (the
 * profile, the plan's chips, its day rows, and the shared view's itinerary) and a height
 * labelled "m" beside a distance in miles is the kind of disagreement one of them would
 * eventually drift into on its own.
 */
export function heightUnitFor(unit: DisplayDistanceUnit): "ft" | "m" {
  return unit === "mi" ? "ft" : "m";
}

/**
 * A height in metres as the bare number heightUnitFor asks for, grouped for reading
 * ("7,316"). The unit word is the caller's, because most of them draw it as its own
 * element in a lesser ink.
 *
 * `step` is in the DISPLAY unit and the caller's to choose: a figure printed once can be
 * exact, while one rewritten under a moving cursor has to hold still, and an editable
 * field has to round-trip through a store that only keeps metres. What must not vary is
 * the conversion, which is why that part lives here.
 */
export function heightValue(metres: number, unit: DisplayDistanceUnit, step = 1): string {
  return formatCount(heightNumber(metres, unit, step));
}

/** The one conversion under every height readout: metres into the display unit, held
 *  to `step` (in that unit). heightValue groups it for reading, /trail-spin's
 *  labels count up to it (markHeightsIn); neither may convert differently. */
function heightNumber(metres: number, unit: DisplayDistanceUnit, step: number): number {
  return Math.round(metres / M_PER_UNIT[heightUnitFor(unit)] / step) * step;
}

/** How /trail-spin's labels read a height beside distances in `unit` (shared/spinMarks.ts'
 *  MarkHeights, which takes it from here so that file can import nothing): the number held to
 *  the step a stated height is, and the unit's short name set after it ("7330ft"). */
export const markHeightsIn = (unit: DisplayDistanceUnit) => ({
  heightOf: (metres: number) => heightNumber(metres, unit, heightStepFor(unit)),
  unit: heightUnitFor(unit),
});

/**
 * A height with its unit word — "7,316 ft" — at the STATED step (heightStepFor). The
 * plan's day facts and the shared view's itinerary each composed this themselves, and
 * one had retyped the step. (The profile's readouts keep their own, coarser step — see
 * heightStepFor.)
 */
export function heightWithUnit(metres: number, unit: DisplayDistanceUnit): string {
  return `${heightValue(metres, unit, heightStepFor(unit))} ${heightUnitFor(unit)}`;
}

/**
 * The step a STATED height rounds to: ten feet on a miles list, whole metres on a
 * kilometres one.
 *
 * Metres round-trip exactly; FEET don't, because the store is integer metres — type 690
 * and it comes back 689. Rounding display feet to the nearest 10 hides an artefact that
 * isn't a real disagreement, and it's the more honest figure besides: consumer elevation
 * is noisy to ±5–10 m, so a climb quoted to the foot claims precision nothing has. The
 * day fields and the shared view's itinerary both take it from here, so "the editor
 * rounds feet to 10" can't quietly become "to 5" on one surface.
 * (The profile's moving readout picks its own, coarser metric step — a figure rewritten
 * under a cursor has to hold still.)
 */
export function heightStepFor(unit: DisplayDistanceUnit): number {
  return unit === "mi" ? 10 : 1;
}

/**
 * The stored distance as the bare number its input shows ("7.5"), or "" at zero —
 * the round-trip partner of parseDistanceM, mirroring waterLiters in water.ts.
 *
 * `pad` keeps AT LEAST ONE DECIMAL, so "9.0" and "9.8" are the same width and the unit
 * sits hard against the figure instead of drifting a character away on whole numbers —
 * for the day fields, which form a column. PADDED, not rounded: 9.85 keeps both places,
 * because this field round-trips through the store and forcing one decimal would
 * quietly turn it into 9.9 the next time it saved. The padded form also keeps a literal
 * zero ("0.0"): the day key quotes it for a day with no distance yet, where the bare
 * form reads zero as "nothing stored", like waterLiters.
 */
export function distanceFieldValue(
  metres: number | undefined,
  unit: DisplayDistanceUnit,
  { pad = false }: { pad?: boolean } = {},
): string {
  if (metres == null || (!pad && !(metres > 0))) return "";
  const n = Number((metres / M_PER_UNIT[unit]).toFixed(2));
  if (!pad) return String(n);
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

/**
 * A raw distance value → its stored form, or undefined when it's blank or unusable.
 * Every write path stores THIS, so what's persisted is already clamped and already
 * a positive integer count of metres (the reducer and the create endpoint agree,
 * exactly as they do for trailUrl).
 */
export function normalizeTrailDistanceM(raw: unknown): number | undefined {
  return boundedRound(raw, 1, MAX_DISTANCE_M);
}

/** A route's total climb in metres. More than Everest from the sea isn't one. */
export function normalizeTrailAscentM(raw: unknown): number | undefined {
  return boundedRound(raw, 1, 30_000);
}

/** The one raw-value → stored-integer rule every normalize* above and below
 *  shares (and ops.ts's day metres too): parse a string if that's what arrived,
 *  round, and accept only [min, max]. */
export function boundedRound(raw: unknown, min: number, max: number): number | undefined {
  const n = typeof raw === "string" ? Number.parseFloat(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return undefined;
  const v = Math.round(n);
  return v >= min && v <= max ? v : undefined;
}

// ---- body weight ----
// The one input the burn model needs that a gear list doesn't already hold — and the only
// thing the app knows about a PERSON rather than about their gear.
//
// It belongs to the walker, not to a list, so it is not stored on one. It lives on the
// device (app/composables/useBodyWeight.ts), the way the vault's metric/imperial choice
// does: one setting, remembered, applying to every list you open here. That also means it
// never reaches the server at all, which is a stronger privacy claim than the fail-closed
// column it replaces — there is nothing to strip from a read path, because there is
// nothing there.
//
// Two units only; grams and ounces are absurd for a body. The stored grams never move —
// the unit is display and entry only.

export const BODY_WEIGHT_UNITS = ["kg", "lb"] as const;
export type BodyWeightUnit = (typeof BODY_WEIGHT_UNITS)[number];

const G_PER_BODY_UNIT = { kg: 1000, lb: 453.59237 } as const;

// 70 kg, the figure the load-carriage literature is usually stated against. It is a
// STATED assumption, never a silent one: the UI says "assuming 70 kg" until someone
// sets their own, because a pre-filled field looks like something you confirmed.
export const DEFAULT_BODY_G = 70_000;
// Bounds, not opinions: past these it isn't a person, and the model's validated range is
// nowhere near either end.
const MIN_BODY_G = 20_000;
const MAX_BODY_G = 400_000;

// NOT flipped to match the distance default above: "82 kg" and "12 miles" is a normal pair
// of sentences for one person to say, where "12 km" and "180 lb" is not. So an unset body
// unit follows the weight system the device already works in, rather than the distance one.
export function bodyWeightUnitFor(displayUnit: string | undefined): BodyWeightUnit {
  return displayUnit === "oz" || displayUnit === "lb" ? "lb" : "kg";
}

export function normalizeBodyWeightUnit(raw: unknown): BodyWeightUnit | undefined {
  return oneOf(BODY_WEIGHT_UNITS, raw);
}

// The whole of an amount field: one typed number, then the unit word if there is one.
const AMOUNT = new RegExp(String.raw`^(${TYPED_NUMBER})\s*([a-z. ]*)$`);

/**
 * "1.5 L", "32 fl oz", "70kg", "0.75" → the number and the unit word beside it, or null
 * for anything unparseable or non-positive. The number is read by the rule every typed
 * number is (shared/typedNumber): "1,5" is one and a half, "2,000" two thousand. The unit
 * comes back lower-case with its dots and spaces gone ("fl. oz" → "floz"), "" when there
 * is none. A body weight below and a water volume (shared/water.ts) both start here, so
 * what counts as an amount can't drift between them. (It lives in this file because this
 * file imports neither, so both can reach it without a cycle.)
 */
export function splitAmount(raw: unknown): { n: number; unit: string } | null {
  if (raw == null) return null;
  const m = AMOUNT.exec(String(raw).trim().toLowerCase());
  if (!m) return null;
  const n = parseNumberToken(m[1]!);
  if (!Number.isFinite(n) || n <= 0) return null;
  return { n, unit: m[2]!.replace(/[. ]/g, "") };
}

/** A raw body weight → grams, or undefined. Bare numbers read in the given unit. */
export function parseBodyWeightG(raw: string, fallbackUnit: BodyWeightUnit): number | null {
  const amt = splitAmount(raw);
  if (!amt) return null;
  const { n, unit: u } = amt;
  let perG: number | undefined;
  if (u === "") perG = G_PER_BODY_UNIT[fallbackUnit];
  else if (u === "kg" || u.startsWith("kilo")) perG = G_PER_BODY_UNIT.kg;
  else if (u === "lb" || u === "lbs" || u.startsWith("pound")) perG = G_PER_BODY_UNIT.lb;
  else return null;
  const grams = Math.round(n * perG);
  return grams >= MIN_BODY_G && grams <= MAX_BODY_G ? grams : null;
}

export function normalizeBodyWeightG(raw: unknown): number | undefined {
  return boundedRound(raw, MIN_BODY_G, MAX_BODY_G);
}

/** "70 kg" / "154 lb" — one canonical number rendered in whichever unit is in play. */
export function formatBodyWeight(grams: number, unit: BodyWeightUnit): string {
  const n = grams / G_PER_BODY_UNIT[unit];
  return `${Math.round(n)} ${unit}`;
}

/** The bare number an input shows, the round-trip partner of parseBodyWeightG. */
export function bodyWeightFieldValue(grams: number | undefined, unit: BodyWeightUnit): string {
  if (!grams) return "";
  return String(Math.round(grams / G_PER_BODY_UNIT[unit]));
}

/** How far a route's measured length has to be from a typed distance to be a different
 *  figure: 2% of it, and never less than 100 m. Two honest measurements of one trail
 *  differ by about that much. */
const SAME_FIGURE_SHARE = 0.02;
const SAME_FIGURE_M = 100;

/**
 * Whether a route's measured length says something different from the distance somebody
 * typed before there was a route (SAME_FIGURE_SHARE, SAME_FIGURE_M): a typed "8.2" beside a
 * measured 8.23 is the same figure, and replacing it is no news.
 */
export function differsFromTyped(typedM: number, measuredM: number): boolean {
  return Math.abs(measuredM - typedM) > Math.max(SAME_FIGURE_M, typedM * SAME_FIGURE_SHARE);
}

/**
 * A distance as its field writes it, with its unit: "25 km", "6.11 mi". For a notice about
 * the figure in the field under it (a file's or a drawn route's length taking the place of a
 * typed one), so the two read as one number: formatDistance's one place put "6.1 mi" over a
 * field reading 6.11.
 */
export const distanceAsTyped = (metres: number, unit: DisplayDistanceUnit) => `${distanceFieldValue(metres, unit)} ${unit}`;

/**
 * The route's length as a denominator: the stated distance, or the days' sum where
 * they have been given more than it. The plan's headline, the shared view's itinerary
 * and the profile's day cuts all size against this same figure.
 */
export function routeLengthM(
  trailDistanceM: number | null | undefined,
  dayDistancesM: readonly (number | null | undefined)[],
): number {
  return Math.max(trailDistanceM ?? 0, dayDistancesM.reduce<number>((sum, d) => sum + (d ?? 0), 0));
}

type Trip = Partial<Pick<ListMeta, "startDate" | "endDate" | "trailDistanceM" | "trailProfile" | "routeGeometry"> & Pick<ListData, "days" | "routes">>;

/** How far a day walks as typed: its hikes' own figures where it has several, which then
 *  keeps none of its own (shared/hikes typedOf), else the one hike's or the day's. */
function typedDayM(d: Pick<TripDay, "distanceM" | "entries">): number {
  const walks = (d.entries ?? []).filter((e) => e.kind === DAY_WALK);
  if (walks.length > 1) return walks.reduce((sum, w) => sum + (w.distanceM ?? 0), 0);
  return walks[0]?.distanceM ?? d.distanceM ?? 0;
}

/**
 * The length of the one trail a list follows. None on a trip whose hikes link to several,
 * once a day says how far it goes: the trip is then its days together, and one distance
 * typed for the lot is a second answer nobody can see to correct (Ryan, 2026-12-21: "that
 * distance entry ux I think is confusing for multi day trip"). A route drawn or read from a
 * file is measured, and keeps its length, the one its map and chart are drawn to; so does a
 * trip whose hikes walk routes of their own, whose lengths no day has typed.
 */
export function ownTrailM(list: Trip): number | undefined {
  const measured = list.routeGeometry || list.trailProfile || list.routes?.length;
  const aside = !measured && trailCount(list) > 1 && shownDays(list).some((d) => typedDayM(d) > 0);
  return aside ? undefined : list.trailDistanceM;
}

/** How far the trip goes, in metres; 0 where nothing says. */
export const tripLengthM = (list: Trip): number => routeLengthM(ownTrailM(list), shownDays(list).map(typedDayM));

/**
 * The trip's headline distance and the unit it reads in — the figure planning mode puts
 * at the top of the page.
 *
 * Shared because TWO components need the same answer: the planning panel, which draws the
 * route beneath it, and the editor, which draws the big figure itself so that one element
 * serves all three views. Working it out twice is how the two would start to disagree,
 * and a headline that disagrees with the chart under it is worse than either number.
 *
 * The MAX, not the route alone: an itinerary can legitimately add up to more than the
 * straight-line route — a side trip, an out-and-back to water — and a figure somebody
 * typed must never be quietly discarded in favour of one read off a file. (Several trails
 * are the days alone: ownTrailM.)
 */
export function tripHeadline(list: Trip & Pick<Partial<ListMeta>, "trailDistanceUnit">): { value: string; unit: DisplayDistanceUnit } {
  const unit = resolveDistanceUnit(list.trailDistanceUnit);
  const metres = tripLengthM(list);
  // Bare number to one decimal, never a unit switch: formatDistance drops below a
  // kilometre to metres, which is right in prose and wrong beside the headline's
  // own unit control still saying "km".
  return { value: String(Number((metres / M_PER_UNIT[unit]).toFixed(1))), unit };
}
