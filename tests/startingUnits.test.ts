import { describe, expect, it } from "vitest";
import { regionOf, startingUnits } from "~~/shared/startingUnits";

describe("startingUnits", () => {
  it("starts a US reader in ounces and miles", () => {
    expect(startingUnits(undefined, ["en-US", "en"])).toEqual({ displayUnit: "oz", trailDistanceUnit: "mi" });
  });

  it("starts a UK reader in grams and miles", () => {
    expect(startingUnits(undefined, ["en-GB", "en"])).toEqual({ displayUnit: "g", trailDistanceUnit: "mi" });
  });

  it("starts anyone else in grams and kilometres", () => {
    for (const tag of ["de-DE", "fr-CA", "en-AU", "ja", "pt-BR"])
      expect(startingUnits(undefined, [tag])).toEqual({ displayUnit: "g", trailDistanceUnit: "km" });
  });

  it("reads a bare language as where it is mostly spoken", () => {
    expect(regionOf(["en"])).toBe("US");
    expect(regionOf(["de"])).toBe("DE");
  });

  it("goes by the first language, not one accepted after it", () => {
    expect(startingUnits(undefined, ["de-DE", "en-US"])).toEqual({ displayUnit: "g", trailDistanceUnit: "km" });
  });

  it("skips a tag that isn't one", () => {
    expect(regionOf(["x-bogus", "en-GB"])).toBe("GB");
  });

  it("keeps grams and miles when the browser says nothing", () => {
    expect(startingUnits(undefined, [])).toEqual({ displayUnit: "g", trailDistanceUnit: "mi" });
    expect(startingUnits(undefined, ["x-bogus"])).toEqual({ displayUnit: "g", trailDistanceUnit: "mi" });
  });

  it("keeps the weight unit of the list last opened, and still guesses the distance", () => {
    expect(startingUnits("g", ["en-US"])).toEqual({ displayUnit: "g", trailDistanceUnit: "mi" });
    expect(startingUnits("lb", ["de-DE"])).toEqual({ displayUnit: "lb", trailDistanceUnit: "km" });
  });
});
