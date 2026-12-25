// A hike on Monday and one on Friday, and the days between them with nothing on them: one line
// in the editor that opens them, and left out of the share page, whose next day says how much
// later it is (Ryan, 2026-12-25).
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount, type VueWrapper } from "@vue/test-utils";
import { ref } from "vue";
import ReadonlyTrip from "~/components/ReadonlyTrip.vue";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { blankList } from "./helpers/list";

mockNuxtImport("useGearList", () => () => ({ snapshot: ref(week()), updateDay: vi.fn(), removeDay: vi.fn(), addDay: vi.fn(), setMeta: vi.fn() }));
enableAutoUnmount(afterEach);

const blank = (n: number): TripDay => ({ id: `d${n}`, sortOrder: n - 1 });
/** Monday to Friday, a hike on the first and the last, `over` put on the days it names */
const week = (over: Record<number, Partial<TripDay>> = {}): ListSnapshot =>
  blankList({
    startDate: "2026-07-06",
    endDate: "2026-07-10",
    days: [1, 2, 3, 4, 5].map((n) => ({ ...blank(n), ...(n === 1 ? { title: "Angels Landing", distanceM: 8000 } : n === 5 ? { title: "Devils Garden", distanceM: 12_000 } : {}), ...over[n] })),
  });

describe("in the editor", () => {
  const mountPlan = (snapshot = week()) => mount(TrailPlanPanel, { props: { snapshot, personFilter: null }, attachTo: document.body });
  /** the numbers of the days on show */
  const shown = (w: VueWrapper) => w.findAll(".plan__day").flatMap((d, i) => (d.isVisible() ? [i + 1] : []));
  const lines = (w: VueWrapper) => w.findAll(".plan__gapline").map((b) => [b.text(), b.attributes("aria-expanded")]);

  it("folds them into a line that opens them, and closes them again", async () => {
    const w = mountPlan();
    expect(shown(w)).toEqual([1, 5]);
    expect(lines(w)).toEqual([["Tuesday to Thursday", "false"]]);
    await w.get(".plan__gapline").trigger("click");
    expect(shown(w)).toEqual([1, 2, 3, 4, 5]);
    expect(lines(w)).toEqual([["Tuesday to Thursday", "true"]]);
    await w.get(".plan__gapline").trigger("click");
    expect(shown(w)).toEqual([1, 5]);
  });

  it("shows a day with only somewhere to sleep, and folds the rest", () => {
    const w = mountPlan(week({ 2: { entries: [{ id: "h", label: "Zion Lodge", kind: "stay" }] } }));
    expect(shown(w)).toEqual([1, 2, 5]);
    expect(lines(w)).toEqual([["Wednesday and Thursday", "false"]]);
  });

  it("shows every day of a trip with nothing on it", () => {
    const w = mountPlan(blankList({ startDate: "2026-07-06", endDate: "2026-07-10" }));
    expect(shown(w)).toEqual([1, 2, 3, 4, 5]);
    expect(lines(w)).toEqual([]);
  });

  // over the field being typed in, they'd close up and take it with them
  it("leaves the days open while Friday is filled in, with the line to fold them", async () => {
    const w = mountPlan(week({ 5: { title: undefined, distanceM: undefined } }));
    expect(lines(w)).toEqual([]);
    await w.setProps({ snapshot: week() });
    expect(shown(w)).toEqual([1, 2, 3, 4, 5]);
    expect(lines(w)).toEqual([["Tuesday to Thursday", "true"]]);
  });

  it("keeps them folded while Friday is cleared to type it again", async () => {
    const w = mountPlan();
    await w.setProps({ snapshot: week({ 5: { title: undefined, distanceM: undefined } }) });
    expect(shown(w)).toEqual([1, 5]);
  });
});

describe("on the share page", () => {
  const mountTrip = (list = week()) => mount(ReadonlyTrip, { props: { list, allItems: [], onScreen: true }, attachTo: document.body });
  const heads = (w: VueWrapper) =>
    w.findAll(".trip__day").filter((d) => d.isVisible()).map((d) => d.find(".tripday__date").text());

  it("leaves them out, and says how much later the next day is", () => {
    expect(heads(mountTrip())).toEqual(["Day 1 · Monday, July 6", "Day 5 · Friday, July 10 · 4 days later"]);
  });

  it("counts from the day above", () => {
    const w = mountTrip(week({ 3: { note: "Rest in Moab" } }));
    expect(heads(w)).toEqual(["Day 1 · Monday, July 6", "Wednesday, July 8 · 2 days later", "Day 5 · Friday, July 10 · 2 days later"]);
  });
});
