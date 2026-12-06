import { IconAirplaneDown, IconAirplaneUp, IconBed, IconBus, IconFlag1, IconForkKnife, IconShoppingBag1, IconStar, IconTrainFrontView } from "../icons/central";
import { CableCarGlyph, HikingBootGlyph, SuitcaseGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KIND_META } from "./nightKinds";
import { placeKindOf } from "~~/shared/places";
import { PLACE_KINDS, type DayEntry, type PlaceKind } from "~~/shared/types";

/**
 * What each kind of place on a day is CALLED and what it LOOKS like, in one place, because
 * the place's row, the share page and the map's pin all name it and have to agree. Beside
 * nightKinds.ts, for the same reason. From Central (Ryan, 2026-12-06: "see what you can
 * do with central's set only"), all but the cable car, which Central doesn't draw and a
 * mountain trip rides several of (Ryan, 2026-12-06: "make me a cable car icon"), and the
 * suitcase, which the vendored set doesn't hold: both are Mahonia's own, on Central's grid. A place of no kind keeps the map's star.
 */
export const PLACE_KIND_META: Record<PlaceKind, { label: string; icon: IconNode }> = {
  place: { label: "Place", icon: IconStar },
  stay: { label: "Stay", icon: IconBed },
  // a hut's and a camp's glyphs are their nights', the house and the tent
  hut: { label: "Hut", icon: NIGHT_KIND_META.hut.icon },
  camp: { label: "Campsite", icon: NIGHT_KIND_META.camp.icon },
  food: { label: "Food", icon: IconForkKnife },
  transport: { label: "Transport", icon: IconBus },
  train: { label: "Train", icon: IconTrainFrontView },
  lift: { label: "Cable car", icon: CableCarGlyph },
  // a plane taking off and one landing, over the ground line (Ryan, 2026-12-06: "I like
  // the arrival and departure airplane icons")
  departure: { label: "Departure", icon: IconAirplaneUp },
  arrival: { label: "Arrival", icon: IconAirplaneDown },
  luggage: { label: "Luggage", icon: SuitcaseGlyph },
  shop: { label: "Shop", icon: IconShoppingBag1 },
};

/** the menu on a place's row: every kind, the plain place first */
export const PLACE_KIND_OPTIONS = PLACE_KINDS.map((k) => ({ key: k, ...PLACE_KIND_META[k] }));

/** The hike's two ends, wherever they're drawn (its rows, the share page's, the map's
 *  pins): the boot where it starts (Ryan, 2026-12-06: "use the boot for the main hike
 *  icon"), a flag where it ends. */
export const HIKE_END_ICON = { trailhead: HikingBootGlyph, trailend: IconFlag1 } as const;

// What a place picked from the search IS, in words, the name its new row takes, as a gear
// row reads its gear type (Ryan, 2026-12-06: "instead of lat/long perhaps this is 'type of
// thing' like we do on gear list like 'Hotel' 'place of interest'"). The search's word
// for it when it found one (its `category`); else its kind's.
const KIND_WHAT: Record<PlaceKind, string> = {
  place: "Place of interest",
  stay: "Lodging",
  hut: "Mountain hut",
  camp: "Campsite",
  food: "Food and drink",
  transport: "Transport",
  train: "Train",
  lift: "Cable car",
  departure: "Airport",
  arrival: "Airport",
  luggage: "Luggage transfer",
  shop: "Shop",
};
export const placeWhat = (e: Pick<DayEntry, "label" | "kind"> & { category?: string }) => e.category || KIND_WHAT[placeKindOf(e)];
