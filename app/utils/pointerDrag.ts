// Shared pointer-drag scaffolding for the editor's drag gestures (its item rows and
// folders, and a piece of My Gear dragged in from the pane, which rides the item
// drag). createPointerDrag owns a drag's LIFECYCLE — listener attach/detach, explicit
// pointer capture, the text-selection lock, Escape/pointercancel aborts, and the
// outside-the-surface release-to-cancel — while each caller keeps only its own
// drop-target math and commit. createPressArm (utils/pressArm.ts) owns the step BEFORE
// that: deciding whether a press on a row is a drag at all. One copy of each, so the
// gesture plumbing can't drift between surfaces.

import { type Band, visibleBand } from "~/utils/viewportRoom";

interface PointerDragHooks<T> {
  /** Update the caller's drop target from the pointer. `el` is the current
   *  elementFromPoint hit; `dragId` the id passed to start(). */
  track: (ev: PointerEvent, el: HTMLElement | null, dragId: string) => void;
  /** The caller's current drop target — read at release, just before reset. */
  target: () => T | null;
  /** Apply the drop. Called only for a release inside the editing surface.
   *  `copy` is the latched copy modifier (see `copyKey`); a gesture with no copy
   *  meaning simply ignores it. */
  commit: (dragId: string, target: T, copy: boolean) => void;
  /** Per-gesture extra state on pickup (e.g. the item drag's start Y). */
  onStart?: (ev: PointerEvent) => void;
  /** Per-gesture extra cleanup on reset (e.g. the item drag's dy). */
  onReset?: () => void;
  /** Whether THIS gesture can copy at all, asked once at pickup. False suppresses the
   *  latch outright, so the cursor never promises a copy the commit would discard —
   *  the editor's insert-drags (bringing a row in from the vault pane) are already
   *  creating a row, so a modifier has nothing to be an alternative to. Default: true. */
  copyable?: (dragId: string) => boolean;
}

/**
 * Lock (or release) text selection on the page for the length of a drag, so a pointer
 * sweeping over rows doesn't paint a selection across them.
 *
 * BOTH spellings, because WebKit reads only the prefixed one: Safari, on a Mac and on
 * every iOS browser, ignores an unprefixed `user-select` set from script, so the lock
 * that held in Chrome and Firefox did nothing on the phones most drags here happen on.
 * Cleared the same way, both, so nothing lingers once the gesture ends. Exported for the
 * one drag that isn't built on this scaffold (the vault pane's divider).
 */
export function lockTextSelection(on: boolean): void {
  if (typeof document === "undefined") return;
  const s = document.body.style;
  s.userSelect = on ? "none" : "";
  s.setProperty("-webkit-user-select", on ? "none" : "");
}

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

export function createPointerDrag<T>(hooks: PointerDragHooks<T>) {
  const dragId = ref<string | null>(null);
  // The pointer id we explicitly captured (see start()), so we can release it on
  // reset. -1 = nothing captured.
  let capturedId = -1;
  // The pointer that started the drag. The window listeners below hear EVERY
  // pointer — on touch, a second finger tapping off a grip would otherwise fire
  // pointerup (committing the drag wherever the indicator sits) or pointercancel
  // (aborting it) while finger 1 is still holding the row. Separate from
  // capturedId, which resets to -1 when setPointerCapture is unsupported.
  let activePointer = -1;
  // true when the pointer is fully clear of the editing surface (over the sticky
  // top bar, the footer, or off-screen). A release while outside cancels instead of
  // committing — the touch-reachable abort, since there's no Escape key on mobile.
  let outside = false;
  // Option/Alt held: the copy-instead-of-move modifier, the one every direct-
  // manipulation tool means by it (Finder, Figma, Sketch). Alt ALONE — Ctrl is the
  // Windows convention for the same thing, but on macOS Ctrl+click is a right-click,
  // so honouring it would arm a copy from the gesture that opens a context menu.
  // Callers that don't copy anything never read this.
  //
  // Tracked here rather than by the caller because only this scaffold sees every
  // event a gesture produces. The modifier can go down and up WITHOUT the pointer
  // moving, so pointermove alone would hold a stale reading for as long as the hand
  // is still — hence the keydown.
  //
  // IT LATCHES, and that is the whole subtlety. Reading the modifier off the release
  // event instead — "you decide by what you're holding when you let go" — is a lovely
  // sentence and a broken gesture: letting go of Alt and the mouse button is one
  // two-handed motion, the key almost always lifts first, and the drop then silently
  // performs a MOVE. No error, no feedback, the row simply relocates, and the feature
  // reads as not existing. It failed that way for its first user, on a gesture that had
  // "worked" in every test that set the flag in code rather than with two hands.
  //
  // So: Alt down at any point ARMS it, and only MOVEMENT can disarm it. That one rule
  // separates the two cases a release cannot: letting go of the key as part of dropping
  // (no move follows — still a copy) from changing your mind (you carry on dragging,
  // and each move re-reads the live state). keyup deliberately does NOT clear it.
  //
  // TWO THINGS THAT ARM IT AND SHOULDN'T. A latch that only movement clears has to be
  // narrow about what sets it, and the first cut was not:
  //  • `ev.altKey` armed on EVERY key pressed while Alt was down. Alt+Tab mid-drag then
  //    armed a copy, the keyup went to the other window, and coming back to release
  //    without moving DUPLICATED a row on a drag nobody meant to copy. Reproduced.
  //    So the arm is `ev.key === "Alt"` — the Alt keydown carries the key's own name,
  //    which also excludes AltGr ("AltGraph") on Windows layouts.
  //  • Losing focus at all leaves the key's state unknowable, since no keyup is coming.
  //    `blur` therefore disarms — not cancelling the drag, which may legitimately
  //    continue, only the claim about a key we can no longer see.
  const copyKey = ref(false);
  // whether this gesture may copy — resolved once at pickup, see the hook above
  let copyable = true;

  // The drag cursor, on the element that actually owns it while the pointer is
  // captured. NOT in CSS: the lifted row is pointer-events:none (so drop detection can
  // see the rows underneath), and an element that is never hit-tested never sets a
  // cursor. The row's own `cursor: grabbing` had therefore been dead since it was
  // written — measured mid-drag, the rule computed `grabbing` while the pointer showed
  // `grab` from a grip underneath. One assignment here fixes both that and the copy
  // cursor, and needs no selector to out-specify every control the pointer passes over.
  function paintCursor() {
    if (typeof document === "undefined") return;
    document.documentElement.style.cursor = copyKey.value ? "copy" : "grabbing";
  }
  function setCopy(next: boolean) {
    if (copyKey.value === next) return;
    copyKey.value = next;
    paintCursor();
  }

  // ---- the edge scroll ----
  // Held near the top or bottom of the screen, a drag scrolls the page under it, so a
  // row can be carried further than one screenful (edgeScroll has the rule). A finger
  // holding still sends no moves, so the scroll runs on its own frames, and each one
  // re-reads the drop under the pointer, since the rows have moved and it hasn't.
  //
  // The pointer as last heard, which every frame re-reads. Callers measure their lift
  // in PAGE coordinates (clientY + scrollY) for the same reason: the row's place on the
  // screen moves with the page, the finger doesn't.
  let lastMove: PointerEvent | null = null;
  let hold: number | null = null; // the pickup, while edgeScroll defers to it
  let overPane = false; // over the My Gear pane: the drag's source, not the list
  let frame = 0;
  let frameAt = 0;
  // the fraction of a pixel owed: a slow creep is under a pixel a frame, and a whole
  // pixel per frame would set the floor at 60px a second
  let carry = 0;

  // One pass of the pointer over the page: what it's over, whether that is outside the
  // surface, and the caller's drop target. From a move, and from a scroll frame.
  function follow(ev: PointerEvent) {
    const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    overPane = !!el?.closest("[data-vault-pane]");
    // Cancel only on a VERTICAL escape — dragging up over the sticky top bar or down
    // past the footer. A sideways drag into the horizontal page margin is still a
    // valid drop: nesting a row means dragging it rightward off the row's right edge
    // (where the grip sits) into the gutter, so the margin must NOT read as "outside".
    const surface = document.querySelector(".editor__body");
    if (surface) {
      const b = surface.getBoundingClientRect();
      outside = ev.clientY < b.top || ev.clientY > b.bottom;
    }
    hooks.track(ev, el, dragId.value!);
  }

  function onMove(ev: PointerEvent) {
    if (!dragId.value || ev.pointerId !== activePointer) return;
    // movement is the ONLY thing that disarms the latch (see copyKey) — it re-reads
    // the live state, so carrying on after letting go of Alt cancels the copy
    setCopy(copyable && ev.altKey);
    lastMove = ev;
    follow(ev);
    // the hold moves on with the pointer only, never with the page: a frame can't
    // carry the pointer out of the strip it was picked up in
    const edge = edgeScroll(ev.clientY, dragBand(ev.clientX), hold);
    hold = edge.hold;
    if (edge.speed && !overPane && !frame) {
      frameAt = 0;
      frame = requestAnimationFrame(scrollFrame);
    }
  }

  // One frame of the edge scroll. Stops itself when the pointer has left the strip, the
  // list's end is on screen, or the page can go no further; the next move starts it again.
  function scrollFrame(now: number) {
    frame = 0;
    const ev = lastMove;
    if (!dragId.value || !ev || overPane) return;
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
      follow(ev);
    }
    frame = requestAnimationFrame(scrollFrame);
  }

  function stopScroll() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastMove = null;
    hold = null;
    overPane = false;
    carry = 0;
  }

  function detach() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("blur", onBlur);
  }

  // Focus left the page, so whatever the hand is holding is now unknowable and no
  // keyup is coming for it. Disarm the copy claim; leave the DRAG alone, since coming
  // back to finish it is reasonable and the next move re-reads the modifier anyway.
  function onBlur() {
    setCopy(false);
  }

  // Escape aborts the drag without committing — the clean cancel now that a release
  // always commits to the last target.
  //
  // Also the modifier's ARM: pressing Alt is a key event and nothing else, so with a
  // still hand this is the only place it can be heard. Arm only — releasing Alt is
  // pointedly not a disarm (see copyKey), so keyup is not listened for at all.
  function onKey(ev: KeyboardEvent) {
    if (ev.key === "Escape") return reset();
    if (ev.key === "Alt" && copyable) setCopy(true);
  }

  // Clear all drag state + listeners without committing. Safe to call any time
  // (re-entrant drag start, interrupted gesture, list dispose).
  function reset() {
    detach();
    stopScroll();
    lockTextSelection(false);
    if (typeof document !== "undefined") {
      if (capturedId !== -1) {
        try {
          document.documentElement.releasePointerCapture(capturedId);
        } catch {
          /* pointer already gone */
        }
      }
    }
    capturedId = -1;
    dragId.value = null;
    copyKey.value = false;
    copyable = true;
    if (typeof document !== "undefined") document.documentElement.style.cursor = "";
    hooks.onReset?.();
  }

  function onUp(ev: PointerEvent) {
    if (ev.pointerId !== activePointer) return;
    const id = dragId.value;
    const target = hooks.target();
    const cancelled = outside;
    // The LATCH, not this event's altKey — the release is the one reading that cannot
    // be trusted, because the key lifts before the button (see copyKey). Read before
    // reset(), which clears it.
    const copy = copyKey.value;
    reset();
    if (!cancelled && id && target) hooks.commit(id, target, copy);
  }

  // touch/OS can end a gesture with pointercancel (edge-swipe, scroll steal)
  // instead of pointerup — drop the drag, commit nothing. Only for the drag's
  // own pointer: a system gesture that kills the drag cancels the active
  // pointer itself, so it passes the guard; a second finger's cancel doesn't.
  function onCancel(ev: PointerEvent) {
    if (ev.pointerId !== activePointer) return;
    reset();
  }

  function start(id: string, ev: PointerEvent) {
    if (dragId.value) reset(); // never stack a second gesture's listeners
    ev.preventDefault();
    // Capture the pointer to the document root — a node that never becomes
    // pointer-events:none. On touch, pointerdown grants implicit capture to the
    // grip, but the lifted row immediately goes pointer-events:none (so drop
    // detection can see the rows underneath), which drops that implicit capture
    // and fires pointercancel — killing the drag before it starts. Explicit
    // capture on a stable node keeps the gesture alive; pointermove/up still
    // bubble to the window listeners below.
    activePointer = ev.pointerId;
    capturedId = ev.pointerId;
    try {
      document.documentElement.setPointerCapture(ev.pointerId);
    } catch {
      capturedId = -1; // non-pointer / unsupported — fall back to plain listeners
    }
    dragId.value = id;
    outside = false;
    hold = ev.clientY;
    copyable = hooks.copyable?.(id) ?? true;
    copyKey.value = copyable && ev.altKey;
    paintCursor();
    hooks.onStart?.(ev);
    lockTextSelection(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
  }

  return { dragId, copyKey, start, reset };
}
