// The packed count at the end of the tab row: silent until something is checked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { folder, item, snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import GearEditor from "~/components/GearEditor.client.vue";
import { editLinkPath } from "~~/shared/links";

mockNuxtImport("useLocalListStore", () => () => memoryListStore());
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
stubLocalStorage();

const CODE = "SAVED0000001";
const items = [item({ id: "1", name: "Tent" }), item({ id: "2", name: "Stove" })];
registerEndpoint("/api/edit/list", () => ({ snapshot: snapshotFor({ shareCode: CODE, slug: "loop-aaa111", title: "Loop", folders: [folder()], items }) }));
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));
registerEndpoint("/api/catalog/use", () => ({}));

let wrapper: VueWrapper;
beforeEach(async () => {
  wrapper = await mountSuspended(GearEditor, { route: editLinkPath(CODE, "t".repeat(43)) });
  await vi.waitUntil(() => useGearList().snapshot.value, { timeout: 5000 });
  await flushPromises();
});
afterEach(() => {
  wrapper.unmount();
  useGearList().dispose();
});

it("says how much is packed only once something is", async () => {
  expect(wrapper.get(".editor__packed").text()).toBe("");
  useGearList().snapshot.value!.items[0]!.packed = true;
  await flushPromises();
  expect(wrapper.get(".editor__packed").text()).toBe("1 of 2 packed");
});
