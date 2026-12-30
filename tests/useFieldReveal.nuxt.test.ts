// One tap, one move. On a phone the browser scrolls a tapped field above the keyboard, and
// the editor's own reveal used to scroll it again from numbers iOS reports mid-scroll. What
// is pinned is who moves the page: the browser if it did, this if it didn't.
//
// happy-dom lays nothing out and has no keyboard, so the field's box, the page's scroll and
// the visual viewport are set by hand, to what an iPhone 17 was measured reporting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, type EffectScope } from "vue";
import { useFieldReveal } from "~/composables/useFieldReveal";

const vv = Object.assign(new EventTarget(), { offsetTop: 0, height: 714 });
let scope: EffectScope;
let scrollBy: ReturnType<typeof vi.fn>;
let touch = true;

/** a field whose box starts `top` px down the layout viewport */
function field(top: () => number, suggests = false) {
  const el = document.createElement("input");
  if (suggests) el.setAttribute("aria-autocomplete", "list");
  el.getBoundingClientRect = () => ({ top: top(), bottom: top() + 28 }) as DOMRect;
  document.body.append(el);
  return el;
}
function focus(el: HTMLElement, from: HTMLElement | null = null) {
  el.focus();
  vi.clearAllTimers(); // happy-dom may or may not send its own focusin; this one is the case
  el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, relatedTarget: from }));
}
function keyboardUp() {
  vv.height = 411;
  vv.dispatchEvent(new Event("resize"));
}

beforeEach(() => {
  vi.useFakeTimers();
  touch = true;
  Object.assign(vv, { offsetTop: 0, height: 714 });
  vi.stubGlobal("visualViewport", vv);
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("scrollBy", (scrollBy = vi.fn()));
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: touch && /coarse/.test(q), addEventListener() {}, removeEventListener() {} }));
  scope = effectScope();
  scope.run(useFieldReveal);
});
afterEach(() => {
  scope.stop();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useFieldReveal", () => {
  it("leaves a tapped field where the browser is scrolling it", () => {
    let top = 643;
    const el = field(() => top, true);
    focus(el);
    vi.advanceTimersByTime(583); // a slow first keyboard
    // iOS mid-scroll: both numbers at their far end, so the field reads as off the top
    vi.stubGlobal("scrollY", 451);
    vv.offsetTop = 303;
    top = 192;
    keyboardUp();
    vi.advanceTimersByTime(2000);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("waits out a scroll that starts after the keyboard is reported", () => {
    const el = field(() => 505, true);
    focus(el);
    vi.advanceTimersByTime(191);
    keyboardUp();
    vi.advanceTimersByTime(270);
    vi.stubGlobal("scrollY", 313);
    vi.advanceTimersByTime(2000);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("moves a tapped field the browser left under the keyboard, once", () => {
    const el = field(() => 500);
    focus(el);
    vi.advanceTimersByTime(200);
    keyboardUp();
    vi.advanceTimersByTime(2000);
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.calls[0]![0].top).toBe(528 - (411 - 12));
  });

  it("lifts a new row's field to make room for its suggestions, if the browser didn't", () => {
    focus(field(() => 300, true));
    keyboardUp();
    vi.advanceTimersByTime(400);
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.calls[0]![0].top).toBe(300 - 12);
  });

  it("lets a field go that was left before the keyboard settled", () => {
    const el = field(() => 500, true);
    focus(el);
    keyboardUp();
    el.blur();
    vi.advanceTimersByTime(2000);
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("doesn't wait for a keyboard that is already up", () => {
    vv.height = 411;
    focus(field(() => 500), field(() => 100));
    vi.advanceTimersByTime(300);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });

  it("keeps a new row on screen with a mouse, at once", () => {
    touch = false;
    focus(field(() => 700));
    vi.advanceTimersByTime(1);
    expect(scrollBy).toHaveBeenCalledTimes(1);
  });
});
