import { describe, expect, it } from "vitest";
import { applyOps, MAX_DAY_ENTRIES, MAX_DAYS, normalizeDay, type Op } from "../shared/ops";
import { applyListDiff, diffListState, fullSnapToState, stateToFullSnap } from "../shared/snapshotDiff";
import { cloneListData } from "../shared/clone";
import { jsonToListImport, listToJson } from "../shared/exporters/json";
import { summarizeOps } from "../shared/changeSummary";
import { tripDays } from "../shared/calendar";
import { trailCount } from "../shared/trailLink";
import type { ListState, TripDay } from "../shared/types";
import { blankState, item } from "./helpers/list";
import { inZones } from "./helpers/tz";

const state = (over: Partial<ListState> = {}): ListState => blankState({ days: [], ...over });

const day = (over: Partial<TripDay> = {}): TripDay => ({ id: "d1", sortOrder: 0, ...over });

// Every other typed string is tidied on its way into the list (a curly apostrophe, no
// invisible characters, runs of space collapsed). A day's and a pin's label and note
// were only clamped, so "Ryan's camp" on a day sat under a title reading "Ryan’s trip".
describe("a day's and a pin's words are tidied like the rest of the list's", () => {
  const CURLY = String.fromCharCode(0x2019);
  const ZWSP = String.fromCharCode(0x200b);

  it("on the way in, and on an edit", () => {
    const s = state({ waypoints: [] });
    applyOps(s, [
      { t: "addDay", day: day({ id: "a", label: `  Ryan's   pass${ZWSP} `, note: "It's  steep\nbring poles" }) },
      { t: "addWaypoint", waypoint: { id: "w", kind: "camp", alongM: 500, label: "Ann's  camp", note: `don't${ZWSP} miss it` } },
    ]);
    expect(s.days![0]).toMatchObject({ label: `Ryan${CURLY}s pass`, note: `It${CURLY}s steep\nbring poles` });
    expect(s.waypoints![0]).toMatchObject({ label: `Ann${CURLY}s camp`, note: `don${CURLY}t miss it` });

    applyOps(s, [
      { t: "updateDay", id: "a", patch: { label: "Hiker's  bridge", note: "can't  ford" } },
      { t: "updateWaypoint", id: "w", patch: { label: "Bo's  spring", note: "isn't  reliable" } },
    ]);
    expect(s.days![0]).toMatchObject({ label: `Hiker${CURLY}s bridge`, note: `can${CURLY}t ford` });
    expect(s.waypoints![0]).toMatchObject({ label: `Bo${CURLY}s spring`, note: `isn${CURLY}t reliable` });
  });

  it("a label or note that draws nothing is absent, not stored blank", () => {
    const s = state({ waypoints: [] });
    applyOps(s, [
      { t: "addDay", day: day({ id: "a", label: ZWSP, note: `  ${ZWSP}  ` }) },
      { t: "addWaypoint", waypoint: { id: "w", kind: "camp", alongM: 500, label: `${ZWSP} `, note: ZWSP } },
    ]);
    expect(s.days![0]!.label).toBeUndefined();
    expect(s.days![0]!.note).toBeUndefined();
    expect(s.waypoints![0]!.label).toBeUndefined();
    expect(s.waypoints![0]!.note).toBeUndefined();
    applyOps(s, [{ t: "updateDay", id: "a", patch: { label: "Pass" } }, { t: "updateDay", id: "a", patch: { label: ZWSP } }]);
    expect(s.days![0]!.label).toBeUndefined();
  });
});

describe("day ops", () => {
  it("adds, updates and removes", () => {
    const s = state();
    applyOps(s, [{ t: "addDay", day: day({ id: "a", label: "Over the pass", distanceM: 14_200 }) }]);
    expect(s.days).toHaveLength(1);
    expect(s.days![0]).toMatchObject({ id: "a", label: "Over the pass", distanceM: 14_200 });

    applyOps(s, [{ t: "updateDay", id: "a", patch: { ascentM: 840 } }]);
    expect(s.days![0]!.ascentM).toBe(840);

    applyOps(s, [{ t: "removeDay", id: "a" }]);
    expect(s.days).toHaveLength(0);
  });

  it("refuses a duplicate id, like addFolder does", () => {
    const s = state();
    applyOps(s, [
      { t: "addDay", day: day({ id: "a", distanceM: 1000 }) },
      { t: "addDay", day: day({ id: "a", distanceM: 9999 }) },
    ]);
    expect(s.days).toHaveLength(1);
    expect(s.days![0]!.distanceM).toBe(1000);
  });

  it("caps the itinerary", () => {
    const s = state();
    const ops: Op[] = Array.from({ length: MAX_DAYS + 10 }, (_, i) => ({
      t: "addDay",
      day: day({ id: `d${i}`, sortOrder: i }),
    }));
    applyOps(s, ops);
    expect(s.days).toHaveLength(MAX_DAYS);
  });

  it("ignores an op for a day that isn't there, rather than throwing", () => {
    const s = state();
    applyOps(s, [{ t: "updateDay", id: "nope", patch: { distanceM: 5000 } }]);
    expect(s.days).toHaveLength(0);
  });

  it("removing a day touches nothing else — gear belongs to the trip, not to a Tuesday", () => {
    const s = state({
      items: [item({ id: "i1", folderId: null, name: "Tent", unitWeightMg: 1000 })],
      days: [day({ id: "a" })],
    });
    applyOps(s, [{ t: "removeDay", id: "a" }]);
    expect(s.items).toHaveLength(1);
  });

  it("works on a state that predates days entirely", () => {
    // the shape every existing row has: no `days` key at all
    const s = { title: "T", displayUnit: "g", folders: [], items: [], version: 1 } as unknown as ListState;
    applyOps(s, [{ t: "addDay", day: day({ id: "a" }) }]);
    expect(s.days).toHaveLength(1);
  });
});

describe("normalizeDay", () => {
  it("keeps usable metres and drops the rest", () => {
    expect(normalizeDay(day({ distanceM: 14_200.4, ascentM: 840 }))).toMatchObject({
      distanceM: 14_200,
      ascentM: 840,
    });
  });

  it("clears a zero rather than storing a claim", () => {
    // a zero would read as "this day covers no ground"; absent reads as "not filled in"
    const d = normalizeDay(day({ distanceM: 0, ascentM: 0 }));
    expect(d.distanceM).toBeUndefined();
    expect(d.ascentM).toBeUndefined();
  });

  it("declines nonsense and absurd values", () => {
    expect(normalizeDay(day({ distanceM: -5 })).distanceM).toBeUndefined();
    expect(normalizeDay(day({ distanceM: 1e9 })).distanceM).toBeUndefined();
    expect(normalizeDay(day({ ascentM: 99_999 })).ascentM).toBeUndefined();
    expect(normalizeDay(day({ distanceM: Number.NaN })).distanceM).toBeUndefined();
  });

  it("keeps `rest` only when it's literally true", () => {
    expect(normalizeDay(day({ rest: true })).rest).toBe(true);
    expect(normalizeDay(day({ rest: false as unknown as true })).rest).toBeUndefined();
  });

  it("keeps a hut or a hotel night, and stores a camp as nothing, since absent is a camp", () => {
    expect(normalizeDay(day({ night: "hut" })).night).toBe("hut");
    expect(normalizeDay(day({ night: "hotel" })).night).toBe("hotel");
    expect(normalizeDay(day({ night: "transit" as never })).night).toBeUndefined();
    expect(normalizeDay(day({ night: "camp" as never })).night).toBeUndefined();
    expect(normalizeDay(day({ night: "bivvy" as never })).night).toBeUndefined();
  });

  it("keeps a day's title apart from its night's name, tidied and capped like a label", () => {
    const d = normalizeDay(day({ title: "  Over the  Col de Voza ", label: "Les Contamines" }));
    expect(d.title).toBe("Over the Col de Voza");
    expect(d.label).toBe("Les Contamines");
    expect(normalizeDay(day({ title: "x".repeat(500) })).title).toHaveLength(120);
    expect(normalizeDay(day({ title: "" })).title).toBeUndefined();
  });

  it("keeps a day's rows by name: blank names, repeated ids and the overflow dropped", () => {
    const many = Array.from({ length: MAX_DAY_ENTRIES + 5 }, (_, k) => ({ id: `e${k}`, label: `Bus ${k}`, kind: "ride" as const }));
    expect(normalizeDay(day({ entries: [{ id: "a", label: "  Bus from  Les Houches ", kind: "ride" }, { id: "b", label: "  ", kind: "ride" }, { id: "a", label: "Again", kind: "ride" }, { id: "", label: "No id", kind: "ride" }] })).entries).toEqual([
      { id: "a", label: "Bus from Les Houches", kind: "ride" },
    ]);
    expect(normalizeDay(day({ entries: many })).entries).toHaveLength(MAX_DAY_ENTRIES);
    // none left is no list at all, as every other absent field on a day is
    expect(normalizeDay(day({ entries: [{ id: "b", label: "", kind: "ride" }] })).entries).toBeUndefined();
    expect(normalizeDay(day({ entries: "dinner" as never })).entries).toBeUndefined();
  });

  it("keeps a place's position from the search only whole and to the metre", () => {
    const got = normalizeDay(
      day({
        entries: [
          { id: "a", label: "Hôtel du Buet", kind: "stay", lat: 46.0279871, lon: 6.9204563 },
          { id: "b", label: "Half a place", kind: "stay", lat: 46.02 },
          { id: "c", label: "Off the earth", kind: "stay", lat: 123, lon: 6.9 },
          { id: "d", label: "Not numbers", kind: "stay", lat: "46" as never, lon: "6" as never },
        ],
      }),
    ).entries;
    expect(got).toEqual([
      { id: "a", label: "Hôtel du Buet", kind: "stay", lat: 46.02799, lon: 6.92046 },
      { id: "b", label: "Half a place", kind: "stay" },
      { id: "c", label: "Off the earth", kind: "stay" },
      { id: "d", label: "Not numbers", kind: "stay" },
    ]);
  });

  // an older list's rows carry the search's word for what a place is (`category`), which
  // nothing reads now that a picked place is named by it: a write lets it go
  it("keeps a row's note, and lets go of the search's old word for it", () => {
    const got = normalizeDay(day({ entries: [{ id: "a", label: "Arnouva", note: "  Every  hour ", kind: "ride", ...({ category: " Bus  stop " } as object) }] })).entries;
    expect(got).toEqual([{ id: "a", label: "Arnouva", note: "Every hour", kind: "ride" }]);
  });

  it("keeps a row's time on the 24-hour clock, and an end only after its start", () => {
    const got = normalizeDay(
      day({
        entries: [
          { id: "a", label: "Taxi", kind: "ride", time: "08:00", until: "08:20" },
          { id: "b", label: "Hotel", kind: "stay", time: "15:00", until: "14:00" },
          { id: "c", label: "Shuttle", kind: "ride", time: "4:30 pm" as never },
          { id: "d", label: "Bus", kind: "ride", until: "09:00" },
        ],
      }),
    ).entries;
    expect(got).toEqual([
      { id: "a", label: "Taxi", kind: "ride", time: "08:00", until: "08:20" },
      { id: "b", label: "Hotel", kind: "stay", time: "15:00" },
      { id: "c", label: "Shuttle", kind: "ride" },
      { id: "d", label: "Bus", kind: "ride" },
    ]);
  });

  it("keeps a hike with nothing a place has: no position", () => {
    const got = normalizeDay(
      day({
        entries: [
          { id: "w", label: "Ladder route", kind: "walk", lat: 45.98, lon: 6.89, time: "08:30" },
          { id: "x", label: "Hike", kind: "walk" },
          { id: "l", label: "Shuttle", kind: "ride" },
        ],
      }),
    ).entries;
    // a park day walks twice (tests/hikeRoutes.test.ts has the rest)
    expect(got).toEqual([
      { id: "w", label: "Ladder route", kind: "walk", time: "08:30" },
      { id: "x", label: "Hike", kind: "walk" },
      { id: "l", label: "Shuttle", kind: "ride" },
    ]);
  });

  it("keeps a hike's two ends, tidied, with a position only whole, and no ends on a place", () => {
    const got = normalizeDay(
      day({
        entries: [
          {
            id: "w",
            label: "Hike",
            kind: "walk",
            from: { label: "  Les  Houches ", lat: 45.8909871, lon: 6.7987654 },
            to: { label: "Les Contamines", lat: 45.82 },
          },
          { id: "b", label: "Bus", kind: "ride", from: { label: "Somewhere" } } as never,
          { id: "x", label: "Hotel", kind: "stay", to: { label: "   " } } as never,
        ],
      }),
    ).entries;
    expect(got).toEqual([
      { id: "w", label: "Hike", kind: "walk", from: { label: "Les Houches", lat: 45.89099, lon: 6.79877 }, to: { label: "Les Contamines" } },
      { id: "b", label: "Bus", kind: "ride" },
      { id: "x", label: "Hotel", kind: "stay" },
    ]);
  });

  // where a row is, beside what it is; the walk's are its ends, and its trail end has a note
  it("keeps a place's name for where it is, and the trail end's note on the walk alone", () => {
    const got = normalizeDay(
      day({
        entries: [
          { id: "a", label: "Check in", kind: "stay", place: "  Hotel  Saint Antoine ", lat: 45.89, lon: 6.8 },
          { id: "b", label: "Hotel", kind: "stay", place: "   " },
          { id: "w", label: "Hike", kind: "walk", place: "Somewhere", endNote: " Bus back at 5:10 " } as never,
          { id: "c", label: "Bus", kind: "ride", endNote: "Not a walk" } as never,
        ],
      }),
    ).entries;
    expect(got).toEqual([
      { id: "a", label: "Check in", kind: "stay", place: "Hotel Saint Antoine", lat: 45.89, lon: 6.8 },
      { id: "b", label: "Hotel", kind: "stay" },
      { id: "w", label: "Hike", kind: "walk", endNote: "Bus back at 5:10" },
      { id: "c", label: "Bus", kind: "ride" },
    ]);
  });

  // (Ryan, 2026-12-21: "my japan trip with multiple hikes, one gear pack")
  it("keeps a trail's page on the hike alone, as an http(s) link, and its name only with it", () => {
    const got = normalizeDay(
      day({
        entries: [
          { id: "w", label: "Hike", kind: "walk", trailUrl: "alltrails.com/trail/japan/oita/mount-taisen", trailLabel: " Mount  Taisen " },
          { id: "v", label: "Hike", kind: "walk", trailUrl: "javascript:alert(1)", trailLabel: "Bad" },
          { id: "c", label: "Bus", kind: "ride", trailUrl: "https://alltrails.com" },
        ],
      }),
    ).entries;
    expect(got).toEqual([
      { id: "w", label: "Hike", kind: "walk", trailUrl: "https://alltrails.com/trail/japan/oita/mount-taisen", trailLabel: "Mount Taisen" },
      { id: "v", label: "Hike", kind: "walk" },
      { id: "c", label: "Bus", kind: "ride" },
    ]);
  });

  it("counts the trails a trip links to, a page two days share once and a rest day's not at all", () => {
    const hike = (id: string, trailUrl?: string, rest?: true) => day({ id, rest, entries: [{ id: `w${id}`, label: "Hike", kind: "walk", trailUrl }] });
    expect(trailCount({})).toBe(0);
    expect(trailCount({ days: [hike("a", "https://x.com/a"), hike("b", "https://x.com/a"), hike("c")] })).toBe(1);
    expect(trailCount({ days: [hike("a", "https://x.com/a"), hike("b", "https://x.com/b"), hike("c", "https://x.com/c", true)] })).toBe(2);
    // one AllTrails page, copied from the address bar and from its Share; a map named by its query is its own
    expect(trailCount({ days: [hike("a", "https://www.alltrails.com/trail/x"), hike("b", "https://alltrails.com/trail/x?u=i&sh=abc")] })).toBe(1);
    expect(trailCount({ days: [hike("a", "https://x.com/map?id=1"), hike("b", "https://x.com/map?id=2")] })).toBe(2);
  });

  it("a rest day is expressible, where a zero distance is not", () => {
    const d = normalizeDay(day({ rest: true, distanceM: 0 }));
    expect(d.rest).toBe(true);
    expect(d.distanceM).toBeUndefined();
  });
});

describe("day patches clear as well as set", () => {
  it("sets a title, and an empty one clears it", () => {
    const s = state({ days: [day({ id: "a", label: "Les Contamines" })] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { title: "Over the Col de Voza" } }]);
    expect(s.days![0]).toMatchObject({ title: "Over the Col de Voza", label: "Les Contamines" });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { title: "" } }]);
    expect(s.days![0]!.title).toBeUndefined();
    expect(s.days![0]!.label).toBe("Les Contamines");
  });

  it("takes a day's rows whole, so adding, renaming and removing one is sending the list back", () => {
    const s = state({ days: [day({ id: "a", label: "Les Contamines" })] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { entries: [{ id: "x", label: "Bus from Les Houches", kind: "ride" }] } }]);
    expect(s.days![0]).toMatchObject({ label: "Les Contamines", entries: [{ id: "x", label: "Bus from Les Houches", kind: "ride" }] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { title: "Over the col" } }]);
    expect(s.days![0]!.entries).toEqual([{ id: "x", label: "Bus from Les Houches", kind: "ride" }]);
    applyOps(s, [{ t: "updateDay", id: "a", patch: { entries: [] } }]);
    expect(s.days![0]!.entries).toBeUndefined();
  });

  it("an explicit undefined erases a value", () => {
    const s = state({ days: [day({ id: "a", distanceM: 14_000, ascentM: 800 })] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { ascentM: undefined } }]);
    expect(s.days![0]!.distanceM).toBe(14_000);
    expect(s.days![0]!.ascentM).toBeUndefined();
  });

  it("turning a rest day back into a walking day clears the flag", () => {
    const s = state({ days: [day({ id: "a", rest: true })] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { rest: false } }]);
    expect(s.days![0]!.rest).toBeUndefined();
  });

  it("a night's kind is set by name and cleared by picking camp again", () => {
    const s = state({ days: [day({ id: "a", label: "Rifugio Bonatti" })] });
    applyOps(s, [{ t: "updateDay", id: "a", patch: { night: "hut" } }]);
    expect(s.days![0]!.night).toBe("hut");
    applyOps(s, [{ t: "updateDay", id: "a", patch: { night: "camp" } }]);
    expect(s.days![0]!.night).toBeUndefined();
    expect(s.days![0]!.label).toBe("Rifugio Bonatti");
  });
});

describe("round trips", () => {
  const withDays = state({
    days: [day({ id: "a", sortOrder: 0, label: "In", night: "hut", distanceM: 14_200, ascentM: 840 }), day({ id: "b", sortOrder: 1, rest: true })],
  });

  it("survives a recovery snapshot", () => {
    const back = fullSnapToState(stateToFullSnap(withDays));
    expect(back.days).toHaveLength(2);
    expect(back.days![0]).toMatchObject({ label: "In", night: "hut", distanceM: 14_200 });
    expect(back.days![1]!.rest).toBe(true);
  });

  it("survives a snapshot DIFF, including a delete", () => {
    const target = state({ days: [day({ id: "a", distanceM: 20_000 }), day({ id: "c", label: "New" })] });
    const restored = applyListDiff(withDays, diffListState(withDays, target));
    const ids = restored.days!.map((d) => d.id).sort();
    expect(ids).toEqual(["a", "c"]);
    expect(restored.days!.find((d) => d.id === "a")!.distanceM).toBe(20_000);
  });

  it("diffs against a base that predates days without throwing", () => {
    const old = { title: "T", displayUnit: "g", folders: [], items: [], version: 1 } as unknown as ListState;
    const diff = diffListState(old, withDays);
    expect(diff.daysUpsert).toHaveLength(2);
    expect(applyListDiff(old, diff).days).toHaveLength(2);
  });

  it("survives a JSON backup", () => {
    const parsed = jsonToListImport(listToJson({ ...withDays, description: undefined }))!;
    expect(parsed.data.days).toHaveLength(2);
    expect(parsed.data.days![0]).toMatchObject({ label: "In", night: "hut", distanceM: 14_200, sortOrder: 0 });
    expect(parsed.data.days![1]!.rest).toBe(true);
    // ids are re-minted, like folders and items
    expect(parsed.data.days![0]!.id).not.toBe("a");
  });

  it("imports a backup written before days existed", () => {
    const legacy = JSON.stringify({ title: "T", displayUnit: "g", folders: [], items: [] });
    expect(jsonToListImport(legacy)!.data.days).toEqual([]);
  });

  it("comes along when a list is duplicated, with fresh ids", () => {
    const copy = cloneListData(withDays);
    expect(copy.days).toHaveLength(2);
    expect(copy.days[0]!.id).not.toBe("a");
    expect(copy.days[0]!.label).toBe("In");
    expect(copy.days[0]!.night).toBe("hut");
  });
});

describe("change summary", () => {
  const ctx = { folders: [], items: [] };
  it("names days the way it names folders", () => {
    expect(summarizeOps([{ t: "addDay", day: day({ id: "a" }) }], ctx)).toBe("Added 1 day");
    expect(
      summarizeOps([{ t: "addDay", day: day({ id: "a" }) }, { t: "addDay", day: day({ id: "b" }) }], ctx),
    ).toBe("Added 2 days");
    expect(summarizeOps([{ t: "removeDay", id: "a" }], ctx)).toBe("Removed 1 day");
    expect(summarizeOps([{ t: "updateDay", id: "a", patch: { distanceM: 1000 } }], ctx)).toBe("Edited 1 day");
  });
});

// ---------------------------------------------------------------------------
// Moving a trip must not disturb what's IN it.
//
// The dates are the one control for how many days a trip has. That only works if
// restaging the same trip to a different week is free — and it is, structurally, because
// a TripDay carries no date. It has a position and nothing else, so the calendar decides
// HOW MANY days there are and the entities hold WHAT is in each one. These pin that
// separation, because the obvious "improvement" — hanging a date on each day — is what
// would break it.
// ---------------------------------------------------------------------------

describe("staggering a trip to different dates", () => {
  it("keeps the same number of days when the range shifts by a fortnight", () => {
    expect(tripDays("2026-08-10", "2026-08-13")).toBe(4);
    expect(tripDays("2026-08-24", "2026-08-27")).toBe(4);
  });

  // the month boundary is foodPlan.test.ts's (which owns tripDays); these two cross
  // boundaries that case doesn't — a year, and the night the clocks change
  it("survives a shift across a year boundary", () => {
    expect(tripDays("2026-12-30", "2027-01-02")).toBe(4);
  });

  it("survives a shift over a DST change", () => {
    // US DST ends 2026-11-01. Calendar dates don't have an opinion about clocks, and this
    // is why they're stored as text rather than instants.
    expect(tripDays("2026-10-30", "2026-11-02")).toBe(4);
  });

  it("counts the same span identically wherever the reader is", () => {
    inZones(() => expect(tripDays("2026-08-10", "2026-08-13")).toBe(4));
  });

  it("lengthening by one day is exactly one more day", () => {
    // what "Add a day" does: push the end out by one
    expect(tripDays("2026-08-10", "2026-08-14")).toBe(5);
  });

  it("shortening by one day is exactly one fewer", () => {
    expect(tripDays("2026-08-10", "2026-08-12")).toBe(3);
  });
});
