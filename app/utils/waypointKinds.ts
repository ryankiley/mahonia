import { IconDirection1, IconDrop, IconFlag1 } from "../icons/central";
import { HikingBootGlyph, TentGlyph } from "../icons/mahonia";
import type { IconNode } from "./icon";
import type { PinHue } from "./pinHues";
import type { WaypointKind } from "~~/shared/types";

/**
 * What each kind of waypoint is CALLED, what it LOOKS like, and what colour its pin wears —
 * in one place, because the row under the map and the pin on it have to agree.
 *
 * They were separate maps in two components, which is the shape that lets a pin be blue on
 * the map and called "Camp" in its row. One object, both readers.
 *
 * It lives in `app/` rather than `shared/` on purpose: the icons are path data the
 * browser draws, and `shared/` is code the server runs too.
 *
 * COLOUR: water, camp and landmark are CONTENT, so they take a pin family's colour (utils/
 * pinHues), as a phone's own map colours a fountain, a campsite and a landmark. On the map only:
 * a row's glyph is the rows' gray (Ryan, 2026-12-22). The route's own two ends are properties of the route rather than
 * categories of thing, so they take ink and differ by their glyph — which also stops five pins
 * exhausting the palette. All five avoid red, amber and orange: the elevation profile spends
 * exactly those on grade severity, and a waypoint will appear on that chart eventually.
 */
export const WAYPOINT_KIND_META: Record<WaypointKind, { label: string; prompt: string; icon: IconNode; hue: PinHue }> = {
  water: { label: "Water", prompt: "Name this water source", icon: IconDrop, hue: "water" },
  camp: { label: "Camp", prompt: "Name this camp", icon: TentGlyph, hue: "outdoors" },
  // A SIGNPOST, not a map pin. Location01 is the "you are here" marker every map draws —
  // inside a pin on a map it says the same thing twice, and says nothing about what is
  // actually there. A signpost is a thing you pass on a walk.
  landmark: { label: "Landmark", prompt: "Name this landmark", icon: IconDirection1, hue: "landmark" },
  // EACH END WEARS ITS ROW'S GLYPH (Ryan, 2026-12-08: "make sure map icons match the row
  // icons"): the start the boot the hike's row wears from its trailhead (HIKE_END_ICON), the
  // finish the flag every trail end's row wears, the walk's last among them. It was a
  // chequered flag of its own until Ryan found two flags too fine a difference (2026-12-21). A loop's start and finish are one coordinate, and the map draws only
  // the start there (RouteMap's renderFinish).
  trailhead: { label: "Trailhead", prompt: "Name the trailhead", icon: HikingBootGlyph, hue: "ink" },
  end: { label: "End", prompt: "Name the trail end", icon: IconFlag1, hue: "ink" },
};

/** Whether a stored kind is one of the five: by its own key, since a kind read from a
 *  file can be "constructor", which every object answers to. */
export const isWaypointKind = (kind: string): kind is WaypointKind => Object.hasOwn(WAYPOINT_KIND_META, kind);

/** Anything unrecognised reads as a landmark, so a pin always has a glyph and a name. */
export const waypointKindMeta = (kind: string) => WAYPOINT_KIND_META[isWaypointKind(kind) ? kind : "landmark"];

/**
 * The kinds you can PLACE. Two, not five, and not three.
 *
 * Trailhead and end come with the route and are singular by nature — offering them would
 * let a walk grow five finishes.
 *
 * CAMP is excluded for a different reason, and a better one: a camp is where a day ends,
 * and the itinerary already says where that is. Every day boundary draws one, moves when
 * you drag the boundary, and disappears when the day does. Letting somebody also place a
 * loose camp would put two kinds of camp on one map — one that means "day 2 ends here" and
 * one that means nothing in particular — and the first is the one worth having.
 *
 * The KIND survives in the model (see WAYPOINT_KIND_META) because pins imported from a
 * file can legitimately be camps, and because dropping a stored value is a migration. What
 * goes is only the ability to choose it by hand.
 */
export const PLACEABLE_WAYPOINT_KINDS = ["water", "landmark"] as const;

export const WAYPOINT_KIND_OPTIONS = PLACEABLE_WAYPOINT_KINDS.map((k) => ({ key: k, ...WAYPOINT_KIND_META[k] }));
