// How the trip map's own moves run: how long, on what curve, and what counts as facing north.

import type { Map as GlMap } from "maplibre-gl";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { spring, springAt, springCss } from "~/utils/spring";

/** How long the clip slides, and so how long the close waits before re-parking the map: the
 *  clip's beat, read off the token the map's CSS runs on (--spring-move-dur), so a retune
 *  can't leave this waiting the wrong length and re-parking the map mid-slide. Falls back
 *  to the token's value if the read fails (SSR, a test).
 *
 *  ZERO when there is no slide to wait for, which a fixed wait couldn't tell: under
 *  reduced motion the global kill-switch (main.scss) makes the transition instant, and
 *  closing from the KEYBOARD (Escape — <html data-input="keyboard"> is set on keydown and
 *  cleared by pointer input) answers at once rather than leaving the map parked over the
 *  page for 630ms after you asked it to go. A transitionend would have missed the first
 *  case, where the transition never runs and so never ends. */
export function moveMs(): number {
  return motionIsInstant() ? 0 : springCss("move").duration;
}

/** the move spring as an easing over `ms` for MapLibre's camera, run in JS (utils/spring) */
function springEase(ms: number): (t: number) => number {
  const sp = spring("move");
  return (t) => (t >= 1 ? 1 : 1 + springAt((t * ms) / 1000, sp, -1, 0));
}
/** the camera moved over `ms` on the move spring, or cut there with no beat to take (moveMs);
 *  `whose` marks the move's events as the map's own */
export function springTo(m: GlMap, to: Parameters<GlMap["jumpTo"]>[0], ms: number, whose?: object) {
  if (ms <= 0) return void m.jumpTo(to, whose);
  m.easeTo({ ...to, duration: ms, easing: springEase(ms) }, whose);
}

/** a bearing this close to north is north, as MapLibre snaps a drag (its bearingSnap) */
export const NORTH_SNAP = 7;
