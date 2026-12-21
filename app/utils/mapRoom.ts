// Room on the map for a mark of ours: a blank image the mark's size, placed among the map's own
// symbols, so a name or an arrow gives way to it (RouteMap's renderRoom, the edit's dots).

import type { Map as GlMap } from "maplibre-gl";

/** The blank image of this size, by name, put on the map's style if it isn't there. */
export function roomImage(m: GlMap, w: number, h: number): string {
  const id = `room-${w}x${h}`;
  if (!m.hasImage(id)) m.addImage(id, { width: w, height: h, data: new Uint8Array(w * h * 4) });
  return id;
}
