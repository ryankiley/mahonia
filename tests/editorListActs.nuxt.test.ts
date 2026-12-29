// The ⋯ menu's and Sharing's acts on a saved list, on the real editor: what Forget says it
// costs, and a replaced edit link that didn't go through, which used to say nothing at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { createError } from "h3";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import EditorMenu from "~/components/EditorMenu.vue";
import GearEditor from "~/components/GearEditor.client.vue";
import SharePanel from "~/components/SharePanel.vue";
import { editLinkPath } from "~~/shared/links";

mockNuxtImport("useLocalListStore", () => () => memoryListStore());
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
stubLocalStorage();

const CODE = "SAVED0000001";
const TOKEN = "t".repeat(43);
registerEndpoint("/api/edit/list", () => ({ snapshot: snapshotFor({ shareCode: CODE, slug: "loop-aaa111", title: "Loop" }) }));
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));
registerEndpoint("/api/catalog/use", () => ({}));
registerEndpoint("/api/edit/rotate", { method: "POST", handler: () => { throw createError({ statusCode: 503 }); } });

const { confirmState, settleConfirm } = useDialogs();
let wrapper: VueWrapper;
beforeEach(async () => {
  wrapper = await mountSuspended(GearEditor, { route: editLinkPath(CODE, TOKEN) });
  await vi.waitUntil(() => useGearList().snapshot.value, { timeout: 5000 });
  await flushPromises();
});
afterEach(() => {
  settleConfirm(false);
  wrapper.unmount();
  useGearList().dispose();
  useClaimedLists().lists.value = [];
});

describe("forgetting a list", () => {
  const ask = async () => {
    await wrapper.get('[aria-label="More actions"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.findComponent(EditorMenu).exists()).toBe(true));
    wrapper.findComponent(EditorMenu).vm.$emit("forget");
    await vi.waitFor(() => expect(confirmState.open).toBe(true));
    return confirmState.message;
  };

  it("says the edit link is the way back in", async () => {
    expect(await ask()).toContain("You’ll need the edit link to open it here again.");
  });

  it("says a list on the account stays in the switcher", async () => {
    useClaimedLists().lists.value = [{ shareCode: CODE, title: "Loop" }] as never;
    expect(await ask()).toBe("“Loop” is on your account, so it stays in Your packs. This only removes the edit link and copy saved in this browser.");
  });
});

it("says so when the edit link couldn't be replaced", async () => {
  await wrapper.get('[aria-label="Sharing"]').trigger("click");
  await vi.waitFor(() => expect(wrapper.findComponent(SharePanel).exists()).toBe(true));
  wrapper.findComponent(SharePanel).vm.$emit("rotate");
  await vi.waitFor(() => expect(confirmState.open).toBe(true));
  settleConfirm(true);
  await vi.waitFor(() => expect(wrapper.text()).toContain("Couldn’t replace the edit link. Check your connection and try again."));
});
