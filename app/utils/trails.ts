import type { LatLon } from "~~/shared/routeCodec";
import type { Matched, Stretch } from "~~/shared/trails/match";
import type { Preset } from "~~/shared/trails/service";
import type { TrailRequest, TrailResponse } from "~/utils/trailMessages";

/**
 * The page's side of the trails worker: one worker, made on the first question and kept, so
 * the tiles it has read stay read for the next. Each question is a promise with a deadline:
 * a tile host that hangs is a host that failed, and the caller falls back to the line it had.
 *
 * The worker reaches the map's own two hosts and nothing else, the trails' and the heights'.
 * It fetches with no cookies, the same tiles the map asks for to draw the ground
 * (config/security.ts names both hosts).
 */
let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function failAll(why: string) {
  for (const w of waiting.values()) {
    clearTimeout(w.timer);
    w.reject(new Error(why));
  }
  waiting.clear();
}

function theWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("../workers/trails.worker.ts", import.meta.url), { type: "module", name: "trails" });
  w.onmessage = (e: MessageEvent<TrailResponse>) => {
    const m = e.data;
    const held = waiting.get(m.id);
    if (!held) return;
    waiting.delete(m.id);
    clearTimeout(held.timer);
    if (m.ok) held.resolve(m.result as never);
    else held.reject(new Error(m.error));
  };
  // a worker that couldn't load (offline, its script never cached) fails what it holds, and
  // the next question makes a new one
  w.onerror = () => {
    failAll("trails worker failed");
    w.terminate();
    if (worker === w) worker = null;
  };
  return (worker = w);
}

type Ask = TrailRequest extends infer R ? (R extends unknown ? Omit<R, "id"> : never) : never;

function ask<T>(q: Ask, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let w: Worker;
    try {
      w = theWorker();
    } catch (e) {
      return reject(e instanceof Error ? e : new Error(String(e)));
    }
    const id = ++seq;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error("timed out"));
    }, timeoutMs);
    waiting.set(id, { resolve: resolve as (v: never) => void, reject, timer });
    w.postMessage({ ...q, id } satisfies TrailRequest);
  });
}

/** A line onto the map's trails. Rejects when the tiles can't be had in time. A line drawn by
 *  hand says how far out the map was, `mPerPx` metres a pixel, which is how far off it may be. */
export function snapToMapTrails(origin: string, points: readonly LatLon[], preset: Preset, mPerPx?: number, timeoutMs = 20_000): Promise<Matched> {
  return ask<Matched>({ t: "snap", origin, points: [...points], preset, mPerPx }, timeoutMs);
}

/** One leg per pair of consecutive points, along the map's trails; a `free` leg is straight.
 *  `mPerPx`, the map's metres a pixel where they were placed, is how far off a trail they may be. */
export function routeOnMapTrails(
  origin: string,
  anchors: readonly LatLon[],
  free: readonly boolean[] = [],
  mPerPx?: number,
  timeoutMs = 15_000,
): Promise<Stretch[]> {
  return ask<Stretch[]>({ t: "route", origin, anchors: [...anchors], free: [...free], mPerPx }, timeoutMs);
}

/** The ground's height every CLIMB_SAMPLE_M along a line and at its end, from the map's own
 *  elevation tiles (shared/trails/terrain.ts); `origin` is the elevation host. */
export function heightsOnMapTerrain(origin: string, points: readonly LatLon[], timeoutMs = 20_000): Promise<number[]> {
  return ask<number[]>({ t: "heights", origin, points: [...points] }, timeoutMs);
}
