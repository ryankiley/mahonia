// The gear's face (useEditorMode): how the gear looks, read, edit or pack. It is the mode
// and the lock, held through Trip, and the rows' faces, the pack bar and the folders' headings are keyed on
// it rather than on the mode, so a switch to or from Trip changes none of them. Keyed on
// the mode, leaving Packing for Trip turned every row on screen to its edit face inside
// the view that was fading out, and a list opened in Packing, which has built no edit
// faces yet, lost its rows there (Ryan, 2026-12-07: "I've noticed some lag").
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

/** the editor's mode as a page builds it, opened with `stored` remembered from last time */
async function openedIn(stored: "edit" | "pack" | "plan" | null) {
  vi.resetModules();
  localStorage.clear();
  if (stored) localStorage.setItem("gear.mode.v1", stored);
  const { useEditorMode } = await import("~/composables/useEditorMode");
  return useEditorMode();
}

describe("the gear's face", () => {
  it("is the mode, between Gear and Packing", async () => {
    const em = await openedIn(null);
    expect(em.face.value).toBe("edit");
    em.mode.value = "pack";
    await nextTick();
    expect(em.face.value).toBe("pack");
    em.mode.value = "edit";
    await nextTick();
    expect(em.face.value).toBe("edit");
  });

  it("stays what it was through Trip, and comes back as it left", async () => {
    const em = await openedIn(null);
    em.mode.value = "pack";
    await nextTick();
    em.mode.value = "plan";
    await nextTick();
    expect(em.face.value).toBe("pack");
    em.mode.value = "pack";
    await nextTick();
    expect(em.face.value).toBe("pack");

    em.mode.value = "edit";
    await nextTick();
    em.mode.value = "plan";
    await nextTick();
    expect(em.face.value).toBe("edit");
  });

  it("changes under Trip only when the mode that follows asks for the other one", async () => {
    const em = await openedIn(null);
    em.mode.value = "pack";
    await nextTick();
    em.mode.value = "plan";
    await nextTick();
    em.mode.value = "edit";
    await nextTick();
    expect(em.face.value).toBe("edit");
  });

  it("is the packing one on a page opened in Packing, and still is in Trip", async () => {
    const em = await openedIn("pack");
    expect(em.face.value).toBe("pack");
    em.mode.value = "plan";
    await nextTick();
    expect(em.face.value).toBe("pack");
    // which is what keeps that page's rows there: it has built no edit faces to turn to
    expect(em.everEdit.value).toBe(false);
  });

  it("is the edit one on a page opened in Trip, which has no last face", async () => {
    const em = await openedIn("plan");
    expect(em.mode.value).toBe("plan");
    expect(em.face.value).toBe("edit");
    em.mode.value = "pack";
    await nextTick();
    expect(em.face.value).toBe("pack");
  });
});

// The face the ROWS wear (useEditorMode's `rowFace`): the face, half a fade late. A row's
// two faces aren't one height (the edit face carries the note), and its height moves with
// the switch's other slots, half a fade after the press (atoms/modeswitch.scss). Swapped
// at the press, the face that arrived sat in the old row's box until then: a checklist
// row over the gap its note had left, or a note cut through and pressed onto the row's
// rule (Ryan, 2026-12-15: "when a gear list has notes and I switch to packing, the
// animation is poor"). So the rows swap when their box starts to move.
describe("the rows' face", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.input;
  });
  const half = async () => (await import("~/utils/spring")).springCss("fade").duration / 2;

  it("is the face, half a fade after the press", async () => {
    const em = await openedIn(null);
    const h = await half();
    expect(em.rowFace.value).toBe("edit");
    em.mode.value = "pack";
    await nextTick();
    expect(em.face.value).toBe("pack");
    expect(em.rowFace.value).toBe("edit");
    vi.advanceTimersByTime(h - 1);
    expect(em.rowFace.value).toBe("edit");
    vi.advanceTimersByTime(1);
    expect(em.rowFace.value).toBe("pack");

    em.mode.value = "edit";
    await nextTick();
    expect(em.rowFace.value).toBe("pack");
    vi.advanceTimersByTime(h);
    expect(em.rowFace.value).toBe("edit");
  });

  it("never swaps when the switch is taken back inside that half fade", async () => {
    const em = await openedIn(null);
    const h = await half();
    em.mode.value = "pack";
    await nextTick();
    vi.advanceTimersByTime(h / 2);
    em.mode.value = "edit";
    await nextTick();
    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(h / 2);
      expect(em.rowFace.value).toBe("edit");
    }
  });

  it("swaps at once on a switch with no motion to run", async () => {
    const em = await openedIn(null);
    document.documentElement.dataset.input = "keyboard";
    em.mode.value = "pack";
    await nextTick();
    expect(em.rowFace.value).toBe("pack");
  });

  it("builds a face the rows have never worn when they turn to it, not at the press", async () => {
    // built at the press it stood hidden for that half fade, and a note measured there by
    // hand (Safari, dom.ts fitTextarea) took the hidden box's height of nothing
    const em = await openedIn("pack");
    const h = await half();
    expect(em.everEdit.value).toBe(false);
    em.mode.value = "edit";
    await nextTick();
    expect(em.everEdit.value).toBe(false);
    vi.advanceTimersByTime(h);
    expect(em.everEdit.value).toBe(true);
    expect(em.rowFace.value).toBe("edit");
  });

  it("changes with the view across Trip, under the cover", async () => {
    const em = await openedIn(null);
    const h = await half();
    em.mode.value = "plan";
    await nextTick();
    vi.advanceTimersByTime(h);
    expect(em.shown.value).toBe("plan");
    expect(em.rowFace.value).toBe("edit");
    em.mode.value = "pack";
    await nextTick();
    expect(em.rowFace.value).toBe("edit");
    vi.advanceTimersByTime(h);
    expect(em.shown.value).toBe("gear");
    expect(em.rowFace.value).toBe("pack");
    expect(em.everText.value).toBe(true);
  });

  it("turns to be read on Done, and back on Edit, with the lock", async () => {
    const em = await openedIn(null);
    const h = await half();
    em.editing.value = false;
    await nextTick();
    expect(em.face.value).toBe("read");
    expect(em.rowFace.value).toBe("edit");
    expect(em.unlocked.value).toBe(true);
    vi.advanceTimersByTime(h);
    expect(em.rowFace.value).toBe("read");
    expect(em.unlocked.value).toBe(false);
    expect(em.everText.value).toBe(true);
    em.editing.value = true;
    await nextTick();
    vi.advanceTimersByTime(h);
    expect(em.rowFace.value).toBe("edit");
    expect(em.unlocked.value).toBe(true);
  });

  it("turns at once behind a trip, and leaves a gear left in Packing alone", async () => {
    const em = await openedIn("plan");
    em.editing.value = false;
    await nextTick();
    expect(em.unlocked.value).toBe(false);
    expect(em.rowFace.value).toBe("read");
    em.mode.value = "pack";
    await nextTick();
    vi.advanceTimersByTime(1000);
    em.mode.value = "plan";
    await nextTick();
    em.editing.value = true;
    await nextTick();
    expect(em.face.value).toBe("pack");
  });
});
