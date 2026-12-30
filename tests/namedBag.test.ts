// A bag that holds things: the person's own name for it ("Electronics bag") over the
// product it is, which stays the row's. Each surface that names a row reads the person's
// name and still says which bag it is.
import { describe, expect, it } from "vitest";
import { applyOps, type Op } from "../shared/ops";
import { summarizeOps } from "../shared/changeSummary";
import { csvToListData, listToCsv } from "../shared/exporters/csv";
import { listToMarkdown } from "../shared/exporters/markdown";
import { kitFromGroup } from "../shared/vaultKit";
import { isBag, productUnderName, shownName } from "../shared/weights";
import { describeList } from "../server/utils/mcp";
import type { ListSnapshot } from "../shared/types";
import { blankList, item } from "./helpers/list";

const sack = (over = {}) =>
  item({ id: "sack", brand: "Sea to Summit", name: "Ultra-Sil Stuff Sack", commonName: "Stuff sack", unitWeightMg: 16_000, catalogItemId: 7, groupName: "Electronics bag", ...over });
const cable = item({ id: "cable", name: "Cable", parentId: "sack", unitWeightMg: 20_000, sortOrder: 1 });
/** the list with one edit made */
const after = (snap: ListSnapshot, op: Op): ListSnapshot => ({ ...snap, ...applyOps(snap, [op]) });
const list = () => blankList({ items: [sack(), cable] });

describe("a bag's own name", () => {
  it("leads, with the product under it, and an unnamed bag is its product", () => {
    expect(shownName(sack())).toBe("Electronics bag");
    expect(productUnderName(sack())).toBe("Sea to Summit Ultra-Sil Stuff Sack");
    expect(shownName(sack({ groupName: undefined }))).toBe("Sea to Summit Ultra-Sil Stuff Sack");
    expect(productUnderName(sack({ groupName: undefined }))).toBe("");
  });

  it("leaves the product, its link and its weight alone when set or cleared", () => {
    const named = after(blankList({ items: [sack({ groupName: undefined })] }), { t: "updateItem", id: "sack", patch: { groupName: "Poop kit" } });
    expect(named.items[0]).toMatchObject({ groupName: "Poop kit", name: "Ultra-Sil Stuff Sack", catalogItemId: 7, unitWeightMg: 16_000 });
    const cleared = after(named, { t: "updateItem", id: "sack", patch: { groupName: "" } });
    expect(cleared.items[0]!.groupName).toBeUndefined();
    expect(cleared.items[0]!.name).toBe("Ultra-Sil Stuff Sack");
  });

  it("becomes the row's name when the product goes", () => {
    const next = after(list(), { t: "updateItem", id: "sack", patch: { name: "" } });
    expect(next.items[0]).toMatchObject({ name: "Electronics bag", unitWeightMg: 16_000 });
    expect(next.items[0]!.groupName).toBeUndefined();
    expect(next.items[0]!.brand).toBeUndefined();
  });

  it("round-trips through CSV, with the rows still inside", () => {
    const back = csvToListData(listToCsv(list())).items;
    const bag = back.find((i) => i.groupName)!;
    expect(bag).toMatchObject({ groupName: "Electronics bag", name: "Ultra-Sil Stuff Sack", brand: "Sea to Summit", unitWeightMg: 16_000 });
    expect(back.find((i) => i.name === "Cable")!.parentId).toBe(bag.id);
  });

  it("is said with the product in Markdown, to an assistant, and in the history", () => {
    expect(listToMarkdown(list())).toContain("Electronics bag (Sea to Summit Ultra-Sil Stuff Sack)");
    const folders = describeList(list(), "https://mahonia.app").folders as { items: Record<string, unknown>[] }[];
    expect(folders[0]!.items[0]).toMatchObject({ display_name: "Electronics bag", group_name: "Electronics bag", name: "Ultra-Sil Stuff Sack", weight_g: 16 });
    const before = blankList({ items: [sack({ groupName: undefined }), cable] });
    expect(summarizeOps([{ t: "updateItem", id: "sack", patch: { groupName: "Electronics bag" } }], before)).toBe(
      "Renamed Sea to Summit Ultra-Sil Stuff Sack → Electronics bag",
    );
  });

  it("names the kit it is saved as", () => {
    const made = kitFromGroup(sack(), [sack(), cable])!;
    expect(made.kit).toMatchObject({ name: "Electronics bag", weightMg: 16_000, bag: { brand: "Sea to Summit", name: "Ultra-Sil Stuff Sack", catalogItemId: 7 } });
    expect(made.kit.brand).toBeFalsy();
  });
});

describe("what counts as a bag", () => {
  it.each([
    ["Stuff sack", true], ["Dry bag", true], ["Pouch", true], ["Toiletry case", true], ["Packing cube", true], ["Packing cubes", true],
    ["Sleeping bag", false], ["Bivy sack", false], ["Tent", false], ["Backpack", false],
  ])("%s: %s", (commonName, bag) => expect(isBag({ commonName, name: "Thing" })).toBe(bag));

  it("reads the name where there is no gear type", () => {
    expect(isBag({ name: "Red stuff sack" })).toBe(true);
    expect(isBag({ name: "Red stuff sack", commonName: "Tent" })).toBe(false);
  });
});
