// What the list's My Gear pane shows of the gear it loads: brands, weights, and what its
// search found on the other tabs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount } from "@vue/test-utils";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { openPane, paneController } from "./helpers/vaultPane";

/** what My Gear holds, per suite */
let held: Record<string, unknown>[] = [];
mockNuxtImport("useVaultAccess", () => () => ({
  hasVault: ref(true),
  vaultFetch: async () => ({ items: held }),
}));
mockNuxtImport("useGearList", () => () => paneController());
mockNuxtImport("useItemDnd", () => () => ({ startInsert: vi.fn(), dragId: ref(null) }));

enableAutoUnmount(afterEach);

// A piece whose name opens with its brand ("Goldwin 0 3L Jacket" under Goldwin) drew no
// brand at all, so its whole name wore the name's ink beside neighbours whose brand was
// grey. The brand is drawn once either way: from the name's own opening words there.
describe("a brand in the My Gear pane", () => {
  beforeEach(() => {
    held = [
      { id: 1, brand: "Goldwin", name: "MT Gany Light Tapered Pants", variant: "Medium", commonName: "Hiking pants", weightMg: 171_000, normKey: "goldwin|mt gany light tapered pants|" },
      { id: 2, brand: "Goldwin", name: "Goldwin 0 3L Jacket", commonName: "Rain jacket", weightMg: 420_000, normKey: "goldwin|goldwin 0 3l jacket|" },
    ];
  });

  it("is drawn once, in its own element, whether or not the name repeats it", async () => {
    const pane = await openPane();
    // the brand's element, then the name's, a space apart in the text (the next test)
    const rows = pane.findAll(".gear__name").map((n) => [n.find(".gear__brand").text(), n.find(".gear__brand + span").text()]);
    expect(rows).toContainEqual(["Goldwin", "MT Gany Light Tapered Pants"]);
    expect(rows).toContainEqual(["Goldwin", "0 3L Jacket"]);
    for (const name of pane.findAll(".gear__name")) expect(name.attributes("title")).not.toContain("Goldwin Goldwin");
  });

  // the gaps are spaces in the text, not margins, so a selected row copies as it reads
  it("reads with its spaces in the text", async () => {
    const pane = await openPane();
    const names = pane.findAll(".gear__name").map((n) => n.element.textContent);
    expect(names).toContain("Goldwin MT Gany Light Tapered Pants · Medium");
    expect(names).toContain("Goldwin 0 3L Jacket");
  });
});

// The My Gear pane printed "10g": the space before the unit was written in the template,
// at the head of an element, where Vue's whitespace condensing drops it. The gap is a
// margin on the unit now, the page row's own 0.25ch.
describe("a weight in the My Gear pane", () => {
  it("keeps its unit in an element of its own, for the stylesheet to set off from the figure", async () => {
    held = [{ id: 1, name: "Duplex", commonName: "Tent", weightMg: 10_000, normKey: "|duplex|" }];
    const pane = await openPane();
    const weight = pane.get(".vp__w");
    expect(weight.element.firstChild?.textContent).toBe("10");
    expect(weight.get(".vp__unit").text()).toBe("g");
  });
});

// The panel's search names the other tabs it matched, and following one takes the
// words along. The rule itself (matchesElsewhere) is pinned in vaultView.test.ts; what
// only the panel can get wrong is the hand-off, because it keeps one query per tab:
// a switch that dropped the words would land you on Food searching for nothing.
describe("the panel's search across tabs", () => {
  beforeEach(() => {
    held = [
      { id: 1, name: "Duplex", commonName: "Tent", weightMg: 539_000, normKey: "|duplex|" },
      { id: 2, brand: "Clif", name: "Nut Butter Bar", commonName: "Energy bar", kcal: 228, weightMg: 50_000, normKey: "clif|nut butter bar|" },
      { id: 3, brand: "Clif", name: "Bloks", commonName: "Energy chews", kcal: 200, weightMg: 60_000, normKey: "clif|bloks|" },
      // gear that shares the brand word, so a search can match on two tabs at once
      { id: 4, brand: "Clif", name: "Bar bag", commonName: "Stuff sack", weightMg: 20_000, normKey: "clif|bar bag|" },
    ];
  });

  it("says where else a miss matched, and following it keeps the words", async () => {
    const pane = await openPane();
    await pane.find("input").setValue("bloks");
    const note = pane.find(".vp__note");
    expect(note.text()).toContain("Nothing here matches “bloks”.");
    const go = note.find("button");
    expect(go.text()).toBe("1 on Food");

    await go.trigger("click");
    await nextTick();
    expect(pane.find(".vp__tab.is-active").text()).toBe("Food");
    expect((pane.find("input").element as HTMLInputElement).value).toBe("bloks");
    expect(pane.findAll(".vp__add").map((b) => b.text())).toEqual([expect.stringContaining("Bloks")]);
  });

  it("names the other tab under results too, and says nothing when there is none", async () => {
    const pane = await openPane();
    await pane.find("input").setValue("clif");
    expect(pane.findAll(".vp__add").map((b) => b.text())).toEqual([expect.stringContaining("Bar bag")]);
    expect(pane.find(".vp__note").text()).toBe("Also 2 on Food");

    await pane.find("input").setValue("duplex");
    expect(pane.find(".vp__note").exists()).toBe(false);
  });
});

describe("the panel's tabs from the keyboard", () => {
  it("are one tab stop, and the arrows move and wrap inside it", async () => {
    const pane = await openPane();
    const tabs = () => pane.findAll<HTMLButtonElement>('[role="tab"]');
    const stops = () => tabs().filter((t) => t.attributes("tabindex") === "0").map((t) => t.text());
    expect(stops()).toEqual(["Items"]);

    tabs()[0]!.element.focus();
    await tabs()[0]!.trigger("keydown", { key: "ArrowLeft" });
    await nextTick();
    const last = tabs().at(-1)!;
    expect(last.attributes("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(last.element);
    expect(stops()).toEqual([last.text()]);
  });
});
