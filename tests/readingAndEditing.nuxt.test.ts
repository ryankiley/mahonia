// A list you've built opens to be read, and the Edit button unlocks it; one with nothing in
// it opens unlocked. On the real editor and the real controller.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { getRequestHeader } from "h3";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { folder, item, snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import EditorMenu from "~/components/EditorMenu.vue";
import GearEditor from "~/components/GearEditor.client.vue";
import { opensInEditing } from "~/composables/useEditorMode";

mockNuxtImport("useLocalListStore", () => () => memoryListStore());
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
stubLocalStorage();

const built = snapshotFor({
  shareCode: "READING00001",
  title: "Lost Coast",
  folders: [folder({ id: "f1", name: "Shelter" })],
  items: [item({ id: "i1", folderId: "f1", name: "Tent", qty: 1, unitWeightMg: 900_000 })],
  days: [{ id: "d1", sortOrder: 0, distanceM: 12_000, ascentM: 900, entries: [{ id: "e1", label: "Camp", place: "Mattole Beach", lat: 40.29, lon: -124.35, kind: "stay" }] }],
} as never);
const empty = snapshotFor({ shareCode: "READING00002", title: "", folders: [folder({ id: "f1", name: "Shelter" })], items: [] });
registerEndpoint("/api/edit/list", (event) => ({
  snapshot: getRequestHeader(event, "authorization") === "Bearer built-list-token" ? built : empty,
}));
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));
registerEndpoint("/api/edit/ops", () => ({ version: 2 }));
registerEndpoint("/api/catalog/use", () => ({}));

let wrapper: VueWrapper | undefined;
beforeEach(() => {
  useEditorMode().mode.value = "edit";
});
afterEach(() => {
  wrapper?.unmount();
  useGearList().dispose();
});

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await flushPromises();
    await new Promise((r) => setTimeout(r, 20));
  }
};
async function open(which: "built" | "empty") {
  const code = which === "built" ? "READING00001" : "READING00002";
  wrapper = await mountSuspended(GearEditor, { route: `/e/${code}#${which}-list-token` });
  await settle();
  // the list, and on a built one the reading side's own code
  if (which === "built") await vi.waitFor(() => expect(wrapper!.find("[data-read-item]").exists()).toBe(true), { timeout: 5000 });
}
const pill = () => wrapper!.find(".editpill button");

describe("how a list opens", () => {
  it("is unlocked only with nothing in it", () => {
    expect(opensInEditing(empty)).toBe(true);
    expect(opensInEditing(built)).toBe(false);
    // a trip is something to read, with no gear yet
    expect(opensInEditing({ ...empty, days: built.days })).toBe(false);
  });

  it("reads, on a list you've built: its rows with no field among them, and Edit", async () => {
    await open("built");
    expect(pill().attributes("aria-label")).toBe("Edit");
    expect(wrapper!.find("[data-read-item=i1]").text()).toContain("Tent");
    expect(wrapper!.find(".editor__views").findAll("input, textarea")).toHaveLength(0);
    expect(wrapper!.find("[data-head=read]").text()).toContain("Lost Coast");
  });

  it("edits, on one with nothing in it, with no button to press", async () => {
    await open("empty");
    expect(useEditorMode().editing.value).toBe(true);
    expect(wrapper!.find("[data-side=edit].editor__folders").exists()).toBe(true);
    expect(pill().exists()).toBe(false);
  });

  it("stays unlocked as a new list gets its first piece", async () => {
    await open("empty");
    const c = useGearList();
    const id = c.addBlankItem("f1");
    c.updateItem(id, { name: "Stove" });
    await settle();
    expect(useEditorMode().editing.value).toBe(true);
    expect(pill().attributes("aria-label")).toBe("Done");
  });
});

describe("turning between the two", () => {
  it("builds the editing rows on Edit, and goes back on Done", async () => {
    await open("built");
    await pill().trigger("click");
    await settle();
    const body = () => wrapper!.find(".editor__body").attributes();
    expect(body()["data-reading"]).toBeUndefined();
    expect(wrapper!.find("[data-item-id=i1] textarea, [data-item-id=i1] input").exists()).toBe(true);
    await pill().trigger("click");
    await settle();
    expect(body()["data-reading"]).toBeDefined();
    expect(pill().attributes("aria-label")).toBe("Edit");
  });

  it("keeps what was half typed when Done is pressed", async () => {
    await open("built");
    await pill().trigger("click");
    await settle();
    document.body.append(wrapper!.element);
    const title = wrapper!.find<HTMLTextAreaElement>("[data-head=edit] textarea").element;
    title.focus();
    title.value = "Lost Coast, south";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    title.addEventListener("blur", () => title.dispatchEvent(new Event("change", { bubbles: true })), { once: true }); // what a browser does
    await pill().trigger("click");
    await settle();
    expect(useGearList().snapshot.value?.title).toBe("Lost Coast, south");
    expect(wrapper!.find("[data-head=read]").text()).toContain("Lost Coast, south");
  });

  it("closes a folder on both sides", async () => {
    await open("built");
    await pill().trigger("click");
    await settle();
    await wrapper!.find("[data-folder=f1] .folder__collapse").trigger("click");
    expect(wrapper!.find("[data-read-folder=f1]").attributes("data-collapsed")).toBeDefined();
  });

  it("unlocks for My Gear", async () => {
    await open("built");
    await wrapper!.find('.topbar button[aria-label="My Gear"]').trigger("click");
    await vi.waitFor(() => expect(useEditorMode().editing.value).toBe(true));
  });

  it.each(["import", "people"])("unlocks for the menu's %s", async (row) => {
    await open("built");
    await wrapper!.find('.topbar button[aria-label="More actions"]').trigger("click");
    await vi.waitFor(() => expect(wrapper!.findComponent(EditorMenu).exists()).toBe(true), { timeout: 5000 });
    wrapper!.findComponent(EditorMenu).vm.$emit(row);
    await vi.waitFor(() => expect(useEditorMode().editing.value).toBe(true));
  });

  it("reads the trip with its places as links, and stands down in Packing", async () => {
    await open("built");
    useEditorMode().mode.value = "plan";
    const reading = "[data-side=read][data-view=plan]";
    await vi.waitFor(() => expect(wrapper!.find(`${reading} a`).exists()).toBe(true), { timeout: 5000 });
    const trip = wrapper!.find(reading);
    expect(trip.findAll("input, textarea")).toHaveLength(0);
    expect(trip.findAll("a").map((a) => a.attributes("href")).some((h) => h?.includes("google.com/maps"))).toBe(true);
    // the owner's own figure, which the share page never has (readonlyTripView)
    expect(trip.text()).toContain("Estimated burn");
    expect(trip.find('[aria-label$="kcal burned"]').exists()).toBe(true);
    useEditorMode().mode.value = "pack";
    await settle();
    expect(pill().exists()).toBe(false);
  });
});
