// The gear's face (useEditorMode): how the gear looks, edit or pack. It is the mode, held
// through Trip, and the rows' faces, the pack bar and the folders' headings are keyed on
// it rather than on the mode, so a switch to or from Trip changes none of them. Keyed on
// the mode, leaving Packing for Trip turned every row on screen to its edit face inside
// the view that was fading out, and a list opened in Packing, which has built no edit
// faces yet, lost its rows there (Ryan, 2026-12-07: "I've noticed some lag").
import { describe, expect, it, vi } from "vitest";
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
