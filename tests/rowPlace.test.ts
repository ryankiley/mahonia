// What typing over a ride's or a bed's name does to what it is and where.
import { describe, expect, it } from "vitest";
import { nameRow, placeRow, tellRow } from "../app/utils/rowPlace";
import { placeLeads, rowName, rowWhat } from "../shared/places";
import type { DayEntry } from "../shared/types";

const bed = (e: Partial<DayEntry> = {}): DayEntry => ({ id: "a", label: "Check in", kind: "stay", ...e });
const ride = (e: Partial<DayEntry> = {}): DayEntry => ({ id: "a", label: "Bus", kind: "ride", ...e });
const ARVE = { label: "Hôtel de l’Arve", lat: 45.92, lon: 6.87, kind: "stay" as const, category: "Hotel" };
const at = { place: ARVE.label, lat: ARVE.lat, lon: ARVE.lon };

describe("a bed's name", () => {
  it("picked, goes over what the row is", () => {
    expect(nameRow(bed(), ARVE)).toEqual(bed(at));
  });

  it("picked for a name half typed, or none, takes the map's word for what it is", () => {
    expect(nameRow(bed({ label: "hotel de l" }), ARVE)).toEqual(bed({ label: "Hotel", ...at }));
    expect(nameRow(bed({ label: "" }), ARVE)).toEqual(bed({ label: "Hotel", ...at }));
    expect(nameRow(bed({ label: "", kind: "hut" }), { ...ARVE, category: undefined })).toMatchObject({ label: "Hut", ...at });
    // a place with nothing said of what it is, moved to another
    expect(nameRow(bed({ label: "Gîte", lat: 1, lon: 2 }), ARVE)).toMatchObject({ label: "Hotel", ...at });
  });

  it("typed over a place, renames it where it stands, or is what the row is again", () => {
    expect(nameRow(bed(at), { label: "The Arve" })).toEqual(bed({ ...at, place: "The Arve" }));
    expect(nameRow(bed(at), { label: "Hotel" })).toEqual(bed({ label: "Hotel" }));
    expect(nameRow(bed(), { label: "Gîte Le Pontet" })).toEqual(bed({ label: "Gîte Le Pontet" }));
  });

  it("emptied, lets go of the place, then of the row", () => {
    expect(nameRow(bed(at), { label: "" })).toEqual(bed());
    expect(nameRow(bed(), { label: "" })).toBeNull();
    expect(nameRow(bed({ label: "Gîte", lat: 1, lon: 2 }), { label: "" })).toBeNull();
  });
});

it("what a bed is, emptied, leaves its place's name", () => {
  const bare = tellRow(bed(at), "");
  expect(bare).toEqual(bed({ ...at, label: at.place }));
  expect(nameRow(bare, { label: "Gîte" })).toMatchObject({ label: "Gîte", place: "Gîte" });
  expect(tellRow(bare, "Check in")).toEqual(bed(at));
});

describe("which of a row's two names leads", () => {
  const said = (e: DayEntry) => [rowName(e), rowWhat(e)];
  it("a bed's place, whatever it's called, and a ride's name", () => {
    expect(said(bed({ place: "Arve" }))).toEqual(["Arve", "Check in"]);
    expect(said(bed({ label: "Night with Sam", place: "Arve" }))).toEqual(["Arve", "Night with Sam"]);
    for (const label of ["Bus", "Shuttle", "Bus to Arp Nouvaz"]) expect(said(ride({ label, place: "Arve" }))).toEqual([label, ""]);
  });
  it("a stop's place, over what it is", () => {
    expect(said({ id: "a", label: "Shop", kind: "stop", place: "Montbell" })).toEqual(["Montbell", "Shop"]);
  });
  it("whichever there is", () => {
    expect(placeLeads(bed())).toBe(false);
    // saved before a row had a place of its own
    expect(said(ride({ label: "Arnouva", lat: 1, lon: 2 }))).toEqual(["Arnouva", ""]);
  });
});

describe("a ride", () => {
  const bus = ride(at);
  it("renamed, stays where it is", () => {
    expect(nameRow(bus, { label: "Bus to Kyoto" })).toEqual({ ...bus, label: "Bus to Kyoto" });
    expect(nameRow(ride(), { label: "Express" })).toEqual(ride({ label: "Express" }));
  });
  it("emptied, is called by its place, and then goes", () => {
    const left = nameRow(bus, { label: "" })!;
    expect(left).toEqual(ride({ ...at, label: at.place }));
    expect(nameRow(left, { label: "" })).toBeNull();
  });
  it("is given a place under it, typed or picked, and loses it", () => {
    expect(placeRow(ride(), { label: "Arnouva" })).toEqual(ride({ place: "Arnouva" }));
    expect(placeRow(ride(), ARVE)).toEqual(bus);
    expect(placeRow(bus, { label: "" })).toEqual(ride());
  });
});
