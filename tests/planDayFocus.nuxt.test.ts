// A day picked in the chips under the trip map narrows the days below it to that one, as
// the people chips narrow the gear below them (Ryan, 2026-12-07: "Should the date chips
// also filter out the days in the list below?"). The editor's Trip tab; the share page's
// is in readonlyTripView.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { useEditorMode } from "~/composables/useEditorMode";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import { encodePolyline } from "~~/shared/polyline";
import type { ListSnapshot } from "~~/shared/types";
import { blankList } from "./helpers/list";

const removeDay = vi.fn();
// the pin rows read the list through the controller too
mockNuxtImport("useGearList", () => () => ({ snapshot: ref(plan()), updateDay: vi.fn(), removeDay, addDay: vi.fn(), setMeta: vi.fn() }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  removeDay.mockClear();
  // the route map under the chips watches its box; happy-dom has no ResizeObserver
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

// three days over the first 6 km of an 8 km route, and a spring on the 2 km no day walks
// (a pin is placed in the drawn line's metres, which measure 9.5 km here)
const plan = (): ListSnapshot =>
  blankList({
    trailDistanceM: 8000,
    routeGeometry: encodePolyline([
      { lat: 45.9, lon: 6.8 },
      { lat: 45.95, lon: 6.9 },
    ]),
    waypoints: [{ id: "w1", kind: "water", alongM: 9000 }],
    days: [
      { id: "d1", sortOrder: 0, distanceM: 2000, title: "Up to the hut" },
      { id: "d2", sortOrder: 1, distanceM: 2000, title: "Over the col" },
      { id: "d3", sortOrder: 2, distanceM: 2000, title: "Down to town" },
    ],
  });
const mountPlan = () => mount(TrailPlanPanel, { props: { snapshot: plan(), personFilter: null }, attachTo: document.body });

const chip = (w: VueWrapper, label: string) => w.findAll(".daykey [role='radio']").find((c) => c.text().startsWith(label))!;
/** the titles of the days on show */
const shown = (w: VueWrapper) =>
  w.findAll(".plan__day").filter((d) => d.isVisible()).map((d) => (d.get(".folder__name").element as HTMLInputElement).value);
const addDayButton = (w: VueWrapper) => w.findAll("button").find((b) => b.text() === "Add a day");

describe("a day picked under the editor's trip map", () => {
  it("narrows the days to it, and All days brings them all back", async () => {
    const w = mountPlan();
    expect(shown(w)).toEqual(["Up to the hut", "Over the col", "Down to town"]);
    expect(w.find(".plan__rest").exists()).toBe(true);

    await chip(w, "Day 2").trigger("click");
    expect(shown(w)).toEqual(["Over the col"]);
    // the ground no day walks is no day's, and a day added now would open hidden
    expect(w.find(".plan__rest").exists()).toBe(false);
    expect(addDayButton(w)).toBeUndefined();

    await chip(w, "All days").trigger("click");
    expect(shown(w)).toEqual(["Up to the hut", "Over the col", "Down to town"]);
    expect(w.find(".plan__rest").exists()).toBe(true);
    expect(addDayButton(w)).toBeDefined();
  });

  // the panel stays mounted behind the gear, and a pick held across a trip there: Days 1
  // and 3 looked gone on the way back (2026-12-20 walkthrough)
  it("starts every return to the Trip tab on all of them", async () => {
    // the view on screen, which a switch swaps half a fade after the press; the editor's
    // one for the page, so it goes back as it was for the next file
    const { shown: onScreen } = useEditorMode();
    const was = onScreen.value;
    onTestFinished(() => void (onScreen.value = was));
    onScreen.value = "plan";
    const w = mountPlan();
    await chip(w, "Day 2").trigger("click");
    expect(shown(w)).toEqual(["Over the col"]);
    onScreen.value = "gear";
    await nextTick();
    onScreen.value = "plan";
    await nextTick();
    expect(shown(w)).toEqual(["Up to the hut", "Over the col", "Down to town"]);
  });

  // the one bin on show is the picked day's, and the day after it would otherwise slide
  // into its place under the same chip, a second press away from going too
  it("goes back to all of them once the day on show is removed", async () => {
    const w = mountPlan();
    await chip(w, "Day 2").trigger("click");
    await w.get('[aria-label="Remove day 2"]').trigger("click");
    expect(removeDay).toHaveBeenCalledWith("d2");
    expect(chip(w, "All days").attributes("aria-checked")).toBe("true");
  });

  it("stays on its day when one is added at the front", async () => {
    const w = mountPlan();
    await chip(w, "Day 2").trigger("click");
    expect(shown(w)).toEqual(["Over the col"]);
    const days = [{ id: "new", sortOrder: 0 }, ...plan().days!.map((d) => ({ ...d, sortOrder: d.sortOrder + 1 }))];
    await w.setProps({ snapshot: { ...plan(), days } });
    expect(shown(w)).toEqual(["Over the col"]);
  });
});
