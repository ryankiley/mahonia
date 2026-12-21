import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRAFT_KEY, claimedLocalKey, copyReadableBy, hasRealContent, localKey } from "../shared/localList";
import { rebaseOnto } from "../shared/ops";
import type { ListSnapshot } from "../shared/types";
import { item, snapshotFor } from "./helpers/list";

// A small authoritative snapshot, as the server would return it.
const server = (): ListSnapshot => ({
  title: "Trip",
  description: "",
  displayUnit: "g",
  folders: [{ id: "f1", name: "Shelter", defaultClassification: "base", sortOrder: 0 }],
  items: [
    { id: "i1", folderId: "f1", name: "Tent", unitWeightMg: 1000, qty: 1, classification: null, sortOrder: 0 },
  ],
  shareCode: "abc",
  slug: "trip",
  version: 3,
});

// The gate on a draft's first save, which is when it gets its links. What makes a trip,
// the other thing that counts, is tests/reapLists.test.ts's table, beside the reap.
describe("hasRealContent", () => {
  it("counts an item with a name or a weight, and not a blank one", () => {
    expect(hasRealContent(snapshotFor({ items: [item({ id: "i1" })] }))).toBe(false);
    expect(hasRealContent(snapshotFor({ items: [item({ id: "i1", name: "Tent" })] }))).toBe(true);
    expect(hasRealContent(snapshotFor({ items: [item({ id: "i1", unitWeightMg: 900_000 })] }))).toBe(true);
  });
});

describe("localKey", () => {
  it("keys a saved list by its edit token", () => {
    expect(localKey("tok_123")).toBe("tok_123");
  });
  it("falls back to the draft slot before a list has a token", () => {
    expect(localKey("")).toBe(DRAFT_KEY);
  });
});

describe("rebaseOnto", () => {
  it("returns the server snapshot untouched when there are no pending ops", () => {
    const s = server();
    expect(rebaseOnto(s, [])).toBe(s);
  });

  it("replays un-acked local ops on top without mutating the server snapshot", () => {
    const s = server();
    const merged = rebaseOnto(s, [
      { t: "updateItem", id: "i1", patch: { unitWeightMg: 2000 } },
      {
        t: "addItem",
        item: { id: "i2", folderId: "f1", name: "Stakes", unitWeightMg: 50, qty: 6, classification: null, sortOrder: 1 },
      },
    ]);

    // server input is left as-is (rebase clones before applying)
    expect(merged).not.toBe(s);
    expect(s.items).toHaveLength(1);
    expect(s.items[0]!.unitWeightMg).toBe(1000);

    // merged carries the device's edits on top of the authoritative state
    expect(merged.items).toHaveLength(2);
    expect(merged.items[0]!.unitWeightMg).toBe(2000);
    expect(merged.items[1]!.name).toBe("Stakes");
    expect(merged.version).toBe(3); // server version is authoritative
  });

  it("merges gracefully when a pending op targets a row the server already dropped", () => {
    const s = server();
    // i9 was removed server-side (concurrent edit); updating it must be a no-op, not a throw
    const merged = rebaseOnto(s, [{ t: "updateItem", id: "i9", patch: { qty: 4 } }]);
    expect(merged.items).toHaveLength(1);
    expect(merged.items[0]!.id).toBe("i1");
  });
});

// shared/localList.ts is on every page's boot path (the session plugin reads a key
// helper from it), and the reducer is not: a VALUE import from ./ops here would put
// applyOps and the trail, polyline and profile arithmetic it folds in on the About
// page and the share views. The bundle budget can't see that — it measures the
// editor, which carries the reducer anyway — so the invariant is pinned at the source.
describe("shared/localList.ts stays off the reducer", () => {
  it("imports only types from ./ops", () => {
    const src = readFileSync(new URL("../shared/localList.ts", import.meta.url), "utf8");
    const opsImports = [...src.matchAll(/^import\b[^;]*from\s+["']\.\/ops["'];?$/gm)].map((m) => m[0]);
    expect(opsImports.length).toBeGreaterThan(0);
    for (const line of opsImports) expect(line).toMatch(/^import type\b/);
  });
});

// A claimed open's copy holds what the share link withholds (the route, the
// waypoints, edits not yet sent), so it is the account's and not the device's:
// the next person to sign in at this browser must not be shown it.
describe("copyReadableBy — whose on-device copy this is", () => {
  const claimed = claimedLocalKey("C0DE00000001");

  it("reads a claimed open's copy back only to the account that wrote it", () => {
    expect(copyReadableBy(claimed, { account: "aaaa" }, "aaaa")).toBe(true);
    expect(copyReadableBy(claimed, { account: "aaaa" }, "bbbb")).toBe(false);
    // nobody signed in, or the session not yet answered: not theirs to read
    expect(copyReadableBy(claimed, { account: "aaaa" }, null)).toBe(false);
  });

  it("still reads a copy from before copies were stamped", () => {
    expect(copyReadableBy(claimed, {}, "bbbb")).toBe(true);
  });

  it("leaves a list held by its edit link to whoever holds the device", () => {
    expect(copyReadableBy(localKey("some-edit-token"), {}, null)).toBe(true);
    expect(copyReadableBy(DRAFT_KEY, { account: "aaaa" }, "bbbb")).toBe(true);
  });
});
