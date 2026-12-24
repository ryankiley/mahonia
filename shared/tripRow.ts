import { DAY_WALK, PLACE_KINDS, type DayEntry, type DayEntryKind, type PlaceKind, type SleepKind, type TripDay } from "./types";

// WHAT A SAVED TRIP ROW IS. A day lists its hikes, its rides and where you sleep, and anything
// else is its note's (Ryan, 2026-12-23: "make it only about the trail and where you sleep"). It
// listed more once: meals, shops, luggage, flights, and seven kinds of ride. A ride of any of
// those is a ride, and the rest is gone, from every read and every write alike (ops
// tidyStoredList, cleanEntries), so a list saved before reads the same everywhere. Apart from
// ./places, which the first load has no use for.

const NOW: ReadonlySet<unknown> = new Set<DayEntryKind>([DAY_WALK, ...PLACE_KINDS]);
const RIDES: ReadonlySet<unknown> = new Set(["transport", "train", "lift", "car", "ferry"]);

/** a pattern for any of `words` as a whole word, in any script, any case: a letter on neither
 *  side, so "bar" isn't read in "Barberine" */
const wholeWords = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");

// The kind a row's own words say, for one saved without a kind. The word said FIRST wins, since a
// name leads with what it is: "Bus back from Bivio Rifugio Bonatti" is a bus, not a hut, and
// "Luggage transfer" is luggage, which is nothing a day lists now.
type Says<K> = readonly (readonly [K, RegExp])[];
const BEDS: Says<SleepKind> = [
  // a camp, but not the "Base Camp Lodge" that is a hotel's name
  ["camp", wholeWords("campsite|camp ?ground|camping|(?<!base )camp|bivouac|bivvy|bivy")],
  ["hut", wholeWords("hut|refuge|rifugio|cabane|bothy|h[üu]tte|berghaus")],
  ["stay", wholeWords("hotel|h[ôo]tel|lodge|chalet|hostel|g[îi]te|auberge|albergo|inn|b&b|guesthouse")],
];
const SAYS: Says<PlaceKind | null> = [
  [null, wholeWords("luggage|baggage|bags?|suitcases?|dinner|lunch|breakfast|restaurant|ristorante|caf[ée]|bar|pub|pizzeria|bakery|shop|store|market|supermarket|grocery|groceries|pharmacy|flights?|arrivals?|departures?")],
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
/** The kind a name says it is, or undefined where it says none a day lists. */
export const kindSaid = (name: string): PlaceKind | undefined => firstSaid(name, SAYS) ?? undefined;
/** The kind of bed the name of one says it is: "Ferry Landing Campground" is a camp there. */
export const bedSaid = (name: string): SleepKind | undefined => firstSaid(name, BEDS);

/** What kind of row a saved one is, or undefined for one a day no longer lists. */
export function rowKind(e: { kind?: unknown; label?: unknown } | null | undefined): DayEntryKind | undefined {
  if (NOW.has(e?.kind)) return e!.kind as DayEntryKind;
  if (RIDES.has(e?.kind)) return "ride";
  return e?.kind == null ? kindSaid(String(e?.label ?? "")) : undefined;
}

/** whether a saved night was spent on board, whose name was the flight's and goes with it */
export const wasOnBoard = (d: { night?: unknown }): boolean => d.night === "transit";

/** A stored day as it reads now. */
export function tidyDay(d: TripDay): void {
  if (wasOnBoard(d)) {
    delete d.night;
    delete d.label;
  }
  if (!d.entries || d.entries.every((e) => NOW.has(e.kind))) return;
  const kept = d.entries.flatMap((e): DayEntry[] => {
    const kind = rowKind(e);
    return kind ? [{ ...e, kind }] : [];
  });
  if (kept.length) d.entries = kept;
  else delete d.entries;
}
