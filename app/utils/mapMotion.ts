// How the trip map's own moves run: how long, on what curve, and what counts as facing north.

import type { Map as GlMap } from "maplibre-gl";
import { motionIsInstant, reducedMotion } from "~/plugins/inputModality.client";
import { spring, springAt, springCss } from "~/utils/spring";

/** How long the camera's own moves take (north, the tilt): the move spring's beat, or no time
 *  at all from the keyboard or under reduced motion. */
export function moveMs(): number {
  return motionIsInstant() ? 0 : springCss("move").duration;
}

/** How long the clip slides as the map opens and closes, and so how long the close waits before
 *  re-parking the map: read off the token the map's CSS runs on (--routemap-move-dur), so a
 *  retune can't leave this waiting the wrong length and re-parking the map mid-slide.
 *
 *  FROM THE KEYBOARD TOO (Ryan, 2026-12-21: Escape "should nicely ease it back into position").
 *  The map is the whole window, and cut away in one frame it leaves you to find your place on
 *  the page again; the slide is what shows where it went.
 *
 *  ZERO under reduced motion, where the global kill-switch (main.scss) makes the transition
 *  instant: a transitionend would never come. */
export function reshapeMs(): number {
  return reducedMotion() ? 0 : springCss("move").duration;
}

/** The move spring as an easing over `ms` for MapLibre's camera, run in JS (utils/spring). Scaled
 *  to arrive: a spring is never quite home, and over a whole zoom level the thousandth it had
 *  left at `ms` was a pixel, jumped in the last frame of a map that had all but stopped. */
export function springEase(ms: number): (t: number) => number {
  const sp = spring("move");
  const at = (t: number) => 1 + springAt((t * ms) / 1000, sp, -1, 0);
  const end = at(1);
  return (t) => (t >= 1 ? 1 : at(t) / end);
}
/** the camera moved over `ms` on the move spring, or cut there with no beat to take (moveMs);
 *  `whose` marks the move's events as the map's own */
export function springTo(m: GlMap, to: Parameters<GlMap["jumpTo"]>[0], ms: number, whose?: object) {
  if (ms <= 0) return void m.jumpTo(to, whose);
  m.easeTo({ ...to, duration: ms, easing: springEase(ms) }, whose);
}

/** a bearing this close to north is north, as MapLibre snaps a drag (its bearingSnap) */
export const NORTH_SNAP = 7;
