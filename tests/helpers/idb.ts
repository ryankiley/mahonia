// IndexedDB's one request, over a Map, for the suites that run the REAL local-list
// store: whose copy is whose is the store's to decide, and a double of it would be
// testing itself. The one-liner each suite keeps is
//
//   vi.mock("~~/shared/idb", async () => (await import("./helpers/idb")).mockIdb());
//
// (a dynamic import inside the factory, for the reason helpers/dbMock gives), and the
// suite calls stubIndexedDb() before the store is made.
import { vi } from "vitest";
import type { LocalListRecord } from "../../shared/localList";

/** What is on the device, by key. */
export const deviceRecords = new Map<string, LocalListRecord>();

/** A request takes effect when it is made and answers on a later task, as IndexedDB's
 *  do, so one made in the answer to another comes after everything the page did in
 *  between. */
export const mockIdb = () => ({
  idbRequest: async (_n: string, _v: number, _s: string, _m: string, run: (s: unknown) => { result: unknown }) => {
    const { result } = run({
      get: (k: string) => ({ result: structuredClone(deviceRecords.get(k)) }),
      put: (v: LocalListRecord, k: string) => (deviceRecords.set(k, structuredClone(v)), { result: k }),
      delete: (k: string) => (deviceRecords.delete(k), { result: undefined }),
      getAllKeys: (range: { lower: string; upper: string }) => ({
        result: [...deviceRecords.keys()].filter((k) => k >= range.lower && k <= range.upper),
      }),
    });
    await new Promise((r) => setTimeout(r));
    return result;
  },
});

/** The store stands down where there is no IndexedDB, and happy-dom has none. */
export function stubIndexedDb(): void {
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal("IDBKeyRange", { bound: (lower: string, upper: string) => ({ lower, upper }) });
}
