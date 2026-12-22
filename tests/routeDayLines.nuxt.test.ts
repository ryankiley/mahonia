// The days' rows in the map's edit bar (RouteDayLines): a day whose line is in parts is one row,
// and the bar of one line selected (RoutePathPanel).
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, describe, expect, it } from "vitest";
import RouteDayLines from "~/components/RouteDayLines.vue";
import RoutePathPanel from "~/components/RoutePathPanel.vue";
import { dayRows } from "~~/shared/routeDays";

let shown: Awaited<ReturnType<typeof mountSuspended>> | null = null;
afterEach(() => shown?.unmount());

const words = (w: NonNullable<typeof shown>) => w.findAll(".daylines__line").map((l: { element: Element }) => [...l.element.children].map((c) => c.textContent!.trim()).filter(Boolean).join(" "));

describe("the days' rows", () => {
  const listed = async () =>
    (shown = await mountSuspended(RouteDayLines, { props: { rows: dayRows([[0], [1], [1]], 3), lengthsM: [1000, 2000, 3000], picked: null, unit: "km" } }));

  it("have a day in two parts once, with all its distance, marked out whole", async () => {
    const w = await listed();
    expect(words(w)).toEqual(["Day 1 1 km", "Day 2 5 km", "Day 3 Draw"]);
    await w.findAll(".daylines__row")[1]!.trigger("pointerenter");
    expect(w.emitted("light")!.at(-1)).toEqual([[1, 2]]);
  });

  it("select their line, and one of two parts opens on each", async () => {
    const w = await listed();
    await w.findAll(".daylines__drawn")[0]!.trigger("click");
    await w.findAll(".daylines__drawn")[1]!.trigger("click");
    expect(words(w)).toEqual(["Day 1 1 km", "Day 2 5 km", "Part 1 2 km", "Part 2 3 km", "Day 3 Draw"]);
    await w.findAll(".daylines__part")[1]!.trigger("click");
    expect(w.emitted("select")).toEqual([[0], [2]]);
  });
});

describe("a path selected", () => {
  const path = { line: 0, lengthM: 9000, days: [0, 1], said: true, pieces: 2, most: 3, walks: [{ day: 0, m: 5000 }, { day: 1, m: 4000 }] };
  const panel = async (over = {}, days = 3) => (shown = await mountSuspended(RoutePathPanel, { props: { path: { ...path, ...over }, days, unit: "km" } }));

  it("says what each of its days walks, and is split a day more or fewer", async () => {
    const w = await panel();
    expect(w.findAll(".pathpanel__day").map((d) => d.attributes("aria-label"))).toEqual(["Day 1, 5 km", "Day 2, 4 km", "Day 3"]);
    await w.get('[aria-label="One day more"]').trigger("click");
    await w.get('[aria-label="One day fewer"]').trigger("click");
    expect(w.emitted("split")).toEqual([[3], [1]]);
    await w.get('[aria-label="Day 3"]').trigger("click");
    expect(w.emitted("assign")).toEqual([[[0, 1, 2]]]);
  });

  it("stops at one day, and at the most its length has room for", async () => {
    const w = await panel({ days: [0], pieces: 1, most: 1 }, 1);
    expect(w.findAll(".pathpanel__split button").map((b) => (b.element as HTMLButtonElement).disabled)).toEqual([true, true]);
    expect(w.find(".pathpanel__days").exists()).toBe(false);
    expect(w.get(".pathpanel__name").text()).toBe("Route");
  });
});
