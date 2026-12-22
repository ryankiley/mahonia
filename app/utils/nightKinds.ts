import { IconAirplane, IconBed, IconHomeRoofDoor } from "../icons/central";
import { TentGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KINDS, type NightKind } from "~~/shared/types";

/**
 * What each kind of night is CALLED and what it LOOKS like, in one place, because the
 * night's row, the line of facts under a day, the pin on the map and the share page all
 * name it and have to agree. Beside waypointKinds.ts and in `app/` for its reason: the
 * glyphs are path data the browser draws.
 *
 * Absent is a camp: lists written before there was a choice ended every day in a tent,
 * and they still do. The hut and the hotel are Central's (a house with a door, a bed), and a
 * night in transit is its plane in the air, with no ground line, so it isn't the flight's row
 * over again (Ryan, 2026-12-22). The camp keeps Mahonia's own tent, the camp's sign everywhere
 * else, which Central doesn't draw.
 */
export const NIGHT_KIND_META: Record<NightKind, { label: string; icon: IconNode }> = {
  camp: { label: "Camp", icon: TentGlyph },
  hut: { label: "Hut", icon: IconHomeRoofDoor },
  hotel: { label: "Hotel", icon: IconBed },
  transit: { label: "In transit", icon: IconAirplane },
};

export const nightKindMeta = (kind: NightKind | undefined) => NIGHT_KIND_META[kind ?? "camp"];

/** the icons on a night's row: every kind, camp first */
export const NIGHT_KIND_OPTIONS = NIGHT_KINDS.map((k) => ({ key: k, ...NIGHT_KIND_META[k] }));
