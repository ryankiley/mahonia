// The airports a flight's ends are found among.
import { expect, it } from "vitest";
import { airportAt, withAirports } from "../server/utils/airports";

it("knows an airport by its code and by where it is", () => {
  expect(withAirports("hnd", [], 6)).toMatchObject([{ code: "HND", kind: "departure", detail: "HND · Tokyo" }]);
  expect(withAirports("QQQ", [], 6)).toEqual([]);
  expect(airportAt({ lat: 45.5887, lon: -122.5969 })).toEqual({ code: "PDX", city: "Portland" });
  expect(airportAt({ lat: 45.33, lon: -121.71 })).toBeUndefined(); // Mount Hood
});

it("puts the airport a code names first in a flight's menu, and gives the others theirs", () => {
  const field = { name: "PDX", detail: "Aerodrome", lat: 45.5887, lon: -122.5969, category: "Aerodrome" };
  const town = { name: "Portland", detail: "City", lat: 45.52, lon: -122.67, category: "City" };
  expect(withAirports("portland", [town, field], 6)).toEqual([town, { ...field, code: "PDX", city: "Portland" }]);
  const menu = withAirports("pdx", [field, town], 6);
  expect(menu.map((p) => p.name)).toEqual(["Portland International Airport", "Portland"]);
});
