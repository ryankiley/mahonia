// The days' rows in the map's edit bar (RouteDayLines): a day whose line is in parts is one row.
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, describe, expect, it } from "vitest";
import RouteDayLines from "~/components/RouteDayLines.vue";
import { dayRows } from "~~/shared/routeDays";

let shown: Awaited<ReturnType<typeof mountSuspended>> | null = null;
afterEach(() => shown?.unmount());

/** the list as the map holds it: what a press says of a line's days comes back as its rows */
async function listed(of: number[][], lengthsM: number[]) {
  const rows = () => dayRows(of, 3);
  const w = (shown = await mountSuspended(RouteDayLines, {
    attachTo: document.body,
    props: {
      rows: rows(),
      lengthsM,
      days: 3,
      picked: null,
      unit: "km",
      onAssign: (line: number, days: number[]) => {
        of[line] = days;
        void w.setProps({ rows: rows() });
      },
    },
  }));
  return w;
}
const words = (w: Awaited<ReturnType<typeof listed>>) => w.findAll(".daylines__line").map((l) => [...l.element.children].map((c) => c.textContent!.trim()).filter(Boolean).join(" "));

describe("a day in two parts", () => {
  it("is one row of all its distance, marked out whole", async () => {
    const w = await listed([[0], [1], [1]], [1000, 2000, 3000]);
    expect(words(w)).toEqual(["Day 1 1 km", "Day 2 5 km", "Day 3 Draw"]);
    await w.findAll(".daylines__row")[1]!.trigger("pointerenter");
    expect(w.emitted("light")!.at(-1)).toEqual([[1, 2]]);
  });

  it("opens on each part, and one of them can go to another day", async () => {
    const w = await listed([[0], [1], [1]], [1000, 2000, 3000]);
    await w.findAll(".daylines__drawn")[1]!.trigger("click");
    expect(w.findAll(".daylines__part").map((p) => p.text().replace(/\s+/g, " "))).toEqual(["Part 1 2 km", "Part 2 3 km"]);
    const press = async (day: number) => {
      const chip = w.find<HTMLElement>(`[aria-label="Days on part 2"] [aria-label="Day ${day}"], [aria-label="Days on this route"] [aria-label="Day ${day}"]`);
      chip.element.focus();
      await chip.trigger("click");
      await nextTick();
    };
    await press(3);
    expect(words(w)).toEqual(["Day 1 1 km", "Day 2 2 km", "Days 2–3 3 km"]);
    // the part pressed is the one still open, and the keyboard is still on its chip
    expect((document.activeElement as HTMLElement).dataset.chip).toBe("2-2");
    await press(2);
    expect(words(w)).toEqual(["Day 1 1 km", "Day 2 2 km", "Day 3 3 km"]);
    expect(w.emitted("assign")).toEqual([[2, [1, 2]], [2, [2]]]);
  });
});
