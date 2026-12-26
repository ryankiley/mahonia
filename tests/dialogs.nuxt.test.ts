// The dialogs' titles, the shortcuts sheet, and the copy-link fallback.
import { afterEach, describe, expect, it } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import ImportModal from "~/components/ImportModal.vue";
import ShortcutsModal from "~/components/ShortcutsModal.vue";
import VaultImportModal from "~/components/VaultImportModal.vue";
import AppDialogs from "~/components/AppDialogs.vue";

// A dialog's title wears .panel__title, the full ink the Account and Feedback titles
// have. Import, Import gear, Keyboard shortcuts and the rest used a bare .t-label, which
// is the size, weight and ink of the section heads inside them: "Keyboard shortcuts"
// read as one more group above "A row" and "While dragging".
mockNuxtImport("useVaultAccess", () => () => ({ hasVault: ref(true), vaultKnown: ref(true), vaultFetch: () => Promise.resolve({}) }));

enableAutoUnmount(afterEach);

const opts = { props: { open: true }, global: { stubs: { BaseModal: { template: "<div><slot /></div>" } } } };
/** The dialog's <h2>, as the two facts this file is about. */
const titleOf = (h2: { text(): string; classes(): string[] }) => ({ text: h2.text(), isTitle: h2.classes().includes("panel__title") });

describe("a dialog's title", () => {
  it("is drawn as the title, not as a section head", () => {
    expect(titleOf(mount(ImportModal, opts).get("h2"))).toEqual({ text: "Import a list", isTitle: true });
    expect(titleOf(mount(VaultImportModal, opts).get("h2"))).toEqual({ text: "Import gear", isTitle: true });
    expect(titleOf(mount(ShortcutsModal, opts).get("h2"))).toEqual({ text: "Keyboard shortcuts", isTitle: true });
  });
});

describe("the keyboard shortcuts sheet", () => {
  it("lays every group out on one grid, so the descriptions share a left edge", () => {
    const sheet = mount(ShortcutsModal, opts);
    const grid = sheet.get(".keys");
    expect(grid.findAll(".keys__group")).toHaveLength(3);
    // still a list of terms and descriptions inside each group
    expect(grid.findAll("dl")).toHaveLength(3);
    expect(grid.findAll("dt").length).toBe(grid.findAll("dd").length);
  });
});

// The copy-link fallback, shown when the clipboard refuses a write: the link sits in a
// read-only field, selected, so it is one keystroke to copy by hand. The dialogs mount on
// their first use, already open, so the first time is the one a watch on `open` never
// hears; the field is selected as it reaches the page, on that open and every later one.
describe("the copy-link fallback", () => {
  afterEach(() => useDialogs().closeLinkFallback());

  const URL = "https://mahonia.app/s/C0DE00000001";
  const linkField = () => document.querySelector<HTMLInputElement>(".dlg__linkfield");
  const selected = (el: HTMLInputElement | null) => (el ? [el.selectionStart, el.selectionEnd] : null);

  it("has the link selected when it is the first dialog the page opens", async () => {
    useDialogs().showLinkFallback(URL);
    mount(AppDialogs, { attachTo: document.body });
    await flushPromises();
    expect(selected(linkField())).toEqual([0, URL.length]);
  });

  it("has it selected on a later open too", async () => {
    mount(AppDialogs, { attachTo: document.body });
    await flushPromises();
    useDialogs().showLinkFallback(URL);
    await flushPromises();
    expect(selected(linkField())).toEqual([0, URL.length]);
  });
});
