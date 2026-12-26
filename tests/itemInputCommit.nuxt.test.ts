// What the name field commits, on a list's row and in /gear's add row (its pick mode).
//
// Typing a product's full name and tabbing away links it, the way picking it from the
// menu would: the CSV import already links the same text word for word, and a typed
// row that spells a catalog product exactly was an unlinked shadow of it, with no
// weight and no live name. Only what the menu already fetched: no request of its own.
//
// Mounted because the decision reads two live result lists (the vault's and the
// catalog's, debounced 140ms behind the keystroke) at the moment focus leaves, and
// that timing is the case: results in hand link, results not yet in hand commit free
// text as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ItemInput from "~/components/ItemInput.vue";
import { typeInto } from "./helpers/dom";
import type { NameCommit } from "~/composables/useCatalogSearch";

// what the two halves of the menu answer with: nothing, unless a case says
let catalogHits: Record<string, unknown>[] = [];
let vaultHits: Record<string, unknown>[] = [];
/** set by a case that holds My Gear's half back until it says */
let vaultHeld: Promise<void> | undefined;
registerEndpoint("/api/catalog/search", () => ({ results: catalogHits }));
registerEndpoint("/api/catalog/use", { method: "POST", handler: () => ({ ok: true }) });
mockNuxtImport("useVaultAccess", () => () => ({
  hasVault: ref(true),
  vaultKnown: ref(true),
  vaultFetch: async () => {
    await vaultHeld;
    return { results: vaultHits };
  },
}));

enableAutoUnmount(afterEach);
beforeEach(() => {
  catalogHits = [];
  vaultHits = [];
  vaultHeld = undefined;
});

const LONG = { id: 1, brand: "Zpacks", name: "Duplex", variant: "Long", weightMg: 560_000, verified: true, categoryHint: "shelter" };
const REGULAR = { id: 2, brand: "Zpacks", name: "Duplex", variant: "Regular", weightMg: 545_000, verified: true, categoryHint: "shelter" };
const PLEX = { id: 3, brand: "Zpacks", name: "Plex Solo", variant: null, weightMg: 411_000, verified: true, categoryHint: "shelter" };

function mountInput(mode?: "pick") {
  const w = mount(ItemInput, { props: { unit: "g", mode }, attachTo: document.body });
  const input = w.find<HTMLInputElement>("input").element;
  return {
    w,
    input,
    commits: () => (w.emitted("commit") ?? []).map((e) => e[0] as NameCommit),
    submits: () => (w.emitted("submit") ?? []).length,
  };
}

/** Type as a person does, then wait for the menu to have answered. */
async function typeAndSettle(w: ReturnType<typeof mount>, input: HTMLInputElement, text: string) {
  typeInto(input, text);
  await vi.waitFor(() => expect(w.findAll('[role="option"]').length).toBeGreaterThan(0), { timeout: 2_000 });
}
const blur = (w: ReturnType<typeof mount>) => w.find(".ac").trigger("focusout", { relatedTarget: document.body });

describe("a product name typed in full", () => {
  it("links on blur, exactly as picking it would", async () => {
    catalogHits = [LONG, REGULAR, PLEX];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplex Long");
    await blur(w);
    expect(commits()).toEqual([expect.objectContaining({ name: "Duplex", brand: "Zpacks", variant: "Long", catalogItemId: 1, weightMg: 560_000 })]);
  });

  // a version sits inside its product's row now, so that row is what lights; Enter on
  // it takes the version the text names, with no step to walk
  it("points the menu at the product as soon as the results settle, and Enter takes the version typed", async () => {
    catalogHits = [PLEX, LONG, REGULAR];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplex Long");
    const lit = w.findAll('[role="option"]').filter((o) => o.classes("is-active"));
    expect(lit).toHaveLength(1);
    expect(lit[0]!.text()).toContain("Duplex");
    expect(input.getAttribute("aria-activedescendant")).toBe(lit[0]!.attributes("id"));
    await w.find("input").trigger("keydown", { key: "Enter" });
    expect(commits()).toEqual([expect.objectContaining({ catalogItemId: 1, variant: "Long" })]);
  });

  it("points at the product when its name alone is typed, and Enter opens its versions", async () => {
    catalogHits = [PLEX, LONG, REGULAR];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplex");
    const lit = w.findAll('[role="option"].is-active');
    expect(lit).toHaveLength(1);
    expect(lit[0]!.text()).toContain("2 versions");
    await w.find("input").trigger("keydown", { key: "Enter" });
    expect(commits()).toEqual([]);
    await vi.waitFor(() => expect(w.findAll(".ac__product")).toHaveLength(1));
  });

  it("points at nothing on a near miss", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duple");
    expect(w.findAll('[role="option"].is-active')).toHaveLength(0);
  });

  it("links brand + model when the product has no sizes", async () => {
    catalogHits = [LONG, REGULAR, PLEX];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "zpacks plex solo");
    await blur(w);
    expect(commits()).toEqual([expect.objectContaining({ catalogItemId: 3 })]);
  });

  it("stays free text when two sizes answer to the same name", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplex");
    await blur(w);
    expect(commits()).toEqual([{ name: "Zpacks Duplex", weight: undefined, classification: undefined }]);
  });

  it("stays free text on a near miss", async () => {
    catalogHits = [LONG, REGULAR, PLEX];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplx Long");
    await blur(w);
    expect(commits()[0]!.catalogItemId).toBeUndefined();
    expect(commits()[0]!.name).toBe("Zpacks Duplx Long");
  });

  it("prefers your own gear, with your weight", async () => {
    catalogHits = [LONG];
    vaultHits = [{ id: 9, brand: "Zpacks", name: "Duplex", variant: "Long", weightMg: 571_000, catalogItemId: 1, normKey: "zpacks duplex long" }];
    const { w, input, commits } = mountInput();
    await typeAndSettle(w, input, "Zpacks Duplex Long");
    await blur(w);
    expect(commits()).toEqual([expect.objectContaining({ fromVault: true, weightMg: 571_000, catalogItemId: 1 })]);
  });

  // "water 2 L" tabbed away from is the water row at that volume, as the menu's water
  // option makes it; before, only the menu path read the volume
  it("makes the water row from a typed water phrase on blur", async () => {
    const { w, input, commits } = mountInput();
    typeInto(input, "water 2 L");
    await blur(w);
    expect(commits()).toEqual([{ name: "Water", weightMg: 2_000_000, classification: "consumable" }]);
  });

  // the search is 140ms behind the keystroke; a tab faster than that has nothing to
  // link against, and the row is what it always was: free text
  it("commits free text when the menu has not answered yet", async () => {
    catalogHits = [LONG, REGULAR, PLEX];
    const { w, input, commits } = mountInput();
    typeInto(input, "Zpacks Duplex Long");
    await blur(w);
    expect(commits()).toEqual([{ name: "Zpacks Duplex Long", weight: undefined, classification: undefined }]);
  });
});

// /gear's add row uses this field in its pick mode, narrower two ways. Catalog-only:
// the add row adds TO My Gear, so offering your own gear back would only offer a
// duplicate, and water isn't gear. Pick-only: the row is a name AND a weight, so the
// list row's commit-on-blur would fire on tabbing across to the weight; typed text
// waits for the form's submit instead, and only a pick commits.
describe("the add row's name field: the catalog only, and only picks commit", () => {
  const MINE = { id: 9, brand: "Zpacks", name: "Duplex", variant: "Mine", weightMg: 600_000, normKey: "zpacksduplexmine", timesSeen: 1, lastUsedAt: "", createdAt: "" };

  it("offers the catalog and never your own gear", async () => {
    catalogHits = [LONG, REGULAR];
    vaultHits = [MINE];
    const { w, input } = mountInput("pick");
    await typeAndSettle(w, input, "duplex");
    // give the vault half the same debounce it would need to land, had it been asked
    await new Promise((r) => setTimeout(r, 300));
    const opts = w.findAll('[role="option"]').map((o) => o.text());
    // the Duplex, once (its two sizes are behind the row)
    expect(opts).toHaveLength(1);
    expect(opts.join(" ")).not.toContain("Mine");
    expect(w.text()).not.toContain("My Gear");
  });

  it("lights a suggestion the mouse moves over, and not one that opened under it", async () => {
    catalogHits = [LONG];
    const { w, input } = mountInput("pick");
    await typeAndSettle(w, input, "duplex");
    const opt = w.get('[role="option"]');
    const over = async (movementX: number) => {
      // the DOM here drops movementX from a mouse event's init
      for (const type of ["mouseenter", "mousemove"]) opt.element.dispatchEvent(Object.defineProperty(new MouseEvent(type, { bubbles: true }), "movementX", { value: movementX }));
      await w.vm.$nextTick();
      return opt.attributes("aria-selected");
    };
    expect(await over(0)).not.toBe("true");
    expect(await over(3)).toBe("true");
  });

  it("lights the last suggestion on the first press up, and the first on the press down after it", async () => {
    catalogHits = [LONG, { ...LONG, id: 3, name: "Triplex" }, { ...LONG, id: 4, name: "Plex Solo" }];
    const { w, input } = mountInput("pick");
    await typeAndSettle(w, input, "plex");
    const lit = () => w.findAll('[role="option"]').findIndex((o) => o.attributes("aria-selected") === "true");
    const count = w.findAll('[role="option"]').length;
    expect(count).toBeGreaterThan(2);
    expect(lit()).toBe(-1);
    await w.find("input").trigger("keydown", { key: "ArrowUp" });
    expect(lit()).toBe(count - 1);
    await w.find("input").trigger("keydown", { key: "ArrowDown" });
    expect(lit()).toBe(0);
  });

  it("offers no water row", async () => {
    const { w, input } = mountInput("pick");
    typeInto(input, "water 1 L");
    await new Promise((r) => setTimeout(r, 300));
    expect(w.findAll('[role="option"]')).toHaveLength(0);
  });

  it("commits nothing when focus leaves, so tabbing to the weight keeps the text", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input, commits } = mountInput("pick");
    await typeAndSettle(w, input, "Zpacks Duplex");
    await blur(w);
    expect(commits()).toEqual([]);
    expect(input.value).toBe("Zpacks Duplex");
  });

  it("hands Enter on typed text to the form", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input, commits, submits } = mountInput("pick");
    await typeAndSettle(w, input, "Zpacks Duple");
    await w.find("input").trigger("keydown", { key: "Enter" });
    expect(submits()).toBe(1);
    expect(commits()).toEqual([]);
  });

  // a product's own name is the menu's to answer: Enter opens its versions, and the
  // form is not submitted with a name that still has a size to choose
  it("opens the versions on Enter when the text is a product sold in several", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input, commits, submits } = mountInput("pick");
    await typeAndSettle(w, input, "Zpacks Duplex");
    await w.find("input").trigger("keydown", { key: "Enter" });
    expect(submits()).toBe(0);
    expect(commits()).toEqual([]);
    await vi.waitFor(() => expect(w.findAll(".ac__product")).toHaveLength(1));
    expect(w.findAll('[role="option"]').map((o) => o.find(".ac__size").text())).toEqual(["Long", "Regular"]);
  });

  it("still links a product typed in full", async () => {
    catalogHits = [LONG, REGULAR];
    const { w, input, commits, submits } = mountInput("pick");
    await typeAndSettle(w, input, "Zpacks Duplex Long");
    await w.find("input").trigger("keydown", { key: "Enter" });
    expect(commits()).toEqual([expect.objectContaining({ catalogItemId: 1, variant: "Long" })]);
    expect(submits()).toBe(0);
  });

  it("reports the text as it is typed, for the form to submit", async () => {
    const { w, input } = mountInput("pick");
    typeInto(input, "Homemade stuff sack");
    await vi.waitFor(() => expect(w.emitted("draft")?.at(-1)).toEqual(["Homemade stuff sack"]));
  });
});

// The menu's two halves answer independently, and My Gear's rows go above the catalog's.
// `active` is an index, so the second answer landing used to shift what it pointed at:
// the exact product lit, then the row that arrived above it lit instead, and Enter took
// that row while Tab took the product. A pointer stays with its row.
describe("a pointer on the menu while the other half answers", () => {
  const SHEET = { id: 9, brand: "Zpacks", name: "Plex Solo Groundsheet", weightMg: 100_000, normKey: "x", catalogItemId: null, timesSeen: 1 };

  const lit = (w: ReturnType<typeof mount>) => w.findAll('[role="option"].is-active').map((o) => o.text());

  /** Type a name with the catalog answering first and My Gear held back. */
  async function typed(text: string, vaultRows: Record<string, unknown>[]) {
    let answer = () => {};
    vaultHeld = new Promise<void>((r) => (answer = r));
    vaultHits = vaultRows;
    catalogHits = [PLEX];
    const w = mount(ItemInput, { props: { unit: "g" }, attachTo: document.body });
    const input = w.find<HTMLInputElement>("input").element;
    typeInto(input, text);
    await vi.waitFor(() => expect(lit(w)).toHaveLength(1), { timeout: 2_000 });
    return { w, input, answer };
  }

  it("stays on the product it was set on, so Enter takes what Tab would", async () => {
    const { w, input, answer } = await typed("Zpacks Plex Solo", [SHEET]);
    expect(lit(w)[0]).not.toContain("Groundsheet");

    answer();
    await vi.waitFor(() => expect(w.findAll('[role="option"]')).toHaveLength(2), { timeout: 2_000 });
    await nextTick();
    expect(lit(w)).toHaveLength(1);
    expect(lit(w)[0]).not.toContain("Groundsheet");
    expect(input.getAttribute("aria-activedescendant")).toBe(w.get('[role="option"].is-active').attributes("id"));

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await nextTick();
    const commits = (w.emitted("commit") ?? []).map((e) => e[0] as NameCommit);
    expect(commits).toEqual([expect.objectContaining({ name: "Plex Solo", catalogItemId: 3 })]);
  });

  it("moves onto your own copy when it replaces the catalog's row", async () => {
    const yours = { ...SHEET, name: "Plex Solo", brand: "Zpacks", catalogItemId: 3 };
    const { w, answer } = await typed("Zpacks Plex Solo", [yours]);

    answer();
    await vi.waitFor(() => expect(w.find(".ac__row, [role=option]").text()).toContain("100"), { timeout: 2_000 });
    await nextTick();
    expect(w.findAll('[role="option"]')).toHaveLength(1);
    expect(lit(w)).toHaveLength(1);
  });

  it("lets go when the row it was on has left the menu and nothing else is the match", async () => {
    const { w, answer } = await typed("Zpacks Plex Solo", [
      { ...SHEET, catalogItemId: 3, name: "Something else" },
    ]);

    answer();
    await vi.waitFor(() => expect(w.text()).toContain("Something else"), { timeout: 2_000 });
    await nextTick();
    expect(lit(w)).toEqual([]);
  });
});
