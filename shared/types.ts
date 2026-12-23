// Domain types shared by the client editor, the op-reducer, and the server/DB.

// A type-only import, erased at build, so this can't cycle, and
// re-declaring `"km" | "mi"` in two files is how the two quietly drift apart.
import type { DisplayDistanceUnit } from "./trailDistance";

export type Unit = "g" | "kg" | "oz" | "lb";

/** All units in display order — the runtime companion to the `Unit` type. */
export const UNITS: Unit[] = ["g", "kg", "oz", "lb"];

/** Where a catalog weight comes from. One list, read by the seed's gate, the table's
 *  CHECK constraint and the connector's schema, so a fifth source can't be added to one
 *  and not the others. */
export const WEIGHT_SOURCES = ["manufacturer", "measured", "community", "imported"] as const;
export type WeightSource = (typeof WEIGHT_SOURCES)[number];

// One field, not two booleans — structurally prevents "worn AND consumable".
// `base` counts toward base weight; `worn` = on your body; `consumable` = food/fuel/water.
export type Classification = "base" | "worn" | "consumable";
/** the runtime list, for the guards that validate foreign JSON (ops, the vault, the
 *  MCP tools each had their own copy) */
export const CLASSIFICATIONS: readonly Classification[] = ["base", "worn", "consumable"];

export interface Folder {
  id: string; // client-generated (nanoid/uuid) so optimistic edits need no round-trip
  name: string;
  colorKey?: string; // maps to a `--category-*` color token
  defaultClassification: Classification; // items inherit unless they override
  sortOrder: number;
}

/**
 * Someone on the trip — a NAME on the list, nothing more.
 *
 * Deliberately not an account: the people splitting a load are named by whoever
 * holds the edit link, the way folders are named, and carry no identity beyond
 * that. Anyone with the link can filter to any person. If a person is ever
 * linked to a login it will be an added optional field here, not a rework —
 * which is why this is an entity with an id rather than a string on the item.
 */
export interface Person {
  id: string; // client-generated, like Folder and Item
  name: string;
  colorKey?: string; // same `--category-*` vocabulary as Folder.colorKey
  sortOrder: number;
}

export interface Item {
  id: string; // client-generated
  folderId: string | null;
  // Nesting: the item this one is nested UNDER (a tent's fly/poles/stakes sit under the
  // tent). Absent/null = a top-level row. A nested item is a NORMAL item in every way —
  // same fields, same editor row, its own weight/qty/class/catalog link — it just renders
  // indented under its parent, and its parent's line shows the group total (own + kids).
  // Nesting is ONE level deep (a child can't itself be a parent); the reducer enforces it.
  // A child always shares its parent's folderId (kept in sync on nest/move).
  parentId?: string | null;
  name: string; // product name (the model, when brand/variant are split out)
  brand?: string; // company / maker
  variant?: string; // size/config qualifier (rendered dimmed); set from a catalog pick
  // the item's GEAR TYPE (the UI's word for it): a generic label for what this is
  // ("Tent", "Trail runners") — a quiet sub-line under the
  // product name. Independent of name/nameOverridden (which rename the PRODUCT) and of
  // description (a freeform note, which trails the common name on that same sub-line).
  // A catalog pick pre-fills this from the catalog's default; live-resolve keeps it fresh.
  commonName?: string;
  // true once the user renames/clears the common name → keep their text; don't let the
  // catalog live-resolve overwrite it with the catalog's default (mirrors nameOverridden)
  commonNameOverridden?: boolean;
  // true once the user free-renames a catalog-linked item → keep their text; don't
  // let live-resolve overwrite it with the catalog's current name (mirrors weightOverridden)
  nameOverridden?: boolean;
  unitWeightMg: number; // the user's truth for THIS list, integer milligrams
  weightOverridden?: boolean;
  // The unit this row's weight was TYPED in — display only. unitWeightMg stays the
  // one canonical store, so totals, sorting and exports are unaffected; this only
  // decides which unit the row renders back in. You buy gear labelled in whatever
  // the maker chose, so a metric list can hold a 3.8 oz stake set and still read in
  // grams at the bottom. Absent = fall back to the list's displayUnit, which is
  // exactly how every row behaved before this field existed.
  entryUnit?: Unit;
  qty: number;
  // of qty units, this many count as WORN; remainder = the row's effective class.
  // Only meaningful when the effective classification is "base" (a refinement of
  // the base line — NOT a second classification field). Absent/0 = no split. 0..qty.
  wornQty?: number;
  classification: Classification | null; // null = inherit folder default
  // Food energy for ONE unit, whole kcal — the calorie twin of unitWeightMg, so a
  // line is kcal × qty exactly as it is for weight. Only reachable, and only
  // counted, on rows whose EFFECTIVE classification is consumable: kcal on a tent
  // is a typo, and counting a value the row doesn't offer to edit would be a number
  // with no way back to its source. Flipping a row base → consumable therefore
  // brings a stored value back, which is what you'd want after a mis-click. One
  // consumable is offered the field only while it already holds a number: stove
  // fuel, whose calories are not food (offersKcal in fuel.ts) — counted all the same
  // if present, and never reachable without being clearable.
  kcal?: number;
  // This trip's preparation choice, not a catalog fact (the same food can be
  // cold-soaked). Only true opts in; false/absent never infers cooking from a name.
  needsCooking?: boolean;
  description?: string; // optional freeform user text
  productUrl?: string;
  // What the piece cost, in whole cents of `currency`. It comes with gear picked from
  // My Gear and goes back to it with a capture (shared/vault gearFromItem); no list
  // surface shows or edits it.
  priceCents?: number;
  // ISO 4217 for priceCents: read and written only beside an amount.
  currency?: string;
  catalogItemId?: number; // linked catalog entry (set when chosen from autocomplete)
  catalogWeightMgAtLink?: number; // catalog weight at link time → powers the "catalog changed" nudge
  packed?: boolean;
  /**
   * Who carries this row — a ListData.people id. Absent = unassigned, EXCEPT on a
   * nested child, where absent means "whoever carries the parent": the person who
   * takes the tent takes its poles unless a pole row says otherwise (see
   * effectivePersonId in shared/people.ts — the one place that rule lives).
   * Validated against the list's people by the reducer; a dangling id heals to
   * unassigned rather than pointing at nobody.
   */
  personId?: string;
  sortOrder: number;
}

/**
 * One day of a trip: how far it goes and how much it climbs.
 *
 * A day carries the SHAPE of the walking, not its schedule. There is no date on it and no
 * time of day — the list's startDate/endDate already say when the trip is, and a day's
 * position in it is `sortOrder`. Putting a date here would let the two disagree.
 *
 * Everything but the id and the order is optional, because a half-filled itinerary is a
 * normal state: you know Tuesday is the big climb long before you know Thursday's mileage.
 * Absent means "not filled in", and readers must treat it that way rather than as zero.
 */
export interface TripDay {
  id: string; // client-generated, like Folder and Item
  sortOrder: number;
  /**
   * Where the day ends: the camp, hut or town the night row names ("Les Contamines").
   * It was once the day's own name, until the heading went back to the calendar's; the
   * night row took the field over, so a list written before that reads its old day names
   * as places, which they mostly were.
   */
  label?: string;
  /**
   * The owner's title for the day, read after its number: "Day 2 · Over the Col de
   * Voza". The number and the date stay the calendar's, so a title never has to say them
   * and goes on being right when the dates move (Ryan, 2026-12-06: "I always want it to
   * be 'Day #' but I also want a title I can give").
   */
  title?: string;
  /**
   * The owner's words about the day — "Resupply at Reds, shuttle at 8". Public like the
   * rest of the day, so the shared itinerary shows it under the day it belongs to.
   */
  note?: string;
  /** metres walked */
  distanceM?: number;
  /** metres climbed */
  ascentM?: number;
  /**
   * Metres descended. Absent = however much this day climbed, which is exactly right for
   * an out-and-back or a loop, and wrong only for a point-to-point ending at a different
   * height. Kept as its own field because the energy model branches on the SIGN of a
   * grade, so "how much did it come back down" is a real input, not a detail.
   */
  descentM?: number;
  /**
   * A deliberate zero, as distinct from an empty field.
   *
   * `distanceM: 0` can't say this: the normalizer drops a zero distance, on the same
   * reasoning as Item.kcal — a zero would be a claim, where absent reads as "not filled
   * in". A rest day IS a claim, so it gets its own flag.
   */
  rest?: true;
  /**
   * Which segments of a route in pieces (shared/routeCodec) the day walks, by index in the
   * route's order: the Kuju on days 2 and 3, Aso on day 4. A segment several days say is shared
   * between them. Once any day says, only the days that do walk the route (shared/tripDay
   * tripDayRanges); while none does, a day with no distance walks the next one. Of this route
   * only: a new line takes them with it, as it does the pins (setMeta).
   */
  pieces?: number[];
  /**
   * What kind of night the day ends in, when it isn't a camp: a hut or refuge, a
   * hotel, B&B or guesthouse, or one spent in transit, on an overnight flight or train.
   * Absent is a camp, which is what every list written before this meant, so only the
   * others are stored (as `rest` stores only `true`).
   */
  night?: Exclude<NightKind, "camp">;
  /**
   * Things on the day that aren't on the route: the dinner booking, the shuttle, the
   * bakery in town. A name each, in the order they were added, and no position ALONG the
   * route, so they never reach the profile or anything that reads distances (Ryan,
   * 2026-12-06: "list items should allow me to just enter the name of something. It might
   * not be on map"). Kept on the day rather than as waypoints, whose position IS their
   * identity: a pin with no distance along the route is not a pin. One picked from the
   * place search (shared/places.ts) keeps where it is on the earth, `lat`/`lon`, so it
   * can open in Maps.
   */
  entries?: DayEntry[];
}

/** A named thing on a day with no place on the route — see TripDay.entries. */
export interface DayEntry {
  id: string; // client-generated, like the day's
  /** what it is on the day: "Breakfast", "Hotel", "Bus to Chamonix" */
  label: string;
  /** WHERE it is, by the map's name for the place: "Hotel Saint Antoine" on the Breakfast
   *  row. The row reads this, then what it is, as a gear row reads its product, then its
   *  type (Ryan, 2026-12-23: "I think we might want to invert it"). Typed, it's a name;
   *  picked from the place search, it comes with lat and lon */
  place?: string;
  /** where `place` is, when it was picked from the place search: both or neither, to 5
   *  places (storedCoord) */
  lat?: number;
  lon?: number;
  /** what the name shouldn't carry: the time, the booking ("7 PM, pay on arrival") */
  note?: string;
  /** what kind of place it is, as picked; absent, it's read off the name (placeKindOf).
   *  "walk" is the day's walk, a row of its own among the others (DAY_WALK) */
  kind?: DayEntryKind;
  /** when, on the wall clock of where it happens, "16:30" (shared/clockTime): the shuttle
   *  at 4:30 PM. A row with one sits among the day's timed rows in time order */
  time?: string;
  /** a span's end, "08:20", after `time`: the taxi "between 8:00 and 8:20" */
  until?: string;
  /**
   * The walk's two ends, on the walk, and on a flight its airports: where it starts, the trailhead, and where it
   * ends, the trail end (Ryan, 2026-12-06: "we need a geolocation for start point and end
   * point"). With both picked from the place search on a list with a route, the day's
   * stretch of it runs between them (shared/tripDay tripDayRanges), so a day a bus or a
   * cable car starts partway along takes the ground it walks and not the ground before.
   */
  from?: HikeEnd;
  to?: HikeEnd;
  /** the trail end's row's note, on the walk only, as `note` is the trailhead's (the
   *  walk's own row): "Bus back at 5:10" (Ryan, 2026-12-06: "trailhead and trail end can
   *  take notes too") */
  endNote?: string;
  /**
   * What only a flight has (DAY_FLIGHT): its `from` and `to` are its airports, `time` when it
   * leaves and `endNote` the landing's note. `landTime` is on the clock where it lands, and
   * `landsOn` how many days after the one it leaves on; absent, the same day.
   */
  landTime?: string;
  landsOn?: number;
  flightNo?: string;
  /** The trail's page for this walk, on the walk only: AllTrails, or any http(s) link, as
   *  ListMeta's trailUrl is the whole trip's, and stored the same way (normalizeTrailUrl).
   *  A trip of several hikes has one a hike. It only points at the page: the distance and
   *  the line are still typed, drawn or read off a file. */
  trailUrl?: string;
  /** the owner's name for that page, over the site's; none without it */
  trailLabel?: string;
  /**
   * The trail this walk follows, on a trip of several: one of ListData.routes, by id. A
   * park trip walks Angels Landing on day 2 and the Navajo Loop on day 4, each read off its
   * own map file (Ryan, 2026-12-08: "a multiple national park trip where you do multiple
   * hikes in multiple parks"). Absent on a list that follows one trail, whose walks are
   * cut from the list's own route as they always were (shared/hikes).
   */
  routeId?: string;
  /**
   * The walk's own typed figures, in metres: TripDay's, for a day that walks more than
   * once. A day of one walk keeps them on the day, as every list before this did; the
   * second walk takes them onto the first (ops foldDayFigures), so a figure never belongs
   * to two walks at once (shared/hikes typedOf reads them).
   */
  distanceM?: number;
  ascentM?: number;
  descentM?: number;
}

/** One end of a day's walk: its name, and where it is on the earth when it was picked from
 *  the place search (both or neither, to 5 places, as a place row's). */
export interface HikeEnd {
  label: string;
  lat?: number;
  lon?: number;
  /** a flight's airport's, which names the flight (shared/flights flightName) */
  city?: string;
}

/**
 * The kinds of place a day lists, a few that cover most of a walking trip: where you
 * stay, where you eat, how you get about (a bus, a train, a cable car, a car or taxi, a ferry, the flight
 * out and the flight home: Ryan, 2026-12-06, "I like the arrival and departure airplane
 * icons"), where your bag goes on ahead (Ryan, 2026-12-06: "luggage transfer can be a row
 * item too"), where you shop. "place" is any other, and the one a person picks to say a guess was wrong. The
 * glyph for each lives in app/utils/placeKinds.ts, beside the words. Where you sleep is
 * three kinds, as a night is (NIGHT_KINDS): a hotel's "stay", a "hut" and a "camp", so a
 * campsite's row reads as the camp it is and not a hotel (Ryan, 2026-12-06: "how do we
 * handle campsite as an option?"). SLEEP_KINDS says which.
 */
export const PLACE_KINDS = ["place", "stay", "hut", "camp", "food", "transport", "train", "lift", "car", "ferry", "departure", "arrival", "luggage", "shop"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
/** the kinds of place a night is spent at, and the night each makes: a camp is the
 *  night's default, never stored (TripDay.night) */
export const SLEEP_KINDS = { stay: "hotel", hut: "hut", camp: undefined } as const satisfies Partial<Record<PlaceKind, Exclude<NightKind, "camp"> | undefined>>;
/**
 * A day's row is a place of one of those kinds, or THE WALK: the day's walking as a row of
 * the list, so it stands among the rest in the order they happen, after breakfast at the
 * hotel and before the 4:30 shuttle (Ryan, 2026-12-06: "put some of the hike info per day
 * as a list item? eg hike is after breakfast or hotel"). One a day; it reads its distance
 * and time off the day's figures, so it stores only its name, time and note.
 */
export const DAY_WALK = "walk";
/** …or A FLIGHT, one row with two ends as the walk is (shared/flights) */
export const DAY_FLIGHT = "flight";
/** when a flight lands, counted in days from the one it leaves on. Here and not with the rest of
 *  a flight, whose words the ops every editor loads have no use for */
export const LANDS_ON = ["Same day", "+1 day", "+2 days"] as const;
export type DayEntryKind = PlaceKind | typeof DAY_WALK | typeof DAY_FLIGHT;

/**
 * The kinds of night a day can end in. Camp is the default and is never stored; the
 * glyph for each (tent, hut, bed, plane) lives in app/utils/nightKinds.ts, beside the words.
 */
export const NIGHT_KINDS = ["camp", "hut", "hotel", "transit"] as const;
export type NightKind = (typeof NIGHT_KINDS)[number];

/** The kinds of thing worth marking on a route. */
export const WAYPOINT_KINDS = ["water", "camp", "landmark", "trailhead", "end"] as const;
export type WaypointKind = (typeof WAYPOINT_KINDS)[number];

/**
 * A point worth knowing about, ON the route.
 *
 * It stores a DISTANCE ALONG the line, not a coordinate — and that one decision is why
 * this type is four fields instead of seven. Placement is constrained to the route, so a
 * waypoint's position IS "how far in"; lat and lon are derived from the geometry when it
 * comes time to draw. The only coordinates in the database stay the route's own.
 *
 * It also means route order is the only order there is, so there's no `sortOrder` to keep
 * in step with anything, and a waypoint can never end up in the middle of a lake because
 * a drag on a phone registered forty metres off.
 *
 * Five kinds, and two of them are a different KIND of kind. Water, camp and landmark are
 * things you FIND — a route may have many of each or none. Trailhead and end are the
 * route's own extremities: exactly one of each, or one in total on a loop, and both are
 * placed automatically when a file is read because the geometry already knows where they
 * are. They stay ordinary waypoints afterwards, because a trailhead is sometimes not where
 * the track starts — you parked elsewhere, or the file begins mid-approach.
 */
export interface Waypoint {
  id: string; // client-generated, like Folder, Item and TripDay
  kind: WaypointKind;
  /** metres from the start of the route. THE position, not an annotation on one. */
  alongM: number;
  /** the route it's on, one of ListData.routes, on a trip of several; absent, the
   *  list's own route */
  routeId?: string;
  /** the owner's own name — "spring, 40m off trail on the left" */
  label?: string;
  /** when you reach it, and until when you're there, as a day's row stores its time
   *  (DayEntry); its place in the day is still its distance's, never its time's */
  time?: string;
  until?: string;
  note?: string;
}

/** The JSONB payload + the mutable content the op-reducer operates on. */
export interface ListData {
  folders: Folder[];
  items: Item[];
  /**
   * The itinerary, when there is one. OPTIONAL, and every reader coerces it: lists
   * written before this existed have no `days` key at all, so anything reaching for it
   * takes `?? []` rather than assuming an array. Absent and empty mean the same thing.
   */
  days?: TripDay[];
  /**
   * Marks on the route. OPTIONAL and `?? []`-coerced everywhere, exactly like `days` —
   * every list written before this has no key at all.
   *
   * Public with the rest of the list: a share link carries the pins and the route they
   * resolve against, so a reader sees the map the owner does (rowToSnapshot).
   */
  waypoints?: Waypoint[];
  /**
   * The people splitting this load. OPTIONAL and `?? []`-coerced everywhere, like
   * `days` — lists written before this have no key at all.
   *
   * PUBLIC, unlike `waypoints`: who carries what is list content the same way
   * folders are (the whole point is a friend seeing their half over a share link), so
   * rowToSnapshot forwards it on every read path. The names are whatever the
   * owner typed — first names in practice — and renaming or removing a person is
   * always one edit away.
   */
  people?: Person[];
  /**
   * The trails of a trip of several, one per hike or per stretch a few hikes share: a
   * national-park trip's Angels Landing, Navajo Loop and Delicate Arch, each read off its
   * own map file. OPTIONAL and `?? []`-coerced everywhere, like `days`.
   *
   * A list that has any is a trip of several hikes, and its own route (ListMeta's
   * routeGeometry and the rest) is set aside: the two are never read together, so a hike
   * with no file can't be drawn along whichever trail was imported first
   * (shared/hikes isPerHike). Entities rather than fields of the walk they belong
   * to, because a day is sent whole on every edit (DayPatch) and a route is the one heavy
   * thing on a list: kept apart, it travels only when it changes.
   *
   * Public, like the list's own route: a share link draws the same map.
   */
  routes?: Route[];
}

/** One trail of a trip of several (ListData.routes), read off a map file as the list's own
 *  route is (ListMeta.routeGeometry and the fields beside it say what each holds). */
export interface Route {
  id: string; // client-generated, like TripDay
  /** what the file called it, or the owner: "Angels Landing" */
  name?: string;
  /** the line, as an encoded polyline, bounded as the list's own is (shared/polyline) */
  geometry: string;
  /** elevations in metres, comma-joined, evenly spaced by distance (shared/gpx) */
  profile?: string;
  /** the trail's length at full track resolution, which the simplified line measures short
   *  of (shared/polyline lineToTrail) */
  distanceM: number;
  ascentM?: number;
  descentM?: number;
}

export interface ListMeta {
  title: string;
  description?: string;
  displayUnit: Unit;
  // Optional pointer to the route this list was packed for — any http(s) URL, stored
  // already normalized (see normalizeTrailUrl). trailLabel overrides the name derived
  // from the URL's path, for sites whose URLs are opaque (caltopo.com/m/ABC).
  trailUrl?: string;
  trailLabel?: string;
  // How far the route goes, in METRES — typed by the owner, never fetched (the linked
  // page can't be read server-side; see the note atop shared/trailDistance.ts). The
  // trip's length, typed with or without a link, and cleared by emptying its own field
  // (CLEARS_WITH_LINK in shared/trailLink.ts leaves it).
  trailDistanceM?: number;
  // Which unit that distance READS in, "km" or "mi". Absent = miles; present = the owner
  // picked, and the pick is remembered. It used to fall back to the weight unit, on the
  // reasoning that a gram list is a metric list — see resolveDistanceUnit for why that
  // turned out to be wrong. Never affects what's stored.
  trailDistanceUnit?: DisplayDistanceUnit;
  // The route's shape: elevations in metres, comma-joined, evenly spaced by distance.
  // Read off a GPX in the browser; see shared/gpx.ts. Belongs to the ROUTE, so it clears
  // with the link, like the distance does.
  trailProfile?: string;
  // The whole route's climb, in metres, at FULL track resolution. The stored profile is
  // resampled, which is plenty to draw with and too coarse to measure with — it smooths
  // away some of the real undulation. So per-day climb takes its SHAPE from the profile
  // and its MAGNITUDE from this.
  trailAscentM?: number;
  /** and what it gives back — same full-resolution caveat as the climb above */
  trailDescentM?: number;
  /**
   * The route's SHAPE, as an encoded polyline — the app's first stored geography.
   *
   * Different in kind from everything above it: a length, a climb and 240 elevation
   * samples carry no position, and this does. It rides every read path with the list, so
   * a share link draws the same map (rowToSnapshot); the privacy page says so. Bounded
   * hard on the way in (see shared/polyline.ts).
   *
   * Belongs to the ROUTE, so it clears with the link like the distance does.
   */
  routeGeometry?: string;
  // Body weight is NOT here, and that is the design. It belongs to the walker rather
  // than to a list, so it lives on the device (app/composables/useBodyWeight.ts) and
  // never reaches the server at all — which is a stronger guarantee than the
  // strip-on-read column it replaces, because there is nothing to strip.
  // When the trip is. CALENDAR DATES, not instants: `YYYY-MM-DD`, no time and no
  // timezone. A trip's dates are the ones written on a permit — they don't shift
  // because you flew somewhere, which is exactly what storing an instant would do.
  //
  // Two optional strings. The itinerary itself (`days`, `waypoints`) lives in ListData.
  startDate?: string;
  endDate?: string;
}

/**
 * Every ListMeta field, spelled ONCE — in the order a backup file writes them, which
 * is the order a person reads in the file, so it is canonical rather than incidental.
 * The create body, the JSON export, the snapshot-chain forms and the delta all walk
 * this list instead of restating it; a meta field added here reaches all four (the
 * step trip dates once missed).
 */
export const LIST_META_KEYS = [
  "title",
  "description",
  "displayUnit",
  "trailUrl",
  "trailLabel",
  "trailDistanceM",
  "trailDistanceUnit",
  "trailProfile",
  "trailAscentM",
  "trailDescentM",
  "routeGeometry",
  "startDate",
  "endDate",
] as const satisfies readonly (keyof ListMeta)[];
export type ListMetaKey = (typeof LIST_META_KEYS)[number];
// `satisfies` above proves every key LISTED is a real ListMeta field. It says nothing
// about the other direction — add a field to ListMeta, forget it here, and the compiler
// stays silent while the create body, the JSON backup and the delta all quietly skip it.
// That is the exact step trip dates once missed, and it was invisible to typecheck. This
// line is the missing half: it fails to compile until the new key is listed.
type MetaKeysAreExhaustive = Exclude<keyof ListMeta, ListMetaKey> extends never ? true : never;
const _metaKeysAreExhaustive: MetaKeysAreExhaustive = true;
void _metaKeysAreExhaustive;

/**
 * Just the meta of a snapshot/state — or of anything meta-shaped, a create body
 * included — keys in LIST_META_KEYS order and nothing else.
 *
 * An absent field stays ABSENT, rather than present-and-undefined. That distinction is
 * the whole of this function's contract now that the source may be partial: writing
 * `out[key] = src[key]` unconditionally gave back thirteen own keys whatever went in,
 * so `{ ...current, ...pickListMeta(patch) }` blanked every field the patch didn't
 * mention — while the return type said only the patch's own keys had been copied.
 * JSON.stringify hides the difference; a spread, `in` and structuredClone do not.
 */
export function pickListMeta<T extends Partial<ListMeta>>(src: T): Pick<T, ListMetaKey & keyof T> {
  const out = {} as Record<ListMetaKey, unknown>;
  for (const key of LIST_META_KEYS) if (key in src) out[key] = src[key];
  return out as Pick<T, ListMetaKey & keyof T>;
}

/**
 * The entity lists a list holds, in one place: the row's `data`, the delta chain, the
 * in-place reconcile and a draft's first save all walk this list, so a sixth arrives in
 * all of them at once. A list left out of any one of them is a list erased by the next
 * write (waypoints once were). The check below is the half `satisfies` can't make: it
 * fails to compile until a new ListData key is listed.
 */
export const ENTITY_KEYS = ["folders", "items", "days", "waypoints", "people", "routes"] as const satisfies readonly (keyof ListData)[];
export type EntityKey = (typeof ENTITY_KEYS)[number];
const _entityKeysAreExhaustive: Exclude<keyof ListData, EntityKey> extends never ? true : never = true;
void _entityKeysAreExhaustive;

/** A state's content as the `data` a row, a full snapshot and a create body all carry:
 *  every entity list, each coerced to an array, because a list written before
 *  days/waypoints/people existed has no key at all. */
export const stateData = (s: ListData): ListData =>
  Object.fromEntries(ENTITY_KEYS.map((key) => [key, s[key] ?? []])) as unknown as ListData;

/** Canonical wire shape returned by the API and held by the client editor. */
export interface ListSnapshot extends ListState {
  shareCode: string;
  slug: string;
  // ISO timestamp of the server's last write to this list — drives the editor's
  // "edited Nm ago" line. Authoritative (reflects a collaborator's edit the poll
  // pulls in), unlike a device-local clock. Absent on a never-server-saved draft.
  updatedAt?: string;
  // The maker's chosen display name, when they made the list signed in AND set
  // one. Present only on the READ views — a byline is for people looking at
  // someone else's list. Absent means anonymous, which is the default and stays
  // the default: an account with no display name is never identified.
  authorName?: string;
  // The trail site's favicon as a data: URL, joined in from the per-host cache. Derived
  // data, not user content: it's absent from snapshots, diffs and the JSON export, and
  // queries that don't join simply leave it undefined (the link renders without a mark).
  trailFaviconDataUrl?: string;
}

/** The reducer's state: meta + content + version. */
export interface ListState extends ListMeta, ListData {
  version: number;
}

/** localStorage "My Lists" registry entry (no login). */
export interface MyListEntry {
  editToken: string;
  // How this list got here. "created" = this browser made, imported or cloned it;
  // "opened" = it arrived via someone else's edit link.
  //
  // This decides whether signing in ATTACHES the list to your account
  // automatically. Only your own lists should — quietly claiming a list someone
  // shared with you is a surprise, and it would outlive the owner's ability to
  // revoke the link.
  //
  // Absent on entries that predate the field. Those are treated as "created",
  // which is the right guess for the overwhelming majority and is safe because
  // rotating a list's link clears other accounts' claims.
  origin?: "created" | "opened";
  shareCode: string;
  slug: string;
  title: string;
  lastOpened: number;
  // the list's chosen unit: My Gear opens in the most recent list's unit (pages/gear.vue).
  // Optional: legacy entries predate it, and /gear falls back to grams.
  displayUnit?: Unit;
}

export interface Totals {
  totalMg: number;
  baseMg: number;
  wornMg: number;
  consumableMg: number;
  /** base + consumable — what's actually on your back. The three slices above
   *  partition the total; this one is a ROLL-UP of two of them, and it's the
   *  figure you compare against a pack's comfort rating — and the one a
   *  slices-only breakdown makes you add up in your head. */
  carriedMg: number;
  itemCount: number;
  hasWeights: boolean;
  /** Food energy across every CONSUMABLE line — see Item.kcal for why the class
   *  gates it. Not a slice of the weight partition above; it's a different unit
   *  entirely, and the UI renders it apart from the three chips for that reason. */
  kcalTotal: number;
  /** Does anything carry a calorie value? Mirrors hasWeights: it lets the UI stay
   *  silent on the overwhelming majority of lists, which will never use kcal, and
   *  distinguishes "nothing entered" from a genuine zero. */
  hasKcal: boolean;
}

// ── WIRE SHAPES the client renders and the server answers with ──────────────────
// Each of these was declared twice, once per side of the fetch, and the two copies
// were byte-identical — which is the state that holds right up until one side adds a
// field. One declaration: the server's repo returns it, the client's fetch is typed by
// it, and a field added here reaches both.

/** A claimed list as "Your lists" needs it to render and open one — the account's half
 *  of the switcher, beside the device registry's MyListEntry above. */
export interface ClaimedList {
  shareCode: string;
  slug: string;
  title: string;
  totalMg: number;
  version: number;
  displayUnit: Unit;
  updatedAt: string;
}

/** The most claimed lists the server hands back in one read (newest-updated first),
 *  and the most tokens one claim request may carry. Shared because the client needs
 *  the same number: an answer SHORTER than this is the whole account, and only then
 *  can anything not in it be called gone (see useClaimedLists' opens ledger). */
export const CLAIMED_LIST_CAP = 200;

/** One recovery point, as the sharing menu's recent changes list them. */
/**
 * Who made a change in a list's recent changes: an assistant (an edit through the
 * connector), the reader themself, or another signed-in editor by the name they chose.
 * Absent when nobody can be named: an edit link used signed out, or an account with no
 * display name. The same rule as the author line under a shared list's title.
 */
export type ChangeAuthor = { kind: "assistant" } | { kind: "you" } | { kind: "named"; name: string };

export interface SnapshotMeta {
  id: number;
  version: number;
  reason: string | null;
  /** Who made the change, as far as this reader can be told. */
  by: ChangeAuthor | null;
  createdAt: string;
  itemCount: number;
}

/** One passkey, as the account dialog lists them. */
export interface PasskeySummary {
  id: number;
  label: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** What an assistant's access token may do: read My Gear, or read and change it. */
export type AccessScope = "read" | "write";

/** One of the connector's credentials, as the account dialog lists them — metadata
 *  only, never a value. A "token" was minted there by hand; an "app" signed in
 *  through the connector, and its label is the app's name. */
export interface AccessTokenSummary {
  id: number;
  kind: "token" | "app";
  label: string | null;
  scope: AccessScope;
  createdAt: string;
  lastUsedAt: string | null;
}

/** One line of the catalog's edit history, as the admin tool get_catalog_edits lists it. */
export interface RecentChange {
  id: number;
  catalogItemId: number;
  itemName: string;
  oldWeightMg: number;
  newWeightMg: number;
  status: string;
  /** an admin's in-app verification (its undo snapshot is kept), else a "suggest a fix" correction */
  verification: boolean;
  sourceUrl: string | null;
  reason: string | null;
  createdAt: string;
}
