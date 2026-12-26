import { DAY_WALK, PLACE_KINDS, type DayEntryKind, type PlaceKind, type SleepKind, type TripDay } from "./types";

// WHAT A TRIP ROW IS. A day lists its hikes, its stops, its rides and where you sleep (Ryan,
// 2026-12-23). A row of any other kind is left out of every read and write alike (ops
// tidyStoredList, cleanEntries), since the page has no icon or name for it. Apart from ./places,
// which the first load has no use for.

const KINDS: ReadonlySet<unknown> = new Set<DayEntryKind>([DAY_WALK, ...PLACE_KINDS]);
export const isRowKind = (kind: unknown): kind is DayEntryKind => KINDS.has(kind);

/** a pattern for any of `words` as a whole word, in any script, any case: a letter on neither
 *  side, so "bar" isn't read in "Barberine" */
const wholeWords = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");

// The kind a row's own words say. The word said FIRST wins, since a name leads with what it is:
// "Bus back from Bivio Rifugio Bonatti" is a bus, not a hut, and "Luggage transfer" is luggage,
// which is a stop.
type Says<K> = readonly (readonly [K, RegExp])[];
const BEDS: Says<SleepKind> = [
  // a camp, but not the "Base Camp Lodge" that is a hotel's name
  ["camp", wholeWords("campsite|camp ?ground|camping|(?<!base )camp|bivouac|bivvy|bivy")],
  ["hut", wholeWords("hut|refuge|rifugio|cabane|bothy|h[üu]tte|berghaus")],
  ["stay", wholeWords("hotel|h[ôo]tel|lodge|chalet|hostel|g[îi]te|auberge|albergo|inn|b&b|guesthouse")],
];
const SAYS: Says<PlaceKind> = [
  [
    "stop",
    wholeWords(
      "luggage|baggage|bags?|suitcases?|dinner|lunch|breakfast|restaurant|ristorante|caf[ée]|bar|pub|pizzeria|bakery|flights?|arrivals?|departures?|" +
        "shop|store|market|supermarket|grocery|groceries|pharmacy",
    ),
  ],
  [
    "ride",
    wholeWords(
      "bus|shuttle|pick-?up|transfer|trains?|railway|tram|metro|taxi|(?:rental|hire) car|car (?:rental|hire)|(?:drive|driving) (?:to|from|back|home)|" +
        "ferry|ferries|water taxi|boat (?:to|from|back)|cable car|gondola|chair ?lift|ski lift|funicular|aerial tram(?:way)?|t[ée]l[ée]ph[ée]rique|t[ée]l[ée]cabine|t[ée]l[ée]si[èe]ge",
    ),
  ],
  ...BEDS,
];

function firstSaid<K>(name: string, says: Says<K>): K | undefined {
  let said: K | undefined;
  let at = Infinity;
  for (const [kind, re] of says) {
    const i = name.search(re);
    if (i >= 0 && i < at) [said, at] = [kind, i];
  }
  return said;
}
const FOR_A_MEAL = wholeWords("for (?:an? )?(?:early |late |quick )?(?:breakfast|brunch|lunch|dinner|coffee|drinks?|snacks?|meal)");
/** The kind the name of a row being added says it is, or undefined where it says none. A meal or
 *  luggage is a stop, and so is anywhere gone to for one: "Hut for lunch". */
export const newRowSaid = (name: string): PlaceKind | undefined => (FOR_A_MEAL.test(name) ? "stop" : firstSaid(name, SAYS));
/** The kind of bed the name of one says it is: "Ferry Landing Campground" is a camp there. */
export const bedSaid = (name: string): SleepKind | undefined => firstSaid(name, BEDS);

/** A stored day as it reads now. */
export function tidyDay(d: TripDay): void {
  if (!d.entries || d.entries.every((e) => isRowKind(e.kind))) return;
  const kept = d.entries.filter((e) => isRowKind(e.kind));
  if (kept.length) d.entries = kept;
  else delete d.entries;
}
