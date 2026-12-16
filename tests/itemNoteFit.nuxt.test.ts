// A row's note grows to fit its text. Where `field-sizing: content` is missing (Safari,
// dom.ts) the height is measured by hand, and it has to be measured whenever a note's
// field comes into being, not only when the row does. On a page opened in Packing or
// Trip the edit face, and the note's field in it, is built on the first switch to Gear,
// long after the row's own setup: measured only then, every note on the page stayed one
// line high, its second line scrolled out of sight (found 2026-12-15 while fixing the
// switch's motion for rows with notes).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises } from "@vue/test-utils";
import type { ListSnapshot } from "~~/shared/types";
import { blankList, item } from "./helpers/list";
import { gearListStub, quietVaultAccess } from "./helpers/gearList";

registerEndpoint("/api/catalog/search", () => ({ results: [] }));
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
const snapshot = ref<ListSnapshot>(blankList());
mockNuxtImport("useGearList", () => () => gearListStub({ snapshot }));

enableAutoUnmount(afterEach);

// happy-dom lays nothing out, so a textarea's scrollHeight reads 0; a note of two lines
const TWO_LINES = 48;
const proto = HTMLTextAreaElement.prototype;
const own = Object.getOwnPropertyDescriptor(proto, "scrollHeight");
const css = CSS;
// happy-dom sizes a textarea natively, and this suite is about the engines that don't: the
// check dom.ts makes as it loads is answered as Safari answers it, and the row and the
// modules it reads are loaded again after it
let mountRowOver: typeof import("./helpers/itemRow").mountRowOver;
let needsTextareaFit: boolean;
let useEditorMode: typeof import("~/composables/useEditorMode").useEditorMode;
beforeAll(async () => {
  Object.defineProperty(proto, "scrollHeight", { configurable: true, get: () => TWO_LINES });
  vi.stubGlobal("CSS", {
    ...css,
    supports: (a: string, b?: string) => (String(a).includes("field-sizing") ? false : css.supports(a, b as string)),
  });
  vi.resetModules();
  ({ mountRowOver } = await import("./helpers/itemRow"));
  ({ needsTextareaFit } = await import("~/composables/dom"));
  ({ useEditorMode } = await import("~/composables/useEditorMode"));
});
afterAll(() => {
  vi.unstubAllGlobals();
  if (own) Object.defineProperty(proto, "scrollHeight", own);
  else delete (proto as { scrollHeight?: number }).scrollHeight;
});

const noted = () => [item({ id: "fp", name: "Footprint", description: "Borrowed from Sam, return after the trip" })];

describe("a note's height, measured by hand", () => {
  it("is the hand-measured path here", () => {
    // the case below means nothing where the browser sizes the field itself
    expect(needsTextareaFit).toBe(true);
  });

  it("fits a note on a row built with its edit face", async () => {
    const em = useEditorMode();
    em.mode.value = "edit";
    em.everEdit.value = true;
    const w = mountRowOver(snapshot, noted());
    await flushPromises();
    expect((w.get("textarea.item__note").element as HTMLTextAreaElement).style.height).toBe(`${TWO_LINES}px`);
  });

  it("fits a note whose edit face is built after the row, on the first switch to Gear", async () => {
    const em = useEditorMode();
    em.mode.value = "pack";
    em.everEdit.value = false;
    em.everPacked.value = true;
    const w = mountRowOver(snapshot, noted());
    await flushPromises();
    expect(w.find("textarea.item__note").exists()).toBe(false);

    em.everEdit.value = true;
    await flushPromises();
    expect((w.get("textarea.item__note").element as HTMLTextAreaElement).style.height).toBe(`${TWO_LINES}px`);
  });
});
