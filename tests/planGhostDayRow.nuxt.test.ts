// A GHOST DAY KEEPS ITS ROW WHEN IT BECOMES REAL. A day the dates imply and nobody has
// typed into is a row with no entity behind it; the first figure committed to it adds
// the day. The rows were keyed by the day's id, or by position while there was none, so
// that commit changed the row's key and Vue rebuilt it: the field just typed into was
// replaced by a copy, and a Tab out of it left focus on <body>. The row is the same
// row before and after, and so is every field in it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { encodePolyline } from "~~/shared/polyline";
import { blankList } from "./helpers/list";

// The controller's two verbs a day's field calls. As in the editor, an edit has applied
// by the time its verb returns, and addDay hands back the id it minted, so a second verb
// in the same handler works on the first one's result. The panel is then handed the list.
let wrapper: VueWrapper;
let stored: TripDay[] = [];
const days = () => [...stored];
const setDays = (next: TripDay[]) => {
  stored = next;
  return wrapper.setProps({ snapshot: { ...(wrapper.props() as { snapshot: ListSnapshot }).snapshot, days: next } });
};
let made = 0;
const controller = {
  addDay: vi.fn(() => {
    const id = `new${++made}`;
    void setDays([...days(), { id, sortOrder: days().length }]);
    return id;
  }),
  updateDay: vi.fn((id: string, patch: Partial<TripDay>) =>
    void setDays(days().map((d) => (d.id === id ? ({ ...d, ...patch } as TripDay) : d))),
  ),
};
mockNuxtImport("useGearList", () => () => controller);

enableAutoUnmount(afterEach);
afterEach(() => {
  made = 0;
  vi.clearAllMocks();
});

/** three days by the calendar, the first of them stored */
function mountPlan() {
  stored = [{ id: "d1", sortOrder: 0, distanceM: 8000 }];
  wrapper = mount(TrailPlanPanel, {
    props: {
      snapshot: blankList({ startDate: "2026-07-01", endDate: "2026-07-03", days: stored }),
      personFilter: null,
    },
    attachTo: document.body,
  });
}
const row = (i: number) => wrapper.findAll(".plan__day")[i]!;
const distance = (i: number) => row(i).get<HTMLInputElement>('input[aria-label^="Distance on day"]');
const climb = (i: number) => row(i).get<HTMLInputElement>('input[aria-label^="Climb on day"]');

describe("a blank day's first figure", () => {
  it("keeps the row, and the field it was typed into, when the day becomes real", async () => {
    mountPlan();
    const li = row(1).element;
    const field = distance(1).element;
    const next = climb(1).element;
    // Tab out of the field: focus is on the next one by the time the change has applied
    next.focus();
    field.value = "9";
    await distance(1).trigger("change");
    await flushPromises();

    expect(controller.addDay).toHaveBeenCalledTimes(1);
    expect(controller.updateDay).toHaveBeenCalledWith("new1", { distanceM: expect.any(Number) });
    // the day is real now: its chevron has arrived
    expect(row(1).find(".folder__collapse").exists()).toBe(true);
    expect(row(1).element).toBe(li);
    expect(document.body.contains(field)).toBe(true);
    expect(distance(1).element).toBe(field);
    expect(document.activeElement).toBe(next);
  });

  it("keeps every row a first figure on a later day makes real", async () => {
    mountPlan();
    const rows = [row(1).element, row(2).element];
    const field = distance(2).element;
    field.value = "5";
    await distance(2).trigger("change");
    await flushPromises();

    // day 2 is filled in on the way, so the figure lands on day 3
    expect(controller.addDay).toHaveBeenCalledTimes(2);
    expect(controller.updateDay).toHaveBeenCalledWith("new2", { distanceM: expect.any(Number) });
    expect([row(1).element, row(2).element]).toEqual(rows);
    expect(distance(2).element).toBe(field);
  });

  it("gives a ghost that follows an adopted one a row of its own", async () => {
    mountPlan();
    distance(1).element.value = "9";
    await distance(1).trigger("change");
    await flushPromises();
    const adopted = row(1).element;
    // Day 1 goes: the adopted day is first now, and the day after it is a ghost at the
    // position the adopted one was a ghost in. A key shared by the two would be a
    // duplicate, which Vue warns about and then patches the wrong row.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await setDays(days().filter((d) => d.id !== "d1"));
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/duplicate keys/i);
    warn.mockRestore();
    const live = wrapper.findAll(".plan__day").filter((r) => r.find(".folder__collapse").exists());
    expect(live.map((r) => r.element)).toContain(adopted);
  });
});

// A CLEARED FIGURE IS SENT AS "". The patch is JSON on its way to the server, where an
// undefined key vanishes: the clear applied here and the next echo put the old figure
// back. tests/dayClear.test.ts takes the "" through the wire and the reducer.
describe("clearing a day's figure", () => {
  it.each([
    ["distance", distance, "distanceM"],
    ["climb", climb, "ascentM"],
  ] as const)("sends the %s as the clear sentinel, not undefined", async (_name, field, key) => {
    mountPlan();
    field(0).element.value = "  ";
    await field(0).trigger("change");
    expect(controller.updateDay).toHaveBeenCalledWith("d1", { [key]: "" });
  });
});

// Where a day ends is often known long before a route is: the huts are booked before
// anyone has a GPX. Without a route the night's row stands on every day, a blank one too,
// and the name made there is the day's own label, the one the route's camp row shows.
describe("a day's end without a route", () => {
  const name = (i: number) => row(i).find<HTMLInputElement>('input[aria-label^="Name for the"]');

  it("names the night on every day, the last one ending rather than sleeping", () => {
    mountPlan();
    expect([0, 1, 2].map((i) => name(i).attributes("placeholder"))).toEqual(["Where you sleep", "Where you sleep", "Where you end up"]);
  });

  it("makes a blank day real on its first word, with the blank days before it", async () => {
    mountPlan();
    name(2).element.value = "  Champex ";
    await name(2).trigger("change");
    await flushPromises();
    expect(controller.addDay).toHaveBeenCalledTimes(2);
    expect(controller.updateDay).toHaveBeenCalledWith("new2", { label: "Champex" });
    expect(name(2).element.value).toBe("Champex");
  });

  it("makes no day for a name that is only spaces", async () => {
    mountPlan();
    name(2).element.value = "   ";
    await name(2).trigger("change");
    expect(controller.addDay).not.toHaveBeenCalled();
    expect(controller.updateDay).not.toHaveBeenCalled();
  });

  it("finishes on the day the facts call the finish, on a list with a profile and no route", () => {
    stored = [
      { id: "d1", sortOrder: 0, distanceM: 8000 },
      { id: "d2", sortOrder: 1, distanceM: 8000 },
    ];
    wrapper = mount(TrailPlanPanel, {
      props: {
        snapshot: blankList({ startDate: "2026-07-01", endDate: "2026-07-03", days: stored, trailDistanceM: 16_000, trailProfile: Array.from({ length: 240 }, (_, i) => 1000 + i * 3).join(",") }),
        personFilter: null,
      },
      attachTo: document.body,
    });
    expect([0, 1, 2].map((i) => name(i).attributes("placeholder"))).toEqual(["Where you sleep", "Where you end up", "Where you sleep"]);
  });

  it("leaves the night to the route's own row once there is a route", () => {
    stored = [{ id: "d1", sortOrder: 0, distanceM: 8000, label: "Hut" }];
    wrapper = mount(TrailPlanPanel, {
      props: {
        snapshot: blankList({ startDate: "2026-07-01", endDate: "2026-07-03", days: stored, trailDistanceM: 20_000, routeGeometry: encodePolyline([{ lat: 45.33, lon: -121.71 }, { lat: 45.4, lon: -121.6 }]) }),
        personFilter: null,
      },
      attachTo: document.body,
    });
    // one name on the day with ground, the route's camp row; none on the blank days
    expect(row(0).findAll<HTMLInputElement>('input[aria-label^="Name for the"]').map((f) => f.element.value)).toEqual(["Hut"]);
    expect(name(1).exists()).toBe(false);
  });
});
