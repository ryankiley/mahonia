// The list asked for from the page's <head>, before the app has loaded, and taken by the
// editor's load() instead of asking again. The inline script runs here as the browser runs
// it: the string itself, against this window's address and cookies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { getHeader } from "h3";
import { quietVaultAccess } from "./helpers/gearList";
import { snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import { localKey, type LocalListRecord } from "~~/shared/localList";
import { LIST_CODE_HEADER } from "~~/shared/links";
import { SESSION_HINT_COOKIE } from "~~/shared/session";
import { LIST_HEAD_START_SCRIPT } from "~/utils/listHeadStart";

const idb = vi.hoisted(() => ({ disk: new Map<string, unknown>() }));
vi.mock("~~/shared/idb", () => ({
  idbRequest: async (_n: string, _v: number, _s: string, _m: string, run: (s: unknown) => { result: unknown }) =>
    run({
      get: (k: string) => ({ result: structuredClone(idb.disk.get(k)) }),
      put: (v: unknown, k: string) => (idb.disk.set(k, v), { result: k }),
      delete: (k: string) => (idb.disk.delete(k), { result: undefined }),
    }).result,
}));
vi.stubGlobal("indexedDB", {});
mockNuxtImport("useVaultAccess", () => () => quietVaultAccess());
stubLocalStorage();

const CODE = "AHEAD0000001";
const TOKEN = "head-start-token";
const listAt = (version: number, title: string) => ({ ...snapshotFor({ shareCode: CODE, slug: "head-aaa111", title }), version });

// each request the server saw, by the capability it carried
let asked: string[] = [];
let answers: (() => unknown)[] = [];
registerEndpoint("/api/edit/list", (event) => {
  asked.push(getHeader(event, "authorization") ?? getHeader(event, LIST_CODE_HEADER) ?? "none");
  return (answers.length > 1 ? answers.shift()! : answers[0]!)();
});
registerEndpoint("/api/edit/changes", () => ({ version: 1 }));

const openPageAt = (address: string) => {
  history.replaceState(history.state, "", address);
  new Function(LIST_HEAD_START_SCRIPT)();
};
const setHint = (on: boolean) => {
  document.cookie = `${SESSION_HINT_COOKIE}=1; path=/${on ? "" : "; expires=Thu, 01 Jan 1970 00:00:00 GMT"}`;
};

beforeEach(() => {
  idb.disk.clear();
  asked = [];
  answers = [() => ({ snapshot: listAt(3, "On the server") })];
  window.__listHeadStart = undefined;
  setHint(false);
});
afterEach(() => {
  useGearList().dispose();
  setHint(false);
  history.replaceState(history.state, "", "/");
});

describe("what the page asks for", () => {
  it("asks with the fragment's token", async () => {
    openPageAt(`/e/${CODE}#${TOKEN}`);
    await window.__listHeadStart?.answer;
    expect(asked).toEqual([`Bearer ${TOKEN}`]);
  });

  it("asks by code only for a signed-in browser", async () => {
    openPageAt(`/e/${CODE}`);
    expect(window.__listHeadStart).toBeUndefined();
    setHint(true);
    openPageAt(`/e/${CODE}`);
    await window.__listHeadStart?.answer;
    expect(asked).toEqual([CODE]);
  });

  it("asks nothing for an address that names no list", () => {
    setHint(true);
    openPageAt("/e/garbage");
    openPageAt(`/e/${CODE}#%`); // a malformed fragment
    expect(window.__listHeadStart).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe("load() on a page that asked ahead", () => {
  it("takes that answer, and asks nothing itself", async () => {
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    await c.load({ token: TOKEN });
    expect(c.snapshot.value?.title).toBe("On the server");
    expect(c.status.value).toBe("synced");
    expect(asked).toHaveLength(1);
  });

  it("takes it once: the next open of the same list asks", async () => {
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    await c.load({ token: TOKEN });
    await c.load({ token: TOKEN });
    expect(asked).toHaveLength(2);
  });

  it("asks for itself when the page's request was for another list", async () => {
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    await c.load({ token: "another-token" });
    expect(asked).toEqual([`Bearer ${TOKEN}`, "Bearer another-token"]);
  });

  it("asks for itself when the browser's session changed in between", async () => {
    openPageAt(`/e/${CODE}#${TOKEN}`);
    setHint(true);
    const c = useGearList();
    await c.load({ token: TOKEN });
    expect(asked).toHaveLength(2);
  });

  it("asks again when the page's request failed", async () => {
    answers = [
      () => new Response("busy", { status: 503 }),
      () => ({ snapshot: listAt(3, "Second try") }),
    ];
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    await c.load({ token: TOKEN });
    expect(c.snapshot.value?.title).toBe("Second try");
  });

  it("asks again when the answer is older than this device's copy", async () => {
    // another tab saved after the page asked and before the copy was read
    const record: LocalListRecord = { snapshot: listAt(4, "Saved in the other tab"), pending: [], updatedAt: 1 };
    idb.disk.set(localKey(TOKEN), record);
    answers = [() => ({ snapshot: listAt(3, "Before the save") }), () => ({ snapshot: listAt(4, "Saved in the other tab") })];
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    await c.load({ token: TOKEN });
    expect(asked).toHaveLength(2);
    expect(c.snapshot.value?.title).toBe("Saved in the other tab");
  });

  it("sends nothing for a list left before the page's request answered", async () => {
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    answers = [async () => (await held, { snapshot: listAt(3, "Left") }), () => ({ snapshot: listAt(1, "Opened next") })];
    openPageAt(`/e/${CODE}#${TOKEN}`);
    const c = useGearList();
    const first = c.load({ token: TOKEN });
    await c.load({ token: "opened-next" });
    answer();
    await first;
    expect(asked).toEqual([`Bearer ${TOKEN}`, "Bearer opened-next"]);
    expect(c.snapshot.value?.title).toBe("Opened next");
  });
});
