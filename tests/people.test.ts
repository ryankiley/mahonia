import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { lists, type ListRow } from "../server/db/schema";
import { LISTS_DDL, SNAPSHOTS_DDL } from "../server/utils/db";
import {
  applyOpsByEditHash,
  listSnapshotsByEditHash,
  restoreSnapshotByEditHash,
  rowToSnapshot,
} from "../server/utils/listRepo";
import { sha256Hex } from "../server/utils/tokens";
import { summarizeOps } from "../shared/changeSummary";
import { cloneListData } from "../shared/clone";
import { csvToListData, listToCsv } from "../shared/exporters/csv";
import { jsonToListImport, listToJson } from "../shared/exporters/json";
import { listToMarkdown } from "../shared/exporters/markdown";
import { applyOps, MAX_PEOPLE, MAX_PERSON_NAME_LEN, normalizePerson, tidyStoredList, type Op } from "../shared/ops";
import {
  carriedTotalsMg,
  effectivePersonId,
  filterItemsForPerson,
  hasUnassignedTopLevel,
  isMe,
  clearChecksTitle,
  packCaption,
  personNameTaken,
  personSlot,
  selectItemsForPerson,
  sortedPeople,
  uniquifyPersonNames,
  UNASSIGNED,
} from "../shared/people";
import {
  applyListDiff,
  diffListState,
  fullSnapToState,
  stateToFullSnap,
} from "../shared/snapshotDiff";
import type { Item, ListData, ListSnapshot, ListState, Person } from "../shared/types";
import { captureFromList } from "../shared/vault";
import { computeTotals } from "../shared/weights";
import { byToken, createTestDb, makeList, type TestDb } from "./helpers/db";
import { blankState, item as listItem } from "./helpers/list";

const applyOpsByEditToken = byToken(applyOpsByEditHash);
const listSnapshotsByEditToken = byToken(listSnapshotsByEditHash);
const restoreSnapshotByEditToken = byToken(restoreSnapshotByEditHash);

const state = (over: Partial<ListState> = {}): ListState => blankState({ people: [], ...over });

const person = (over: Partial<Person> = {}): Person => ({
  id: "p1",
  name: "Sam",
  colorKey: "shelter",
  sortOrder: 0,
  ...over,
});

const item = (over: Partial<Item> = {}): Item =>
  listItem({ id: "i1", folderId: null, name: "Bear Can", unitWeightMg: 1000, ...over });

const sam = () => person({ id: "sam", name: "Sam", sortOrder: 0 });
const alex = () => person({ id: "alex", name: "Alex", colorKey: "sleep", sortOrder: 1 });

describe("person ops", () => {
  it("adds, updates and removes", () => {
    const s = state();
    applyOps(s, [{ t: "addPerson", person: sam() }]);
    expect(s.people).toHaveLength(1);
    expect(s.people![0]).toMatchObject({ id: "sam", name: "Sam" });

    applyOps(s, [{ t: "updatePerson", id: "sam", patch: { name: "Sam K", colorKey: "water" } }]);
    expect(s.people![0]).toMatchObject({ name: "Sam K", colorKey: "water" });

    applyOps(s, [{ t: "removePerson", id: "sam" }]);
    expect(s.people).toHaveLength(0);
  });

  it("refuses a duplicate id, like addFolder does", () => {
    const s = state();
    applyOps(s, [
      { t: "addPerson", person: sam() },
      { t: "addPerson", person: person({ id: "sam", name: "Impostor" }) },
    ]);
    expect(s.people).toHaveLength(1);
    expect(s.people![0]!.name).toBe("Sam");
  });

  it("refuses a name the list already holds, whatever its case or padding", () => {
    // the CSV Person column carries the name and nothing else, so two people
    // sharing one make that column ambiguous and the round-trip lossy
    const s = state();
    applyOps(s, [
      { t: "addPerson", person: sam() },
      { t: "addPerson", person: person({ id: "other", name: "  sAm " }) },
    ]);
    expect(s.people).toHaveLength(1);
    expect(personNameTaken(s.people, "SAM")).toBe(true);
    expect(personNameTaken(s.people, "Ana")).toBe(false);
    // …and a person is never a collision with themselves
    expect(personNameTaken(s.people, "Sam", "sam")).toBe(false);
  });

  it("drops a rename onto someone else's name, but keeps the rest of the patch", () => {
    const s = state();
    applyOps(s, [{ t: "addPerson", person: sam() }, { t: "addPerson", person: alex() }]);
    applyOps(s, [{ t: "updatePerson", id: "alex", patch: { name: "sam", colorKey: "water" } }]);
    expect(s.people![1]).toMatchObject({ name: "Alex", colorKey: "water" });
    // renaming to a spelling of your OWN name still lands
    applyOps(s, [{ t: "updatePerson", id: "alex", patch: { name: "ALEX" } }]);
    expect(s.people![1]!.name).toBe("ALEX");
  });

  it("caps the crew at MAX_PEOPLE", () => {
    const s = state();
    const ops: Op[] = Array.from({ length: MAX_PEOPLE + 5 }, (_, i) => ({
      t: "addPerson",
      person: person({ id: `p${i}`, name: `P${i}`, sortOrder: i }),
    }));
    applyOps(s, ops);
    expect(s.people).toHaveLength(MAX_PEOPLE);
  });

  it("ignores an op for a person that isn't there, rather than throwing", () => {
    const s = state();
    applyOps(s, [
      { t: "updatePerson", id: "nope", patch: { name: "X" } },
      { t: "removePerson", id: "nope" },
    ]);
    expect(s.people).toHaveLength(0);
  });

  it("refuses the filter's sentinel word as an id — refused, never re-minted", () => {
    // a crafted person named by the sentinel would hijack the Unassigned chip;
    // re-minting instead of refusing would give the client's replay and the
    // server's different ids, and the two must stay one state
    const s = state();
    applyOps(s, [{ t: "addPerson", person: person({ id: UNASSIGNED, name: "Impostor" }) }]);
    expect(s.people).toHaveLength(0);
  });

  it("works on a state that predates people entirely", () => {
    // the shape every existing row has: no `people` key at all
    const s = { title: "T", displayUnit: "g", folders: [], items: [], version: 1 } as unknown as ListState;
    applyOps(s, [{ t: "addPerson", person: sam() }]);
    expect(s.people).toHaveLength(1);
  });

  it("removing a person keeps their items, unassigned — nested ones included", () => {
    const s = state({
      people: [sam(), alex()],
      items: [
        item({ id: "a", personId: "sam" }),
        item({ id: "b", name: "Cook Kit", personId: "alex", sortOrder: 1 }),
        item({ id: "c", name: "Pot", parentId: "b", personId: "alex", sortOrder: 0 }),
      ],
    });
    applyOps(s, [{ t: "removePerson", id: "alex" }]);
    expect(s.items).toHaveLength(3); // the gear survives
    expect(s.items.find((i) => i.id === "b")!.personId).toBeUndefined();
    expect(s.items.find((i) => i.id === "c")!.personId).toBeUndefined();
    expect(s.items.find((i) => i.id === "a")!.personId).toBe("sam"); // untouched
  });
});

describe("normalizePerson + patches", () => {
  it("clamps the name and never leaves a person nameless", () => {
    expect(normalizePerson(person({ name: "x".repeat(80) })).name).toHaveLength(60);
    expect(normalizePerson(person({ name: "   " })).name).toBe("Person");
  });

  it("rejects a hostile colorKey — it is interpolated into CSS", () => {
    expect(normalizePerson(person({ colorKey: "x,url(//evil)" })).colorKey).toBe("other");
    expect(normalizePerson(person({ colorKey: "sleep" })).colorKey).toBe("sleep");
  });

  it("a rename to nothing is ignored, not stored", () => {
    const s = state({ people: [sam()] });
    applyOps(s, [{ t: "updatePerson", id: "sam", patch: { name: "   " } }]);
    expect(s.people![0]!.name).toBe("Sam");
  });

  it("a hostile colorKey patch is dropped", () => {
    const s = state({ people: [sam()] });
    applyOps(s, [{ t: "updatePerson", id: "sam", patch: { colorKey: "u r l(x)" } }]);
    expect(s.people![0]!.colorKey).toBe("shelter");
  });
});

describe("personId on items", () => {
  it("assigns and clears through updateItem (null = the wire's clear)", () => {
    const s = state({ people: [sam()], items: [item()] });
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { personId: "sam" } }]);
    expect(s.items[0]!.personId).toBe("sam");
    applyOps(s, [{ t: "updateItem", id: "i1", patch: { personId: null } }]);
    expect(s.items[0]!.personId).toBeUndefined();
  });

  it("heals a dangling assignee on updateItem — both sides converge after a race", () => {
    const s = state({ people: [sam()], items: [item()] });
    // a removePerson and an in-flight assignment can land in either order; the
    // reducer runs on both client and server, so both end unassigned
    applyOps(s, [
      { t: "removePerson", id: "sam" },
      { t: "updateItem", id: "i1", patch: { personId: "sam" } },
    ]);
    expect(s.items[0]!.personId).toBeUndefined();
  });

  it("heals a dangling assignee on addItem, like a dangling folderId", () => {
    const s = state({ people: [sam()] });
    applyOps(s, [
      { t: "addItem", item: item({ id: "ok", personId: "sam" }) },
      { t: "addItem", item: item({ id: "bad", personId: "ghost", sortOrder: 1 }) },
    ]);
    expect(s.items.find((i) => i.id === "ok")!.personId).toBe("sam");
    expect(s.items.find((i) => i.id === "bad")!.personId).toBeUndefined();
  });
});

describe("filtering + per-person totals", () => {
  const crew = () => [sam(), alex()];
  // Sam's can (1 kg), Alex's kit (500 g) with an inheriting pot (300 g) and
  // Sam's own spoon (50 g) nested inside Alex's kit, plus an unclaimed tarp.
  const gear = (): Item[] => [
    item({ id: "can", personId: "sam" }),
    item({ id: "kit", name: "Cook Kit", personId: "alex", unitWeightMg: 500, sortOrder: 1 }),
    item({ id: "pot", name: "Pot", parentId: "kit", unitWeightMg: 300, sortOrder: 0 }),
    item({ id: "spoon", name: "Spoon", parentId: "kit", personId: "sam", unitWeightMg: 50, sortOrder: 1 }),
    item({ id: "tarp", name: "Tarp", unitWeightMg: 700, sortOrder: 2 }),
  ];

  // what the big number is of once it's narrowed: the editor and the share page both read
  // it here (Ryan, 2026-12-07: "the big number matches between editor and read only views")
  it("packCaption names whose pack the figure is, and says nothing for everyone", () => {
    expect(packCaption(crew(), null)).toBeUndefined();
    expect(packCaption(crew(), "sam")).toEqual({ name: "Sam", suffix: "’s pack" });
    expect(packCaption(crew(), UNASSIGNED)).toBe("Unassigned gear");
    expect(packCaption(crew(), "gone")).toBeUndefined();
  });

  // (2026-12-20 walkthrough) the reader's own chip is "Me", whose pack is theirs
  it("packCaption calls Me's pack My pack", () => {
    const people = [{ id: "me", name: "Me", sortOrder: 0 }, { id: "sam", name: "Sam", sortOrder: 1 }];
    expect(packCaption(people, "me")).toBe("My pack");
    expect(packCaption(people, "sam")).toEqual({ name: "Sam", suffix: "’s pack" });
    expect(isMe(" me ")).toBe(true);
    expect(isMe("Mel")).toBe(false);
  });

  it("clearChecksTitle says whose checks go", () => {
    expect(clearChecksTitle(crew(), null)).toBe("Clear all checks?");
    expect(clearChecksTitle(crew(), "sam")).toBe("Clear Sam’s checks?");
    expect(clearChecksTitle(crew(), UNASSIGNED)).toBe("Clear checks on unassigned gear?");
    expect(clearChecksTitle([{ id: "me", name: "Me", colorKey: "other", sortOrder: 0 }], "me")).toBe("Clear your checks?");
  });

  it("effectivePersonId: own claim, else the parent's", () => {
    const kit = item({ id: "kit", personId: "alex" });
    expect(effectivePersonId(item({ id: "pot" }), kit)).toBe("alex");
    expect(effectivePersonId(item({ id: "spoon", personId: "sam" }), kit)).toBe("sam");
    expect(effectivePersonId(item({ id: "tarp" }), null)).toBeUndefined();
  });

  it("filterItemsForPerson is strict — the counted set", () => {
    const items = gear();
    expect(filterItemsForPerson(items, "sam").map((i) => i.id)).toEqual(["can", "spoon"]);
    expect(filterItemsForPerson(items, "alex").map((i) => i.id)).toEqual(["kit", "pot"]);
    expect(filterItemsForPerson(items, UNASSIGNED).map((i) => i.id)).toEqual(["tarp"]);
    expect(filterItemsForPerson(items, null)).toBe(items); // everyone = the list itself
  });

  it("the visible set keeps a parent as context around a matching child", () => {
    const items = gear();
    // Sam's spoon lives in Alex's kit — the kit stays visible so the spoon has a home
    expect(selectItemsForPerson(items, "sam").visible.map((i) => i.id)).toEqual(["can", "kit", "spoon"]);
    // …but Alex's view never needed the favor: his kit is his
    expect(selectItemsForPerson(items, "alex").visible.map((i) => i.id)).toEqual(["kit", "pot"]);
  });

  it("resolves the strict and visible sets from one selection", () => {
    const selected = selectItemsForPerson(gear(), "sam");
    expect(selected.counted.map((i) => i.id)).toEqual(["can", "spoon"]);
    expect(selected.visible.map((i) => i.id)).toEqual(["can", "kit", "spoon"]);
  });

  it("per-person totals are the strict set through the ordinary computeTotals", () => {
    const items = gear();
    const forRyan = computeTotals({ folders: [], items: filterItemsForPerson(items, "sam") });
    expect(forRyan.totalMg).toBe(1050); // can + spoon, never the kit he only visits
    const forMatt = computeTotals({ folders: [], items: filterItemsForPerson(items, "alex") });
    expect(forMatt.totalMg).toBe(800); // kit + inheriting pot
  });

  it("hasUnassignedTopLevel reads top-level rows only — children follow their parent", () => {
    expect(hasUnassignedTopLevel(gear())).toBe(true); // the tarp
    expect(hasUnassignedTopLevel(gear().filter((i) => i.id !== "tarp"))).toBe(false);
  });

  it("personSlot is the display-order index the CSS filter matches on", () => {
    const people = [alex(), sam()]; // array order ≠ sortOrder
    expect(sortedPeople(people).map((p) => p.id)).toEqual(["sam", "alex"]);
    expect(personSlot(people, "sam")).toBe(0);
    expect(personSlot(people, "alex")).toBe(1);
    expect(personSlot(people, "ghost")).toBeNull();
    expect(personSlot(people, undefined)).toBeNull();
  });

  it("carriedTotalsMg gives each chip its carry, and no chip a zero", () => {
    const totalsByChip = carriedTotalsMg({ folders: [], items: gear(), people: crew() });
    expect(totalsByChip).toEqual({ sam: 1050, alex: 800, [UNASSIGNED]: 700 });
    // a person with nothing gets no entry — a "0 g" chip suffix is noise
    const bare = carriedTotalsMg({ folders: [], items: [], people: crew() });
    expect(bare).toEqual({});
  });
});

describe("round-trips", () => {
  const full = () =>
    state({
      people: [sam(), alex()],
      items: [item({ id: "can", personId: "sam" }), item({ id: "tarp", name: "Tarp", sortOrder: 1 })],
    });

  it("survives the full-snapshot round trip", () => {
    const back = fullSnapToState(stateToFullSnap(full()));
    expect(back.people).toHaveLength(2);
    expect(back.items.find((i) => i.id === "can")!.personId).toBe("sam");
  });

  it("diffs and re-applies people like every other entity", () => {
    const base = full();
    const target = full();
    // rename sam, drop alex, add a third
    target.people = [
      { ...sam(), name: "Sam K" },
      person({ id: "jo", name: "Jo", sortOrder: 2 }),
    ];
    const diff = diffListState(base, target);
    expect(diff.peopleUpsert?.map((p) => p.id).sort()).toEqual(["jo", "sam"]);
    expect(diff.peopleDel).toEqual(["alex"]);
    const rebuilt = applyListDiff(base, diff);
    expect(sortedPeople(rebuilt.people).map((p) => p.name)).toEqual(["Sam K", "Jo"]);
  });

  it("a snapshot diff on states that predate people doesn't invent the key", () => {
    const old = { title: "T", displayUnit: "g", folders: [], items: [], version: 1 } as unknown as ListState;
    const diff = diffListState(old, old);
    expect(diff.peopleUpsert).toBeUndefined();
    expect(diff.peopleDel).toBeUndefined();
  });

  it("cloneListData keeps the crew with fresh ids and re-pointed assignments", () => {
    const src = full();
    const copy = cloneListData(src);
    expect(copy.people).toHaveLength(2);
    // every id re-minted…
    for (const p of copy.people) expect(["sam", "alex"]).not.toContain(p.id);
    // …and the assignment follows the same person by name
    const can = copy.items[0]!;
    const carrier = copy.people.find((p) => p.id === can.personId);
    expect(carrier?.name).toBe("Sam");
    // a dangling source assignment degrades to unassigned
    const wonky = cloneListData({ ...src, items: [item({ personId: "ghost" })] });
    expect(wonky.items[0]!.personId).toBeUndefined();
  });

  it("JSON backup round-trips people and re-points personId through fresh ids", () => {
    const src = full();
    const json = listToJson(src);
    const back = jsonToListImport(json)!;
    expect(back.data.people).toHaveLength(2);
    const can = back.data.items.find((i) => i.name === "Bear Can")!;
    const carrier = back.data.people!.find((p) => p.id === can.personId);
    expect(carrier?.name).toBe("Sam");
    // ids re-minted, so the file's ids never survive into the new list
    for (const p of back.data.people!) expect(["sam", "alex"]).not.toContain(p.id);
  });

  it("a backup written before people existed imports with an empty crew", () => {
    const legacy = JSON.stringify({ title: "Old", folders: [], items: [] });
    expect(jsonToListImport(legacy)!.data.people).toEqual([]);
  });

  it("CSV appends a Person column with the EFFECTIVE carrier and reads it back", () => {
    const snap = {
      ...full(),
      items: [
        item({ id: "kit", name: "Cook Kit", personId: "alex" }),
        item({ id: "pot", name: "Pot", parentId: "kit", sortOrder: 1 }),
        item({ id: "tarp", name: "Tarp", sortOrder: 2 }),
      ],
    } as unknown as ListSnapshot;
    const csv = listToCsv(snap);
    // read the column by its header, not its position: a column added after Person
    // (Needs Cooking) must not turn this into a test of what the last column is
    const [header, ...lines] = csv.split("\n");
    const iPerson = header!.split(",").indexOf("Person");
    expect(iPerson).toBeGreaterThan(header!.split(",").indexOf("Kcal"));
    const potLine = lines.find((l) => l.includes("Pot"))!;
    expect(potLine.split(",")[iPerson]).toBe("Alex"); // the child flattens, so its inherited carrier is written out

    const back = csvToListData(csv);
    expect(back.people?.map((p) => p.name).sort()).toEqual(["Alex"]);
    const backPot = back.items.find((i) => i.name === "Pot")!;
    expect(back.people!.find((p) => p.id === backPot.personId)?.name).toBe("Alex");
    const backTarp = back.items.find((i) => i.name === "Tarp")!;
    expect(backTarp.personId).toBeUndefined();
  });

  it("a CSV with no Person column (LighterPack) imports peopleless, key and all", () => {
    const back = csvToListData("Item Name,Weight,Unit\nTent,900,g\n");
    expect("people" in back).toBe(false);
  });

  it("the bulk paths number repeated names apart rather than dropping anyone", () => {
    // a raw create, a hand-edited backup, or a list written before the rule — the
    // reducer's one-at-a-time refusal never ran over these. Suffix, don't drop:
    // dropping a person unassigns every row they carry.
    const crew = [
      person({ id: "a", name: "Sam" }),
      person({ id: "b", name: "sam" }),
      person({ id: "c", name: "Sam" }),
      person({ id: "d", name: "Ana" }),
    ];
    // each keeps their OWN spelling and only gains a number — disambiguating is not
    // a licence to restyle how someone wrote their name
    expect(uniquifyPersonNames(crew).map((p) => p.name)).toEqual(["Sam", "sam 2", "Sam 3", "Ana"]);
    expect(crew.map((p) => p.id)).toEqual(["a", "b", "c", "d"]); // nobody lost
  });

  it("keeps a numbered name inside the cap, so it is still distinct once it is read back", () => {
    // The suffix used to be appended past the 60-character cap; the next read clamped
    // both names to the same 60 characters and the pair was a duplicate again.
    const long = "N".repeat(MAX_PERSON_NAME_LEN);
    const crew = uniquifyPersonNames([person({ id: "a", name: long }), person({ id: "b", name: long }), person({ id: "c", name: long })]);
    const names = crew.map((p) => p.name);
    expect(names.every((n) => n.length <= MAX_PERSON_NAME_LEN)).toBe(true);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(3);
    expect(names[1]!.endsWith(" 2")).toBe(true);
  });

  it("a JSON backup holding two same-named people imports as two people", () => {
    const json = listToJson({
      ...full(),
      people: [person({ id: "a", name: "Sam" }), person({ id: "b", name: "Sam", sortOrder: 1 })],
      items: [item({ id: "i1", personId: "a" }), item({ id: "i2", personId: "b", sortOrder: 1 })],
    } as never);
    const back = jsonToListImport(json)!;
    // two people, as the backup had them; the create numbers the names apart
    // (tests/createList.test.ts)
    expect(back.data.people!.map((p) => p.name)).toEqual(["Sam", "Sam"]);
    // …and they are two DIFFERENT carriers, not one merged person
    const [one, two] = back.data.items.map((i) => i.personId);
    expect(one).toBeTruthy();
    expect(two).toBeTruthy();
    expect(one).not.toBe(two);
  });

  it("markdown compares carriers by ID, so same-named people don't merge in the diff", () => {
    // names are unique per list now, but a list written before that rule can hold
    // two — comparing the strings would silently un-name a child carried by the other
    const snap = {
      ...full(),
      people: [person({ id: "sam", name: "Sam" }), person({ id: "sam2", name: "Sam", sortOrder: 1 })],
      items: [
        item({ id: "kit", name: "Cook Kit", personId: "sam" }),
        item({ id: "pot", name: "Pot", parentId: "kit", personId: "sam2", sortOrder: 1 }),
      ],
    } as unknown as ListSnapshot;
    expect(listToMarkdown(snap)).toContain("Pot *(Sam)*");
  });

  it("markdown names the carrier, and a child only when it differs from the group's", () => {
    const snap = {
      ...full(),
      items: [
        item({ id: "kit", name: "Cook Kit", personId: "alex" }),
        item({ id: "pot", name: "Pot", parentId: "kit", sortOrder: 1 }),
        item({ id: "spoon", name: "Spoon", parentId: "kit", personId: "sam", sortOrder: 2 }),
      ],
    } as unknown as ListSnapshot;
    const md = listToMarkdown(snap);
    expect(md).toContain("Cook Kit *(Alex)*");
    expect(md).not.toContain("Pot *(Alex)*"); // inherits silently
    expect(md).toContain("Spoon *(Sam)*"); // the exception is worth naming
  });

});

// Not round-trips — standing invariants. The vault one is a privacy-omission
// canary, sibling in spirit to tests/bodyWeightPrivacy.test.ts.
describe("standing invariants", () => {
  it("tidyStoredList tidies person names like folder names", () => {
    const s = state({ people: [person({ name: "Sam's  brother" })] });
    tidyStoredList(s);
    expect(s.people![0]!.name).toBe("Sam’s brother");
  });

  it("the vault never captures who carries a thing", () => {
    const caps = captureFromList(
      [item({ id: "can", name: "Bear Can", brand: "BearVault", personId: "sam", weightOverridden: true })],
      [],
    );
    expect(caps).toHaveLength(1);
    expect("personId" in caps[0]!).toBe(false);
  });
});

describe("change summaries", () => {
  const before = { items: [item({ id: "can" })], folders: [], people: [sam(), alex()] };

  it("names an added person, at the days' structural level", () => {
    expect(summarizeOps([{ t: "addPerson", person: alex() }])).toBe("Added Alex to the trip");
  });

  it("names a removed person from the before state", () => {
    expect(summarizeOps([{ t: "removePerson", id: "alex" }], before)).toBe("Removed Alex from the trip");
  });

  it("says who an item went to", () => {
    expect(
      summarizeOps([{ t: "updateItem", id: "can", patch: { personId: "alex" } }], before),
    ).toBe("Reassigned Bear Can to Alex");
    expect(
      summarizeOps([{ t: "updateItem", id: "can", patch: { personId: null } }], before),
    ).toBe("Reassigned Bear Can");
  });

  it("a rename is worth naming; a recolor stays a count", () => {
    expect(
      summarizeOps([{ t: "updatePerson", id: "alex", patch: { name: "Alexis" } }], before),
    ).toBe("Renamed Alex → Alexis");
    expect(
      summarizeOps([{ t: "updatePerson", id: "alex", patch: { colorKey: "water" } }], before),
    ).toBe("Edited 1 person");
  });
});

describe("read paths", () => {
  const row = (data: Partial<ListData>) =>
    ({
      id: 1,
      publicSlug: "trip-a1b2c3",
      editTokenHash: "hash",
      shareCode: "ABC123",
      title: "Trip",
      description: null,
      displayUnit: "g",
      startDate: null,
      endDate: null,
      data: { folders: [], items: [], days: [], waypoints: [], ...data },
      version: 1,
      updatedAt: new Date("2026-08-06T00:00:00Z"),
    }) as unknown as ListRow;

  it("people + assignments ride every read path — they are list content, like days", () => {
    const snap = rowToSnapshot(
      row({ people: [sam()], items: [item({ id: "can", personId: "sam", packed: true })] }),
    );
    expect(snap.people).toHaveLength(1);
    expect(snap.people![0]!.name).toBe("Sam");
    expect(snap.items[0]!.personId).toBe("sam");
    // …while the tick beside them is still the owner's own business
    expect("packed" in snap.items[0]!).toBe(false);
  });

  it("a row written before people existed reads back with an empty crew", () => {
    const snap = rowToSnapshot(row({}));
    expect(snap.people).toEqual([]);
  });
});

describe("persistence — the silent-erasure regression", () => {
  const readData = async (db: TestDb, editToken: string) => {
    const [r] = await db.select().from(lists).where(eq(lists.editTokenHash, sha256Hex(editToken)));
    return r!.data as ListData;
  };

  it("people survive an edit that has nothing to do with them", async () => {
    // the exact shape the waypoints bug had: the reducer holds the entity, the
    // write path's data literal forgets the key, and the next keystroke erases it
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const { editToken } = await makeList(db, "Crew trip", {
      data: { folders: [], items: [item({ id: "can" })] },
    });
    await applyOpsByEditToken(
      editToken,
      [
        { t: "addPerson", person: sam() },
        { t: "updateItem", id: "can", patch: { personId: "sam" } },
      ],
      db,
    );
    // the unrelated keystroke batch
    await applyOpsByEditToken(editToken, [{ t: "updateItem", id: "can", patch: { name: "Bear Can 2" } }], db);
    const data = await readData(db, editToken);
    expect(data.people).toHaveLength(1);
    expect(data.items[0]!.personId).toBe("sam");
  });

  it("a snapshot restore brings the crew back", async () => {
    const db = await createTestDb(LISTS_DDL, SNAPSHOTS_DDL);
    const { editToken } = await makeList(db, "Crew trip", {
      data: {
        folders: [],
        items: [item({ id: "can", personId: "sam" })],
        people: [sam()],
      },
    });
    // wreck it: the mutate snapshots the pre-edit state (people included) first
    await applyOpsByEditToken(editToken, [{ t: "removePerson", id: "sam" }], db);
    expect((await readData(db, editToken)).people).toHaveLength(0);
    const snaps = await listSnapshotsByEditToken(editToken, db);
    expect(snaps!.length).toBeGreaterThan(0);
    const restored = await restoreSnapshotByEditToken(editToken, snaps![0]!.id, db);
    expect(restored!.people).toHaveLength(1);
    expect(restored!.people![0]!.name).toBe("Sam");
    expect(restored!.items[0]!.personId).toBe("sam");
  });
});
