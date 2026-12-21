import type { Map as GlMap } from "maplibre-gl";
import { NORTH_SNAP } from "~/utils/mapMotion";

/**
 * TWO FINGERS ON A TRACKPAD turn the map and pinch it (Ryan, 2026-12-09: "an apple trackpad can
 * do rotate with two fingers ... can we too?"). WebKit hands a page the trackpad's two fingers
 * as gesture events of its own: how far they have turned since they came down, in degrees
 * clockwise, and how far they have spread, as a scale. MapLibre listens for neither, so in
 * Safari the fingers did nothing to the map and pinched the whole page instead. Chromium and
 * Firefox keep the turn to themselves and send the pinch as a wheel, which MapLibre has always
 * read; there the map turns by the Ctrl drag and the dial, as before.
 *
 * The ground follows the fingers round, which is the bearing going the other way, about the
 * spot under the pointer. A pinch's fingers wobble, so nothing turns until they have turned
 * TURN_SLOP, and the turn is counted from there, without a jump. Let go nearly north, it goes
 * north, as the dial does. NOT A PHONE'S FINGERS: a touch screen sends these events beside its
 * touches, which MapLibre already turns and pinches by, so a gesture begun with a finger down
 * is left to it.
 */
interface TrackpadGesture extends Event {
  rotation: number;
  scale: number;
  clientX: number;
  clientY: number;
}
const TURN_SLOP = 5;
export function watchTrackpad(map: GlMap, el: HTMLElement, signal: AbortSignal, turnNorth: () => void) {
  let touching = false;
  let from: { bearing: number; zoom: number; around: ReturnType<GlMap["unproject"]>; slop: number | null } | null = null;
  const touches = (e: Event) => (touching = ((e as TouchEvent).touches?.length ?? (e.type === "touchstart" ? 1 : 0)) > 0);
  for (const type of ["touchstart", "touchend", "touchcancel"]) el.addEventListener(type, touches, { signal, passive: true });
  el.addEventListener(
    "gesturestart",
    (e) => {
      if (touching) return;
      // the page's own pinch, which would zoom everything but the map
      e.preventDefault();
      const g = e as TrackpadGesture;
      const box = el.getBoundingClientRect();
      from = { bearing: map.getBearing(), zoom: map.getZoom(), around: map.unproject([g.clientX - box.left, g.clientY - box.top]), slop: null };
    },
    { signal },
  );
  el.addEventListener(
    "gesturechange",
    (e) => {
      if (!from) return;
      e.preventDefault();
      const g = e as TrackpadGesture;
      if (from.slop == null && Math.abs(g.rotation) >= TURN_SLOP) from.slop = Math.sign(g.rotation) * TURN_SLOP;
      const turn = from.slop == null ? 0 : g.rotation - from.slop;
      // an ease of no length: MapLibre takes the spot to turn and pinch about only on an ease
      map.easeTo({ bearing: from.bearing - turn, zoom: from.zoom + Math.log2(g.scale || 1), around: from.around, duration: 0 });
    },
    { signal },
  );
  el.addEventListener(
    "gestureend",
    (e) => {
      if (!from) return;
      e.preventDefault();
      const turned = from.slop != null;
      from = null;
      if (turned && Math.abs(map.getBearing()) < NORTH_SNAP) turnNorth();
    },
    { signal },
  );
}
