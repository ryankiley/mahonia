// My Gear's dialog, editing a piece and adding one: what it saves, what it suggests, and
// what a pick in the catalog search above it fills in.
//
// THE EDIT DIALOG follows the editor row's two fuel rules — ItemRow's rule
// verbatim is the dialog's own stated principle — and it is the one surface where a
// number can be typed into a field that then hides: the name and gear type are edited
// live in the same form. So beyond the two rules, this pins that a kcal typed before the
// row was edited into fuel is dropped on save rather than written unseen, where the next
// list to pick the row would count it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { h, nextTick } from "vue";
import VaultItemModal from "~/components/VaultItemModal.vue";
import type { NameCommit } from "~/composables/useCatalogSearch";
import type { VaultEntry } from "~~/shared/vault";
import { vaultRow } from "./helpers/vault";

enableAutoUnmount(afterEach);

// every save the dialog sends — the request body is what is under test
const sent: unknown[] = [];
beforeEach(() => {
  sent.length = 0;
});
mockNuxtImport("useVaultAccess", () => () => ({
  hasVault: ref(true),
  vaultKnown: ref(true),
  vaultFetch: (_url: string, opts?: { body?: unknown }) => {
    sent.push(opts?.body);
    return Promise.resolve({ ok: true, item: entry("saved") });
  },
}));

const fetchBrands = vi.fn(() => ["Durston", "Patagonia", "zpacks"]);
const fetchTypes = vi.fn(() => ["Quilt", "Tent"]);
registerEndpoint("/api/catalog/brands", () => fetchBrands());
registerEndpoint("/api/catalog/types", () => fetchTypes());

const entry = (name: string, over: Partial<VaultEntry> = {}): VaultEntry =>
  vaultRow({ id: 1, normKey: name.toLowerCase(), name, weightMg: 110_000, classification: "consumable", ...over });

function open(e: VaultEntry, more: { known?: { brands: string[]; types: string[] }; defaultCurrency?: string } = {}) {
  return mount(VaultItemModal, { props: { entry: e, unit: "g", ...more }, attachTo: document.body });
}
type W = ReturnType<typeof open>;
const fieldBy = (w: W, label: string) =>
  w.findAll("label.dlg__field").find((l) => l.text().startsWith(label))?.find("input");
const kcalField = (w: W) => fieldBy(w, "kcal each");
const typeOptions = async (w: W) => {
  await w.get(".vitem__cls .optmenu__btn").trigger("click");
  await nextTick();
  return w.findAll('[role="menuitem"]').map((o) => o.text());
};
const patchSent = () => (sent.at(-1) as { op: { patch: Record<string, unknown> } }).op.patch;

describe("the edit dialog on a fuel entry", () => {
  it("offers no kcal field on fuel holding no number, and all three in its type picker", async () => {
    const w = open(entry("IsoPro Fuel Canister", { commonName: "Fuel canister" }));
    expect(kcalField(w)).toBeUndefined();
    expect(await typeOptions(w)).toEqual(["Base", "Worn", "Consumable"]);
  });

  it("offers both on food, and Worn on fuel that already is worn", async () => {
    const food = open(entry("Trail mix", { commonName: "Snack" }));
    expect(kcalField(food)?.exists()).toBe(true);
    expect(await typeOptions(food)).toEqual(["Base", "Worn", "Consumable"]);
    food.unmount();
    const worn = open(entry("Gas canister", { classification: "worn" }));
    expect(await typeOptions(worn)).toEqual(["Base", "Worn", "Consumable"]);
  });

  it("drops a kcal typed before the row was edited into fuel, rather than saving it unseen", async () => {
    const w = open(entry("Trail mix"));
    await kcalField(w)!.setValue("500");
    await fieldBy(w, "Gear type")!.setValue("Fuel canister");
    await nextTick();
    expect(kcalField(w)).toBeUndefined(); // the field went with the gear type
    await w.get("button.btn--primary").trigger("click");
    await flushPromises();
    expect(patchSent()).toEqual({ commonName: "Fuel canister" });
  });

  it("still clears a fuel row's stored calories, which is the one edit its field exists for", async () => {
    const w = open(entry("Gas canister", { kcal: 1350 }));
    const field = kcalField(w)!;
    expect(field.element.value).toBe("1350");
    await field.setValue("");
    await w.get("button.btn--primary").trigger("click");
    await flushPromises();
    expect(patchSent()).toEqual({ kcal: null });
  });
});

// The list prints calories grouped ("2,700 kcal"), and a number typed back that way
// must save as that number: the field once read it as not a number and cleared the
// calories the piece had.
describe("the edit dialog's calories", () => {
  it("saves a number typed with a thousands separator", async () => {
    const w = open(entry("Trail mix", { kcal: 500 }));
    await kcalField(w)!.setValue("2,700");
    await w.get("button.btn--primary").trigger("click");
    await flushPromises();
    expect(patchSent()).toEqual({ kcal: 2700 });
  });

  it("still clears on something that isn't a number", async () => {
    const w = open(entry("Trail mix", { kcal: 500 }));
    await kcalField(w)!.setValue("lots");
    await w.get("button.btn--primary").trigger("click");
    await flushPromises();
    expect(patchSent()).toEqual({ kcal: null });
  });
});

// A catalog link is to one size, by the list row's rule: the dialog unlinks a piece typed
// to another size, and keeps the link for the same size however it's typed, or a cleared one.
describe("the edit dialog on a catalog-linked piece", () => {
  const quilt = () => entry("Revelation", { brand: "Enlightened Equipment", variant: "Women’s Long", catalogItemId: 7, classification: undefined });
  const save = async (w: W, size: string) => {
    await fieldBy(w, "Size or version")!.setValue(size);
    await w.get("button.btn--primary").trigger("click");
    await flushPromises();
    return patchSent();
  };

  it("unlinks it when its size is typed to another", async () => {
    expect(await save(open(quilt()), "Regular")).toEqual({ variant: "Regular", catalogItemId: null });
  });

  it("keeps the link for the same size typed another way, or a size cleared", async () => {
    expect(await save(open(quilt()), "women's  long")).not.toHaveProperty("catalogItemId");
    expect(await save(open(quilt()), "")).toEqual({ variant: null });
  });
});

// Under Brand and Gear type: your own labels first, then the catalog's, fetched on the
// field's first focus. Native datalists, like the editor's gear types, so typing filters
// them and free text still goes in as typed.
describe("suggestions in the edit dialog", () => {
  const known = { brands: ["Zpacks", "Fjällräven"], types: ["Quilt", "Sleeping pad"] };
  const openKnown = () => open(entry("Duplex"), { known });
  const input = (w: W, label: string) => fieldBy(w, label)!;
  const options = (w: W, field: ReturnType<typeof input>) =>
    w.get(`datalist[id="${field.attributes("list")}"]`).findAll("option").map((o) => o.attributes("value"));

  it("offers your own brands at once, and the catalog's after the field's first focus", async () => {
    fetchBrands.mockClear();
    const w = openKnown();
    const brand = input(w, "Brand");
    expect(brand.attributes("placeholder")).toBe("Add a brand");
    expect(options(w, brand)).toEqual(["Zpacks", "Fjällräven"]);
    expect(fetchBrands).not.toHaveBeenCalled();
    await brand.trigger("focus");
    await vi.waitFor(() => expect(options(w, brand)).toHaveLength(4));
    // yours first, and a catalog label you already use (any capitalisation) only once
    expect(options(w, brand)).toEqual(["Zpacks", "Fjällräven", "Durston", "Patagonia"]);
  });

  it("does the same under Gear type", async () => {
    const w = openKnown();
    const type = input(w, "Gear type");
    await type.trigger("focus");
    await flushPromises();
    await vi.waitFor(() => expect(options(w, type)).toEqual(["Quilt", "Sleeping pad", "Tent"]));
  });

  it("asks for a size and a product with a placeholder, so no field under a label is blank space", () => {
    const w = openKnown();
    expect(input(w, "Size or version").attributes("placeholder")).toBe("Add a size");
    expect(input(w, "Product").attributes("placeholder")).toBe("Add a product");
  });

  it("shows the price placeholder in the currency a bare number would be saved in", () => {
    const priced = open(entry("Duplex"), { defaultCurrency: "USD" });
    expect(input(priced, "Price").attributes("placeholder")).toMatch(/^\$\s?0$/);
    expect(input(openKnown(), "Price").attributes("placeholder")).toBe("0");
  });
});

// A second pick replaces what the first one filled, and that includes a weight the second
// has none of: a size of your own, typed onto a catalog product, has no cited weight, and
// the last pick's figure left in the field would be saved on it as if it were this size's.
describe("a pick in the add dialog", () => {
  function openAdding() {
    let pick!: (c: NameCommit) => void;
    const w = mount(VaultItemModal, {
      props: { entry: vaultRow({ id: 0, normKey: "", name: "", weightMg: 0 }), adding: true, unit: "g" },
      slots: {
        search: (p: { pick: (c: NameCommit) => void }) => {
          pick = p.pick;
          return h("span");
        },
      },
      attachTo: document.body,
    });
    const field = (label: string) => fieldBy(w, label)!.element as HTMLInputElement;
    return { pick: (c: NameCommit) => pick(c), field };
  }
  const QUILT = { name: "Revelation", brand: "Enlightened Equipment", commonName: "Quilt" };

  it("fills the weight from a catalog version", async () => {
    const d = openAdding();
    d.pick({ ...QUILT, variant: "20F, Regular", weightMg: 560_000, catalogItemId: 7 });
    await nextTick();
    expect(d.field("Weight").value).toBe("560 g");
  });

  it("clears the last pick's weight when a size of your own replaces it", async () => {
    const d = openAdding();
    d.pick({ ...QUILT, variant: "20F, Regular", weightMg: 560_000, catalogItemId: 7 });
    await nextTick();
    d.pick({ ...QUILT, variant: "20F, XXL", own: true });
    await nextTick();
    expect(d.field("Size or version").value).toBe("20F, XXL");
    expect(d.field("Weight").value).toBe("");
  });

  it("keeps a weight you typed yourself", async () => {
    const d = openAdding();
    const weight = d.field("Weight");
    weight.value = "540";
    weight.dispatchEvent(new Event("input"));
    await nextTick();
    d.pick({ ...QUILT, variant: "20F, XXL", own: true });
    await nextTick();
    expect(d.field("Weight").value).toBe("540");
  });
});
