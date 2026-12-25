import { namesNoPlace, placeLeads, placeOf, rowWhat, type PickedPlace } from "~~/shared/places";
import type { DayEntry, PlaceKind } from "~~/shared/types";
import { PLACE_KIND_META } from "./placeKinds";

// A STOP'S, A RIDE'S OR A BED'S NAMES, TYPED: what it's called, the one field a row has to have,
// and the other of its two under it, where it is or what it is, there for whoever wants it (Ryan,
// 2026-12-23: "we can just make some of the text entry optional. Like on gear"). Which is which
// is placeLeads'.

/** a row with where it is let go of */
export const unplaced = ({ place: _place, lat: _lat, lon: _lon, ...rest }: DayEntry): DayEntry => rest;
/** whether a name only says what a row is: "Hotel", "Check in" */
const saysWhat = (name: string) => namesNoPlace(name, false);

/**
 * The row as its name leaves it, typed or picked from the search, or null where it has none left.
 * Picked, it's put where that place is and keeps what it IS on the day, "Check in"; a name that
 * was the place's own, half typed ("Hotel Bou"), gives way to the map's word for it. Typed, it
 * renames what it shows, and a place renamed keeps its spot on the map. A word for what a row is
 * ("Hotel") is never a place. Emptied, a row is called by the other of its two names, then goes.
 */
export function nameRow(x: DayEntry, p: PickedPlace): DayEntry | null {
  const placed = !!placeOf(x);
  const byPlace = placeLeads(x);
  const what = rowWhat(x);
  if (!p.label) return !placed || (byPlace && !what) ? null : byPlace ? unplaced(x) : tellRow(x, "");
  if (p.lat != null && p.lon != null) {
    const wasItsName = placed ? byPlace && !what : !saysWhat(x.label);
    return placeRow(wasItsName ? { ...x, label: p.category ?? PLACE_KIND_META[x.kind as PlaceKind].label } : x, p);
  }
  if (byPlace && !what) return { ...x, label: p.label, place: p.label };
  if (byPlace && !saysWhat(p.label)) return { ...x, place: p.label };
  return { ...(byPlace ? unplaced(x) : x), label: p.label };
}
/** …as where it is, said under what it's called, leaves it, typed or picked */
export function placeRow(x: DayEntry, p: PickedPlace): DayEntry {
  if (!p.label) return unplaced(x);
  return p.lat != null && p.lon != null ? { ...x, place: p.label, lat: p.lat, lon: p.lon } : { ...x, place: p.label };
}
/** …and as what it is, said under its place, does. Emptied, it's called by its place alone. */
export function tellRow(x: DayEntry, what: string): DayEntry {
  const place = placeOf(x)?.label;
  return place ? { ...x, label: what || place, place } : x;
}
