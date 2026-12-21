// The Trip tab's READ-ONLY heights, and the calorie tooltip's pointer to the weight.
//
// A day's climb is an editable field, so it prints ungrouped ("1600") and parses back.
// The Climb chip and a day's drop are only read, and they went through the same
// formatter: "3200 ft" beside chips reading "3,100 kcal". They take the field's step
// and the reader's grouping. The tooltip said its body weight was "(assumed)" without
// saying that the field for it is at the foot of the tab, under every day.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import Tooltip from "~/components/Tooltip.vue";
import { useBodyWeight } from "~/composables/useBodyWeight";
import type { PersonSelection } from "~~/shared/people";
import { estimateHikes, restingKcal } from "~~/shared/tripPlan";
import type { Item, ListSnapshot, TripDay } from "~~/shared/types";
import { formatKcal } from "~~/shared/weights";
import { blankList, folder, item } from "./helpers/list";

// the panel only calls the controller from its handlers, and the climb's is the one run here
const { updateDay } = vi.hoisted(() => ({ updateDay: vi.fn() }));
mockNuxtImport("useGearList", () => () => ({ updateDay }));

enableAutoUnmount(afterEach);
// the walker's weight is one value for the whole device, so each case starts from none
beforeEach(() => {
  useBodyWeight().set(null);
  updateDay.mockClear();
});
afterEach(() => useBodyWeight().set(null));

// two days in miles and feet: 488 m is 1,601 ft, which the day's field holds to 1600
const plan = (): ListSnapshot =>
  blankList({
    trailDistanceUnit: "mi",
    days: [
      { id: "d1", sortOrder: 0, distanceM: 12_000, ascentM: 488, descentM: 400 },
      { id: "d2", sortOrder: 1, distanceM: 12_000, ascentM: 488 },
    ],
  });
const mountPlan = () => mount(TrailPlanPanel, { props: { snapshot: plan(), personFilter: null } });
const burnTips = (w: ReturnType<typeof mountPlan>) =>
  w.findAllComponents(Tooltip).map((t) => String(t.props("text"))).filter((t) => t.startsWith("What walking and resting"));

describe("the plan's read-only heights", () => {
  it("groups the climb chip, at the step the day fields round to", () => {
    const w = mountPlan();
    const chip = w.findAll(".plan__chips .chip").find((c) => c.find(".t-label").text() === "Total climb")!;
    expect(chip.find(".t-num").text()).toBe("3,200 ft");
  });

  // The days' sum counts only climbs that were typed, and on a routed list most are read
  // off the file: beside the route's own climb it was a partial figure, so it stands down.
  it("leaves the climb to the route's own figure once there is one", () => {
    const w = mount(TrailPlanPanel, { props: { snapshot: { ...plan(), trailAscentM: 1_200 }, personFilter: null } });
    const labels = w.findAll(".plan__chips .chip .t-label").map((l) => l.text());
    expect(labels).toContain("Route climb");
    expect(labels.filter((l) => /climb/i.test(l))).toEqual(["Route climb"]);
  });

  it("groups a day's climb as it groups the drop beside it", async () => {
    const w = mountPlan();
    const day = w.findAll(".plan__day")[0]!;
    // the figure marked as one, then its unit, behind the mirrored stairs
    const drop = day.get(".plan__descent");
    expect(drop.get(".plan__fig").text()).toBe("1,310");
    expect(drop.text()).toBe("Descent 1,310 ft");
    const climb = day.get<HTMLInputElement>('input[aria-label^="Climb on day"]');
    expect(climb.element.value).toBe("1,600");
    // and what it shows reads back as what it says, 2,500 ft, not as 2.5
    // setValue fires the field's change as well as its input
    await climb.setValue("2,500");
    expect(updateDay).toHaveBeenLastCalledWith("d1", { ascentM: expect.closeTo(762, 0) });
  });
});

describe("the calorie tooltip", () => {
  it("says where the assumed weight is set", () => {
    const tips = burnTips(mountPlan());
    expect(tips).toHaveLength(2);
    expect(tips[0]).toBe(
      "What walking and resting burn at 70 kg, a guess until you set your weight in the ⋯ menu. Could be 20% either way.",
    );
  });

  it("drops the pointer once a weight is set", () => {
    useBodyWeight().set(82_000);
    const tips = burnTips(mountPlan());
    expect(tips[0]).toBe("What walking and resting burn at 82 kg. Could be 20% either way.");
  });
});

// THE FOOD BESIDE THE BURN (2026-12-20 walkthrough: Gear said 590 kcal and Trip ~2,700
// burned, and nothing set the two side by side), each in one person's unit
describe("the trip's calories", () => {
  const crew = [
    { id: "sam", name: "Sam", sortOrder: 0 },
    { id: "alex", name: "Alex", sortOrder: 1 },
  ];
  const food = (id: string, kcal: number, personId: string): Item =>
    item({ id, folderId: "food", name: `Food ${id}`, unitWeightMg: 500_000, kcal, personId });
  const fed = (items: Item[] = [food("a", 3000, "sam"), food("b", 1000, "sam")]) =>
    blankList({
      folders: [folder(), folder({ id: "food", name: "Food", defaultClassification: "consumable", sortOrder: 1 })],
      items,
      people: crew,
      days: [{ id: "d1", sortOrder: 0, distanceM: 12_000, ascentM: 488 }],
    });
  const chipOn = (snapshot: ListSnapshot, personFilter: PersonSelection, label: string) =>
    mount(TrailPlanPanel, { props: { snapshot, personFilter } })
      .findAll(".plan__chips .chip")
      .find((c) => c.find(".t-label").text() === label)
      ?.get(".t-num")
      .text();

  it("is one person's share on a group list's Everyone, and a picked person's own, none too", () => {
    expect(chipOn(fed(), null, "Food packed")).toBe("2,000 kcal a person");
    expect(chipOn(fed(), "sam", "Food packed")).toBe("4,000 kcal");
    // the list logs its food and none of it is Alex's: nothing packed, not nothing known
    expect(chipOn(fed(), "alex", "Food packed")).toBe("0 kcal");
    // a list that logs no calories has no figure to give
    expect(chipOn(fed([]), null, "Food packed")).toBeUndefined();
  });

  it("counts a day off in the trip's burn, at rest", () => {
    const hike: TripDay = { id: "d1", sortOrder: 0, distanceM: 12_000, ascentM: 488 };
    const burn = (days: TripDay[]) => chipOn(blankList({ days }), null, "Estimated burn");
    const kg = useBodyWeight().value.value / 1000;
    const walked = estimateHikes([{ distanceM: 12_000, ascentM: 488 }], { bodyKg: kg, loadKg: 0 })!.totalKcal;
    const reads = (kcal: number) => `${formatKcal(Math.round(kcal / 100) * 100)} kcal`;
    expect(burn([hike])).toBe(reads(walked));
    expect(burn([hike, { id: "d2", sortOrder: 1, rest: true }])).toBe(reads(walked + restingKcal(kg, 24)));
  });
});
