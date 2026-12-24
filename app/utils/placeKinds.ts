import { IconBus, IconFlag1 } from "../icons/central";
import { HikingBootGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KIND_META } from "./nightKinds";
import type { PinHue } from "./pinHues";
import { WAYPOINT_KIND_META } from "./waypointKinds";
import { isSleepKind, SLEEP_KINDS, type DayEntry, type NightKind, type PlaceKind } from "~~/shared/types";

/**
 * What a stop, a ride and each place to sleep is CALLED and what it LOOKS like, in one place, because
 * the row, the share page and the map's pin all name it and have to agree. One bus for every
 * ride: its name says which it is (Ryan, 2026-12-23: "one plain Ride row for lifts, shuttles and
 * ferries, not separate types"). A bed's glyph is its night's (nightKinds.ts),
 * and a stop's the signpost of one on the trail (waypointKinds.ts).
 *
 * Its pin's colour is its family's (utils/pinHues): somewhere to sleep, or a way of getting about.
 */
export const PLACE_KIND_META: Record<PlaceKind, { label: string; icon: IconNode; hue: PinHue }> = {
  stop: { label: "Stop", icon: WAYPOINT_KIND_META.landmark.icon, hue: "landmark" },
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
export const nightOfBed = (kind: DayEntry["kind"]): NightKind => (isSleepKind(kind) && SLEEP_KINDS[kind]) || "camp";
export const BED_OF_NIGHT = { hotel: "stay", hut: "hut", camp: "camp" } as const satisfies Record<NightKind, PlaceKind>;
