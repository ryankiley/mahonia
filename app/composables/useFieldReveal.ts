import { motionIsInstant } from "~/plugins/inputModality.client";
import { liftForSuggestions, visibleBand } from "~/utils/viewportRoom";

/** Breathing room between a rescued field and the edge it was hiding behind — enough
 *  that the field reads as "on screen" rather than "just barely on screen". */
const FOCUS_MARGIN = 12;

const isField = (el: EventTarget | null): el is HTMLElement =>
  el instanceof HTMLElement && el.matches("input, textarea");

/**
 * Brings a focused field into view when the browser didn't.
 *
 * It runs on EVERY pointer type, and it has to: ItemInput focuses a new row with
 * preventScroll, so off iOS (which scrolls to it anyway) this is the only thing left that
 * can reveal it. Holding Enter to add a run of rows keeps each new field on screen on a
 * laptop because of it. On touch the browser's own "scroll the focused field into view" is
 * also flaky: it sometimes no-ops, leaving the field under the keyboard.
 *
 * ONE MOVE A TAP. Where the browser did scroll, the field is where it put it, and this
 * stays out of it. It used to judge the browser's work by measuring the field, and iOS
 * answers with nonsense until its own scroll lands (the page and the visual viewport both
 * report the far end of it, so a field on its way up measured 111px off the top): a tap
 * scrolled the list up, and then this scrolled it back down.
 *
 * The DELAY is what stays keyboard-specific: the keyboard has to finish rising before
 * `visualViewport.height` is the real remaining space. There is no keyboard on a fine
 * pointer and nothing to wait for, so it acts on the next tick instead — a 300ms lag on a
 * desktop Enter would read as the page drifting on its own.
 */
export function useFieldReveal() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** the field waiting on a keyboard that hasn't come up yet */
  let rising: (() => void) | undefined;
  /** where the page sits, by scroll and by the keyboard's pan of the visual viewport */
  const pageAt = () => window.scrollY + (window.visualViewport?.offsetTop ?? 0);

  function onFocusIn(ev: FocusEvent) {
    const el = ev.target;
    clearTimeout(timer);
    rising = undefined;
    // the sticky header's fields are always visible
    if (!isField(el) || el.closest(".topbar")) return;
    // Nor the My Gear pane's fields (its search): the pane is FIXED, so scrolling the page
    // can't move them — it only dragged the list behind the sheet for nothing — and on a
    // phone the sheet rides above the keyboard by itself (VaultPane's viewport watch).
    if (el.closest("[data-vault-pane]")) return;
    const coarse = coarsePointer();
    const from = pageAt();
    const act = () => {
      rising = undefined;
      if (document.activeElement !== el) return; // left already, by Done or another tap
      if (coarse && Math.abs(pageAt() - from) > 1) return;
      reveal(el, coarse);
    };
    // A field that has to bring the keyboard up waits for it (onKeyboard): how long it
    // takes varies too much to guess, 147ms to 583ms on one phone. The second is for a
    // keyboard that never comes, a hardware one.
    const opens = coarse && !isField(ev.relatedTarget);
    if (opens) rising = act;
    timer = setTimeout(act, opens ? 1000 : coarse ? 300 : 0);
  }
  // iOS scrolls to the field even when it was focused with preventScroll (a new row), and
  // was measured starting up to 270ms after it reports the keyboard. Acting inside that
  // gap added this scroll to its own, and "Add an item" sent the new row off the top.
  function onKeyboard() {
    if (!rising) return;
    clearTimeout(timer);
    timer = setTimeout(rising, 400);
  }

  useWindowEvent("focusin", onFocusIn);
  if (import.meta.client) window.visualViewport?.addEventListener("resize", onKeyboard);
  onScopeDispose(() => {
    clearTimeout(timer);
    if (import.meta.client) window.visualViewport?.removeEventListener("resize", onKeyboard);
  });
}

function reveal(el: HTMLElement, coarse: boolean) {
  // Everything here is measured in the VISUAL viewport — the area left above the
  // keyboard — because that is the space the field has to end up inside. The two
  // viewports differ by exactly the amount that matters: iOS keeps the LAYOUT
  // viewport full height when the keyboard is up, and offsets the visual one.
  // getBoundingClientRect() answers in layout coordinates, so it needs offsetTop
  // taken off it to say where the field sits on the part of the screen you can see.
  const vv = window.visualViewport;
  const margin = FOCUS_MARGIN * typeScale(); // grows with the type past 1920px
  const vvH = vv?.height ?? window.innerHeight;
  const vvTop = vv?.offsetTop ?? 0;
  const r = el.getBoundingClientRect();
  const top = r.top - vvTop;
  const bottom = r.bottom - vvTop;
  const behavior = motionIsInstant() ? "auto" : "smooth";

  // A field that OPENS SUGGESTIONS (aria-autocomplete="list": the add-item and rename
  // boxes) goes further, on touch. Its menu hangs below it, and with the keyboard up a
  // field in the lower half of the screen has no room under it: the minimum move below
  // parked it 12px above the keyboard and the suggestions, the whole point of typing
  // there, opened behind the keyboard. So a field in the lower half goes to the top
  // instead, FOCUS_MARGIN under the sticky topbar, and the menu gets the screen; in the
  // upper half it already has the room and stays where you tapped it. The menu sizes
  // itself to whatever this leaves, and flips above only when the page had no more
  // scroll to give (useSuggestPlacement; the arithmetic is app/utils/viewportRoom).
  // A fine pointer has no keyboard eating the screen, so it keeps the minimum move.
  if (coarse && el.getAttribute("aria-autocomplete") === "list") {
    const lift = liftForSuggestions(r, { top: vvTop, bottom: vvTop + vvH }, visibleBand().top, margin);
    if (lift) return void window.scrollBy({ top: lift, behavior });
  }

  // Move the LEAST that makes the field visible, not scrollIntoView({block:"center"}).
  // Centring was measured moving the page 448px to fix an overlap of about 110 — and
  // it centred in the LAYOUT viewport, so with a keyboard up it aimed at the middle of a
  // screen half of which was keyboard. A minimum move also keeps the row you tapped near
  // where you tapped it, which is the thing a big jump costs you: after centring, the row
  // you were working on is somewhere you have to find again.
  const delta = bottom > vvH - margin ? bottom - (vvH - margin) : top < margin ? top - margin : 0;
  if (delta) window.scrollBy({ top: delta, behavior });
}
