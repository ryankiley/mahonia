// A bag's row: naming it keeps the product, and the line under the name says which bag it
// is and what it weighs by itself, on the editor's row and the share page's.
import { afterEach, describe, expect, it } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ReadonlyItemRow, { READ_ROWS } from "~/components/ReadonlyItemRow.vue";
import type { Item, ListSnapshot } from "~~/shared/types";
import { typeInto } from "./helpers/dom";
import { gearListStub, quietVaultAccess } from "./helpers/gearList";
import { mountRowOver, rowProvides } from "./helpers/itemRow";
import { blankList, item } from "./helpers/list";

registerEndpoint("/api/catalog/search", () => ({ results: [] }));
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
const snapshot = ref<ListSnapshot>(blankList());
mockNuxtImport("useGearList", () => () => gearListStub({ snapshot }));
enableAutoUnmount(afterEach);

const sack = (over: Partial<Item> = {}) =>
  item({ id: "sack", brand: "Sea to Summit", name: "Ultra-Sil Stuff Sack", commonName: "Stuff sack", unitWeightMg: 16_000, catalogItemId: 7, ...over });
const cable = item({ id: "cable", name: "Cable", parentId: "sack", unitWeightMg: 20_000, sortOrder: 1 });
const mountBag = (bag: Item) => mountRowOver(snapshot, [bag, cable], rowProvides(new Map([[bag.id, [cable]]])));
const row = () => snapshot.value.items[0]!;
type W = ReturnType<typeof mountBag>;
async function commit(w: W, selector: string, text: string) {
  const el = w.get<HTMLInputElement>(selector).element;
  el.focus();
  await nextTick();
  typeInto(el, text);
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.blur();
  await nextTick();
}
const NAME = ".item__namebox input";

describe("the editor's row for a bag with things in it", () => {
  it("names it without losing the product, its type or its weight", async () => {
    const w = mountBag(sack());
    await commit(w, NAME, "Electronics bag");
    expect(row()).toMatchObject({ groupName: "Electronics bag", name: "Ultra-Sil Stuff Sack", brand: "Sea to Summit", commonName: "Stuff sack", catalogItemId: 7, unitWeightMg: 16_000 });
    expect(w.get<HTMLInputElement>(".item__product input").element.value).toBe("Sea to Summit Ultra-Sil Stuff Sack");
  });

  it("puts the product back on top when the name is emptied or is the product's", async () => {
    const w = mountBag(sack({ groupName: "Electronics bag" }));
    await commit(w, NAME, "");
    expect(row().groupName).toBeUndefined();
    await commit(w, NAME, "Poop kit");
    await commit(w, NAME, "sea to summit ultra-sil stuff sack");
    expect(row().groupName).toBeUndefined();
    expect(w.get<HTMLInputElement>(NAME).element.value).toBe("Sea to Summit Ultra-Sil Stuff Sack");
  });

  it("edits the bag's own weight on its line, and leaves the total read-only", async () => {
    const w = mountBag(sack());
    expect(w.get<HTMLInputElement>(".item__own-input").element.value).toBe("16");
    await commit(w, ".item__own-input", "1 oz");
    expect(row().unitWeightMg).toBe(28_350);
    await commit(w, ".item__own-input", "");
    expect(row().unitWeightMg).toBe(0);
  });

  it("asks for no count, and says so on the weight when the row came with several", () => {
    const w = mountBag(sack({ qty: 2 }));
    expect(w.get(".item-row").find(".item__qty").exists()).toBe(false);
    expect(w.get(".item__own").text()).toContain("2 ×");
    expect(mountBag(sack()).get(".item__own").text()).not.toContain("×");
  });

  it("leaves a named bag's gear type off until the row is edited, where it can be cleared", async () => {
    const w = mountBag(sack({ groupName: "Electronics bag" }));
    expect(w.find(".item__gtype-input:not(.item__own-input)").exists()).toBe(false);
    w.get<HTMLInputElement>(NAME).element.focus();
    await nextTick();
    await commit(w, ".item__gtype-input:not(.item__own-input)", "");
    expect(row().commonName).toBeUndefined();
    expect(row().unitWeightMg).toBe(16_000);
  });

  it("takes which bag it is, or only its weight, on a plain group", async () => {
    const plain = item({ id: "sack", name: "Electronics bag" });
    const w = mountBag({ ...plain });
    expect(w.find(".item__product").exists()).toBe(false);
    w.get<HTMLInputElement>(NAME).element.focus();
    await nextTick();
    await commit(w, ".item__product input", "16 g");
    expect(row()).toMatchObject({ name: "Electronics bag", commonName: "Bag", unitWeightMg: 16_000 });
    w.unmount();

    const named = mountBag({ ...plain });
    named.get<HTMLInputElement>(NAME).element.focus();
    await nextTick();
    await commit(named, ".item__product input", "Red ditty sack 20 g");
    expect(row()).toMatchObject({ groupName: "Electronics bag", name: "Red ditty sack", unitWeightMg: 20_000 });
  });
});

describe("the share page's row for a bag", () => {
  function caption(bag: Item, children: Item[] = [cable]) {
    const rows = {
      list: ref(blankList({ items: [bag, ...children] })),
      childrenByParent: ref(new Map([[bag.id, children]])),
      contextOnlyIds: ref(undefined),
      variantShownIds: ref(new Set<string>()),
    };
    const w = mount(ReadonlyItemRow, { props: { item: bag }, global: { provide: { [READ_ROWS as symbol]: rows } } });
    // a dot between two blocks of the line is the stylesheet's, so it wraps away with them
    return w.findAll(".item__rosub > *").map((e) => e.text()).join(" | ");
  }
  it("says the type and its own weight, and which bag it is once named", () => {
    expect(caption(sack())).toBe("Stuff sack · 16 g");
    expect(caption(sack({ groupName: "Electronics bag" }))).toBe("Sea to Summit Ultra-Sil Stuff Sack | 16 g");
    expect(caption(sack({ groupName: "Electronics bag", commonName: undefined }))).toBe("Sea to Summit Ultra-Sil Stuff Sack | 16 g");
    expect(caption(item({ id: "sack", name: "Cook kit", unitWeightMg: 9_000 }))).toBe("Own weight 9 g");
  });
  it("adds no weight to a bag with nothing in it, whose own column says it", () => {
    expect(caption(sack(), [])).toBe("Stuff sack");
  });
});
