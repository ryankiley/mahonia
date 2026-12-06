import { BedGlyph, HutGlyph, TentGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import { NIGHT_KINDS, type NightKind } from "~~/shared/types";

/**
 * What each kind of night is CALLED and what it LOOKS like, in one place, because the
 * night's row, the line of facts under a day, the pin on the map and the share page all
 * name it and have to agree. Beside waypointKinds.ts and in `app/` for its reason: the
 * glyphs are path data the browser draws.
 *
 * Absent is a camp: lists written before there was a choice ended every day in a tent,
 * and they still do.
 */
export const NIGHT_KIND_META: Record<NightKind, { label: string; icon: IconNode }> = {
  camp: { label: "Camp", icon: TentGlyph },
  hut: { label: "Hut", icon: HutGlyph },
  hotel: { label: "Hotel", icon: BedGlyph },
};

export const nightKindMeta = (kind: NightKind | undefined) => NIGHT_KIND_META[kind ?? "camp"];

/** the menu on a night's row: every kind, camp first */
export const NIGHT_KIND_OPTIONS = NIGHT_KINDS.map((k) => ({ key: k, ...NIGHT_KIND_META[k] }));
