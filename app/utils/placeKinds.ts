import { IconAirplaneDown, IconAirplaneUp, IconBed, IconBus, IconCarFrontView, IconFlag1, IconForkKnife, IconShoppingBag1, IconStar, IconTrainFrontView } from "../icons/central";
import { CableCarGlyph, FerryGlyph, HikingBootGlyph, SuitcaseGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KIND_META } from "./nightKinds";
import type { PinHue } from "./pinHues";
import { placeKindOf } from "~~/shared/places";
import type { DayEntry, PlaceKind } from "~~/shared/types";

/**
 * What each kind of place on a day is CALLED and what it LOOKS like, in one place, because
 * the place's row, the share page and the map's pin all name it and have to agree. Beside
 * nightKinds.ts, for the same reason. From Central (Ryan, 2026-12-06: "see what you can
 * do with central's set only"), all but the cable car, which Central doesn't draw and a
 * mountain trip rides several of (Ryan, 2026-12-06: "make me a cable car icon"), the ferry,
 * and the suitcase, which the vendored set doesn't hold: Mahonia's own, on Central's grid. A place of no kind keeps the map's star.
 *
 * Its pin's colour is its family's (utils/pinHues): somewhere to sleep, to eat, to shop, a way
 * of getting about, and a plain place of interest in a landmark's colour, as the star is.
 */
export const PLACE_KIND_META: Record<PlaceKind, { label: string; icon: IconNode; hue: PinHue }> = {
  place: { label: "Place", icon: IconStar, hue: "landmark" },
  stay: { label: "Stay", icon: IconBed, hue: "lodging" },
  // a hut's and a camp's glyphs are their nights', the house and the tent
  hut: { label: "Hut", icon: NIGHT_KIND_META.hut.icon, hue: "lodging" },
  camp: { label: "Campsite", icon: NIGHT_KIND_META.camp.icon, hue: "outdoors" },
  food: { label: "Food", icon: IconForkKnife, hue: "food" },
  transport: { label: "Transport", icon: IconBus, hue: "transit" },
  train: { label: "Train", icon: IconTrainFrontView, hue: "transit" },
  lift: { label: "Cable car", icon: CableCarGlyph, hue: "transit" },
  car: { label: "Car", icon: IconCarFrontView, hue: "transit" },
  ferry: { label: "Ferry", icon: FerryGlyph, hue: "transit" },
  // a plane taking off and one landing, over the ground line (Ryan, 2026-12-06: "I like
  // the arrival and departure airplane icons")
  departure: { label: "Departure", icon: IconAirplaneUp, hue: "transit" },
  arrival: { label: "Arrival", icon: IconAirplaneDown, hue: "transit" },
  luggage: { label: "Luggage", icon: SuitcaseGlyph, hue: "service" },
  shop: { label: "Shop", icon: IconShoppingBag1, hue: "shop" },
};

/** the grid on a place's row (PlaceKindPicker), a line an idea: where you stop, the plain
 *  place first and the three you sleep in last, then how you get around */
const PLACE_KIND_ROWS = [
  ["place", "food", "shop", "luggage", "stay", "hut", "camp"],
  ["car", "transport", "train", "ferry", "lift", "departure", "arrival"],
] as const satisfies readonly PlaceKind[][];
export const PLACE_KIND_COLUMNS = PLACE_KIND_ROWS[0].length;
export const PLACE_KIND_OPTIONS = PLACE_KIND_ROWS.flat().map((k) => ({ key: k, ...PLACE_KIND_META[k] }));

/** The hike's two ends, wherever they're drawn (its rows, the share page's, the map's
 *  pins): the boot where it starts (Ryan, 2026-12-06: "use the boot for the main hike
 *  icon"), a flag where it ends, the walk's finish included (Ryan, 2026-12-21). */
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
  car: "Car",
  ferry: "Ferry",
  departure: "Airport",
  arrival: "Airport",
  luggage: "Luggage transfer",
  shop: "Shop",
};
export const placeWhat = (e: Pick<DayEntry, "label" | "kind"> & { category?: string }) => e.category || KIND_WHAT[placeKindOf(e)];
