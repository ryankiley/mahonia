// A folder off screen is skipped, not laid out, and its height until it is first drawn
// is a guess from how many rows it holds (FolderSection's .folder__bodyinner). The count
// reaches the CSS as --rows on the body, nested rows included: a group's children are
// rows on the page as much as the group is.
import { afterEach, describe, expect, it } from "vitest";
import { ref } from "vue";
import { stubLocalStorage } from "./helpers/storage";
import { snapshotFor } from "./helpers/list";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { openList, registerEditorEndpoints } from "./helpers/controller";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import FolderSection from "~/components/FolderSection.vue";
import { CHILDREN_BY_PARENT } from "~/components/ItemRow.vue";
import type { Item } from "~~/shared/types";

mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
mockNuxtImport("useLocalListStore", () => () => memoryListStore());
stubLocalStorage();
registerEditorEndpoints();
enableAutoUnmount(afterEach);
afterEach(() => useGearList().dispose());

const row = (id: string) => ({ id, name: id }) as Item;

describe("a folder's skipped height guess", () => {
  it("hands its row count, nested rows included, to the body as --rows", async () => {
    const c = await openList(
      snapshotFor({
        shareCode: "F0LDERSKIP01",
        slug: "folder-skip-aaa",
        folders: [{ id: "f1", name: "Shelter", colorKey: "green", defaultClassification: "base", sortOrder: 0 }],
      }),
      "folder-skip-edit-token",
    );
    const children = ref(new Map<string, Item[]>([["tent", [row("stakes"), row("fly")]]]));
    const w = mount(FolderSection, {
      props: { list: c.snapshot.value!, folder: c.snapshot.value!.folders[0]!, items: [row("tent"), row("pad")] },
      global: { stubs: { FolderRows: true }, provide: { [CHILDREN_BY_PARENT as symbol]: children } },
    });
    const body = w.get<HTMLElement>(".folder__bodyinner");
    expect(body.element.style.getPropertyValue("--rows")).toBe("4");

    children.value = new Map([["tent", [row("stakes")]]]);
    await w.vm.$nextTick();
    expect(body.element.style.getPropertyValue("--rows")).toBe("3");
  });
});
