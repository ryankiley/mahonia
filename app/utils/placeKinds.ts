import { IconBus, IconFlag1 } from "../icons/central";
import { HikingBootGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KIND_META } from "./nightKinds";
import type { PinHue } from "./pinHues";
import { SLEEP_KINDS, type DayEntry, type NightKind, type PlaceKind } from "~~/shared/types";

/**
 * What a ride and each place to sleep is CALLED and what it LOOKS like, in one place, because
 * the row, the share page and the map's pin all name it and have to agree. One bus for every
 * ride: its name says which it is (Ryan, 2026-12-23: "one plain Ride row for lifts, shuttles and
 * ferries, not separate types"). A bed's glyph is its night's (nightKinds.ts).
 *
 * Its pin's colour is its family's (utils/pinHues): somewhere to sleep, or a way of getting about.
 */
export const PLACE_KIND_META: Record<PlaceKind, { label: string; icon: IconNode; hue: PinHue }> = {
  ride: { label: "Ride", icon: IconBus, hue: "transit" },
  stay: { ...NIGHT_KIND_META.hotel, hue: "lodging" },
  hut: { ...NIGHT_KIND_META.hut, hue: "lodging" },
  camp: { ...NIGHT_KIND_META.camp, hue: "outdoors" },
};

/** The hike's two ends, wherever they're drawn (its rows, the share page's, the map's
 *  pins): the boot where it starts (Ryan, 2026-12-06: "use the boot for the main hike
 *  icon"), a flag where it ends, the walk's finish included (Ryan, 2026-12-21). */
export const HIKE_END_ICON = { trailhead: HikingBootGlyph, trailend: IconFlag1 } as const;

/** a row's kind as the night's it is (NightKindPicker), and back */
export const nightOfBed = (kind: DayEntry["kind"]): NightKind => SLEEP_KINDS[kind as keyof typeof SLEEP_KINDS] ?? "camp";
const BED_OF_NIGHT = { hotel: "stay", hut: "hut", camp: "camp" } as const satisfies Record<NightKind, PlaceKind>;
export const bedOfNight = (night: NightKind): PlaceKind => BED_OF_NIGHT[night];

// What a place picked from the search IS, in words, the name its new row takes, as a gear
// row reads its gear type (Ryan, 2026-12-06: "instead of lat/long perhaps this is 'type of
// thing' like we do on gear list like 'Hotel' 'place of interest'"). The search's word
// for it when it found one (its `category`); else its kind's.
export const placeWhat = (e: { kind: PlaceKind; category?: string }) => e.category ?? PLACE_KIND_META[e.kind].label;
