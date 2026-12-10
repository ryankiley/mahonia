// Model years (2026-12-05): the variant's year reader everything that orders or matches by
// year shares (shared/modelYear.ts), and the research checks that hold a year to a citation
// and a revision to a changed spec (scripts/researchChecks.ts, runYearChecks).
import { describe, expect, it } from "vitest";
import { isYearStamp, variantYear, withoutYear } from "../shared/modelYear";
import { runYearChecks, slugYear } from "../scripts/researchChecks";
import type { ResearchRow } from "../scripts/research";

describe("the variant's year", () => {
  it("reads a bare year part and leaves the rest of the variant", () => {
    expect(variantYear("Men's Medium, 2025")).toBe(2025);
    expect(variantYear("2024")).toBe(2024);
    expect(variantYear("Men's Medium")).toBeNull();
    expect(variantYear("10000mAh")).toBeNull();
    expect(variantYear(null)).toBeNull();
    expect(withoutYear("Men's Medium, 2025")).toBe("Men's Medium");
    expect(withoutYear("2024")).toBe("");
  });

  it("knows a stamp from a different size", () => {
    expect(isYearStamp("Medium", "Medium, 2025")).toBe(true);
    expect(isYearStamp(null, "2025")).toBe(true);
    expect(isYearStamp("Medium", "Large, 2025")).toBe(false);
    expect(isYearStamp("Medium, 2024", "Medium, 2025")).toBe(false);
  });
});

describe("slugYear: a year the page's own URL states", () => {
  it("reads the last path segment", () => {
    expect(slugYear("https://www.lasportivausa.com/products/alpine-guide-primaloft-hoody-mens-2024", 2024)).toBe(true);
    expect(slugYear("https://ewritable.net/brands/kindle/tablets/kindle-scribe-2024/", 2024)).toBe(true);
  });
  it("never a date: a blog's /2024/10/16/ path, an archive capture, an image, an id", () => {
    expect(slugYear("https://blog.the-ebook-reader.com/2024/10/16/new-12th-gen-kindle-paperwhite-specs-and-features-summary/", 2024)).toBe(false);
    expect(slugYear("https://web.archive.org/web/20241204125843/https://www.example.com/products/tent", 2024)).toBe(false);
    expect(slugYear("https://humagel.com/cdn/shop/files/Original_Strawberries_NF_graphic_2026_sm.webp", 2026)).toBe(false);
    expect(slugYear("https://example.com/p/2026", 2026)).toBe(false);
  });
  it("reads the captured page inside an archive capture", () => {
    expect(slugYear("https://web.archive.org/web/20250101000000/https://www.lasportivausa.com/products/aerial-shorts-womens-2025", 2025)).toBe(true);
  });
});

const base: ResearchRow = {
  brand: "Patagonia",
  name: "Houdini Jacket",
  variant: "Men's Medium",
  category_hint: "clothing",
  common_name: "Wind jacket",
  weight_value: 105,
  weight_unit: "g",
  weight_source: "manufacturer",
  source_url: "https://www.patagonia.com/product/mens-houdini-jacket/24142.html",
  quote: "Weight 105 g (3.7 oz)",
};
const codes = (rows: ResearchRow[]) => runYearChecks([{ file: "t.json", rows }]).map((f) => f.code).sort();

describe("runYearChecks", () => {
  it("passes a year the quote names as the model's, a cited year, and rows with none", () => {
    expect(codes([base])).toEqual([]);
    expect(codes([{ ...base, attributes: { year: 2025 }, quote: "The 2025 model weighs 105 g" }])).toEqual([]);
    expect(codes([{ ...base, attributes: { year: 2025 }, year_source_url: "https://example.com/houdini-launch", year_quote: "the new 2025 Houdini" }])).toEqual([]);
    // a silent revision, dated by the earliest capture that shows the new spec, quoted with its date
    expect(codes([{ ...base, attributes: { year: 2023 }, year_source_url: "https://web.archive.org/web/20230412000000/https://durstongear.com/products/x-mid-pro-2", year_quote: "archived 2023-04-12: Weight 595 g" }])).toEqual([]);
  });

  it("reads a maker's season code as its year, never one inside a product code", () => {
    const fw26 = { ...base, attributes: { year: 2026 }, year_source_url: "https://us.samaya-equipment.com/products/rad-2-0-ultra-tent" };
    expect(codes([{ ...fw26, year_quote: "Weighed in its minimum configuration. Verified · FW26" }])).toEqual([]);
    expect(codes([{ ...base, attributes: { year: 2025 }, quote: "SS25 collection, 105 g" }])).toEqual([]);
    expect(codes([{ ...fw26, year_quote: "Verified · FW25" }])).toEqual(["year-cite"]);
    expect(codes([{ ...fw26, year_quote: "Reference RAD2P0UTWFW26" }])).toEqual(["year-cite"]);
    expect(codes([{ ...base, attributes: { year: 2026 }, quote: "Weight 105 g, ref fw26" }])).toEqual(["year-uncited"]);
  });

  it("refuses a year nothing backs, and a citation that doesn't name it", () => {
    expect(codes([{ ...base, attributes: { year: 2025 } }])).toEqual(["year-uncited"]);
    // a bare year in a quote isn't the model's ("© 2025")
    expect(codes([{ ...base, attributes: { year: 2025 }, quote: "Weight 105 g. © 2025 Patagonia" }])).toEqual(["year-uncited"]);
    expect(codes([{ ...base, attributes: { year: 2025 }, year_source_url: "https://example.com/x", year_quote: "the new Houdini" }])).toEqual(["year-cite"]);
    expect(codes([{ ...base, year_source_url: "https://example.com/x", year_quote: "2025" }])).toEqual(["year-cite"]);
  });

  it("gives food no year", () => {
    expect(codes([{ ...base, category_hint: "consumable", common_name: "Energy bar", attributes: { year: 2025 }, quote: "2025 model" }])).toEqual(["year-on-food"]);
  });

  it("holds every row of a variant to a year once one states it", () => {
    const cited = { quote: "2025 model, 105 g" };
    expect(codes([{ ...base, ...cited, variant: "Men's Medium, 2025" }, { ...base, variant: "Men's Medium" }])).toEqual(["year-sibling"]);
    // another size is another variant
    expect(codes([{ ...base, ...cited, variant: "Men's Medium, 2025" }, { ...base, variant: "Men's Large" }])).toEqual([]);
  });

  it("calls two years at one weight one product, unless the newer names what changed", () => {
    const y25 = { ...base, variant: "Men's Medium, 2025", quote: "2025 model, 105 g" };
    const y26 = { ...base, variant: "Men's Medium, 2026", quote: "2026 model, 105 g" };
    expect(codes([y25, y26])).toEqual(["year-same-weight"]);
    expect(codes([y25, { ...y26, revision: "new shell fabric" }])).toEqual([]);
    expect(codes([y25, { ...y26, weight_value: 98, quote: "2026 model, 98 g" }])).toEqual([]);
    // a revision note with no older year beside it
    expect(codes([{ ...y26, revision: "new shell fabric" }])).toEqual(["year-revision"]);
  });
});
