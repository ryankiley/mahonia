// The shared drag scaffold. Its callers are the editor's item rows and folders, and a
// piece of My Gear dragged in from the pane (which rides the item drag), so a change
// here moves every drag gesture in the editor at once. It needs a DOM (window
// listeners, elementFromPoint, pointer capture) but no Nuxt app; it's on the nuxt
// environment because that's where this repo keeps its DOM tests.
//
// One of the cases below is a regression that actually shipped and had to be found
// by hand: reset() runs BEFORE commit() on release, so a hook that clears the
// caller's pending target in onReset destroyed the payload commit was about to use.
// target() is therefore read first, deliberately.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edgeScroll } from "~/utils/dragEdgeScroll";
import { createPointerDrag, lockTextSelection } from "~/utils/pointerDrag";
import { createPressArm } from "~/utils/pressArm";

// happy-dom has no layout, so elementFromPoint returns null and getBoundingClientRect
// is all zeroes. Both are stubbed per-test: the scaffold's decisions are ABOUT those
// two readings, so faking them is faking the input, not the logic.
let hitEl: HTMLElement | null = null;
beforeEach(() => {
  hitEl = null;
  document.body.innerHTML = "";
  document.elementFromPoint = (() => hitEl) as typeof document.elementFromPoint;
  // jsdom/happy-dom don't implement pointer capture; the scaffold already treats a
  // throw as "unsupported", and these assert the surrounding behaviour either way
  document.documentElement.setPointerCapture = vi.fn();
  document.documentElement.releasePointerCapture = vi.fn();
});
afterEach(() => {
  document.body.innerHTML = "";
});

/** A surface element whose vertical band is [top, bottom]. */
function surface(selectorClass: string, top: number, bottom: number): HTMLElement {
  const el = document.createElement("div");
  el.className = selectorClass;
  el.getBoundingClientRect = (() => ({ top, bottom, left: 0, right: 500, width: 500, height: bottom - top })) as never;
  document.body.appendChild(el);
  return el;
}

const down = (pointerId = 1) => new PointerEvent("pointerdown", { pointerId, clientX: 10, clientY: 50 });
const move = (clientY: number, pointerId = 1) =>
  new PointerEvent("pointermove", { pointerId, clientX: 10, clientY, bubbles: true });
const up = (pointerId = 1, altKey = false) => new PointerEvent("pointerup", { pointerId, bubbles: true, altKey });
const key = (type: "keydown" | "keyup", k: string, altKey: boolean) =>
  new KeyboardEvent(type, { key: k, altKey });

/** A drag wired to a fixed target, with the calls it made recorded. */
function harness(opts: { target?: () => unknown } = {}) {
  // `copies` is kept beside `commit` rather than as a third element in it, so the
  // cases that predate the copy modifier still assert the pair they were written for
  const calls = {
    commit: [] as [string, unknown][],
    copies: [] as boolean[],
    reset: 0,
    start: 0,
    tracked: [] as (HTMLElement | null)[],
  };
  const drag = createPointerDrag<unknown>({
    track: (_ev, el) => void calls.tracked.push(el),
    target: opts.target ?? (() => "drop-target"),
    commit: (id, t, copy) => {
      calls.commit.push([id, t]);
      calls.copies.push(copy);
    },
    onStart: () => void calls.start++,
    onReset: () => void calls.reset++,
  });
  return { drag, calls };
}

describe("createPointerDrag", () => {
  it("commits to the last target on a release inside the surface", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(up());

    expect(calls.commit).toEqual([["row-1", "drop-target"]]);
    expect(drag.dragId.value).toBeNull();
  });

  it("cancels a release that escaped above or below the surface", () => {
    surface("editor__body", 100, 300);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(40)); // up over the sticky topbar
    window.dispatchEvent(up());
    expect(calls.commit).toEqual([]);

    drag.start("row-2", down());
    window.dispatchEvent(move(900)); // down past the footer
    window.dispatchEvent(up());
    expect(calls.commit).toEqual([]);
  });

  // Dragging a row rightward off its own edge is how nesting works, so the
  // horizontal margin must stay a valid drop — only a VERTICAL escape cancels.
  it("treats the side margins as inside", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 4000, clientY: 200 }));
    window.dispatchEvent(up());

    expect(calls.commit).toEqual([["row-1", "drop-target"]]);
  });

  // reset() runs before commit() so the caller's onReset can clear its own state.
  // That means target() has to be read FIRST — a hook that stores its payload in
  // the state onReset clears would otherwise commit nothing.
  it("reads the target before reset clears the caller's state", () => {
    surface("editor__body", 0, 400);
    // a caller whose onReset wipes its own pending target, as /vault's did
    let pendingTarget: string | null = "the-payload";
    const order: string[] = [];
    const drag = createPointerDrag<string>({
      track: () => {},
      target: () => {
        order.push("target");
        return pendingTarget;
      },
      commit: (id, t) => order.push(`commit:${id}:${t}`),
      onReset: () => {
        order.push("reset");
        pendingTarget = null;
      },
    });

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(up());

    expect(order).toEqual(["target", "reset", "commit:row-1:the-payload"]);
  });

  it("commits nothing when there is no target", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness({ target: () => null });

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(up());

    expect(calls.commit).toEqual([]);
    expect(calls.reset).toBe(1);
  });

  it("aborts on Escape without committing", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

    expect(calls.commit).toEqual([]);
    expect(drag.dragId.value).toBeNull();
    // ...and the listeners really are gone — a later release must not commit
    window.dispatchEvent(up());
    expect(calls.commit).toEqual([]);
  });

  it("aborts on pointercancel — the touch gesture the OS steals", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }));

    expect(calls.commit).toEqual([]);
    expect(drag.dragId.value).toBeNull();
  });

  // On touch the window listeners hear EVERY pointer. A second finger tapping
  // elsewhere would otherwise commit the drag wherever the indicator happens to
  // sit, or cancel it, while finger one is still holding the row.
  it("ignores a second finger's up, move and cancel", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down(1));
    window.dispatchEvent(move(200, 1));
    const trackedBefore = calls.tracked.length;

    window.dispatchEvent(move(999, 2)); // other finger, way outside
    expect(calls.tracked.length).toBe(trackedBefore); // not tracked
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 2 }));
    expect(drag.dragId.value).toBe("row-1"); // still dragging
    window.dispatchEvent(up(2));
    expect(calls.commit).toEqual([]); // and it didn't commit

    window.dispatchEvent(up(1)); // the real finger releases
    expect(calls.commit).toEqual([["row-1", "drop-target"]]);
  });

  it("does not stack listeners when a second drag starts mid-gesture", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    drag.start("row-2", down()); // re-entrant pickup
    window.dispatchEvent(move(200));
    window.dispatchEvent(up());

    // exactly one commit, for the SECOND row — not one per attached listener set
    expect(calls.commit).toEqual([["row-2", "drop-target"]]);
  });

  it("locks text selection while dragging and releases it after", () => {
    surface("editor__body", 0, 400);
    const { drag } = harness();

    drag.start("row-1", down());
    expect(document.body.style.userSelect).toBe("none");
    window.dispatchEvent(up());
    expect(document.body.style.userSelect).toBe("");
  });

  // WebKit (Safari, and every browser on iOS) reads only the prefixed property, so the
  // unprefixed lock alone held everywhere except the phones most of these drags are on.
  // happy-dom drops a vendor-prefixed property on the floor, so the write itself is
  // what's checked.
  it("locks selection in WebKit's spelling too, and clears both", () => {
    const set = vi.spyOn(document.body.style, "setProperty");
    try {
      lockTextSelection(true);
      expect(document.body.style.userSelect).toBe("none");
      expect(set).toHaveBeenLastCalledWith("-webkit-user-select", "none");
      lockTextSelection(false);
      expect(document.body.style.userSelect).toBe("");
      expect(set).toHaveBeenLastCalledWith("-webkit-user-select", "");
    } finally {
      set.mockRestore();
    }
  });
});

// Holding a dragged row near the top or bottom of the screen scrolls the page under it,
// so a row can be carried further than one screenful. The rule, as a pure function of
// where the pointer is, the band of screen the list shows in, and the pickup point.
describe("edgeScroll", () => {
  // a phone: the topbar ends at 56, the screen at 856, so each edge zone is 120px deep
  const band = { top: 56, bottom: 856 };

  it("leaves the page alone away from the edges", () => {
    expect(edgeScroll(456, band, null).speed).toBe(0);
    expect(edgeScroll(176, band, null).speed).toBe(0);
    expect(edgeScroll(736, band, null).speed).toBe(0);
  });

  it("scrolls down near the bottom, faster the closer to the edge", () => {
    const shallow = edgeScroll(760, band, null).speed;
    const deep = edgeScroll(830, band, null).speed;
    expect(shallow).toBeGreaterThan(0);
    expect(deep).toBeGreaterThan(shallow);
    // at the edge, and past it (a mouse can leave the window), it's flat out
    expect(edgeScroll(856, band, null).speed).toBe(edgeScroll(2000, band, null).speed);
  });

  it("scrolls up near the top, the same way", () => {
    const shallow = edgeScroll(150, band, null).speed;
    const deep = edgeScroll(70, band, null).speed;
    expect(shallow).toBeLessThan(0);
    expect(deep).toBeLessThan(shallow);
    // over the topbar is past the edge
    expect(edgeScroll(20, band, null).speed).toBe(-edgeScroll(2000, band, null).speed);
  });

  // A row lifted in the bottom strip of the screen, to be carried UP, must not set the
  // page scrolling down the moment it's picked up.
  it("doesn't scroll at a pickup inside an edge zone, only past it toward the edge", () => {
    const pick = 800;
    expect(edgeScroll(800, band, pick).speed).toBe(0);
    expect(edgeScroll(780, band, pick).speed).toBe(0); // heading away from the edge
    expect(edgeScroll(820, band, pick).speed).toBeGreaterThan(0); // toward it
    // the hold lasts until the pointer leaves the zone, then the zone is whole again
    expect(edgeScroll(780, band, pick).hold).toBe(pick);
    const away = edgeScroll(456, band, pick);
    expect(away.hold).toBeNull();
    expect(edgeScroll(780, band, away.hold).speed).toBeGreaterThan(0);
  });

  // The My Gear sheet floats over the bottom of a phone's list, and a drag out of it
  // starts there: below the band, so not a pickup the band's edge should defer to.
  it("ignores a pickup outside the band", () => {
    expect(edgeScroll(780, band, 900).speed).toBeGreaterThan(0);
  });

  it("splits a band too short for two zones between its edges", () => {
    const short = { top: 56, bottom: 136 };
    expect(edgeScroll(96, short, null).speed).toBe(0);
    expect(edgeScroll(60, short, null).speed).toBeLessThan(0);
    expect(edgeScroll(130, short, null).speed).toBeGreaterThan(0);
  });
});

describe("createPointerDrag's edge scroll", () => {
  let scrollY = 0;
  let frames: FrameRequestCallback[] = [];
  let now = 0;
  const scrollBy = vi.fn((_x: number, y: number) => void (scrollY += y));
  /** Run the frame the scaffold asked for, 16ms after the last. */
  const tick = () => {
    const due = frames;
    frames = [];
    now += 16;
    for (const f of due) f(now);
  };

  beforeEach(() => {
    scrollY = 0;
    frames = [];
    now = 0;
    scrollBy.mockClear();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => void (frames = []));
    vi.spyOn(window, "scrollBy").mockImplementation(scrollBy as never);
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(800);
  });
  afterEach(() => vi.restoreAllMocks());

  /** The list, [top, bottom] on the page: on screen, it moves up as the page scrolls. */
  function list(top: number, bottom: number) {
    const el = surface("editor__body", top, bottom);
    el.getBoundingClientRect = (() => ({ top: top - scrollY, bottom: bottom - scrollY })) as never;
  }

  it("scrolls the page while the pointer is held at the bottom, and re-reads the drop under it", async () => {
    list(0, 5000);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    await vi.dynamicImportSettled(); // the edge scroll is its own chunk, fetched by the drag
    window.dispatchEvent(move(790));
    const tracked = calls.tracked.length;
    tick();
    tick();
    tick();

    expect(scrollY).toBeGreaterThan(0);
    // the pointer didn't move, the page did: the drop target is re-read under it
    expect(calls.tracked.length).toBeGreaterThan(tracked);

    window.dispatchEvent(up());
    const at = scrollY;
    tick();
    expect(scrollY).toBe(at);
    expect(frames).toEqual([]);
  });

  it("stops once the list's end is on screen", async () => {
    // the list ends 20px below the screen: that much to scroll, and no more
    list(0, 820);
    const { drag } = harness();

    drag.start("row-1", down());
    await vi.dynamicImportSettled(); // the edge scroll is its own chunk, fetched by the drag
    window.dispatchEvent(move(795));
    for (let i = 0; i < 30; i++) tick();

    expect(scrollY).toBe(20);
    expect(frames).toEqual([]);
    drag.reset();
  });

  it("doesn't scroll back past the list's start", async () => {
    list(0, 5000);
    const { drag } = harness();

    drag.start("row-1", down());
    await vi.dynamicImportSettled(); // the edge scroll is its own chunk, fetched by the drag
    window.dispatchEvent(move(5));
    tick();

    expect(scrollBy).not.toHaveBeenCalled();
    drag.reset();
  });
});

// The press that BECOMES a drag — the arming scaffold the My Gear pane's rows sit on. The semantics that must not move: distance is checked
// BEFORE time (a sub-threshold wobble mid-hold doesn't stand a touch press down),
// a pre-hold move stands down rather than deferring, and the press record is
// consumed before onDrag runs.
describe("createPressArm", () => {
  const pdown = (init: PointerEventInit = {}) =>
    new PointerEvent("pointerdown", { pointerId: 1, clientX: 10, clientY: 50, ...init });
  const pmove = (init: PointerEventInit = {}) =>
    new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 50, bubbles: true, ...init });
  /** The hold rule compares event timestamps, which happy-dom stamps at
   *  construction — so the touch tests pin them to known values instead. */
  const at = <E extends Event>(ev: E, t: number): E => {
    Object.defineProperty(ev, "timeStamp", { value: t });
    return ev;
  };
  // the pane's own configuration
  function armHarness() {
    const drags: [unknown, PointerEvent][] = [];
    const arms: unknown[] = [];
    const disarms: unknown[] = [];
    const arm = createPressArm<unknown>({
      threshold: 5,
      touchHoldMs: 250,
      onDrag: (payload, ev) => void drags.push([payload, ev]),
      onArm: (payload) => void arms.push(payload),
      onDisarm: (payload) => void disarms.push(payload),
    });
    return { arm, drags, arms, disarms };
  }

  it("hands off to onDrag once the press travels past the threshold", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown());
    window.dispatchEvent(pmove({ clientX: 40 }));
    expect(drags).toEqual([["row-1", expect.any(PointerEvent)]]);
    expect(drags[0]![1].type).toBe("pointermove"); // the arming move, not the down
    // the press was consumed — more travel is the drag's business, not a second one
    window.dispatchEvent(pmove({ clientX: 90 }));
    expect(drags).toHaveLength(1);
  });

  it("a press that never travels is not a drag", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown());
    window.dispatchEvent(pmove({ clientX: 12 })); // 2px — under the threshold
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
    // the release ended the press — a later sweep must not resurrect it
    window.dispatchEvent(pmove({ clientX: 200 }));
    expect(drags).toEqual([]);
  });

  it("ignores another pointer's moves", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown({ pointerId: 1 }));
    window.dispatchEvent(pmove({ pointerId: 2, clientX: 200 }));
    expect(drags).toEqual([]);
    window.dispatchEvent(pmove({ pointerId: 1, clientX: 40 }));
    expect(drags).toHaveLength(1);
  });

  it("a non-primary button never arms", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown({ button: 2 }));
    window.dispatchEvent(pmove({ clientX: 200 }));
    expect(drags).toEqual([]);
  });

  it("pointercancel stands the press down — the touch scroll the browser steals", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown());
    window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true }));
    window.dispatchEvent(pmove({ clientX: 200 }));
    expect(drags).toEqual([]);
  });

  // The pane's touch rule: a finger that moves before the hold elapses is
  // scrolling, and the press stands down rather than hijacking the swipe.
  it("touch: movement past the threshold before the hold elapses stands down", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
    window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 40 }), 1100)); // 100ms in
    expect(drags).toEqual([]);
    // and it STOOD DOWN — movement after the hold can't revive the press
    window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 90 }), 1400));
    expect(drags).toEqual([]);
  });

  it("touch: a held finger drags; a sub-threshold wobble mid-hold doesn't stand it down", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
    // 2px of wobble during the hold: under the threshold, so the press survives —
    // distance is checked before time, as it always was
    window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 12 }), 1100));
    window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 40 }), 1300)); // past the hold
    expect(drags).toEqual([["row-1", expect.any(PointerEvent)]]);
  });

  it("a second press replaces the first instead of stacking", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown());
    arm.start("row-2", pdown());
    window.dispatchEvent(pmove({ clientX: 40 }));
    expect(drags).toEqual([["row-2", expect.any(PointerEvent)]]);
  });

  it("end() — the unmount path — detaches everything", () => {
    const { arm, drags } = armHarness();
    arm.start("row-1", pdown());
    arm.end();
    window.dispatchEvent(pmove({ clientX: 200 }));
    expect(drags).toEqual([]);
  });

  // The vault sheet's touch guard asks this before it hands a move to the browser: once
  // a held row has armed, a finger moving over the list is carrying it, not scrolling
  // it, and a scroll would steal the pointer (pointercancel) and kill the drag.
  describe("armed()", () => {
    it("is false before the hold elapses and true from the moment it does", () => {
      const { arm } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
      expect(arm.armed(1100)).toBe(false);
      expect(arm.armed(1250)).toBe(true);
    });

    it("is false once the press has ended", () => {
      const { arm } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
      window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
      expect(arm.armed(5000)).toBe(false);
    });

    it("is false once the press stood down for a scroll", () => {
      const { arm } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
      window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 40 }), 1100));
      expect(arm.armed(1300)).toBe(false);
    });

    // a press that BECAME a drag is the drag's business now (the caller watches that)
    it("is false once the drag has taken the press over", () => {
      const { arm, drags } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
      window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 40 }), 1300));
      expect(drags).toHaveLength(1);
      expect(arm.armed(1400)).toBe(false);
    });

    it("a mouse press is armed at once — distance alone decides it", () => {
      const { arm } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "mouse" }), 1000));
      expect(arm.armed(1000)).toBe(true);
    });
  });

  // The feedback that a hold took: onArm fires AT the hold, with the finger still, not
  // on the next move — a press-and-hold you can't feel take is one you can't trust.
  describe("onArm / onDisarm", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("announces the hold the moment it elapses", () => {
      const { arm, arms } = armHarness();
      arm.start("row-1", pdown({ pointerType: "touch" }));
      vi.advanceTimersByTime(249);
      expect(arms).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(arms).toEqual(["row-1"]);
    });

    it("takes the feedback down when an armed press lifts without dragging", () => {
      const { arm, disarms } = armHarness();
      arm.start("row-1", pdown({ pointerType: "touch" }));
      vi.advanceTimersByTime(250);
      window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
      expect(disarms).toEqual(["row-1"]);
    });

    it("never announces a press that let go first, or a mouse press", () => {
      const { arm, arms, disarms } = armHarness();
      arm.start("row-1", pdown({ pointerType: "touch" }));
      vi.advanceTimersByTime(100);
      window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
      arm.start("row-2", pdown({ pointerType: "mouse" }));
      vi.advanceTimersByTime(1000);
      expect(arms).toEqual([]);
      expect(disarms).toEqual([]); // nothing went up, so nothing comes down
    });

    // the drag that follows owns what the row looks like from here
    it("does not disarm a press that became a drag", () => {
      const { arm, drags, disarms } = armHarness();
      arm.start("row-1", at(pdown({ pointerType: "touch" }), 1000));
      vi.advanceTimersByTime(250);
      window.dispatchEvent(at(pmove({ pointerType: "touch", clientX: 40 }), 1300));
      expect(drags).toHaveLength(1);
      expect(disarms).toEqual([]);
    });

    it("end() — the unmount path — disarms an armed press", () => {
      const { arm, disarms } = armHarness();
      arm.start("row-1", pdown({ pointerType: "touch" }));
      vi.advanceTimersByTime(250);
      arm.end();
      expect(disarms).toEqual(["row-1"]);
    });
  });
});

// The copy modifier — Alt held means "copy instead of move" (the editor's item rows
// duplicate a row on an Alt-drag). The scaffold owns it because it is the only thing
// that sees every event in a gesture: the modifier can go down and up with the pointer
// perfectly still, so a reading taken only on pointermove goes stale in the hand.
describe("the copy modifier", () => {
  it("copies when Alt is armed mid-drag, even picked up bare", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 200, altKey: true }));
    window.dispatchEvent(up(1, true));
    expect(calls.copies).toEqual([true]);
  });

  // THE ONE THAT SHIPPED BROKEN. Letting go of Alt and the mouse button is a single
  // two-handed motion and the key almost always lifts first, so a decision read off
  // the release event turned the copy into a silent MOVE — no error, nothing to see,
  // the row just relocated and the gesture read as not existing.
  it("still copies when Alt lifts a moment before the button", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 200, altKey: true }));
    // the key goes up first, the pointer never moves again, THEN the button
    window.dispatchEvent(key("keyup", "Alt", false));
    window.dispatchEvent(up(1, false));
    expect(calls.copies).toEqual([true]);
  });

  // …and the other half of the latch: movement is what disarms it, which is the only
  // signal that separates "letting go to drop" from "changed my mind".
  it("drops the copy when Alt is released and the drag carries on", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 200, altKey: true }));
    window.dispatchEvent(key("keyup", "Alt", false));
    window.dispatchEvent(move(240)); // carried on dragging without it
    window.dispatchEvent(up(1, false));
    expect(calls.copies).toEqual([false]);
  });

  it("does not copy a drag that never touched the modifier", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(up());
    expect(calls.copies).toEqual([false]);
  });

  it("arms from a keypress alone, with the pointer sitting still", () => {
    surface("editor__body", 0, 400);
    const { drag } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    expect(drag.copyKey.value).toBe(false);

    // no pointermove between these — pressing Alt is a key event and nothing else
    window.dispatchEvent(key("keydown", "Alt", true));
    expect(drag.copyKey.value).toBe(true);
    // and a keyup does NOT disarm it: that is the release-order trap. The cursor
    // keeps saying "copy" because a drop here would still be one.
    window.dispatchEvent(key("keyup", "Alt", false));
    expect(drag.copyKey.value).toBe(true);
    // only movement re-reads the live state
    window.dispatchEvent(move(240));
    expect(drag.copyKey.value).toBe(false);
  });

  // THE OTHER WAY THE LATCH SHIPPED WRONG. Arming on `ev.altKey` armed on every key
  // pressed while Alt was down — so Alt+Tab mid-drag latched a copy, the keyup went to
  // the other window, and coming back to release without moving DUPLICATED a row on a
  // drag nobody meant to copy. Reproduced in the browser before this fix: 12 rows -> 13.
  it("is not armed by an Alt chord that isn't the Alt key", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(key("keydown", "Tab", true)); // Alt+Tab
    expect(drag.copyKey.value).toBe(false);
    window.dispatchEvent(up());
    expect(calls.copies).toEqual([false]);
  });

  // …and losing focus makes the key's state unknowable, since no keyup is coming.
  it("disarms when the window loses focus", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(key("keydown", "Alt", true));
    expect(drag.copyKey.value).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(drag.copyKey.value).toBe(false);
    // the DRAG survives — coming back to finish it is reasonable
    expect(drag.dragId.value).toBe("row-1");
    window.dispatchEvent(up());
    expect(calls.copies).toEqual([false]);
  });

  // A gesture that cannot copy must not arm, or the cursor promises what the commit
  // discards (the editor's vault insert-drags are already creating a row).
  it("never arms a gesture whose caller says it cannot copy", () => {
    surface("editor__body", 0, 400);
    const calls = { copies: [] as boolean[] };
    const drag = createPointerDrag<string>({
      track: () => {},
      target: () => "t",
      commit: (_id, _t, copy) => void calls.copies.push(copy),
      copyable: (id) => id !== "no-copy",
    });

    drag.start("no-copy", down());
    window.dispatchEvent(key("keydown", "Alt", true));
    expect(drag.copyKey.value).toBe(false);
    window.dispatchEvent(up(1, true));
    expect(calls.copies).toEqual([false]);
  });

  // The cursor lives on <html>, not in CSS: the lifted row is pointer-events:none, so
  // it is never hit-tested and never gets to set one — which is why the row's old
  // `cursor: grabbing` had been dead since it was written.
  it("paints the drag cursor on <html> and clears it on reset", () => {
    surface("editor__body", 0, 400);
    const { drag } = harness();
    const cursor = () => document.documentElement.style.cursor;

    expect(cursor()).toBe("");
    drag.start("row-1", down());
    expect(cursor()).toBe("grabbing");
    window.dispatchEvent(key("keydown", "Alt", true));
    expect(cursor()).toBe("copy");
    window.dispatchEvent(move(200)); // moving without Alt disarms, and repaints
    expect(cursor()).toBe("grabbing");
    window.dispatchEvent(up());
    expect(cursor()).toBe("");
  });

  it("drops the modifier with the gesture", () => {
    surface("editor__body", 0, 400);
    const { drag } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(key("keydown", "Alt", true));
    expect(drag.copyKey.value).toBe(true);
    window.dispatchEvent(up(1, true));
    // a drag that ended holds no modifier — the rows read this live for the copy
    // cursor, and a stale `true` would light the next gesture before it began
    expect(drag.copyKey.value).toBe(false);
  });

  // Escape still aborts, and must not be mistaken for a modifier reading on the way
  it("still cancels on Escape once the modifier shares the listener", () => {
    surface("editor__body", 0, 400);
    const { drag, calls } = harness();

    drag.start("row-1", down());
    window.dispatchEvent(move(200));
    window.dispatchEvent(key("keydown", "Escape", false));
    window.dispatchEvent(up());

    expect(calls.commit).toEqual([]);
    expect(drag.dragId.value).toBeNull();
  });
});
