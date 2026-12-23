import { guessPlaceKind, isPlainRide, namesNoPlace, placeLeads, placeOf, rowWhat, type PickedPlace } from "~~/shared/places";
import { foldForSearch } from "~~/shared/searchText";
import type { DayEntry } from "~~/shared/types";
import { placeWhat } from "./placeKinds";

// A PLACE ROW'S NAMES, TYPED: what it's called, the one field a row has to have, and the other of
// its two under it, where it is or what it is, there for whoever wants it (Ryan, 2026-12-23: "we
// can just make some of the text entry optional. Like on gear"). Which is which is placeLeads'.

/** a row with where it is let go of */
export const unplaced = ({ place: _place, lat: _lat, lon: _lon, ...rest }: DayEntry): DayEntry => rest;
/** whether a name only says what a day does: "Dinner", "Check in" */
const isDoing = (name: string) => namesNoPlace(name, false);
const holds = (name: string, word: string) => foldForSearch(name).includes(foldForSearch(word));
/** `x` as the kind it's been, else the one a place picked for it is, written down so a new name can't change it */
function keepingKind(x: DayEntry, picked?: PickedPlace): Pick<DayEntry, "kind"> {
  const kind = x.kind ?? guessPlaceKind(x.label) ?? picked?.kind;
  return kind ? { kind } : {};
}

/**
 * The row as its name leaves it, typed or picked from the search, or null where it has none left.
 * Picked, it's put where that place is and keeps what it IS on the day: breakfast at its hotel
 * stays a meal, not a second night's stay. Only a name that was the place's own, half typed
 * ("Ichiran"), gives way to the map's word for it. Typed, it renames what it shows, and a place
 * renamed keeps its spot on the map. A word for what a day does ("Lunch") is never a place, and a
 * name typed over a meal is where that is. Emptied, a row is called by the other of its two names,
 * then goes.
 */
export function nameRow(x: DayEntry, p: PickedPlace): DayEntry | null {
  const placed = !!placeOf(x);
  const byPlace = placeLeads(x);
  const what = rowWhat(x);
  if (!p.label) return !placed || (byPlace && !what) ? null : byPlace ? unplaced(x) : tellRow(x, "");
  if (p.lat != null && p.lon != null) {
    const wasItsName = placed ? byPlace && !what : !isDoing(x.label) && holds(p.label, x.label);
    return placeRow(wasItsName ? { ...x, ...keepingKind(x, p), label: placeWhat(p) } : x, p);
  }
  if (byPlace && !what) return { ...x, label: p.label, place: p.label };
  if (byPlace) return isDoing(p.label) ? { ...unplaced(x), label: p.label } : { ...x, place: p.label };
  // a meal, with somewhere typed over it
  const isWhere = !placed && isDoing(x.label) && !isPlainRide(x.label) && guessPlaceKind(x.label) && !isDoing(p.label) && !holds(p.label, x.label);
  return isWhere ? { ...x, place: p.label } : { ...x, label: p.label };
}
/** …as where it is, said under what it's called, leaves it, typed or picked */
export function placeRow(x: DayEntry, p: PickedPlace): DayEntry {
  if (!p.label) return unplaced(x);
  return p.lat != null && p.lon != null ? { ...x, place: p.label, lat: p.lat, lon: p.lon, ...keepingKind(x, p) } : { ...x, place: p.label };
}
/** …and as what it is, said under its place, does. Emptied, it's called by its place alone. */
export function tellRow(x: DayEntry, what: string): DayEntry {
  const place = placeOf(x)?.label;
  if (!place) return x;
  return what ? { ...x, label: what, place } : { ...x, label: place, place, ...keepingKind(x) };
}
