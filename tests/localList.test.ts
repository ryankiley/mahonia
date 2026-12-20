import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DRAFT_KEY, claimedLocalKey, copyReadableBy, hasRealContent, localKey } from "../shared/localList";
import { STARTER_FOLDERS } from "../shared/categories";
import { applyOps, rebaseOnto, type Op } from "../shared/ops";
import type { ListSnapshot } from "../shared/types";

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

// A new list as the editor opens it (startDraft): the starter folders, no item, no title,
// then the edits a person makes, through the reducer as the editor makes them.
const draftAfter = (ops: Op[]): ListSnapshot => {
  const s: ListSnapshot = {
    title: "",
    description: "",
    displayUnit: "g",
    folders: STARTER_FOLDERS.map((p, i) => ({ id: `f${i}`, name: p.name, colorKey: p.colorKey, defaultClassification: p.defaultClassification, sortOrder: i })),
    items: [],
    shareCode: "",
    slug: "",
    version: 0,
  };
  applyOps(s, ops);
  return s;
};

// The gate on a draft's first save, which is when it gets its links. A first-time user
// who builds the trip first (the trail, the dates, the days) gets them then, as one who
// adds an item does.
describe("hasRealContent — what saves a new list", () => {
  it("counts an item with a name or a weight, and not a blank one", () => {
    const item = { id: "i1", folderId: "f0", name: "", unitWeightMg: 0, qty: 1, classification: null, sortOrder: 0 };
    expect(hasRealContent(draftAfter([{ t: "addItem", item }]))).toBe(false);
    expect(hasRealContent(draftAfter([{ t: "addItem", item: { ...item, name: "Tent" } }]))).toBe(true);
    expect(hasRealContent(draftAfter([{ t: "addItem", item: { ...item, unitWeightMg: 900_000 } }]))).toBe(true);
  });

  it("counts a trip with no item in it", () => {
    const trips: [string, Op[]][] = [
      ["a trail link", [{ t: "setMeta", patch: { trailUrl: "https://www.alltrails.com/trail/us/california/lost-coast-trail" } }]],
      ["a typed distance", [{ t: "setMeta", patch: { trailDistanceM: 40_000 } }]],
      ["the trip's dates", [{ t: "setMeta", patch: { startDate: "2027-06-01", endDate: "2027-06-04" } }]],
      ["a drawn route", [{ t: "setMeta", patch: { routeGeometry: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" } }]],
      ["a day's distance", [{ t: "addDay", day: { id: "d1", sortOrder: 0, distanceM: 13_700 } }]],
      ["a day's climb", [{ t: "addDay", day: { id: "d1", sortOrder: 0, ascentM: 600 } }]],
      ["where a night is", [{ t: "addDay", day: { id: "d1", sortOrder: 0, label: "Cooskie Creek" } }]],
      ["a day's title", [{ t: "addDay", day: { id: "d1", sortOrder: 0, title: "Along the black sands" } }]],
      ["a day's note", [{ t: "addDay", day: { id: "d1", sortOrder: 0, note: "Cross Sea Lion Gulch at low tide" } }]],
      ["a row on a day", [{ t: "addDay", day: { id: "d1", sortOrder: 0, entries: [{ id: "e1", label: "Shuttle to Black Sands" }] } }]],
    ];
    for (const [what, ops] of trips) expect(hasRealContent(draftAfter(ops)), what).toBe(true);
  });

  it("doesn't count a title, the people coming, the starter folders or an empty day", () => {
    const none: [string, Op[]][] = [
      ["nothing at all", []],
      ["a title", [{ t: "setMeta", patch: { title: "Lost Coast, June" } }]],
      ["the people coming", [{ t: "addPerson", person: { id: "p1", name: "Sam", sortOrder: 0 } }]],
      ["a day added and left empty", [{ t: "addDay", day: { id: "d1", sortOrder: 0 } }]],
      ["the distance's unit", [{ t: "setMeta", patch: { trailDistanceUnit: "km" } }]],
    ];
    for (const [what, ops] of none) expect(hasRealContent(draftAfter(ops)), what).toBe(false);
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
