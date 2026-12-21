// Edits that are several ops at once, and what they send.
//
// "Clear checks", a drop that renumbers the rows around it, and a paste each make one op
// per row they touch. They go through the controller as one edit (dispatchAll) rather
// than a dispatch apiece, which was a timer reset, a registry check and a My Gear ask per
// op: about a fifth of the time "Clear checks" spent dispatching 150 rows. What that must
// not change is what is sent: the same ops, in the same order, under consecutive stamps,
// in one request, with the list on screen exactly as a dispatch apiece left it. That is
// what these cases pin, through the real controller (the shape itemNesting.nuxt explains)
// with the request read at the wire.
//
// The drop out of a group is the case worth its own lines: the group's own renumber
// carries its children's folder along (the reducer's cascade), and the row being moved is
// one of those children, so the moves are only the same as one at a time because that
// cascade restates a folder the child already has.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "./helpers/storage";
import { item, snapshotFor } from "./helpers/list";
import { memoryListStore, quietVaultAccess } from "./helpers/gearList";
import { byId, itemsOf, openList } from "./helpers/controller";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { readBody } from "h3";
import type { Op } from "~~/shared/ops";
import type { StampedOp } from "~~/shared/opStamp";
import type { Item, ListSnapshot } from "~~/shared/types";
import { _setFlushDebounce } from "~/composables/useGearList";

mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
mockNuxtImport("useLocalListStore", () => () => memoryListStore());

stubLocalStorage();

const TOKEN = "batched-edit-token";
const FOLDER = "f1"; // the helper's `item` lands in this folder too

let served: ListSnapshot | undefined;
registerEndpoint("/api/edit/list", () => ({ snapshot: served }));
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));
registerEndpoint("/api/catalog/use", () => ({}));
// a paste asks the catalog about its lines: it knows none of them
registerEndpoint("/api/catalog/match", {
  method: "POST",
  handler: async (event) => {
    const { names } = await readBody<{ names: unknown[] }>(event);
    return { matches: names.map(() => null) };
  },
});
// every request that reached the server, with the ops it carried
let sent: StampedOp[][] = [];
registerEndpoint("/api/edit/mutate", {
  method: "POST",
  handler: async (event) => {
    const { ops } = await readBody<{ ops: StampedOp[] }>(event);
    sent.push(ops);
    return { ok: true };
  },
});

// a draft's first save: what it carried, echoed back the way the server builds the list
let created: Pick<ListSnapshot, "folders" | "items">[] = [];
registerEndpoint("/api/lists/create", {
  method: "POST",
  handler: async (event) => {
    const { data } = await readBody<{ data: Pick<ListSnapshot, "folders" | "items"> }>(event);
    created.push(data);
    return { editToken: "created-edit-token", snapshot: { ...listWith(data.items), folders: data.folders } };
  },
});

function listWith(items: Item[]): ListSnapshot {
  return snapshotFor({
    shareCode: "BATCHCODE001",
    slug: "batched-list-aaa",
    title: "Batched",
    folders: [{ id: FOLDER, name: "Shelter", colorKey: "green", defaultClassification: null as never, sortOrder: 0 }],
    items,
  });
}
const open = (items: Item[]) => {
  served = listWith(items);
  return openList(served, TOKEN);
};

/** The one request the edit made, its ops without their stamps, once it has gone. */
async function theRequest(): Promise<Op[]> {
  await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 5_000, interval: 10 });
  const ops = sent[0]!;
  // stamped one after another, from the one device
  const first = ops[0]?.seq ?? Number.NaN;
  expect(ops.map((o) => o.seq)).toEqual(ops.map((_, i) => first + i));
  expect(new Set(ops.map((o) => o.from)).size).toBe(1);
  return ops.map(({ from: _from, seq: _seq, ...op }) => op as Op);
}

beforeEach(() => {
  sent = [];
  created = [];
  _setFlushDebounce(10);
});
afterEach(() => {
  useGearList().dispose();
  _setFlushDebounce();
});

describe("an edit that is several ops", () => {
  it("clears the checks on every packed row in one request, in the order asked", async () => {
    const c = await open([
      item({ id: "a", name: "Tent", packed: true, sortOrder: 0 }),
      item({ id: "b", name: "Quilt", sortOrder: 1 }),
      item({ id: "c", name: "Pad", packed: true, sortOrder: 2 }),
      item({ id: "d", name: "Pillow", packed: true, sortOrder: 3 }),
    ]);

    c.updateItems(["a", "c", "d"].map((id) => ({ id, patch: { packed: false } })));

    expect(itemsOf(c).map((i) => !!i.packed)).toEqual([false, false, false, false]);
    expect(await theRequest()).toEqual([
      { t: "updateItem", id: "a", patch: { packed: false } },
      { t: "updateItem", id: "c", patch: { packed: false } },
      { t: "updateItem", id: "d", patch: { packed: false } },
    ]);
  });

  it("sends a single op as the edit it always was", async () => {
    const c = await open([item({ id: "a", name: "Tent", packed: true })]);

    c.updateItems([{ id: "a", patch: { packed: false } }]);

    expect(await theRequest()).toEqual([{ t: "updateItem", id: "a", patch: { packed: false } }]);
  });

  it("renumbers a group, the row pulled out of it and the row after, as moves one at a time would", async () => {
    // the group sits at 2 with nothing before it, so the drop renumbers it to 0 as well,
    // and that move carries its children's folder: the very row being pulled out
    const c = await open([
      item({ id: "group", name: "Sleep", sortOrder: 2 }),
      item({ id: "quilt", name: "Quilt", parentId: "group", unitWeightMg: 600_000, sortOrder: 0 }),
      item({ id: "pad", name: "Pad", parentId: "group", unitWeightMg: 400_000, sortOrder: 1 }),
      item({ id: "stove", name: "Stove", unitWeightMg: 80_000, sortOrder: 4 }),
    ]);

    c.moveItem("pad", FOLDER, "stove", null);

    expect(await theRequest()).toEqual([
      { t: "moveItem", id: "group", folderId: FOLDER, sortOrder: 0, quiet: true },
      { t: "moveItem", id: "pad", folderId: FOLDER, parentId: null, sortOrder: 1, quiet: true },
      { t: "moveItem", id: "stove", folderId: FOLDER, sortOrder: 2, quiet: true },
    ]);
    const top = itemsOf(c).filter((i) => i.parentId == null);
    expect(top.map((i) => [i.id, i.sortOrder])).toEqual([["group", 0], ["pad", 1], ["stove", 2]]);
    expect(byId(c, "pad")?.folderId).toBe(FOLDER);
    expect(byId(c, "quilt")?.parentId).toBe("group");
  });

  it("pastes rows after one, the rows after it making room first, in one request", async () => {
    const c = await open([
      item({ id: "tent", name: "Tent", sortOrder: 0 }),
      item({ id: "quilt", name: "Quilt", sortOrder: 1 }),
      item({ id: "pad", name: "Pad", sortOrder: 7 }),
    ]);

    c.pasteItemsAfter("tent", ["Spoon 12 g", "Lighter"]);

    const ops = await theRequest();
    expect(ops.map((o) => (o.t === "addItem" ? ["addItem", o.item.name, o.item.sortOrder] : [o.t, (o as { id: string }).id, (o as { sortOrder: number }).sortOrder]))).toEqual([
      ["moveItem", "quilt", 3],
      ["moveItem", "pad", 4],
      ["addItem", "Spoon", 1],
      ["addItem", "Lighter", 2],
    ]);
    expect(itemsOf(c).map((i) => i.name)).toEqual(["Tent", "Spoon", "Lighter", "Quilt", "Pad"]);
  });

  it("saves a draft on the first op that gives it content, and sends the rest behind that save", async () => {
    const c = useGearList();
    c.startDraft();
    const [a, b, d] = [c.addBlankItem(null), c.addBlankItem(null), c.addBlankItem(null)];
    expect(created).toHaveLength(0);

    c.updateItems([
      { id: a, patch: { qty: 2 } }, // nothing worth saving yet
      { id: b, patch: { name: "Quilt" } },
      { id: d, patch: { name: "Pad" } },
    ]);

    expect(await theRequest()).toEqual([{ t: "updateItem", id: d, patch: { name: "Pad" } }]);
    expect(created).toHaveLength(1);
    expect(created[0]!.items.map((i) => i.name)).toEqual(["", "Quilt", ""]);
    expect(itemsOf(c).map((i) => i.name)).toEqual(["", "Quilt", "Pad"]);
  });
});
