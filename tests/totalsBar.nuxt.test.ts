// What the pack is made of, under the big number: the parts apart from what they add up
// to, and one calorie figure rather than two.
import { describe, expect, it } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { folder, item, snapshotFor } from "./helpers/list";
import TotalsBar from "~/components/TotalsBar.vue";
import { computeTotals } from "~~/shared/weights";

async function bar(dates: { startDate?: string; endDate?: string } = {}) {
  const list = snapshotFor({
    ...dates,
    folders: [folder()],
    items: [
      item({ id: "1", name: "Tent", unitWeightMg: 1_000_000 }),
      item({ id: "2", name: "Oats", unitWeightMg: 500_000, classification: "consumable", kcal: 6000 }),
      item({ id: "3", name: "Boots", unitWeightMg: 800_000, classification: "worn" }),
    ],
  });
  const w = await mountSuspended(TotalsBar, { props: { list, totals: computeTotals(list), personFilter: null, lengthM: 0 } });
  const labels = (at: string) => w.get(at).findAll(".t-label").map((l) => l.text());
  return { parts: labels(".totals__parts"), sums: labels(".totals__sums"), text: w.get(".totals__sums").text() };
}

describe("TotalsBar", () => {
  it("keeps what's worn with the parts, and Carried out of them", async () => {
    const { parts, sums } = await bar();
    expect(parts).toEqual(["Base", "Consumable", "Worn"]);
    expect(sums).toEqual(["Carried", "Calories"]);
  });

  it("says calories a day instead of the total once the trip has dates", async () => {
    const { sums, text } = await bar({ startDate: "2026-09-07", endDate: "2026-09-09" });
    expect(sums).toEqual(["Carried", "Per day"]);
    expect(text).toContain("2,000 kcal");
    expect(text).not.toContain("6,000");
  });
});
