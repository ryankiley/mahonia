// The editor's grouped rows, kept when nothing in them moved (keepUnchangedGroups and
// keepUnchangedRows, shared/weights.ts).
//
// Every edit re-groups the whole list: rows by folder, children by parent. The grouping
// makes new arrays each time, and a new array is a new prop to every folder and every
// group, so one added row re-rendered all eight folders of a 220-row list. Handing back
// the previous array for a group whose rows are the same rows in the same order is what
// lets the untouched folders sit still. What's pinned: the same rows in the same order
// come back as the old array (and an unchanged grouping as the old map); any change of
// membership or order comes back as the new one; and what comes back always holds
// exactly what the fresh grouping does.
import { describe, expect, it } from "vitest";
import { keepUnchangedGroups, keepUnchangedRows } from "~~/shared/weights";

const tent = { id: "tent" };
const quilt = { id: "quilt" };
const stove = { id: "stove" };
const pot = { id: "pot" };

describe("keepUnchangedGroups", () => {
  it("hands back the previous map when every group holds the same rows in the same order", () => {
    const prev = new Map([["shelter", [tent, quilt]], ["kitchen", [stove]]]);
    const next = new Map([["shelter", [tent, quilt]], ["kitchen", [stove]]]);
    expect(keepUnchangedGroups(next, prev)).toBe(prev);
  });

  it("keeps the untouched groups' arrays and takes the changed one", () => {
    const shelter = [tent, quilt];
    const prev = new Map([["shelter", shelter], ["kitchen", [stove]]]);
    const kitchen = [stove, pot];
    const out = keepUnchangedGroups(new Map([["shelter", [tent, quilt]], ["kitchen", kitchen]]), prev);
    expect(out).not.toBe(prev);
    expect(out.get("shelter")).toBe(shelter);
    expect(out.get("kitchen")).toBe(kitchen);
    expect([...out.keys()]).toEqual(["shelter", "kitchen"]);
  });

  it("treats the same rows in another order as a change", () => {
    const prev = new Map([["shelter", [tent, quilt]]]);
    const swapped = [quilt, tent];
    const out = keepUnchangedGroups(new Map([["shelter", swapped]]), prev);
    expect(out).not.toBe(prev);
    expect(out.get("shelter")).toBe(swapped);
  });

  it("treats an equal-looking row that is another object as a change", () => {
    const prev = new Map([["shelter", [tent]]]);
    const out = keepUnchangedGroups(new Map([["shelter", [{ id: "tent" }]]]), prev);
    expect(out).not.toBe(prev);
  });

  it("drops a group that emptied, and adds one that appeared", () => {
    const shelter = [tent];
    const prev = new Map([["shelter", shelter], ["kitchen", [stove]]]);
    const gone = keepUnchangedGroups(new Map([["shelter", [tent]]]), prev);
    expect([...gone.keys()]).toEqual(["shelter"]);
    expect(gone.get("shelter")).toBe(shelter);
    const grown = keepUnchangedGroups(new Map([["shelter", [tent]], ["kitchen", [stove]], ["water", [pot]]]), prev);
    expect(grown).not.toBe(prev);
    expect([...grown.keys()]).toEqual(["shelter", "kitchen", "water"]);
    expect(grown.get("shelter")).toBe(shelter);
  });

  it("hands back the fresh grouping when there is nothing before it", () => {
    const next = new Map([["shelter", [tent]]]);
    expect(keepUnchangedGroups(next, undefined)).toBe(next);
  });
});

describe("keepUnchangedRows", () => {
  it("hands back the previous array for the same rows in the same order", () => {
    const prev = [tent, quilt];
    expect(keepUnchangedRows([tent, quilt], prev)).toBe(prev);
  });

  it("takes the new array for a row added, removed or moved", () => {
    const prev = [tent, quilt];
    for (const next of [[tent, quilt, stove], [tent], [quilt, tent]]) expect(keepUnchangedRows(next, prev)).toBe(next);
  });

  it("takes the new array when there is nothing before it", () => {
    const next = [tent];
    expect(keepUnchangedRows(next, undefined)).toBe(next);
  });
});
