// The editor's Sharing panel is fetched when the pointer comes to its button or focus
// lands on it, as the My Gear pane is: the press then finds the code already here. Safari
// takes no prefetch hint, so without this a first open waited a round trip after the
// press. Not with the page, though: someone who never shares shouldn't ask for it at all.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import GearEditor from "~/components/GearEditor.client.vue";

// every evaluation of the panel's module, which happens once, on its first import
const panel = vi.hoisted(() => ({ loads: 0 }));
vi.mock("~/components/SharePanel.vue", async (importOriginal) => {
  panel.loads++;
  return importOriginal();
});

mockNuxtImport("useLocalListStore", () => () => memoryListStore());
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
stubLocalStorage();

const CODE = "SHAREW000001";
registerEndpoint("/api/edit/list", () => ({ snapshot: snapshotFor({ shareCode: CODE, slug: "warm-aaa111", title: "Warm" }) }));
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));
registerEndpoint("/api/catalog/use", () => ({}));

let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  useGearList().dispose();
});

const sharing = () => wrapper!.get(`.topbar button[aria-label="Sharing"]`);

describe("the editor's Sharing panel's code", () => {
  it("is fetched when the pointer reaches the button, not with the page", async () => {
    wrapper = await mountSuspended(GearEditor, { route: `/e/${CODE}#warm-token` });
    await vi.waitFor(() => expect(useGearList().status.value).not.toBe("loading"));
    await flushPromises();
    expect(panel.loads).toBe(0);

    await sharing().trigger("pointerenter");
    await vi.waitFor(() => expect(panel.loads).toBe(1));

    // and the press opens it from there, without a second fetch
    await sharing().trigger("click");
    await vi.waitFor(() => expect(wrapper!.find(".editor__sharemenu [role='dialog']").exists()).toBe(true));
    expect(panel.loads).toBe(1);
  });
});
