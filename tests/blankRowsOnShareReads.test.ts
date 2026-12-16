import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_DDL } from "../server/utils/accountSchema";
import { CATALOG_DDL } from "../server/utils/catalog";
import { LISTS_DDL, SNAPSHOTS_DDL } from "../server/utils/db";
import { createList, getByEditHash, getByShareCode, getCardByShareCode, getTextByShareCode } from "../server/utils/listRepo";
import { isBlankRow } from "../shared/weights";
import type { Item, ListData } from "../shared/types";
import { byToken, createTestDb } from "./helpers/db";
import { dbState } from "./helpers/dbMock";

// createList, getByEditHash and the share-code reads take no db argument
vi.mock("../server/utils/db", async (o) => (await import("./helpers/dbMock")).mockDbModule(o));

// "Add an item" drops a real, empty row into the list and saves it with the next batch,
// and the row removes itself when focus leaves it (ItemRow's onRowBlur). Leave the page
// with the cursor still in it and no blur ever comes: the row stays in the list for good,
// and a share link drew it as a bare "—". The editor keeps its row (it is the editor's,
// and it still tidies itself there); a reader is never shown one.

const row = (over: Partial<Item>): Item => ({
  id: "r",
  folderId: null,
  name: "",
  unitWeightMg: 0,
  qty: 1,
  classification: null,
  sortOrder: 0,
  ...over,
});

describe("isBlankRow", () => {
  it("is a row nobody has put anything in", () => {
    expect(isBlankRow(row({}), [])).toBe(true);
    expect(isBlankRow(row({ name: "   " }), [])).toBe(true);
  });

  it("counts every field a person can fill as content", () => {
    for (const over of [
      { name: "Tent" },
      { commonName: "Tent" },
      { variant: "Long" },
      { brand: "Durston" },
      { unitWeightMg: 1_000 },
      { kcal: 250 },
      { qty: 2 },
      { description: "for the stakes" },
    ] satisfies Partial<Item>[])
      expect(isBlankRow(row(over), []), JSON.stringify(over)).toBe(false);
  });

  it("is never a row that holds others", () => {
    expect(isBlankRow(row({ id: "p" }), [row({ id: "c", name: "Stakes", parentId: "p" })])).toBe(false);
  });
});

describe("the share-code reads", () => {
  let editToken: string;
  let shareCode: string;

  beforeEach(async () => {
    dbState.db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL, CATALOG_DDL, ACCOUNT_DDL);
    const made = await createList({
      title: "Trip",
      data: {
        folders: [],
        items: [row({ id: "tent", name: "Tent", sortOrder: 0 }), row({ id: "blank", sortOrder: 1 })],
        days: [],
      } as unknown as ListData,
    });
    editToken = made.editToken;
    shareCode = made.snapshot.shareCode;
  });

  const ids = (s: { items: Item[] } | null) => s?.items.map((i) => i.id);

  it("leave an abandoned blank row out of what a reader gets", async () => {
    expect(ids(await getByShareCode(shareCode))).toEqual(["tent"]);
    expect(ids(await getTextByShareCode(shareCode))).toEqual(["tent"]);
    expect(ids(await getCardByShareCode(shareCode))).toEqual(["tent"]);
  });

  it("leave the editor's own read alone", async () => {
    expect(ids(await byToken(getByEditHash)(editToken))).toEqual(["tent", "blank"]);
  });
});
