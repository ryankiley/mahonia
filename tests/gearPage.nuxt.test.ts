// The /gear page against the vault API's real route table.
//
// The regression this pins: the page rename (#224, /vault → /gear) also rewrote the
// page's OWN fetch URLs to /api/gear/*, but the server routes live at /api/vault/*
// on purpose (see the /vault redirect note in nuxt.config) — so every load answered
// 404 and the page opened straight onto "Couldn’t load your gear." A suite that
// stubs vaultFetch with fixtures can never see that class of bug, so here the stub
// passes through to $fetch and the endpoints are registered at the real paths:
// registerEndpoint 404s anything unregistered, which is exactly what production did.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { stubLocalStorage } from "./helpers/storage";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError, readBody } from "h3";
import type { VaultEntry } from "~~/shared/vault";
import { passVaultFetch } from "./helpers/gearList";
import { vaultRow } from "./helpers/vault";
import GearPage from "~/pages/gear.vue";

// hasVault true so the page loads; vaultFetch REAL so the page's URL choice has to
// resolve against the routes below — the same passthrough gearList.nuxt.test.ts uses.
mockNuxtImport("useVaultAccess", () => () => ({
  hasVault: ref(true),
  vaultFetch: passVaultFetch,
}));

const storage = stubLocalStorage();

// The page opens in the unit of the list last opened here, else the one the browser's
// region weighs in (shared/startingUnits). This browser has no lists and the test
// environment says en-US, which is ounces; the figures below are in grams, so it reads
// as a German browser. Defined outright, not spied, so restoreAllMocks leaves it be.
Object.defineProperty(navigator, "languages", { configurable: true, get: () => ["de-DE"] });

const entry = (id: number, name: string): VaultEntry =>
  vaultRow({ id, name, brand: "Brand", weightMg: 250_000, normKey: `brand|${name.toLowerCase()}|` });

// the add row's suggestions
let catalogHits: Record<string, unknown>[] = [];
registerEndpoint("/api/catalog/search", () => ({ results: catalogHits }));
registerEndpoint("/api/catalog/use", { method: "POST", handler: () => ({ ok: true }) });
const NANO_PUFF = {
  id: 2106,
  brand: "Patagonia",
  name: "Nano Puff Jacket",
  variant: "Men’s Medium",
  commonName: "Insulated jacket",
  weightMg: 369_000,
  verified: true,
  categoryHint: "clothing",
};

let listRows: VaultEntry[] = [];
// the connection gone for the reads after the first
let listFails = false;
registerEndpoint("/api/vault/list", () => {
  if (listFails) throw createError({ statusCode: 503 });
  return { items: listRows, removed: [] };
});

// what "Remove" sent — the id is the assertion, the ok is what lets the row leave
let removedIds: number[] = [];
registerEndpoint("/api/vault/remove", {
  method: "POST",
  handler: async (event) => {
    const body = await readBody<{ id: number }>(event);
    removedIds.push(body.id);
    return { ok: true };
  },
});

// an add, optionally held — and an edit, the same way
let itemsHeld: Promise<void> | null = null;
let editHeld: Promise<void> | null = null;
let addedNames: string[] = [];
let addedOps: Record<string, unknown>[] = [];
// an edit answers with the row as it now stands, the way the real route does
let editedOps: Record<string, unknown>[] = [];
// whether a kit's save is taken (refused unless a case says otherwise)
let kitSaves = false;
// the pieces each kit save named, in the order asked
let kitParts: number[][] = [];
registerEndpoint("/api/vault/items", {
  method: "POST",
  handler: async (event) => {
    const body = await readBody<{
      op: { t: string; name: string; id: number; patch: Record<string, unknown>; parts: { id: number; qty: number }[] };
    }>(event);
    if (body.op.t === "kit") {
      kitParts.push(body.op.parts.map((part) => part.id));
      // a kit's save, refused: the page has to say so and put itself right
      if (!kitSaves) return { ok: false };
      // ...or taken: the piece just added, back as a kit of what it was given
      const parts = body.op.parts.map((p) => ({ ...p, brand: "Brand", name: "Stove", weightMg: 100_000 }));
      const name = listRows.find((r) => r.id === body.op.id)?.name ?? addedNames.at(-1)!;
      return { ok: true, item: { ...entry(body.op.id, name), kind: "kit", ownWeightMg: 0, parts } };
    }
    if (body.op.t === "edit") {
      editedOps.push(body.op);
      if (editHeld) await editHeld;
      const row = listRows.find((r) => r.id === body.op.id);
      return { ok: true, item: { ...row, ...body.op.patch } };
    }
    addedNames.push(body.op.name);
    addedOps.push(body.op);
    if (itemsHeld) await itemsHeld;
    // the row as it landed, the way the real route answers an add
    return { ok: true, item: { ...entry(900 + addedNames.length, body.op.name), brand: undefined } };
  },
});

enableAutoUnmount(afterEach);

/** How many rows the page shows. A registered endpoint's round trip crosses more than
 *  one task, so the page is waited on by what it RENDERS rather than by flushing a
 *  guessed number of turns. */
const rows = (w: ReturnType<typeof mount>) => w.findAll(".vault__row");

/** Mount the page and wait for the load round-trip to put every served row on it. */
async function openPage() {
  const w = mount(GearPage, { attachTo: document.body });
  await vi.waitFor(() => expect(rows(w)).toHaveLength(listRows.length));
  return w;
}

describe("the /gear page's vault calls", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    storage.clear();
    removedIds = [];
    addedNames = [];
    addedOps = [];
    editedOps = [];
    itemsHeld = null;
    editHeld = null;
  });

  it("loads the gear from /api/vault/list rather than erroring", async () => {
    listRows = [entry(1, "Duplex"), entry(2, "Kakwa 40")];
    const w = await openPage();
    // the error line rendering instead of rows is exactly the shipped bug
    expect(w.find('[role="alert"]').exists()).toBe(false);
    expect(rows(w)).toHaveLength(2);
    expect(w.text()).toContain("Duplex");
    expect(w.text()).toContain("Kakwa 40");
  });

  // My Gear has no folders to keep: it groups itself by what each piece is.
  it("groups the gear by kind, Other last, and keeps kits on their own tab", async () => {
    listRows = [
      entry(1, "Widget"),
      { ...entry(2, "Duplex"), commonName: "Tent" },
      { ...entry(3, "Cook kit"), kind: "kit", parts: [] },
    ];
    const w = mount(GearPage, { attachTo: document.body });
    // the Gear tab: the pieces, by kind
    await vi.waitFor(() => expect(rows(w)).toHaveLength(2));
    expect(w.findAll("h2.folder__name").map((h) => h.text())).toEqual(["Shelter", "Other"]);
    // the Kits tab: the kit as a section of its own, named in its heading, and no kinds
    const kitsTab = w.findAll(".modebar__opt").find((b) => b.text().includes("Kits"))!;
    await kitsTab.trigger("click");
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));
    expect(w.get<HTMLInputElement>(".kitsec .folder__name").element.value).toBe("Cook kit");
    expect(w.findAll("h2.folder__name")).toHaveLength(0);
  });

  it("removes a row through /api/vault/remove", async () => {
    listRows = [entry(7, "Duplex")];
    const w = await openPage();
    await w.get('button[aria-label="Remove Brand Duplex from My Gear"]').trigger("click");
    await vi.waitFor(() => expect(rows(w)).toHaveLength(0));
    expect(removedIds).toEqual([7]);
    expect(w.find('[role="alert"]').exists()).toBe(false);
  });

  // Cancel stays live while a save is out. The answer that lands after it is the
  // piece's it was sent for: its row takes it, and the dialog now open on another
  // piece is left exactly as it was.
  it("lands a late save on its own row, not on the dialog opened since", async () => {
    listRows = [entry(1, "Duplex"), entry(2, "Kakwa 40")];
    const w = await openPage();
    const dialog = () => document.querySelector<HTMLElement>(".dlg");
    const nameField = () =>
      [...document.querySelectorAll<HTMLLabelElement>(".dlg label.dlg__field")].find((l) => l.textContent?.includes("Product"))!.querySelector("input")!;
    const saveButton = () => document.querySelector<HTMLButtonElement>(".dlg__actions .btn--primary")!;

    await w.get('button[aria-label="Edit Brand Duplex"]').trigger("click");
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    let land!: () => void;
    editHeld = new Promise((r) => (land = r));
    nameField().value = "Duplex Zip";
    nameField().dispatchEvent(new Event("input"));
    await nextTick();
    saveButton().click();
    await vi.waitFor(() => expect(editedOps).toHaveLength(1));

    // Cancel mid-send, then open the other piece and start typing there
    document.querySelector<HTMLButtonElement>(".dlg__actions .btn--soft")!.click();
    await nextTick();
    await w.get('button[aria-label="Edit Brand Kakwa 40"]').trigger("click");
    await vi.waitFor(() => expect(nameField().value).toBe("Kakwa 40"));
    nameField().value = "Kakwa 55";
    nameField().dispatchEvent(new Event("input"));
    await nextTick();

    land();
    await vi.waitFor(() => expect(rows(w).some((r) => r.text().includes("Duplex Zip"))).toBe(true));
    // the other piece's dialog is still open, still holding what was typed into it
    expect(dialog()).not.toBeNull();
    expect(nameField().value).toBe("Kakwa 55");
    expect(saveButton().textContent?.trim()).toBe("Save");
  });

  // A piece's weight reads in the unit picked for it, the list row's unit picker on /gear:
  // shown at once, saved as an edit, and the stored figure never touched.
  describe("a piece's own weight unit", () => {
    it("reads in the unit picked on its row, and saves the pick", async () => {
      listRows = [entry(1, "Duplex")];
        const w = await openPage();
      const weight = () => rows(w).find((r) => r.text().includes("Duplex"))!.get(".vault__weight").text();
      expect(weight()).toContain("250");
      await w.get('button[aria-label="Weight unit for Brand Duplex"]').trigger("click");
      await nextTick();
      const oz = w.findAll('[role="menuitem"]').find((b) => b.text().trim() === "oz")!;
      await oz.trigger("click");
      await vi.waitFor(() => expect(editedOps).toEqual([{ t: "edit", id: 1, patch: { entryUnit: "oz" } }]));
      expect(weight()).toContain("8.8");
      expect(weight()).toContain("oz");
    });

    // The page has no unit picker of its own, so it shows the unit of the list you work
    // in most recently.
    it("opens in the most recent list's unit, whatever was picked on this page before", async () => {
      onTestFinished(() => void (useMyLists().entries.value = []));
      localStorage.setItem("gear.gear.unit.v1", "oz");
      const list = { editToken: "t", shareCode: "C0DE00000001", slug: "s", title: "L", origin: "created" as const };
      useMyLists().entries.value = [
        { ...list, editToken: "t1", lastOpened: 2, displayUnit: "kg" },
        { ...list, editToken: "t2", lastOpened: 1, displayUnit: "lb" },
      ];
      listRows = [entry(1, "Duplex")];
      const w = await openPage();
      const weight = rows(w).find((r) => r.text().includes("Duplex"))!.get(".vault__weight").text();
      expect(weight).toContain("kg");
    });

    it("keeps the latest pick when an earlier one answers after it", async () => {
      listRows = [entry(1, "Duplex")];
      const w = await openPage();
      const weight = () => rows(w).find((r) => r.text().includes("Duplex"))!.get(".vault__weight").text();
      const pick = async (u: string) => {
        await w.get('button[aria-label="Weight unit for Brand Duplex"]').trigger("click");
        await nextTick();
        await w.findAll('[role="menuitem"]').find((b) => b.text().trim() === u)!.trigger("click");
      };
      // the first pick's save is held; the second's answers at once
      let release!: () => void;
      editHeld = new Promise((r) => (release = () => r()));
      await pick("oz");
      await vi.waitFor(() => expect(editedOps).toHaveLength(1));
      editHeld = null;
      await pick("kg");
      await vi.waitFor(() => expect(editedOps).toHaveLength(2));
      await vi.waitFor(() => expect(weight()).toContain("kg"));
      release();
      await new Promise((r) => setTimeout(r, 50));
      expect(weight()).toContain("kg");
    });
  });

  // "Add gear" opens the edit dialog blank, with a catalog search over the form: one
  // form for adding and correcting (VaultItemModal's `adding`).
  describe("adding gear by hand", () => {
    const filed = entry(1, "Duplex");
    const dialog = () => document.querySelector<HTMLElement>(".dlg");
    const field = (label: string) =>
      [...document.querySelectorAll<HTMLLabelElement>(".dlg label.dlg__field")].find((l) => l.textContent?.includes(label))!.querySelector("input")!;
    const type = async (el: HTMLInputElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event("input"));
      await nextTick();
    };
    const search = () => document.querySelector<HTMLInputElement>(".vault__catalog .ac__input")!;
    const addButton = () => document.querySelector<HTMLButtonElement>(".dlg__actions .btn--primary")!;
    const openForm = async (w: ReturnType<typeof mount>) => {
      await w.get(".vault__add").trigger("click");
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
    };

    it("opens the edit dialog blank, as Add gear, with the cursor in the catalog search", async () => {
      listRows = [filed];
      const w = await openPage();
      await openForm(w);
      expect(dialog()!.querySelector(".t-label")!.textContent).toBe("Add gear");
      expect(field("Product").value).toBe("");
      expect(addButton().disabled).toBe(true);
      await vi.waitFor(() => expect(document.activeElement).toBe(search()));
    });

    // A piece sorts itself into its kind, so the page says where it went, with Undo.
    it("adds what was typed, closes, and says which kind it went to, with Undo", async () => {
      listRows = [filed];
      const w = await openPage();
      await openForm(w);
      await type(field("Product"), "Stove");
      addButton().click();
      await vi.waitFor(() => expect(addedNames).toEqual(["Stove"]));
      await vi.waitFor(() => expect(w.find(".undobar").exists()).toBe(true));
      expect(w.get(".undobar").text()).toContain("Added Stove to Kitchen");
      expect(dialog()).toBeNull();
      expect(rows(w).some((r) => r.text().includes("Stove"))).toBe(true);
    });

    const pickNanoPuff = async () => {
      await type(search(), "nano puff");
      await vi.waitFor(() => expect(document.querySelectorAll('.vault__catalog [role="option"]').length).toBe(1), { timeout: 2_000 });
      document.querySelector('.vault__catalog [role="option"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await vi.waitFor(() => expect(field("Product").value).toBe("Nano Puff Jacket"));
    };

    // A catalog pick fills the form AS that product: the gear type gives a hand-added
    // piece its icon and its kind, and the link goes with it.
    it("fills the form from a catalog pick, and adds it as that product", async () => {
      catalogHits = [NANO_PUFF];
      listRows = [filed];
      const w = await openPage();
      await openForm(w);
      await pickNanoPuff();
      expect(field("Brand").value).toBe("Patagonia");
      expect(field("Gear type").value).toBe("Insulated jacket");
      addButton().click();
      await vi.waitFor(() =>
        expect(addedOps).toEqual([
          expect.objectContaining({
            t: "add",
            brand: "Patagonia",
            name: "Nano Puff Jacket",
            variant: "Men’s Medium",
            commonName: "Insulated jacket",
            catalogItemId: 2106,
            weightMg: 369_000,
          }),
        ]),
      );
    });

    it("keeps a weight you typed over the catalog's", async () => {
      catalogHits = [NANO_PUFF];
      listRows = [filed];
      const w = await openPage();
      await openForm(w);
      await type(field("Weight"), "352");
      await pickNanoPuff();
      addButton().click();
      await vi.waitFor(() => expect(addedOps).toEqual([expect.objectContaining({ catalogItemId: 2106, weightMg: 352_000 })]));
    });

    it("drops the catalog link once the name no longer says that product", async () => {
      catalogHits = [NANO_PUFF];
      listRows = [filed];
      const w = await openPage();
      await openForm(w);
      await pickNanoPuff();
      await type(field("Product"), "My old puffy");
      addButton().click();
      await vi.waitFor(() => expect(addedOps).toHaveLength(1));
      expect(addedOps[0]).not.toHaveProperty("catalogItemId");
    });
  });
});

// A kit's figures are its pieces': the page works them out from the gear it holds, so a
// change to a piece moves every kit that holds it without a reload.
describe("a kit on /gear", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    storage.clear();
    removedIds = [];
    addedNames = [];
    kitSaves = false;
    kitParts = [];
  });
  const stove = { ...entry(1, "Stove"), weightMg: 100_000 };
  const pot = { ...entry(2, "Pot"), weightMg: 250_000 };
  const kit: VaultEntry = {
    ...entry(3, "Cook kit"),
    kind: "kit",
    ownWeightMg: 0,
    weightMg: 350_000,
    parts: [
      { id: 1, qty: 1, brand: "Brand", name: "Stove", weightMg: 100_000 },
      { id: 2, qty: 1, brand: "Brand", name: "Pot", weightMg: 250_000 },
    ],
  };
  const kitsTab = (w: ReturnType<typeof mount>) => w.findAll(".modebar__opt").find((b) => b.text().includes("Kits"))!;
  const total = (w: ReturnType<typeof mount>) => w.get(".kitsec__total").text();

  it("stops counting a piece put away on the Gear tab", async () => {
    listRows = [stove, pot, kit];
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(rows(w)).toHaveLength(2));
    await w.get('button[aria-label="Remove Brand Stove from My Gear"]').trigger("click");
    await vi.waitFor(() => expect(rows(w)).toHaveLength(1));
    await kitsTab(w).trigger("click");
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));
    expect(total(w)).toBe("250 g");
    expect(w.get(".kitsec").text()).toContain("· removed");
  });

  // A kit's items are rows of gear like any other, class mark included. The section
  // passes the row no `marks`, and a Boolean prop left out reads false: the column the
  // Food tab asks to drop went from every kit as well.
  it("draws an item's worn or consumable mark on the Kits tab", async () => {
    listRows = [{ ...stove, classification: "worn" }, pot, kit];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec .vault__row")).toHaveLength(2));
    // the column on every row, so the weights beside it line up; the mark on the worn one
    expect(w.findAll(".kitsec .vault__cls")).toHaveLength(2);
    expect(w.findAll('.kitsec .vault__cls [title="Worn"]')).toHaveLength(1);
  });

  it("says a kit's save failed, rather than the reload behind it wiping the message", async () => {
    listRows = [stove, pot, kit];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));
    await w.get('button[aria-label="Take Pot out of Brand Cook kit"]').trigger("click");
    await vi.waitFor(() => expect(w.find('[role="alert"]').exists()).toBe(true));
    expect(w.get('[role="alert"]').text()).toContain("Couldn’t save the kit");
    // and the reload put the kit back as the vault has it
    await vi.waitFor(() => expect(total(w)).toBe("350 g"));
  });

  // A change's failure and the offline line are two facts, and offline used to show only
  // the second: the failure went unsaid.
  it("still says a change failed when the reload behind it finds the connection gone", async () => {
    listRows = [stove, pot, kit];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));
    listFails = true;
    try {
      await w.get('button[aria-label="Take Pot out of Brand Cook kit"]').trigger("click");
      await vi.waitFor(() => expect(w.text()).toContain("Offline · last updated"));
      expect(w.get('[role="alert"]').text()).toContain("Couldn’t save the kit");
      // and offline the kit is still there, but can't be changed any further: its
      // controls stand down (kept in place, so nothing shifts)
      expect(w.findAll(".kitsec")).toHaveLength(1);
      expect(w.get(".kitsec").text()).toContain("Pot");
      expect(w.findAll(".kitsec .vault__row").every((r) => r.classes("is-readonly"))).toBe(true);
      expect(w.find('input[placeholder="Add an item"]').exists()).toBe(false);
    } finally {
      listFails = false;
    }
  });

  it("keeps the kits in their own order whatever the Gear tab is sorted by", async () => {
    const light = { ...kit, id: 4, name: "Fire kit", normKey: "brand|fire kit|", weightMg: 100_000, parts: [kit.parts![0]!] };
    listRows = [stove, pot, kit, light];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(2));
    const names = () => w.findAll<HTMLInputElement>(".kitsec .folder__name").map((i) => i.element.value);
    const before = names();
    await w.findAll(".modebar__opt").find((b) => b.text().includes("Items"))!.trigger("click");
    await w.get(".vault__view .optmenu__btn").trigger("click");
    await w.findAll(".menu__item").find((b) => b.text().includes("Lightest"))!.trigger("click");
    await kitsTab(w).trigger("click");
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(2));
    expect(names()).toEqual(before);
  });

  // A new kit is a draft until its first item goes in, and the saved kit is a different
  // section from the draft's: the field you were typing in is gone. Focus fell to the
  // page there, and the second item typed went nowhere.
  it("keeps the cursor in a new kit once its first item has made it", async () => {
    listRows = [stove, pot, kit];
    storage.set("gear.vault.tab.v1", "kits");
    kitSaves = true;
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));

    await w.get(".vault__addkit button").trigger("click");
    const name = w.get<HTMLInputElement>(".vault__addkit input");
    name.element.value = "Sleep kit";
    await name.trigger("keydown", { key: "Enter" });
    // the draft's section, with the cursor on its "Add an item"
    const draftAdd = await vi.waitFor(() => w.get<HTMLInputElement>('[data-kit-add="-1"]'));
    await vi.waitFor(() => expect(document.activeElement).toBe(draftAdd.element));

    await draftAdd.setValue("Stove");
    await draftAdd.trigger("keydown", { key: "Enter" });
    // the piece and the kit are made, and the kit's own section stands where the draft's did
    await vi.waitFor(() => expect(w.find('[data-kit-add="901"]').exists()).toBe(true));
    expect(w.find('[data-kit-add="-1"]').exists()).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(w.get('[data-kit-add="901"]').element));
  });

  // The choices under "Add an item" are a listbox the field owns, as a list's suggestions
  // are: one row lit, the arrows move it, and Enter takes the lit one. Enter used to take
  // the first whatever you had arrowed to, because nothing could be arrowed to.
  it("takes the choice the arrows are on, not always the first", async () => {
    const lamp = entry(5, "Lamp");
    const lantern = entry(6, "Lantern");
    listRows = [stove, pot, kit, lamp, lantern];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));

    const add = w.get<HTMLInputElement>('[data-kit-add="3"]');
    add.element.focus();
    await add.setValue("La");
    const options = () => w.findAll('.kitsec__menu [role="option"]');
    await vi.waitFor(() => expect(options()).toHaveLength(2));
    expect(add.attributes("aria-expanded")).toBe("true");
    // the first is lit, and is what the field points at
    expect(options()[0]!.attributes("aria-selected")).toBe("true");
    expect(add.attributes("aria-activedescendant")).toBe(options()[0]!.attributes("id"));

    await add.trigger("keydown", { key: "ArrowDown" });
    expect(options()[1]!.attributes("aria-selected")).toBe("true");
    expect(add.attributes("aria-activedescendant")).toBe(options()[1]!.attributes("id"));
    const second = options()[1]!.text().includes("Lantern") ? lantern.id : lamp.id;

    await add.trigger("keydown", { key: "Enter" });
    await vi.waitFor(() => expect(kitParts).toHaveLength(1));
    expect(kitParts[0]).toEqual([1, 2, second]);
  });

  // An input method's Enter confirms the word being composed (in Japanese, say), and is
  // no pick: a list's add row leaves it to the input method (ItemInput), and so does a
  // kit's.
  it("leaves an Enter that confirms a composition to the input method", async () => {
    const lamp = entry(5, "Lamp");
    listRows = [stove, pot, kit, lamp];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));

    const add = w.get<HTMLInputElement>('[data-kit-add="3"]');
    add.element.focus();
    await add.setValue("La");
    await vi.waitFor(() => expect(w.findAll('.kitsec__menu [role="option"]')).toHaveLength(1));
    await add.trigger("keydown", { key: "Enter", isComposing: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(kitParts).toEqual([]);
    // the choice is still there to take once the word is in
    await add.trigger("keydown", { key: "Enter" });
    await vi.waitFor(() => expect(kitParts).toEqual([[1, 2, lamp.id]]));
  });

  // Spaces alone are no search: the kits all still list, so the way to make another
  // stays at their foot. It went, where every other gate on the page trims the query.
  it("keeps New kit under the kits when the search holds only spaces", async () => {
    listRows = [stove, pot, kit];
    storage.set("gear.vault.tab.v1", "kits");
    const w = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(w.findAll(".kitsec")).toHaveLength(1));
    expect(w.find(".vault__addkit").exists()).toBe(true);

    await w.get(".sf__input").setValue("   ");
    expect(w.findAll(".kitsec")).toHaveLength(1);
    expect(w.find(".vault__addkit").exists()).toBe(true);

    // a real search still takes it away, as before
    await w.get(".sf__input").setValue("cook");
    expect(w.find(".vault__addkit").exists()).toBe(false);
  });

  // What moves and how is tests/rowFold's; here, that the page asks for it.
  describe("what a removal moves", () => {
    type Glide = [text: string, from: unknown];
    let glides: Glide[];
    const names = () => glides.map(([text]) => text);
    beforeEach(() => {
      glides = [];
      // a case before may have left the keyboard in charge, which moves nothing
      window.dispatchEvent(new Event("pointerdown"));
      Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
        if (frames[0]!.translate) glides.push([this.textContent!, frames[0]!.translate]);
        return { finished: new Promise(() => {}), cancel() {} } as unknown as Animation;
      } as typeof Element.prototype.animate;
      // a line for each row in the page, one under the other
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const at = [...document.querySelectorAll("main li:not([inert])")].indexOf(this);
        const top = Math.max(at, 0) * 40;
        return { top, bottom: top + 40, height: 40, left: 0, width: 300 } as DOMRect;
      });
    });
    afterEach(() => {
      delete (Element.prototype as { animate?: unknown }).animate;
    });

    it("closes the rows under a removed piece, and opens them for Undo", async () => {
      listRows = [entry(1, "Alpha"), entry(2, "Bravo")];
      const w = await openPage();
      await w.get('button[aria-label="Remove Brand Alpha from My Gear"]').trigger("click");
      await vi.waitFor(() => expect(glides).toHaveLength(1));
      expect(glides[0]![0]).toContain("Bravo");
      expect(glides[0]![1]).toBe("0 40px");
      glides = [];
      await w.get(".undobar__btn").trigger("click");
      await vi.waitFor(() => expect(glides).toHaveLength(1));
      expect(glides[0]![0]).toContain("Bravo");
      expect(glides[0]![1]).toBe("0 -40px");
    });

    it("leaves nothing fading over the empty page when the last piece goes", async () => {
      listRows = [entry(1, "Alpha")];
      const w = await openPage();
      await w.get('button[aria-label="Remove Brand Alpha from My Gear"]').trigger("click");
      await vi.waitFor(() => expect(w.find(".page__mark").exists()).toBe(true));
      expect(document.querySelector("main .vault__row")).toBeNull();
    });

    it("closes a kit over an item taken out of it, and opens it for Undo", async () => {
      listRows = [stove, pot, kit];
      kitSaves = true;
      storage.set("gear.vault.tab.v1", "kits");
      const w = mount(GearPage, { attachTo: document.body });
      await vi.waitFor(() => expect(w.findAll(".kitsec .vault__row")).toHaveLength(2));
      await w.get('button[aria-label="Take Stove out of Brand Cook kit"]').trigger("click");
      expect(names()).toEqual([expect.stringContaining("Pot")]);
      await vi.waitFor(() => expect(w.find(".undobar__btn").exists()).toBe(true));
      glides = [];
      await w.get(".undobar__btn").trigger("click");
      await vi.waitFor(() => expect(names()).toEqual([expect.stringContaining("Pot")]));
    });
  });
});

describe("the /gear page's words and names", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    storage.clear();
  });

  it("puts a row's whole name in its title, for when the row clips it", async () => {
    listRows = [{ ...entry(1, "Ether Light XT Insulated Air Sleeping Mat"), variant: "Regular Wide" }];
    const w = await openPage();
    expect(w.get(".gear__name").attributes("title")).toBe("Brand Ether Light XT Insulated Air Sleeping Mat Regular Wide");
  });

  it("searches and sorts your gear, and the sort trigger says the order it shows", async () => {
    listRows = [entry(1, "Tent"), entry(2, "Quilt")];
    const w = await openPage();
    const search = w.get(".vault__searchwrap input");
    expect(search.attributes("placeholder")).toBe("Search");
    expect(search.attributes("aria-label")).toBe("Search");

    // an aria-label replaces the trigger's contents, so it has to carry the order too
    const sort = w.get(".vault__view .optmenu__btn");
    expect(sort.text()).toBe("By kind");
    expect(sort.attributes("aria-label")).toBe("By kind, change how your gear is sorted");
    await sort.trigger("click");
    expect(w.get(".vault__view [role='menu']").attributes("aria-label")).toBe("Sort your gear");
    await w.findAll(".menu__item").find((b) => b.text().includes("Heaviest"))!.trigger("click");
    expect(sort.attributes("aria-label")).toBe("Heaviest, change how your gear is sorted");
  });

  it("offers Sharing only when there is gear to share", async () => {
    listRows = [entry(1, "Tent")];
    const w = await openPage();
    expect(w.find("[aria-label='Sharing']").exists()).toBe(true);
    w.unmount();

    listRows = [];
    const empty = mount(GearPage, { attachTo: document.body });
    await vi.waitFor(() => expect(empty.find(".page__mark").exists()).toBe(true));
    expect(empty.find("[aria-label='Sharing']").exists()).toBe(false);
  });

  it("opens the feedback box from the ⋯ menu", async () => {
    listRows = [entry(1, "Tent")];
    const w = await openPage();
    useFeedback().close();
    await w.get(".menu__btn[aria-label='More actions']").trigger("click");
    await w.findAll('[role="menuitem"]').find((r) => r.text() === "Send feedback…")!.trigger("click");
    expect(useFeedback().state.open).toBe(true);
    useFeedback().close();
  });
});
