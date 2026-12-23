// What typing over a place row's name does to what it is and where.
import { describe, expect, it } from "vitest";
import { nameRow, placeRow, tellRow } from "../app/utils/rowPlace";
import { isPlainKind, isPlainRide, placeLeads, rowName, rowWhat } from "../shared/places";
import { placeWhat } from "../app/utils/placeKinds";
import type { DayEntry } from "../shared/types";

const row = (e: Partial<DayEntry>): DayEntry => ({ id: "a", label: "Dinner", ...e });
const ICHIRAN = { label: "Ichiran Shibuya", lat: 35.66, lon: 139.7, kind: "food" as const, category: "Restaurant" };
const at = { place: ICHIRAN.label, lat: ICHIRAN.lat, lon: ICHIRAN.lon };

describe("a place row's name", () => {
  it("picked, goes over what the row is", () => {
    expect(nameRow(row({}), ICHIRAN)).toEqual(row({ ...at, kind: "food" }));
    expect(nameRow(row({ label: "Meet Sam" }), ICHIRAN)).toEqual(row({ label: "Meet Sam", ...at, kind: "food" }));
  });

  it("picked for a name half typed, takes the map's word for what it is", () => {
    expect(nameRow(row({ label: "ichiran" }), ICHIRAN)).toMatchObject({ label: "Restaurant", ...at });
    expect(nameRow(row({ label: "" }), ICHIRAN)).toMatchObject({ label: "Restaurant", ...at });
    // a place with nothing said of what it is, moved to another
    expect(nameRow(row({ label: "Afuri", lat: 1, lon: 2 }), ICHIRAN)).toMatchObject({ label: "Restaurant", ...at });
  });

  it("typed over a meal, is where that is, and otherwise a rename", () => {
    expect(nameRow(row({}), { label: "Ichiran" })).toEqual(row({ place: "Ichiran" }));
    expect(nameRow(row({}), { label: "Lunch" })).toEqual(row({ label: "Lunch" }));
    expect(nameRow(row({}), { label: "Dinner with Sam" })).toEqual(row({ label: "Dinner with Sam" }));
    expect(nameRow(row({ label: "Rest" }), { label: "Fix the bike" })).toEqual(row({ label: "Fix the bike" }));
  });

  it("reads a name past its accents, as the search does", () => {
    const arve = { label: "Hôtel de l’Arve", lat: 45.92, lon: 6.87, kind: "stay" as const, category: "Hotel" };
    expect(nameRow(row({ label: "Hotel de l'Arve" }), arve)).toMatchObject({ label: "Hotel", place: arve.label });
  });

  it("typed over a place, renames it where it stands, or is what the row is again", () => {
    expect(nameRow(row(at), { label: "Ichiran" })).toEqual(row({ ...at, place: "Ichiran" }));
    expect(nameRow(row(at), { label: "Lunch" })).toEqual(row({ label: "Lunch" }));
  });

  it("emptied, lets go of the place, then of the row", () => {
    expect(nameRow(row(at), { label: "" })).toEqual(row({}));
    expect(nameRow(row({}), { label: "" })).toBeNull();
    expect(nameRow(row({ label: "Afuri", lat: 1, lon: 2 }), { label: "" })).toBeNull();
  });
});

it("what a row is, emptied, leaves its place's name and its icon", () => {
  const bare = tellRow(row(at), "");
  expect(bare).toEqual({ id: "a", label: at.place, place: at.place, lat: at.lat, lon: at.lon, kind: "food" });
  expect(nameRow(bare, { label: "Afuri" })).toMatchObject({ label: "Afuri", place: "Afuri" });
  expect(tellRow(bare, "Dinner")).toEqual(row({ ...at, kind: "food" }));
});

describe("which of a row's two names leads", () => {
  const said = (label: string) => {
    const e = row({ label, place: "Asakusa" });
    return [rowName(e), rowWhat(e)];
  };
  it("the place's, over a word for what it is", () => {
    for (const what of ["Hotel", "Dinner", "Check in", "Mountain pass", "Bus stop", "Luggage transfer", "Hotel night 2"]) expect(said(what)).toEqual(["Asakusa", what]);
  });
  it("anybody's own words, and a ride", () => {
    for (const what of ["Meet Sam", "Dinner with Sam", "Bus to Arp Nouvaz", "Bus", "Taxi back"]) expect(said(what)).toEqual([what, ""]);
  });
  it("whichever there is", () => {
    expect(placeLeads(row({ label: "Hotel" }))).toBe(false);
    expect(rowName(row({ label: "Afuri", lat: 1, lon: 2 }))).toBe("Afuri");
  });
  it("never a word the map has for a place, which is a plain one or gives way to one", () => {
    expect(placeWhat({ label: "x", category: "Bicycle shop" })).toBe("Bicycle shop");
    expect(placeWhat({ label: "x", kind: "shop", category: "Haberdashery" })).toBe("Shop");
    for (const kind of [undefined, "stay", "hut", "camp", "food", "transport", "lift", "departure", "luggage", "shop"] as const) {
      const what = placeWhat({ label: "x", kind });
      expect([what, isPlainKind(what), isPlainRide(what)]).toEqual([what, true, false]);
    }
  });
});

describe("a row called by its own words", () => {
  const bus = row({ label: "Bus", ...at });
  it("renamed, stays where it is", () => {
    expect(nameRow(bus, { label: "Bus to Kyoto" })).toEqual({ ...bus, label: "Bus to Kyoto" });
    // a place picked in its name is where it is, and the name stands
    expect(nameRow(row({ label: "Bus" }), ICHIRAN)).toMatchObject({ label: "Bus", ...at, kind: "transport" });
    expect(nameRow(row({ label: "Bus" }), { label: "Express" })).toEqual(row({ label: "Express" }));
  });
  it("emptied, is called by its place, and then goes", () => {
    const left = nameRow(bus, { label: "" })!;
    expect(left).toMatchObject({ ...at, label: at.place, kind: "transport" });
    expect(nameRow(left, { label: "" })).toBeNull();
  });
  it("is given a place under it, typed or picked, and loses it", () => {
    expect(placeRow(row({ label: "Meet Sam" }), { label: "Afuri" })).toEqual(row({ label: "Meet Sam", place: "Afuri" }));
    expect(placeRow(row({ label: "Meet Sam" }), ICHIRAN)).toMatchObject({ label: "Meet Sam", ...at });
    expect(placeRow(bus, { label: "" })).toEqual(row({ label: "Bus" }));
  });
});
