// /gear's Sharing panel is fetched when the pointer comes to its glyph, as the editor's
// My Gear pane is: the press then finds the code already here. Safari takes no prefetch
// hint, so without this a first open waited a round trip after the press. Not on the
// page's load, though: someone who never shares shouldn't ask for it at all.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { stubLocalStorage } from "./helpers/storage";
import { vaultRow } from "./helpers/vault";
import GearPage from "~/pages/gear.vue";

// every evaluation of the panel's module, which happens once, on its first import
const panel = vi.hoisted(() => ({ loads: 0 }));
vi.mock("~/components/VaultSharePanel.vue", async (importOriginal) => {
  panel.loads++;
  return importOriginal();
});

mockNuxtImport("useVaultAccess", () => () => ({
  hasVault: ref(true),
  // the real vaultFetch's cast, for the reason gearPage.nuxt.test.ts gives
  vaultFetch: <T,>(url: string, opts?: Record<string, unknown>) => {
    const call = $fetch as unknown as (u: string, o: unknown) => Promise<unknown>;
    return call(url, { ...opts, credentials: "same-origin" }) as Promise<T>;
  },
}));
registerEndpoint("/api/vault/list", () => ({ items: [vaultRow({ name: "Tent" })], removed: [] }));
registerEndpoint("/api/vault/share", () => ({ code: null }));

stubLocalStorage();
enableAutoUnmount(afterEach);

describe("the /gear Sharing panel's code", () => {
  it("is fetched when the pointer reaches the glyph, not with the page", async () => {
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.find("[aria-label='Sharing']").exists()).toBe(true));
    expect(panel.loads).toBe(0);

    await w.get("[aria-label='Sharing']").trigger("pointerenter");
    await vi.waitFor(() => expect(panel.loads).toBe(1));

    // and the press opens it from there, without a second fetch
    await w.get("[aria-label='Sharing']").trigger("click");
    await vi.waitFor(() => expect(w.find("[role='dialog'][aria-label='Sharing']").exists()).toBe(true));
    expect(panel.loads).toBe(1);
  });
});
