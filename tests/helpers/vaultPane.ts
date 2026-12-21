// The list's My Gear pane, mounted. Its collaborators are stubbed to the surface it
// touches: the real ones would drag in the local-list store, a sync poll and four
// endpoints, and none of them is what a pane suite is about. As in helpers/gearList,
// each suite writes the mockNuxtImport line itself and only the object lives here.
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { vi } from "vitest";
import VaultPane from "../../app/components/VaultPane.vue";

/** The controller beside the pane: an empty list in grams, nothing of it banked. */
export const paneController = (over: { addVaultItem?: () => void } = {}) => ({
  snapshot: ref({ folders: [], items: [], displayUnit: "g" }),
  addVaultItem: vi.fn(),
  moveItem: vi.fn(),
  vaultGear: ref(new Map()),
  vaultGearAsked: ref(new Set()),
  vaultGearSettled: ref(true),
  ...over,
});

/** The pane with its gear loaded. */
export async function openPane() {
  const pane = mount(VaultPane, { props: { width: 368 }, attachTo: document.body });
  await flushPromises();
  await nextTick();
  return pane;
}
