// The page scrolling under a drag held near the top or bottom of the screen, so a row can
// be carried further than one screenful. Its own chunk, apart from pointerDrag.ts, for
// the bundle: the scaffold is on the editor's first load, which is held to a cap
// (scripts/bundle-budget.mjs), and this half is needed only once someone drags. The first
// drag fetches it, and a finger takes several frames to reach an edge, so it has landed
// by the time it's wanted.

import { type Band, visibleBand } from "~/utils/viewportRoom";

// The edge strips a held drag scrolls the page from: 15% of the band each, held between
// 48px (a thumb's width, on a short band) and 120px (a desktop's). Flat out at the edge,
// 1500px a second, about a long list's height in three; easing in from the strip's inner
// line with the square of the depth, so just inside the strip the page creeps, slowly
// enough to set a row down one slot past what was on screen.
const EDGE_SHARE = 0.15;
const EDGE_MIN = 48;
const EDGE_MAX = 120;
const EDGE_SPEED = 1500;

/**
 * How fast the page should scroll under a drag held at `y`, in px a second: negative
 * up, positive down, 0 not at all. `band` is the stretch of screen the list shows in
 * (under the topbar, above the keyboard).
 *
 * `hold` is where the drag was picked up, while that is still inside the edge strip it
 * started in. A row lifted in the bottom strip, to be carried UP, must not set the page
 * moving down under the thumb that just took it; so that strip begins at the pickup
 * instead, and only travel further toward the edge scrolls. The hold lets go once the
 * pointer is clear of both strips, and the strip is whole again. A pickup outside the
 * band (out of the My Gear sheet floating over a phone's list) holds nothing. Returned
 * with the speed, so the caller carries it from one move to the next.
 */
export function edgeScroll(y: number, band: Band, hold: number | null): { speed: number; hold: number | null } {
  const span = band.bottom - band.top;
  // a band too short for two strips (the keyboard and the sheet both up) splits between them
  const zone = Math.min(span / 2, Math.max(EDGE_MIN, Math.min(EDGE_MAX, span * EDGE_SHARE)));
  const held = hold != null && hold >= band.top && hold <= band.bottom ? hold : null;
  const top = Math.min(band.top + zone, held ?? Infinity);
  const bottom = Math.max(band.bottom - zone, held ?? -Infinity);
  // depth into a strip as a share of it, 1 at the edge and past it. A strip shortened by
  // a pickup deep in it still ramps over half a thumb, not to full speed in a pixel.
  const ramp = (depth: number, length: number) => EDGE_SPEED * Math.min(1, depth / Math.max(length, EDGE_MIN / 2)) ** 2;
  const speed = y < top ? -ramp(top - y, top - band.top) : y > bottom ? ramp(y - bottom, band.bottom - bottom) : 0;
  return { speed, hold: y >= band.top + zone && y <= band.bottom - zone ? null : held };
}

/**
 * The band a drag scrolls from, at the pointer's x: the screen's visible band
 * (viewportRoom), ending where the My Gear sheet begins if one floats over the list
 * there. On a phone or tablet the pane is a sheet over the bottom of the list, so the
 * list's visible end is the sheet's top edge, not the screen's. The desktop column
 * stands beside the list from the topbar down and is told apart by that: a sheet's top
 * sits well down the band.
 */
function dragBand(x: number): Band {
  const band = visibleBand();
  const sheet = document.querySelector("[data-vault-pane]")?.getBoundingClientRect();
  if (sheet && x >= sheet.left && x <= sheet.right && sheet.top > band.top + (band.bottom - band.top) / 4)
    band.bottom = Math.max(band.top, Math.min(band.bottom, sheet.top));
  return band;
}

/**
 * The edge scroll for one drag, picked up at `pickupY`. `move` hears every pointer move,
 * with what it was over; `stop` ends it. A finger holding still sends no moves, so the
 * scroll runs on its own frames, and each one calls `follow` to re-read the drop under
 * the pointer, since the rows have moved and it hasn't. Callers measure their lift in
 * PAGE coordinates (clientY + scrollY) for the same reason: the row's place on the screen
 * moves with the page, the finger doesn't.
 */
export function createEdgeScroll(pickupY: number, follow: (ev: PointerEvent) => HTMLElement | null) {
  let lastMove: PointerEvent | null = null; // the pointer as last heard, which every frame re-reads
  let hold: number | null = pickupY; // the pickup, while edgeScroll defers to it
  let overPane = false; // over the My Gear pane: the drag's source, not the list
  let frame = 0;
  let frameAt = 0;
  // the fraction of a pixel owed: a slow creep is under a pixel a frame, and a whole
  // pixel per frame would set the floor at 60px a second
  let carry = 0;
  const paneUnder = (el: HTMLElement | null) => !!el?.closest("[data-vault-pane]");

  function move(ev: PointerEvent, el: HTMLElement | null) {
    lastMove = ev;
    overPane = paneUnder(el);
    // the hold moves on with the pointer only, never with the page: a frame can't
    // carry the pointer out of the strip it was picked up in
    const edge = edgeScroll(ev.clientY, dragBand(ev.clientX), hold);
    hold = edge.hold;
    if (edge.speed && !overPane && !frame) {
      frameAt = 0;
      frame = requestAnimationFrame(scrollFrame);
    }
  }

  // One frame. Stops itself when the pointer has left the strip, the list's end is on
  // screen, or the page can go no further; the next move starts it again.
  function scrollFrame(now: number) {
    frame = 0;
    const ev = lastMove;
    if (!ev || overPane) return;
    const band = dragBand(ev.clientX);
    const { speed } = edgeScroll(ev.clientY, band, hold);
    if (!speed) return;
    // Only as far as the list still runs off the screen that way. Past its end is the
    // footer, and before its start the page's head, where no row can land; on a page
    // without the editor's surface, as far as the page goes.
    const s = document.querySelector(".editor__body")?.getBoundingClientRect();
    const room = s ? (speed > 0 ? s.bottom - band.bottom : band.top - s.top) : Infinity;
    if (room < 1) return void (carry = 0);
    // by the clock, not the frame: a 120Hz screen shouldn't scroll twice as fast. A frame
    // after a stall (a tab switch) counts as 50ms at most rather than one long jump.
    carry += (speed * Math.min(now - (frameAt || now - 16), 50)) / 1000;
    frameAt = now;
    carry = Math.max(-room, Math.min(room, carry));
    const step = Math.trunc(carry);
    if (step) {
      const before = window.scrollY;
      window.scrollBy(0, step);
      const moved = window.scrollY - before;
      // the page's own end: nothing left to scroll
      if (!moved) return void (carry = 0);
      carry -= moved;
      overPane = paneUnder(follow(ev));
    }
    frame = requestAnimationFrame(scrollFrame);
  }

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastMove = null;
  }

  return { move, stop };
}
