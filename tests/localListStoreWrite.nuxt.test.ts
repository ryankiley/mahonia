// What the on-device store writes for a list that is still Vue's reactive state.
//
// The editor hands set() its live snapshot, a reactive proxy, and IndexedDB can't store
// a proxy, so set() writes a plain copy, the record as JSON would carry it. It reads the
// copy from the objects under the proxies rather than through them, which is faster and
// must write the very same thing: these cases pin that the stored record is exactly the
// JSON of the record (a key holding undefined gone, NaN as null), with no proxy anywhere
// in it, including where a removal left the rows array holding proxies, and that it is
// a copy, which a later edit to the live list does not reach.
//
// The real store, with only IndexedDB's request stubbed, as listReadAhead.nuxt does.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { isProxy, reactive } from "vue";
import { snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import { localKey, type LocalListRecord } from "~~/shared/localList";
import type { Item, ListSnapshot } from "~~/shared/types";
import { useLocalListStore } from "~/composables/useLocalListStore";

const idb = vi.hoisted(() => ({ puts: [] as { value: unknown; key: string }[] }));
vi.mock("~~/shared/idb", () => ({
  idbRequest: (_n: string, _v: number, _s: string, _m: string, run: (s: unknown) => { result: unknown }) =>
    Promise.resolve(
      run({
        get: () => ({ result: undefined }),
        put: (value: unknown, key: string) => (idb.puts.push({ value, key }), { result: key }),
        delete: () => ({ result: undefined }),
      }).result,
    ),
}));
// the store stands down where there is no IndexedDB at all, and this environment has none
vi.stubGlobal("indexedDB", {});
stubLocalStorage();

const KEY = localKey("store-write-token");

const row = (id: string, sortOrder: number, over: Partial<Item> = {}): Item => ({
  id, folderId: "f1", parentId: null, name: `Row ${id}`, unitWeightMg: 1000 * sortOrder, qty: 1, classification: null, sortOrder, ...over,
});
const list = (): ListSnapshot =>
  snapshotFor({
    shareCode: "STOREWRITE01",
    folders: [{ id: "f1", name: "Shelter", colorKey: "green", defaultClassification: null as never, sortOrder: 0 }],
    items: [row("a", 0), row("b", 1, { personId: undefined, description: "two\nlines" }), row("c", 2, { unitWeightMg: Number.NaN })],
  });
const proxiesIn = (value: unknown): number =>
  value && typeof value === "object"
    ? (isProxy(value) ? 1 : 0) + Object.values(value).reduce<number>((n, v) => n + proxiesIn(v), 0)
    : 0;

beforeEach(() => {
  idb.puts = [];
});

describe("writing a live list to the device", () => {
  it("stores the record exactly as JSON carries it, and no proxy", async () => {
    const live = reactive(list());
    const record: LocalListRecord = { snapshot: live, pending: [{ t: "updateItem", id: "a", patch: { packed: true } }] as never, updatedAt: 7 };

    await useLocalListStore().set(KEY, record);

    expect(idb.puts).toHaveLength(1);
    const stored = idb.puts[0]!.value as LocalListRecord;
    expect(JSON.stringify(stored)).toBe(JSON.stringify({ snapshot: list(), pending: record.pending, updatedAt: 7 }));
    expect(stored.snapshot.items[1]).not.toHaveProperty("personId");
    expect(stored.snapshot.items[2]!.unitWeightMg).toBeNull();
    expect(proxiesIn(stored)).toBe(0);
  });

  it("does the same where a removal left the rows array holding proxies", async () => {
    const live = reactive(list());
    // filtering through the proxy hands back the rows as proxies, into a plain array
    live.items = live.items.filter((i) => i.id !== "b");
    await useLocalListStore().set(KEY, { snapshot: live, pending: [], updatedAt: 1 });

    const stored = idb.puts[0]!.value as LocalListRecord;
    const expected = list();
    expected.items = expected.items.filter((i) => i.id !== "b");
    expect(JSON.stringify(stored)).toBe(JSON.stringify({ snapshot: expected, pending: [], updatedAt: 1 }));
    expect(proxiesIn(stored)).toBe(0);
  });

  it("stores a copy, which a later edit to the live list leaves alone", async () => {
    const live = reactive(list());
    await useLocalListStore().set(KEY, { snapshot: live, pending: [], updatedAt: 1 });
    live.items[0]!.name = "Renamed";
    live.title = "Renamed list";

    const stored = idb.puts[0]!.value as LocalListRecord;
    expect(stored.snapshot.items[0]!.name).toBe("Row a");
    expect(stored.snapshot.title).toBe(list().title);
  });
});
