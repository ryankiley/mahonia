// The view on screen (useEditorMode's `shown`): the gear or the plan. A switch to or from
// Trip is a crossfade under a cover (atoms/modeswitch.scss), and the views change places
// where the cover is opaque, half a fade after the press. Until then the view that leaves
// is still the one shown: nothing is torn down or built in the frame of the press, and a
// tap in that sixth of a second lands on the cover, not on a view that is fading (Ryan,
// 2026-12-08, on what the tab-switch passes had left: "Yes, all four").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

/** the editor's mode as a page builds it, opened with `stored` remembered from last time */
async function openedIn(stored: "edit" | "pack" | "plan" | null) {
  vi.resetModules();
  localStorage.clear();
  if (stored) localStorage.setItem("gear.mode.v1", stored);
  const { useEditorMode } = await import("~/composables/useEditorMode");
  const { springCss } = await import("~/utils/spring");
  // when the cover is opaque: half the fade's length after the press
  return { em: useEditorMode(), half: springCss("fade").duration / 2 };
}

describe("the view on screen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.input;
  });

  it("is the mode's own on a page as it opens", async () => {
    expect((await openedIn(null)).em.shown.value).toBe("gear");
    expect((await openedIn("pack")).em.shown.value).toBe("gear");
    expect((await openedIn("plan")).em.shown.value).toBe("plan");
  });

  it("is still the view that leaves until the cover is down, and then the one that arrives", async () => {
    const { em, half } = await openedIn(null);
    expect(half).toBeGreaterThan(0);
    em.mode.value = "plan";
    await nextTick();
    expect(em.shown.value).toBe("gear");
    vi.advanceTimersByTime(half - 1);
    expect(em.shown.value).toBe("gear");
    vi.advanceTimersByTime(1);
    expect(em.shown.value).toBe("plan");

    em.mode.value = "pack";
    await nextTick();
    expect(em.shown.value).toBe("plan");
    vi.advanceTimersByTime(half);
    expect(em.shown.value).toBe("gear");
  });

  it("doesn't change between Gear and Packing, which are one view", async () => {
    const { em, half } = await openedIn(null);
    em.mode.value = "pack";
    await nextTick();
    vi.advanceTimersByTime(half * 4);
    expect(em.shown.value).toBe("gear");
    em.mode.value = "edit";
    await nextTick();
    vi.advanceTimersByTime(half * 4);
    expect(em.shown.value).toBe("gear");
  });

  it("never swaps when the switch is taken back while the cover is still coming down", async () => {
    const { em, half } = await openedIn(null);
    em.mode.value = "plan";
    await nextTick();
    vi.advanceTimersByTime(half / 2);
    em.mode.value = "edit";
    await nextTick();
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(half / 2);
      expect(em.shown.value).toBe("gear");
    }
  });

  it("swaps back, as late again, when the switch is taken back after the views changed places", async () => {
    const { em, half } = await openedIn(null);
    em.mode.value = "plan";
    await nextTick();
    vi.advanceTimersByTime(half);
    expect(em.shown.value).toBe("plan");
    em.mode.value = "edit";
    await nextTick();
    vi.advanceTimersByTime(half - 1);
    expect(em.shown.value).toBe("plan");
    vi.advanceTimersByTime(1);
    expect(em.shown.value).toBe("gear");
  });

  it("swaps at once on a switch with no motion to run, as one made from the keyboard is", async () => {
    const { em } = await openedIn(null);
    document.documentElement.dataset.input = "keyboard";
    em.mode.value = "plan";
    await nextTick();
    expect(em.shown.value).toBe("plan");
    em.mode.value = "pack";
    await nextTick();
    expect(em.shown.value).toBe("gear");
  });

  it("goes with the last switch when one with no motion overtakes one still fading", async () => {
    const { em, half } = await openedIn(null);
    em.mode.value = "plan";
    await nextTick();
    vi.advanceTimersByTime(half / 2);
    document.documentElement.dataset.input = "keyboard";
    em.mode.value = "edit";
    await nextTick();
    expect(em.shown.value).toBe("gear");
    vi.advanceTimersByTime(half * 4);
    expect(em.shown.value).toBe("gear");
  });
});
