import { IconBed, IconBus, IconForkKnife, IconShoppingBag1, IconStar } from "../icons/central";
import type { IconNode } from "./icon";
import { placeKindOf } from "~~/shared/places";
import { PLACE_KINDS, type DayEntry, type PlaceKind } from "~~/shared/types";

/**
 * What each kind of place on a day is CALLED and what it LOOKS like, in one place, because
 * the place's row, the share page and the map's pin all name it and have to agree. Beside
 * nightKinds.ts, for the same reason, and from Central alone (Ryan, 2026-12-06: "see what
 * you can do with central's set only"): it draws no cable car, so a lift rides with the
 * bus, as any other way of getting about does. A place of no kind keeps the map's star.
 */
export const PLACE_KIND_META: Record<PlaceKind, { label: string; icon: IconNode }> = {
  place: { label: "Place", icon: IconStar },
  stay: { label: "Stay", icon: IconBed },
  food: { label: "Food", icon: IconForkKnife },
  transport: { label: "Transport", icon: IconBus },
  shop: { label: "Shop", icon: IconShoppingBag1 },
};

/** the menu on a place's row: every kind, the plain place first */
export const PLACE_KIND_OPTIONS = PLACE_KINDS.map((k) => ({ key: k, ...PLACE_KIND_META[k] }));

// What a located place IS, in words, read where its coordinate was, as a gear row reads
// its gear type (Ryan, 2026-12-06: "instead of lat/long perhaps this is 'type of thing'
// like we do on gear list like 'Hotel' 'place of interest'"). The map's word for it when
// the search found one; else its kind's.
const KIND_WHAT: Record<PlaceKind, string> = {
  place: "Place of interest",
  stay: "Lodging",
  food: "Food and drink",
  transport: "Transport",
  shop: "Shop",
};
export const placeWhat = (e: Pick<DayEntry, "label" | "kind" | "category">) => e.category || KIND_WHAT[placeKindOf(e)];
