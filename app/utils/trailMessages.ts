import type { LatLon } from "~~/shared/routeCodec";
import type { Matched, Stretch } from "~~/shared/trails/match";
import type { Preset } from "~~/shared/trails/service";

/** What the page asks the trails worker (app/workers/trails.worker.ts). `origin` is the tile
 *  host the question is answered from: the map's style host for trails, its elevation host
 *  for heights. */
export type TrailRequest = { id: number; origin: string } & (
  | { t: "snap"; points: LatLon[]; preset: Preset; mPerPx?: number }
  | { t: "route"; anchors: LatLon[]; free: boolean[]; mPerPx?: number }
  | { t: "heights"; points: LatLon[] }
);

export type TrailResponse = { id: number } & ({ ok: true; result: Matched | Stretch[] | number[] } | { ok: false; error: string });
