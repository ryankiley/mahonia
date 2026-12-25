// The key to the day colours under the route map, as chips that pick a day for the map to
// show (Ryan, 2026-12-07: "making these clickable chips, like the people chips, and have
// the map only show that one day"). One value with a setting per day, so a radio group,
// with "All days" first, as "Everyone" leads the people chips.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount, type DOMWrapper } from "@vue/test-utils";
import DayKey from "~/components/DayKey.vue";

enableAutoUnmount(afterEach);

const mountKey = (selected: number | null = null) =>
  mount(DayKey, {
    props: {
      days: [{ id: "a" }, { id: "b" }, { id: "c" }],
      walksNowhere: (i: number) => i === 2,
      colors: ["red", "blue", "green"],
      distancesM: [8000, 6000, 0],
      unit: "km",
      format: (m: number) => `${m / 1000} km`,
      selected,
    },
    attachTo: document.body,
  });

const chips = (w: ReturnType<typeof mountKey>) => w.findAll('[role="radio"]');

describe("the day key's chips", () => {
  it("leads with All days, then each day with its colour and distance", () => {
    const w = mountKey();
    expect(w.get('[role="radiogroup"]').attributes("aria-label")).toBe("Filter by day");
    // the chip's parts, as the eye reads them with the chip's gap between
    const read = (c: DOMWrapper<Element>) =>
      c.findAll("span").map((s) => s.text()).filter(Boolean).join(" ");
    expect(chips(w).map(read)).toEqual(["All days", "Day 1 8 km", "Day 2 6 km", "Day 3 0 km"]);
    expect(chips(w)[1]!.get(".swatch").attributes("style")).toContain("red");
    expect(chips(w).map((c) => c.attributes("aria-checked"))).toEqual(["true", "false", "false", "false"]);
  });

  it("picks a day, and a press on the picked day goes back to all of them", async () => {
    const w = mountKey();
    await chips(w)[2]!.trigger("click");
    expect(w.emitted("pick")).toEqual([[1]]);
    await w.setProps({ selected: 1 });
    expect(chips(w)[2]!.attributes("aria-checked")).toBe("true");
    await chips(w)[2]!.trigger("click");
    expect(w.emitted("pick")!.at(-1)).toEqual([null]);
  });

  // the empty days between two hikes, which the days below fold away (shared/dayGaps)
  it("leaves out a hidden day, and keeps the others' numbers", async () => {
    const w = mountKey();
    await w.setProps({ hidden: (i: number) => i === 1 });
    expect(chips(w).map((c) => c.text())).toEqual(["All days", "Day 18 km", "Day 30 km"]);
    await chips(w)[2]!.trigger("click");
    expect(w.emitted("pick")).toEqual([[2]]);
  });

  it("steps through the days with the arrows, as one tab stop", async () => {
    const w = mountKey(0);
    expect(chips(w).map((c) => c.attributes("tabindex"))).toEqual(["-1", "0", "-1", "-1"]);
    await w.get('[role="radiogroup"]').trigger("keydown", { key: "ArrowRight" });
    expect(w.emitted("pick")).toEqual([[1]]);
  });
});
