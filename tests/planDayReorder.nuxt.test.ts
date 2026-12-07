// A day's places reorder the way gear rows do (Ryan, 2026-12-07: "in trip view I think I
// should be able to reorder items easily. same way as gear packing view"): a grip on each
// place, dragged or stepped with the arrow keys. The hike, its trail end and the night are
// the day's own and have none. The drag's slot math needs layout, which a test DOM doesn't
// have, so the drop's move is pinned in dayTimeline.test.ts and the drag was looked at in
// the Browser pane; the keyboard path runs here, through the same move.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import type { DayEntry, ListSnapshot } from "~~/shared/types";
import { blankList } from "./helpers/list";

const updateDay = vi.fn();
mockNuxtImport("useGearList", () => () => ({ updateDay }));

enableAutoUnmount(afterEach);
beforeEach(() => updateDay.mockClear());

const plan = (): ListSnapshot =>
  blankList({
    days: [
      {
        id: "d1",
        sortOrder: 0,
        distanceM: 12_000,
        entries: [
          { id: "a", label: "Taxi" },
          { id: "b", label: "Hotel", kind: "stay" },
        ],
      },
    ],
  });
const mountPlan = () => mount(TrailPlanPanel, { props: { snapshot: plan(), personFilter: null } });
/** the labels of the rows a day was last written with */
const written = () => (updateDay.mock.calls.at(-1)![1] as { entries: DayEntry[] }).entries.map((e) => e.label);

describe("a day's places, reordered", () => {
  it("each have a grip; the hike, the trail end and the night don't", () => {
    const grips = mountPlan().findAll(".plan__day .wprow__grip");
    expect(grips.map((g) => g.attributes("aria-label"))).toEqual(["Reorder Taxi on day 1", "Reorder Hotel on day 1"]);
  });

  it("step past the row above or below with the arrow keys, the hike kept where it stands", async () => {
    const w = mountPlan();
    const grip = (name: string) => w.get(`[aria-label="Reorder ${name} on day 1"]`);
    await grip("Hotel").trigger("keydown", { key: "ArrowUp" });
    expect(updateDay).toHaveBeenCalledWith("d1", expect.anything());
    expect(written()).toEqual(["Taxi", "Hotel", "Hike"]);
    await grip("Taxi").trigger("keydown", { key: "ArrowDown" });
    expect(written()).toEqual(["Hike", "Taxi", "Hotel"]);
  });

  it("go nowhere past the day's ends", async () => {
    const w = mountPlan();
    await w.get('[aria-label="Reorder Taxi on day 1"]').trigger("keydown", { key: "ArrowUp" });
    await w.get('[aria-label="Reorder Hotel on day 1"]').trigger("keydown", { key: "ArrowDown" });
    expect(updateDay).not.toHaveBeenCalled();
  });
});
