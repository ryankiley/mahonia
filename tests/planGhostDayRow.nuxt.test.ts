// A GHOST DAY KEEPS ITS ROW WHEN IT BECOMES REAL. A day the dates imply and nobody has
// typed into is a row with no entity behind it; the first figure committed to it adds
// the day. The rows were keyed by the day's id, or by position while there was none, so
// that commit changed the row's key and Vue rebuilt it: the field just typed into was
// replaced by a copy, and a Tab out of it left focus on <body>. The row is the same
// row before and after, and so is every field in it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport, registerEndpoint } from "@nuxt/test-utils/runtime";
import { getQuery } from "h3";
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper, type VueWrapper } from "@vue/test-utils";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import type { DayEntry, ListSnapshot, TripDay } from "~~/shared/types";
import { cumulativeM, decodePolyline, encodePolyline } from "~~/shared/polyline";
import { blankList } from "./helpers/list";
import { applyOps } from "~~/shared/ops";
import { nextTick, reactive, ref } from "vue";
import { fake } from "./helpers/fakeMapKit";

// The map over the days isn't this file's subject, and it never came up here: MapLibre can't
// start in a test DOM, so each mount tried its 1 MB and gave up. The stand-in, failing as it
// did, keeps the page what it was and the file off the network, now that the map's style is
// asked for beside MapLibre and not after it.
vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
fake.kitFails = true;

// The controller's verbs a day's field calls, applied to the list in place as the editor's
// are (useGearList's dispatch): an edit has applied by the time its verb returns, and addDay
// hands back the id it minted, so a second verb in the same handler works on the first one's
// result. The panel holds that same list, so it reads each edit as soon as it's made.
let wrapper: VueWrapper;
let list: ListSnapshot = reactive(blankList());
const days = () => [...(list.days ?? [])];
const setDays = (next: TripDay[]) => {
  list.days = next;
  return nextTick();
};
let made = 0;
const controller = {
  // what a pin's row asks of the list (WaypointRow): none of this file's tests remove one
  snapshot: ref<ListSnapshot | undefined>(undefined),
  addWaypoint: vi.fn(),
  updateWaypoint: vi.fn(),
  addDay: vi.fn(() => {
    const id = `new${++made}`;
    void setDays([...days(), { id, sortOrder: days().length }]);
    return id;
  }),
  updateDay: vi.fn((id: string, patch: Partial<TripDay>) =>
    // a figure sent as "" is cleared, as the reducer clears it
    void setDays(days().map((d) => (d.id === id ? ({ ...d, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, (v as unknown) === "" ? undefined : v])) } as TripDay) : d))),
  ),
};
/** the panel on a list of these days, three by the calendar unless `over` says otherwise */
function mountWith(stored: TripDay[], over: Partial<ListSnapshot> = {}) {
  list = reactive(blankList({ startDate: "2026-07-01", endDate: "2026-07-03", ...over, days: stored }));
  wrapper = mount(TrailPlanPanel, { props: { snapshot: list, personFilter: null }, attachTo: document.body });
}
mockNuxtImport("useGearList", () => () => controller);

// The place search's answers, by what was asked: every place whose name holds the words.
const PLACES = [
  { name: "Hotel Bouton d'Or", detail: "Hotel · Courmayeur, Italy", lat: 45.79222, lon: 6.96443, kind: "stay", category: "Hotel" },
  { name: "Chamonix", detail: "Town · France", lat: 45.92375, lon: 6.86933, category: "Town" },
  // by the route the hike's ends are picked on, below: its start, and halfway along it
  { name: "Timberline trailhead", detail: "Trailhead · Oregon", lat: 45.3302, lon: -121.7097, category: "Trailhead" },
  { name: "Cloud Cap", detail: "Campground · Oregon", lat: 45.365, lon: -121.655, category: "Campground" },
  // a sight a few hundred metres off the route, a little under halfway along it
  { name: "Mirror Lake viewpoint", detail: "Viewpoint · Oregon", lat: 45.36, lon: -121.66, category: "Viewpoint" },
  // a village by the route a fifth of the way along, and a spring by it three fifths along
  { name: "Rhododendron", detail: "Village · Oregon", lat: 45.345, lon: -121.687, category: "Village" },
  { name: "Gnarl Ridge spring", detail: "Drinking water · Oregon", lat: 45.372, lon: -121.643, category: "Drinking water" },
];
const asked: string[] = [];
registerEndpoint("/api/places", (event) => {
  const q = String(getQuery(event).q ?? "");
  asked.push(q);
  return { places: PLACES.filter((p) => p.name.toLowerCase().includes(q.toLowerCase().replace(/^bus to /, ""))) };
});

enableAutoUnmount(afterEach);
afterEach(() => {
  made = 0;
  asked.length = 0;
  vi.clearAllMocks();
});

/** three days by the calendar, the first of them stored */
const mountPlan = () => mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000 }]);
/** a day with a hike added to it and nothing said of it */
const hiked = (id: string, sortOrder: number): TripDay => ({ id, sortOrder, entries: [{ id: `${id}-hike`, label: "Hike", kind: "walk" }] });
/** …and all three days with one */
const mountHikes = () => mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000 }, hiked("d2", 1), hiked("d3", 2)]);
/** a day's one add link */
const adder = (i: number) => row(i).get(".plan__wpadd button");
/** the row that adds, opened, and its icon's grid with it: what the row can be */
const openKinds = async (i: number) => {
  await adder(i).trigger("click");
  await flushPromises();
  await row(i).get('[data-draft] button[aria-label$="change kind"]').trigger("click");
  await flushPromises();
  return row(i).findAll('[data-draft] [role="dialog"] button').map((b) => b.attributes("aria-label"));
};
const addAs = async (i: number, kind: string) => {
  await openKinds(i);
  await pickIcon(row(i).get("[data-draft]"), kind);
  await flushPromises();
};
const addHike = (i: number) => addAs(i, "Hike");
const BEDS = ["Camp", "Hut", "Hotel"];
const row = (i: number) => wrapper.findAll(".plan__day")[i]!;
// the row being added: its name, there while the row is, its time and its note
const blank = (i = 0) => row(i).find<HTMLTextAreaElement>("[data-draft] .wprow__name textarea");
const newTime = (i = 0) => row(i).get<HTMLInputElement>(`input[aria-label="Time for the new row on day ${i + 1}"]`);
const newNote = (i = 0) => row(i).get<HTMLTextAreaElement>(`textarea[aria-label="Note for the new row on day ${i + 1}"]`);
/** press an icon in the picker open in `within`, by its name */
const pickIcon = (within: VueWrapper | Pick<DOMWrapper<Element>, "get">, name: string) =>
  (within as DOMWrapper<Element>).get(`[role="dialog"] button[aria-label="${name}"]`).trigger("click");
const distance = (i: number) => row(i).get<HTMLInputElement>('input[aria-label^="Distance on day"]');
const climb = (i: number) => row(i).get<HTMLInputElement>('input[aria-label^="Climb on day"]');

const title = (i: number) => row(i).get<HTMLInputElement>('[aria-label^="Title for day"]');
const note = (i: number) => row(i).get<HTMLElement>('[aria-label^="Note for day"]');

describe("a blank day's first field", () => {
  it("keeps the row, and the field it was typed into, when the day becomes real", async () => {
    mountPlan();
    const li = row(1).element;
    const field = title(1).element;
    const next = note(1).element;
    // Tab out of the field: focus is on the next one by the time the change has applied
    next.focus();
    field.value = "Over the col";
    await title(1).trigger("change");
    await flushPromises();

    expect(controller.addDay).toHaveBeenCalledTimes(1);
    expect(controller.updateDay).toHaveBeenCalledWith("new1", { title: "Over the col" });
    // the day is real now: its chevron has arrived
    expect(row(1).find(".folder__collapse").exists()).toBe(true);
    expect(row(1).element).toBe(li);
    expect(document.body.contains(field)).toBe(true);
    expect(title(1).element).toBe(field);
    expect(document.activeElement).toBe(next);
  });

  it("keeps every row one on a later day makes real", async () => {
    mountPlan();
    const rows = [row(1).element, row(2).element];
    const field = title(2).element;
    field.value = "Home";
    await title(2).trigger("change");
    await flushPromises();

    // day 2 is filled in on the way, so the title lands on day 3
    expect(controller.addDay).toHaveBeenCalledTimes(2);
    expect(controller.updateDay).toHaveBeenCalledWith("new2", { title: "Home" });
    expect([row(1).element, row(2).element]).toEqual(rows);
    expect(title(2).element).toBe(field);
  });

  it("gives a ghost that follows an adopted one a row of its own", async () => {
    mountPlan();
    title(1).element.value = "Over the col";
    await title(1).trigger("change");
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

// A NEW LIST'S FIRST DAY SHOWS AT THE FIRST CLICK. The editor applies the op to the list
// it's showing, which had no days yet: the reducer pushed the day onto the bare array it
// had just set, behind the panel's back, and the day showed only at the second click.
describe("a new list's first day", () => {
  it("shows at the first Add a day", async () => {
    const list = ref(blankList());
    delete list.value.days;
    controller.addDay.mockImplementationOnce(() => {
      applyOps(list.value, [{ t: "addDay", day: { id: "first", sortOrder: 0 } }]);
      return "first";
    });
    wrapper = mount(TrailPlanPanel, { props: { snapshot: list.value, personFilter: null } });
    expect(wrapper.findAll(".plan__day")).toHaveLength(0);
    await wrapper.findAll("button").find((b) => b.text() === "Add a day")!.trigger("click");
    expect(wrapper.findAll(".plan__day")).toHaveLength(1);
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
// anyone has a GPX. Without a route the night's row stands on every day with a hike,
// and the name made there is the day's own label, the one the route's camp row shows.
describe("a day's end without a route", () => {
  const END = 'input[aria-label^="Name for the night"], input[aria-label^="Name for the finish"]';
  const name = (i: number) => row(i).find<HTMLInputElement>(END);
  const trailEnd = (i: number) => row(i).get(".plan__entry--trailend");
  const endField = (i: number) => row(i).get<HTMLTextAreaElement>(`textarea[aria-label="Where the hike on day ${i + 1} ends"]`);

  // CAMP JOINS TRAIL END (Ryan, 2026-12-20): "Trail end" and "Where you sleep" asked a
  // newcomer for one name twice, so a night with no name of its own is the trail end's
  it("carries each day's night on its trail end's row, the last one the finish", () => {
    mountHikes();
    expect([0, 1, 2].map((i) => name(i).exists())).toEqual([false, false, false]);
    expect(trailEnd(0).get('button[aria-label$="change kind"]').attributes("aria-label")).toBe("Camp at the end of day 1, change kind");
    expect(trailEnd(1).find('button[aria-label$="change kind"]').exists()).toBe(true);
    expect(trailEnd(2).find('[aria-label="The finish"]').exists()).toBe(true);
  });

  it("names the night with the trail end, and starts the next day's hike there", async () => {
    mountHikes();
    await endField(1).setValue("Champex");
    await endField(1).trigger("blur");
    await flushPromises();
    expect(controller.updateDay).toHaveBeenCalledWith("d2", {
      entries: [expect.objectContaining({ kind: "walk", to: { label: "Champex" } })],
      label: "Champex",
    });
    // the next day starts there
    expect(controller.updateDay).toHaveBeenCalledWith("d3", {
      entries: [expect.objectContaining({ kind: "walk", from: { label: "Champex" } })],
    });
    // still the one row
    expect(name(1).exists()).toBe(false);
    expect(endField(1).element.value).toBe("Champex");
    expect(row(2).get<HTMLTextAreaElement>('textarea[aria-label="Where the hike on day 3 starts"]').element.value).toBe("Champex");
  });

  it("stores nothing for a name that is only spaces", async () => {
    mountHikes();
    await endField(2).setValue("   ");
    await endField(2).trigger("blur");
    expect(controller.updateDay).not.toHaveBeenCalled();
  });

  it("gives the night a row of its own to name somewhere else, which leaves the trail end a trail end", async () => {
    mountPlan();
    await endField(0).setValue("Lac Blanc");
    await endField(0).trigger("blur");
    await flushPromises();
    expect(controller.updateDay).toHaveBeenCalledWith("d1", expect.objectContaining({ label: "Lac Blanc" }));
    // offered while the row is being edited
    await endField(0).trigger("focusin");
    await trailEnd(0).findAll("button").find((b) => b.text() === "Sleep somewhere else")!.trigger("click");
    await flushPromises();
    const bed = row(0).get<HTMLTextAreaElement>('[data-draft] textarea[placeholder="Where you sleep"]');
    expect(document.activeElement).toBe(bed.element);
    await bed.setValue("Refuge de la Flégère");
    await bed.trigger("keydown", { key: "Enter" });
    await flushPromises();
    // a hut by its name, and the night goes with it
    expect(controller.updateDay.mock.lastCall![1].entries!.at(-1)).toMatchObject({ label: "Refuge de la Flégère", kind: "hut" });
    expect(trailEnd(0).find('button[aria-label$="change kind"]').exists()).toBe(false);
    // a day sleeps once: nothing added after it can be another bed
    expect(await openKinds(0)).toEqual(["Stop", "Ride"]);
  });

  // On macOS Safari and Firefox a press on a button blurs the field being typed in before
  // the click lands, and the button, offered only while the row is edited, went with it
  it("keeps the trail end's field focused through a press on Sleep somewhere else", async () => {
    mountPlan();
    endField(0).element.focus();
    await endField(0).trigger("focusin");
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    trailEnd(0).findAll("button").find((b) => b.text() === "Sleep somewhere else")!.element.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(endField(0).element);
  });

  it("finishes on the day the facts call the finish, and asks no night of the last day after it", () => {
    mountWith(
      [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, distanceM: 8000 },
        hiked("d3", 2),
      ],
      { trailDistanceM: 16_000, trailProfile: Array.from({ length: 240 }, (_, i) => 1000 + i * 3).join(",") },
    );
    expect(trailEnd(0).find('button[aria-label$="change kind"]').exists()).toBe(true);
    expect(trailEnd(1).find('[aria-label="The finish"]').exists()).toBe(true);
    // the day you leave on ends at home, not anywhere the plan asks you to sleep
    expect(name(2).exists()).toBe(false);
    expect(trailEnd(2).find('button[aria-label$="change kind"]').exists()).toBe(false);
    expect(trailEnd(2).find('[aria-label="The finish"]').exists()).toBe(false);
  });

  // the finish's own row said the hotel's place again under it (Ryan, 2026-12-06: "I
  // don't know where this came from either"), so it folds into the hotel as any night does
  it("lists no finish row on a finish day whose hotel has a row of its own", () => {
    mountWith([
      { id: "d1", sortOrder: 0, distanceM: 8000 },
      { id: "d2", sortOrder: 1, distanceM: 8000 },
      { id: "d3", sortOrder: 2, distanceM: 8000, label: "Chamonix", entries: [{ id: "e1", label: "Hotel", place: "Chamonix", kind: "stay" }] },
    ]);
    expect(name(2).exists()).toBe(false);
    expect(row(2).find('[aria-label="The finish"]').exists()).toBe(false);
  });

  it("keeps a night already named on the last day after the finish", () => {
    mountWith(
      [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, distanceM: 8000 },
        { id: "d3", sortOrder: 2, label: "Hôtel de l’Arve" },
      ],
      { trailDistanceM: 16_000, trailProfile: Array.from({ length: 240 }, (_, i) => 1000 + i * 3).join(",") },
    );
    expect(name(2).element.value).toBe("Hôtel de l’Arve");
  });

  it("names a routed day's night on the route's own row, and asks none of a day with no hike", () => {
    mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000, label: "Hut" }], {
      trailDistanceM: 20_000,
      routeGeometry: encodePolyline([{ lat: 45.33, lon: -121.71 }, { lat: 45.4, lon: -121.6 }]),
    });
    // one name on the day with ground, the route's camp row
    expect(row(0).findAll<HTMLInputElement>(END).map((f) => f.element.value)).toEqual(["Hut"]);
    // where an empty day sleeps is a bed added to it
    expect(name(1).exists()).toBe(false);
  });
});

// Not every night is a tent. The night's glyph is the control for its kind, and the
// kind rides the day as the label does: picking it on a blank day makes the day.
describe("a night's kind", () => {
  const trigger = (i: number) => row(i).get('button[aria-label$="change kind"]');

  it("starts as a camp and takes a hut from the glyph's menu", async () => {
    mountPlan();
    expect(trigger(0).attributes("aria-label")).toBe("Camp at the end of day 1, change kind");
    await trigger(0).trigger("click");
    await pickIcon(wrapper, "Hut");
    expect(controller.updateDay).toHaveBeenCalledWith("d1", { night: "hut" });
    await flushPromises();
    expect(trigger(0).attributes("aria-label")).toBe("Hut at the end of day 1, change kind");
  });

  it("takes a hotel on a later day", async () => {
    mountHikes();
    await trigger(1).trigger("click");
    await pickIcon(wrapper, "Hotel");
    expect(controller.updateDay).toHaveBeenCalledWith("d2", { night: "hotel" });
  });
});

// A day starts empty, with a hike and a place to add to it (Ryan, 2026-12-21: "Start days
// empty"). It used to come with a hike's rows and dashes, or the words "No walking".
describe("a day's hike", () => {
  const hasHike = (i: number) => row(i).find(".plan__entry--walk").exists();
  const line = (m: number, lat = 45) => [{ lat, lon: 6 }, { lat: lat + m / 111_195, lon: 6 }];
  const ROUTE = encodePolyline([{ lat: 45.33, lon: -121.71 }, { lat: 45.4, lon: -121.6 }]);
  const mountRoute = (more: TripDay[] = []) =>
    mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000 }, ...more], { trailDistanceM: 8000, routeGeometry: ROUTE });

  it("isn't there on a blank day, with a route or without, whose new row can be one", async () => {
    for (const mountIt of [mountPlan, mountRoute]) {
      mountIt();
      expect([0, 1, 2].map(hasHike)).toEqual([true, false, false]);
      expect([0, 1].map((i) => row(i).findAll(".plan__wpadd button").map((b) => b.text()))).toEqual([["Add something"], ["Add something"]]);
      expect(wrapper.text()).not.toContain("No walking");
      expect(row(1).text()).not.toContain("Where you sleep");
      // the day that has a hike isn't offered another
      expect(await openKinds(0)).toEqual(["Stop", "Ride", ...BEDS]);
      expect(await openKinds(1)).toEqual(["Hike", "Stop", "Ride", ...BEDS]);
    }
  });

  it("is stored when it's added, with its distance ready to type, starting where the day before ended", async () => {
    mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "v", label: "Hike", kind: "walk", to: { label: "Kasuga" } }] }]);
    await addHike(1);
    await flushPromises();
    expect(controller.updateDay).toHaveBeenCalledWith("new1", { entries: [expect.objectContaining({ kind: "walk", from: { label: "Kasuga" } })] });
    expect(document.activeElement).toBe(distance(1).element);
    // left with nothing typed, it stays: it was added
    distance(1).element.blur();
    await flushPromises();
    expect(hasHike(1)).toBe(true);
    expect(await openKinds(1)).not.toContain("Hike");
  });

  it("is what a new row named Hike is, its time and note kept", async () => {
    mountPlan();
    await adder(1).trigger("click");
    const note = newNote(1);
    note.element.focus();
    await note.setValue("Bring poles");
    await newTime(1).setValue("9 am");
    await blank(1).setValue("hike");
    await blank(1).trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(row(1).find("[data-draft]").exists()).toBe(false);
    expect(controller.updateDay).toHaveBeenLastCalledWith("new1", { entries: [expect.objectContaining({ kind: "walk", label: "Hike", time: "09:00", note: "Bring poles" })] });
    expect(document.activeElement).toBe(distance(1).element);
  });

  it("goes in among the day's places, before the hotel", async () => {
    mountWith([{ id: "d1", sortOrder: 0, entries: [{ id: "b", label: "Taxi", kind: "ride" }, { id: "h", label: "Hotel", kind: "stay" }] }]);
    await addHike(0);
    expect(days()[0]!.entries!.map((e) => e.label)).toEqual(["Taxi", "Hike", "Hotel"]);
  });

  it("comes with a line drawn for the day, or a trailhead, and not with one the day before handed on", () => {
    mountWith([{ id: "d1", sortOrder: 0 }, { id: "d2", sortOrder: 1, pieces: [0] }], { trailDistanceM: 3000, routeGeometry: encodePolyline(line(3000)) });
    expect([0, 1, 2].map(hasHike)).toEqual([false, true, false]);
    const from = { label: "Kasuga" };
    const starts = (id: string): TripDay => ({ id: "d2", sortOrder: 1, entries: [{ id, label: "Hike", kind: "walk", from }] });
    mountRoute([starts("d2.walk")]);
    expect(hasHike(1)).toBe(true);
    const ends: TripDay = { id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "v", label: "Hike", kind: "walk", to: from }] };
    mountWith([ends, starts("d2.walk")], { trailDistanceM: 8000, routeGeometry: ROUTE });
    expect(hasHike(1)).toBe(false);
    // added by hand, it's there whatever it says
    mountWith([ends, starts("added")], { trailDistanceM: 8000, routeGeometry: ROUTE });
    expect(hasHike(1)).toBe(true);
  });

  it("goes when its distance is 0, and comes back on a day marked so when one is added", async () => {
    mountPlan();
    distance(0).element.value = "0";
    await distance(0).trigger("change");
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", { distanceM: "", rest: true });
    await flushPromises();
    expect(hasHike(0)).toBe(false);
    await addHike(0);
    await flushPromises();
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", expect.objectContaining({ rest: false }));
    expect(hasHike(0)).toBe(true);
  });

  it("is taken off by its bin, with its figures and the night its trail end named, and the day's places stay", async () => {
    mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000, ascentM: 300, label: "Kasuga", entries: [{ id: "b", label: "Taxi", kind: "ride" }, { id: "w", label: "Hike", kind: "walk", to: { label: "Kasuga" } }] }]);
    await row(0).get('button[aria-label="Remove the hike from day 1"]').trigger("click");
    await flushPromises();
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", { entries: [{ id: "b", label: "Taxi", kind: "ride" }], distanceM: "", ascentM: "", descentM: "", pieces: [], rest: false, label: "" });
    expect(hasHike(0)).toBe(false);
    expect(await openKinds(0)).toContain("Hike");
  });

  it("stays off a day the route would still run through", async () => {
    const jump = [...line(3000), ...line(2000, 46).map((p, k) => (k ? p : { ...p, jump: true as const }))];
    mountWith([{ id: "d1", sortOrder: 0 }, { id: "d2", sortOrder: 1 }], { trailDistanceM: 5000, routeGeometry: encodePolyline(jump) });
    expect(hasHike(1)).toBe(true);
    await row(1).get('button[aria-label="Remove the hike from day 2"]').trigger("click");
    await flushPromises();
    expect(controller.updateDay).toHaveBeenLastCalledWith("d2", expect.objectContaining({ rest: true }));
    expect(hasHike(1)).toBe(false);
  });

  it("keeps a link it refuses up, which says why", async () => {
    mountRoute([hiked("d2", 1)]);
    await row(1).findAll("button").find((b) => b.text() === "Add a trail link")!.trigger("click");
    await flushPromises();
    const link = row(1).get<HTMLInputElement>("input[type=url]");
    link.element.focus();
    // a browser fires the change with the blur
    link.element.addEventListener("blur", () => link.element.dispatchEvent(new Event("change")), { once: true });
    await link.setValue("not a link");
    await link.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(row(1).get('.linkpanel [role="alert"]').text()).toContain("isn’t a link");
  });
});

// The title is the owner's and is the heading; "Day #" and the date are the calendar's,
// on one line under it (Ryan, 2026-12-06)
describe("a day's title", () => {
  const title = (i: number) => row(i).get<HTMLInputElement>('[aria-label^="Title for day"]');

  it("is the heading, with the day's number and date on a line under it", () => {
    mountPlan();
    // the folder header's title cell, holding the field the way a folder's holds its name
    expect(row(0).get(".folder__title").find('[aria-label="Title for day 1"]').exists()).toBe(true);
    expect(title(0).element.placeholder).toBe("Add a title");
    // 2026-07-01 is a Wednesday
    expect(row(0).get(".plan__daydate").text()).toBe("Day 1 · Wednesday, July 1");
  });

  it("makes the blank day it's typed on, and an empty one clears it", async () => {
    mountPlan();
    title(1).element.value = "  Over the Col de Voza ";
    await title(1).trigger("change");
    expect(controller.addDay).toHaveBeenCalledTimes(1);
    expect(controller.updateDay).toHaveBeenCalledWith("new1", { title: "Over the Col de Voza" });
    await flushPromises();
    expect(title(1).element.value).toBe("Over the Col de Voza");
    title(1).element.value = "";
    await title(1).trigger("change");
    expect(controller.updateDay).toHaveBeenLastCalledWith("new1", { title: "" });
  });
});

// A ride or a bed on a day. "Add something" is the gear list's "Add an item": the link becomes the
// field to type into, what's typed says what the row is, and the day takes its whole list back on every change (DayPatch's entries).
describe("a day's rides and beds", () => {
  const named = (i: number) => row(i).findAll<HTMLTextAreaElement>('textarea[aria-label^="Name for "]');
  const what = (i: number) => row(i).findAll<HTMLInputElement>('input[aria-label^="What "][aria-label*=" is, on day"]');
  const where = (i: number) => row(i).findAll<HTMLTextAreaElement>('textarea[aria-label^="Where "][aria-label*=" is, on day"]');
  const options = (i: number) => row(i).findAll('[role="option"]');
  const retype = async (f: ReturnType<typeof named>[number], text: string) => {
    await f.setValue(text);
    await f.trigger("blur");
  };
  const entered = async (i: number, text: string) => {
    await blank(i).setValue(text);
    await blank(i).trigger("keydown", { key: "Enter" });
    await flushPromises();
  };
  const saved = () => controller.updateDay.mock.lastCall![1].entries!;

  it("opens a blank row that's added on Enter and stays for the next, making the blank day", async () => {
    mountPlan();
    expect(blank(1).exists()).toBe(false);
    await adder(1).trigger("click");
    expect(blank(1).element.placeholder).toBe("Add something");
    await entered(1, "  Bus from Les Houches ");
    expect(controller.addDay).toHaveBeenCalledTimes(1);
    expect(controller.updateDay).toHaveBeenCalledWith("new1", { entries: [{ id: expect.any(String), label: "Bus from Les Houches", kind: "ride" }] });
    // open and empty, for the next one
    expect(blank(1).element.value).toBe("");
    await entered(1, "Ferry");
    expect(named(1).map((f) => f.element.value)).toEqual(["Bus from Les Houches", "Ferry"]);
    // leaving it with nothing typed closes it and adds nothing
    const calls = controller.updateDay.mock.calls.length;
    blank(1).element.blur();
    await nextTick();
    expect(blank(1).exists()).toBe(false);
    expect(controller.updateDay.mock.calls.length).toBe(calls);
  });

  // the gear list's blank row over "Add an item" (Ryan, 2026-12-22): every part of the row
  // there from the start, last on the day, the link to add the next thing still under it
  it("opens a whole row, last on the day, with the add link still under it", async () => {
    mountPlan();
    await adder(0).trigger("click");
    const draft = row(0).get("[data-draft]");
    expect(draft.element.nextElementSibling).toBeNull();
    expect(draft.findAll("input, textarea").map((f) => f.attributes("placeholder"))).toEqual(["Add something", "Time", "Add a note"]);
    expect(document.activeElement).toBe(blank(0).element);
    expect(adder(0).text()).toBe("Add something");
  });

  it("holds the row open while its time and note are filled in, then adds it whole where its time goes", async () => {
    mountPlan();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "a", label: "Shuttle", kind: "ride", time: "19:00" }] }]);
    await adder(0).trigger("click");
    await blank(0).setValue("Bus");
    const time = newTime();
    time.element.focus();
    await time.setValue("8:15 am");
    const note = newNote();
    note.element.focus();
    await note.setValue("Stop 2");
    expect(controller.updateDay).not.toHaveBeenCalled();
    note.element.blur();
    await flushPromises();
    expect(row(0).find("[data-draft]").exists()).toBe(false);
    expect(saved().filter((e: DayEntry) => e.kind !== "walk")).toEqual([
      { id: expect.any(String), label: "Bus", kind: "ride", time: "08:15", note: "Stop 2" },
      { id: "a", label: "Shuttle", kind: "ride", time: "19:00" },
    ]);
  });

  it("keeps a blank row when it's the window that was left, and adds a filled one", async () => {
    mountPlan();
    await adder(0).trigger("click");
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      blank(0).element.blur();
      await nextTick();
      expect(blank(0).exists()).toBe(true);
      blank(0).element.focus();
      await blank(0).setValue("Taxi");
      blank(0).element.blur();
      await flushPromises();
      expect(blank(0).exists()).toBe(false);
      expect(named(0).map((f) => f.element.value)).toContain("Taxi");
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("lets go of a day's add links when another day's row opens while its own is closing", async () => {
    delete document.documentElement.dataset.input; // nothing folds for the keyboard
    const runs: { target: Element; live: boolean }[] = [];
    const was = Element.prototype.animate;
    Element.prototype.animate = function (this: Element) {
      const run = { target: this, live: true };
      runs.push(run);
      return { finished: new Promise(() => {}), cancel: () => (run.live = false), reverse: () => {} } as unknown as Animation;
    };
    try {
      mountPlan();
      await adder(0).trigger("click");
      await nextTick();
      runs.length = 0;
      blank(0).element.blur();
      const under = row(0).get(".plan__wpadd").element;
      expect(runs.some((r) => r.target === under && r.live)).toBe(true);
      await adder(1).trigger("click");
      expect(runs.some((r) => r.target === under && r.live)).toBe(false);
    } finally {
      Element.prototype.animate = was;
    }
  });

  it("keeps a note typed on a row never named, called what it is", async () => {
    mountPlan();
    await adder(0).trigger("click");
    const note = newNote();
    note.element.focus();
    await note.setValue("Ask about the bus");
    // the link again: this one is added and the next opens
    await adder(0).trigger("click");
    await flushPromises();
    expect(named(0).map((f) => f.element.value)).toEqual(["Stop"]);
    expect(blank(0).element.value).toBe("");
    await row(0).get('button[aria-label="Remove the new row from day 1"]').trigger("click");
    expect(named(0)).toHaveLength(1);
  });

  it("drops what was typed on Escape", async () => {
    mountPlan();
    await adder(0).trigger("click");
    await blank(0).setValue("Not this");
    await blank(0).trigger("keydown", { key: "Escape" });
    expect(blank(0).exists()).toBe(false);
    expect(controller.updateDay).not.toHaveBeenCalled();
  });

  it("renames a row, and removes one cleared of its name or deleted", async () => {
    mountPlan();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "a", label: "Bus", kind: "ride" }, { id: "b", label: "Ferry", kind: "ride" }] }]);
    await retype(named(0)[0]!, "Bus to Champex");
    expect(saved()).toEqual([{ id: "a", label: "Bus to Champex", kind: "ride" }, { id: "b", label: "Ferry", kind: "ride" }]);
    await flushPromises();
    await retype(named(0)[1]!, " ");
    expect(saved()).toEqual([{ id: "a", label: "Bus to Champex", kind: "ride" }]);
    await flushPromises();
    await row(0).get('button[aria-label="Remove Bus to Champex from day 1"]').trigger("click");
    expect(saved()).toEqual([]);
  });

  // THE SEARCH, as the gear list's add row searches the catalog: suggestions while you
  // type, nothing lit until you pick, and a pick keeps where the place is
  it("suggests places for a bed as you type, and one picked names it, over what it is", async () => {
    mountPlan();
    await adder(1).trigger("click");
    await blank(1).trigger("focus");
    await blank(1).setValue("bouton");
    await vi.waitFor(() => expect(options(1)).toHaveLength(1));
    expect(asked).toEqual(["bouton"]);
    expect(options(1)[0]!.text()).toContain("Hotel · Courmayeur, Italy");
    // nothing is lit until an arrow lights it
    expect(blank(1).attributes("aria-activedescendant")).toBeUndefined();
    await blank(1).trigger("keydown", { key: "ArrowDown" });
    await blank(1).trigger("keydown", { key: "Enter" });
    expect(saved()).toEqual([{ id: expect.any(String), label: "Hotel", place: "Hotel Bouton d'Or", lat: 45.79222, lon: 6.96443, kind: "stay" }]);
    await flushPromises();
    // the next row opens, and can't be another bed
    expect(document.activeElement).toBe(blank(1).element);
    expect(await openKinds(1)).toEqual(["Hike", "Stop", "Ride"]);
    expect([named(1)[0]!.element.value, what(1)[0]!.element.value]).toEqual(["Hotel Bouton d'Or", "Hotel"]);
  });

  it("keeps a bed as typed when nothing is picked, a kind of place asking for one near by", async () => {
    mountPlan();
    await adder(1).trigger("click");
    await blank(1).trigger("focus");
    await blank(1).setValue("ch");
    await new Promise((r) => setTimeout(r, 300));
    expect(asked).toEqual([]);
    await blank(1).setValue("Hotel in Chamonix");
    await vi.waitFor(() => expect(asked).toEqual(["Hotel in Chamonix"]));
    // not lit for having its whole name typed: a place's name isn't its own
    expect(blank(1).attributes("aria-activedescendant")).toBeUndefined();
    await blank(1).trigger("keydown", { key: "Enter" });
    expect(saved()).toEqual([{ id: expect.any(String), label: "Hotel in Chamonix", kind: "stay" }]);
  });

  it.each([
    ["Bus to Chamonix", "ride"],
    ["Rifugio Bonatti", "hut"],
    ["Camping Les Arolles", "camp"],
    ["Hôtel de l'Arve", "stay"],
    ["Lunch at Rifugio Bonatti", "stop"],
    ["Hut for lunch", "stop"],
    ["Montbell", "stop"],
  ])("reads what a row is off its name: %s", async (name, kind) => {
    mountPlan();
    await adder(1).trigger("click");
    await entered(1, name);
    expect(saved()).toEqual([{ id: expect.any(String), label: name, kind }]);
  });

  it("takes a hut's name for a stop on a day that already has a bed", async () => {
    mountWith([{ id: "d1", sortOrder: 0, entries: [{ id: "h", label: "Hotel", kind: "stay" }] }]);
    await adder(0).trigger("click");
    await entered(0, "Rifugio Bonatti");
    expect(saved().map((e) => e.kind).sort()).toEqual(["stay", "stop"]);
  });

  it("keeps what a place picked is when it's renamed in words that say nothing", async () => {
    mountPlan();
    await adder(1).trigger("click");
    await blank(1).trigger("focus");
    await blank(1).setValue("bouton");
    await vi.waitFor(() => expect(options(1)).toHaveLength(1));
    await options(1)[0]!.trigger("mousedown");
    await flushPromises();
    await entered(1, "Our place");
    expect(saved()).toEqual([expect.objectContaining({ kind: "stay", place: "Our place", lat: 45.79222 })]);
  });

  it("reads a row's kind off its name until its icon is picked", async () => {
    mountPlan();
    await addAs(1, "Camp");
    // the icon picked, its name is next
    expect(document.activeElement).toBe(blank(1).element);
    await entered(1, "Rifugio Bonatti");
    expect(saved()).toEqual([{ id: expect.any(String), label: "Rifugio Bonatti", kind: "camp" }]);
    // and on the row itself, after
    await row(1).get('button[aria-label$="change kind"]').trigger("click");
    await pickIcon(row(1), "Hut");
    expect(saved()).toMatchObject([{ label: "Rifugio Bonatti", kind: "hut" }]);
  });

  it("looks for no place while a ride is named, and finds the one it's boarded at", async () => {
    mountPlan();
    await addAs(0, "Ride");
    await blank(0).trigger("focus");
    await blank(0).setValue("Bus to Chamonix");
    await new Promise((r) => setTimeout(r, 300));
    expect(asked).toEqual([]);
    const board = row(0).get<HTMLTextAreaElement>("[data-draft] .wprow__sub textarea");
    board.element.focus();
    await flushPromises();
    await board.setValue("bouton");
    await vi.waitFor(() => expect(options(0)).toHaveLength(1));
    await options(0)[0]!.trigger("mousedown");
    await flushPromises();
    board.element.blur();
    await flushPromises();
    expect(saved()).toEqual([{ id: expect.any(String), label: "Bus to Chamonix", kind: "ride", place: "Hotel Bouton d'Or", lat: 45.79222, lon: 6.96443 }]);
  });

  it("reads a bed by its place and a ride by its name, out to Google Maps where one was picked", async () => {
    mountPlan();
    await setDays([
      {
        id: "d1",
        sortOrder: 0,
        distanceM: 8000,
        entries: [
          { id: "a", label: "Bus", kind: "ride", place: "Chamonix", lat: 45.92375, lon: 6.86933 },
          { id: "b", label: "Taxi", kind: "ride" },
          { id: "c", label: "Check in", kind: "stay", place: "Hôtel de l'Arve", lat: 45.92, lon: 6.87 },
        ],
      },
    ]);
    expect(named(0).map((f) => f.element.value)).toEqual(["Bus", "Taxi", "Hôtel de l'Arve"]);
    expect(where(0).map((f) => f.element.value)).toEqual(["Chamonix"]);
    expect(what(0).map((f) => f.element.value)).toEqual(["Check in"]);
    const out = row(0).findAll<HTMLAnchorElement>('a[aria-label$="in Google Maps"]');
    expect(out.map((a) => [a.attributes("aria-label"), a.attributes("href")])).toEqual([
      ["Open Chamonix in Google Maps", "https://www.google.com/maps/search/Chamonix/@45.92375,6.86933,17z"],
      ["Open Hôtel de l'Arve in Google Maps", "https://www.google.com/maps/search/H%C3%B4tel+de+l'Arve/@45.92000,6.87000,17z"],
    ]);
    // where the bus leaves from emptied, it's the bus still
    await retype(where(0)[0]!, "");
    expect(saved()[0]).toEqual({ id: "a", label: "Bus", kind: "ride" });
  });

  it("asks a bed for its place while it's edited, and keeps the cursor on the row once that leads", async () => {
    mountPlan();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "a", label: "Check in", kind: "stay" }] }]);
    expect(where(0)).toHaveLength(0);
    named(0)[0]!.element.focus();
    await flushPromises();
    where(0)[0]!.element.focus();
    await where(0)[0]!.setValue("Gîte Le Pontet");
    await where(0)[0]!.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect([named(0)[0]!.element.value, what(0)[0]!.element.value]).toEqual(["Gîte Le Pontet", "Check in"]);
    expect(document.activeElement).toBe(named(0)[0]!.element);
  });
});

// The hike runs from its trailhead, its row, to its trail end, a row of its own after the
// pins it passes, each picked from the place search; with both on the route the
// day walks the stretch between them: its distance is the stretch's, stored with the ends,
// and the field to type one stands down (Ryan, 2026-12-06: "we need a geolocation for start
// point and end point", and "trail head and trail end as two rows").
describe("a hike's trailhead and trail end", () => {
  const ROUTE = encodePolyline([{ lat: 45.33, lon: -121.71 }, { lat: 45.4, lon: -121.6 }]);
  const routeM = cumulativeM(decodePolyline(ROUTE)).at(-1)!;
  function mountRoute() {
    // the trail's length the line's own, so a stretch reads in the line's metres
    mountWith([{ id: "d1", sortOrder: 0, distanceM: 8000 }], { endDate: "2026-07-02", trailDistanceM: Math.round(routeM), routeGeometry: ROUTE });
  }
  const field = (end: "starts" | "ends") => row(0).get<HTMLTextAreaElement>(`textarea[aria-label="Where the hike on day 1 ${end}"]`);
  async function pick(end: "starts" | "ends", q: string) {
    await field(end).trigger("focus");
    await field(end).setValue(q);
    await vi.waitFor(() => expect(row(0).findAll('[role="option"]')).toHaveLength(1));
    await field(end).trigger("keydown", { key: "ArrowDown" });
    await field(end).trigger("keydown", { key: "Enter" });
    await flushPromises();
  }

  it("is two rows, the hike's own asking for its trailhead and one after it for its trail end", () => {
    mountRoute();
    const walk = row(0).get(".plan__entry--walk");
    const end = row(0).get(".plan__entry--trailend");
    // each named by its place, once it has one (Ryan, 2026-12-21)
    expect(walk.find('.wprow__name textarea[aria-label="Where the hike on day 1 starts"]').attributes("placeholder")).toBe("Trailhead");
    expect(end.find('.wprow__name textarea[aria-label="Where the hike on day 1 ends"]').attributes("placeholder")).toBe("Trail end");
    expect(field("starts").element.value).toBe("");
    // the trail end comes after the hike, in the day's order
    const rows = row(0).findAll(".plan__entry").map((r) => r.element);
    expect(rows.indexOf(end.element)).toBe(rows.indexOf(walk.element) + 1);
    expect(row(0).find('input[aria-label^="Distance on day 1"]').exists()).toBe(true);
  });

  it("places the day between the two picked", async () => {
    mountRoute();
    await pick("starts", "timber");
    // one end is a name, not yet a stretch: the typed distance stands
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", {
      entries: [expect.objectContaining({ kind: "walk", from: { label: "Timberline trailhead", lat: 45.3302, lon: -121.7097 } })],
    });
    expect(field("starts").element.value).toBe("Timberline trailhead");
    await pick("ends", "cloud");
    const [, patch] = controller.updateDay.mock.lastCall!;
    expect(patch.entries).toEqual([
      expect.objectContaining({
        kind: "walk",
        from: { label: "Timberline trailhead", lat: 45.3302, lon: -121.7097 },
        to: { label: "Cloud Cap", lat: 45.365, lon: -121.655 },
      }),
    ]);
    // about half the route, from just past its start to its middle
    expect(patch.distanceM).toBeGreaterThan(routeM * 0.45);
    expect(patch.distanceM).toBeLessThan(routeM * 0.5);
    expect(field("ends").element.value).toBe("Cloud Cap");
    // the stretch's length is read, not typed
    expect(row(0).find('input[aria-label^="Distance on day 1"]').exists()).toBe(false);
  });

  // (Ryan, 2026-12-06: "trailhead and trail end can take notes too")
  it("takes a note on the trail end, offered while its row is edited", async () => {
    mountRoute();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk", to: { label: "Cloud Cap" } }] }]);
    const end = row(0).get(".plan__entry--trailend");
    expect(end.find('textarea[aria-label^="Note for"]').exists()).toBe(false);
    await field("ends").trigger("focusin");
    const note = end.get<HTMLTextAreaElement>('textarea[aria-label="Note for the trail end on day 1"]');
    await note.setValue(" Bus back at 5:10 ");
    await note.trigger("change");
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", {
      entries: [{ id: "w", label: "Hike", kind: "walk", to: { label: "Cloud Cap" }, endNote: "Bus back at 5:10" }],
    });
  });

  // (Ryan, 2026-12-06: "trail head and trail ends need note fields"): editing either's
  // name opens the row's note
  it("opens the trailhead's and the trail end's notes from their names", async () => {
    mountRoute();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk" }] }]);
    expect(row(0).find('textarea[aria-label="Note for the trailhead on day 1"]').exists()).toBe(false);
    await row(0).get(".plan__entry--walk .wprow__name textarea").trigger("focusin");
    await flushPromises();
    expect(row(0).find('textarea[aria-label="Note for the trailhead on day 1"]').exists()).toBe(true);
    await row(0).get(".plan__entry--trailend .wprow__name textarea").trigger("focusin");
    await flushPromises();
    expect(row(0).find('textarea[aria-label="Note for the trail end on day 1"]').exists()).toBe(true);
  });

  // (Ryan, 2026-12-06: "can we estimate trail end time per day by adding a trailhead time")
  it("says when the trail end is reached, from the trailhead's time and the walking time", async () => {
    mountRoute();
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk" }] }]);
    const end = () => row(0).get(".plan__entry--trailend");
    // a guess, from the trailhead's guessed eight o'clock
    const ends = () => end().get<HTMLInputElement>('input[aria-label="Time the hike on day 1 ends"]').element;
    expect(ends().placeholder).toMatch(/^~\d{1,2}:\d\d( [AP]M)?$/);
    await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk", time: "08:30" }] }]);
    // worked out still, so a guess: one time, not the walking time's band
    expect(ends().value).toBe("");
    expect(ends().placeholder).toMatch(/^~\d{1,2}:\d\d( [AP]M)?$/);
  });

  it("keeps the hike's start at the trailhead and its end at the trail end, each its own field", async () => {
    mountRoute();
    const hike = (more: Partial<DayEntry>) => setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk", ...more }] }]);
    const starts = () => row(0).get<HTMLInputElement>('input[aria-label="Time for Hike on day 1"]');
    const ends = () => row(0).get<HTMLInputElement>('input[aria-label="Time the hike on day 1 ends"]');
    const saved = () => controller.updateDay.mock.lastCall![1].entries![0];
    await hike({ time: "06:00", until: "16:00" });
    expect(starts().element.value).toMatch(/^(6:00 AM|06:00)$/);
    expect(ends().element.value).toMatch(/^(4:00 PM|16:00)$/);
    // a later start keeps the end; one past it doesn't
    await starts().setValue("7 am");
    expect(saved()).toMatchObject({ time: "07:00", until: "16:00" });
    await flushPromises();
    await ends().setValue("3 pm");
    expect(saved()).toMatchObject({ time: "07:00", until: "15:00" });
    await flushPromises();
    await starts().setValue("5 pm");
    expect(saved()).not.toHaveProperty("until");
    // an end typed with no start takes the start on show, or it would be dropped
    await hike({});
    await ends().setValue("4 pm");
    expect(saved()).toMatchObject({ time: "08:00", until: "16:00" });
  });

  // (Ryan, 2026-12-06: "make a proactive guess on time for all rows, if empty")
  it("guesses a time in each untimed row's field, and stores none", async () => {
    mountRoute();
    await setDays([
      {
        id: "d1",
        sortOrder: 0,
        distanceM: 8000,
        entries: [{ id: "b", label: "Taxi", kind: "ride" }, { id: "w", label: "Hike", kind: "walk" }, { id: "x", label: "Shuttle", kind: "ride", time: "16:00" }],
      },
    ]);
    const time = (label: string) => row(0).get<HTMLInputElement>(`input[aria-label="Time for ${label} on day 1"]`).element;
    expect(time("Taxi").value).toBe("");
    expect(time("Taxi").placeholder).toMatch(/^~(7|07):30( AM)?$/);
    expect(time("Hike").placeholder).toMatch(/^~(8|08):00( AM)?$/);
    // a typed time is the field's value, not a guess
    expect(time("Shuttle").value).toMatch(/4:00 PM|16:00/);
    expect(controller.updateDay).not.toHaveBeenCalled();
  });

  // A STOP near the day's route is a pin on it, at its distance (Ryan, 2026-12-23: "Stop on the
  // trail"), whatever kind of place it is; anywhere else it's a row of the day's
  describe("a stop", () => {
    const find = async (q: string) => {
      if (!blank().exists()) await adder(0).trigger("click");
      await blank().trigger("focus");
      await blank().setValue(q);
      await vi.waitFor(() => expect(row(0).findAll('[role="option"]')).toHaveLength(1));
      await blank().trigger("keydown", { key: "ArrowDown" });
      await blank().trigger("keydown", { key: "Enter" });
      await flushPromises();
    };

    it("goes on the route at its distance, a sight, a spring or a campground alike", async () => {
      mountRoute();
      await find("mirror");
      const [alongM, kind, label] = controller.addWaypoint.mock.lastCall!;
      expect([kind, label]).toEqual(["landmark", "Mirror Lake viewpoint"]);
      expect(alongM).toBeGreaterThan(routeM * 0.35);
      expect(alongM).toBeLessThan(routeM * 0.5);
      await find("gnarl");
      expect(controller.addWaypoint.mock.lastCall!.slice(1, 3)).toEqual(["water", "Gnarl Ridge spring"]);
      await find("cloud");
      expect(controller.addWaypoint.mock.lastCall!.slice(1, 3)).toEqual(["landmark", "Cloud Cap"]);
      expect(controller.addWaypoint).toHaveBeenCalledTimes(3);
      expect(controller.updateDay).not.toHaveBeenCalled();
    });

    it("takes its time and note along, and a name typed over the map's", async () => {
      mountRoute();
      await adder(0).trigger("click");
      await blank().trigger("focus");
      await blank().setValue("cloud");
      await vi.waitFor(() => expect(row(0).findAll('[role="option"]')).toHaveLength(1));
      await row(0).get('[role="option"]').trigger("mousedown");
      await blank().setValue("Lunch at Cloud Cap");
      const time = newTime();
      time.element.focus();
      await time.setValue("12:30 to 1:30 pm");
      const note = newNote();
      note.element.focus();
      await note.setValue("Cash only");
      note.element.blur();
      await flushPromises();
      expect(controller.addWaypoint.mock.lastCall!.slice(1)).toEqual(["landmark", "Lunch at Cloud Cap", { time: "12:30", until: "13:30", note: "Cash only" }]);
      expect(blank().exists()).toBe(false);
    });

    it("away from the route is a row of the day's, with its place, its time and its pin", async () => {
      mountRoute();
      await addAs(0, "Stop");
      await blank().trigger("focus");
      await blank().setValue("bouton");
      await vi.waitFor(() => expect(row(0).findAll('[role="option"]')).toHaveLength(1));
      await row(0).get('[role="option"]').trigger("mousedown");
      const time = newTime();
      time.element.focus();
      await time.setValue("12 to 1 pm");
      expect(time.element.value).toBe("12:00 to 1:00 PM");
      time.element.blur();
      await flushPromises();
      expect(blank().exists()).toBe(false);
      expect(controller.addWaypoint).not.toHaveBeenCalled();
      const stop = { label: "Hotel", kind: "stop", place: "Hotel Bouton d'Or", lat: 45.79222, lon: 6.96443, time: "12:00", until: "13:00" };
      expect(list.days![0]!.entries).toEqual([expect.objectContaining(stop)]);
    });

    it("by either end of the hike is a row of the day's, before or after it and not a pause on it", async () => {
      mountRoute();
      await find("timberline");
      expect(controller.addWaypoint).not.toHaveBeenCalled();
      expect(list.days![0]!.entries).toEqual([expect.objectContaining({ kind: "stop", place: "Timberline trailhead" })]);
    });

    it("typed and never picked is a row by that name, and goes on the route once it's put near it", async () => {
      mountRoute();
      await adder(0).trigger("click");
      await blank().trigger("focus");
      await blank().setValue("Lunch");
      await blank().trigger("keydown", { key: "Enter" });
      await flushPromises();
      expect(list.days![0]!.entries).toEqual([expect.objectContaining({ label: "Lunch", kind: "stop" })]);
      const name = row(0).get<HTMLTextAreaElement>('textarea[aria-label="Name for a stop on day 1"]');
      name.element.focus();
      await flushPromises();
      const where = row(0).get<HTMLTextAreaElement>('textarea[aria-label="Where Lunch is, on day 1"]');
      where.element.focus();
      await where.setValue("cloud");
      await vi.waitFor(() => expect(row(0).findAll('[role="option"]')).toHaveLength(1));
      await row(0).get('[role="option"]').trigger("mousedown");
      await flushPromises();
      // what it is has no line of its own on a pin, so its note says it
      expect(controller.addWaypoint.mock.lastCall!.slice(1)).toEqual(["landmark", "Cloud Cap", expect.objectContaining({ note: "Lunch" })]);
      expect((list.days![0]!.entries ?? []).filter((e) => e.kind === "stop")).toEqual([]);
    });

    it("goes on the route when a row near it is made one", async () => {
      mountRoute();
      await setDays([{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "c", label: "Campground", place: "Cloud Cap", lat: 45.365, lon: -121.655, kind: "camp" }] }]);
      await row(0).get('[data-entry="c"] button[aria-label$="change kind"]').trigger("click");
      await pickIcon(row(0).get('[data-entry="c"]'), "Stop");
      await flushPromises();
      expect(controller.addWaypoint.mock.lastCall!.slice(1, 3)).toEqual(["landmark", "Cloud Cap"]);
      expect((list.days![0]!.entries ?? []).some((e) => e.id === "c")).toBe(false);
    });
  });

  it("starts the next day where this one ends, unless it starts somewhere already", async () => {
    mountRoute();
    await setDays([
      { id: "d1", sortOrder: 0, distanceM: 8000 },
      { id: "d2", sortOrder: 1, distanceM: 8000 },
    ]);
    await pick("ends", "cloud");
    expect(controller.updateDay).toHaveBeenCalledWith("d2", {
      entries: [expect.objectContaining({ kind: "walk", from: { label: "Cloud Cap", lat: 45.365, lon: -121.655 } })],
    });
    controller.updateDay.mockClear();
    await setDays([
      { id: "d1", sortOrder: 0, distanceM: 8000 },
      { id: "d2", sortOrder: 1, distanceM: 8000, entries: [{ id: "w2", label: "Hike", kind: "walk", from: { label: "Timberline trailhead" } }] },
    ]);
    await pick("ends", "cloud");
    expect(controller.updateDay).not.toHaveBeenCalledWith("d2", expect.anything());
  });

  // (Ryan, 2026-12-20, on the walkthrough's day 1 listing Trailhead, Trailhead 0.0 mi, End
  // 8.5 mi and Trail end: "this one has bothered me a bit")
  it("says the route's own ends in the day's Trailhead and Trail end, not in rows of their own", () => {
    const m = Math.round(routeM);
    mountWith([{ id: "d1", sortOrder: 0, distanceM: m }], {
      endDate: "2026-07-01",
      trailDistanceM: m,
      routeGeometry: ROUTE,
      waypoints: [
        { id: "route-start", kind: "trailhead", alongM: 0 },
        { id: "w1", kind: "water", alongM: Math.round(m / 2) },
        { id: "route-end", kind: "end", alongM: m },
      ],
    });
    // the water between them keeps its row; the route's two ends have none
    const pins = row(0).findAll<HTMLInputElement>(".plan__onhike .wprow__name input").map((n) => n.element.placeholder);
    expect(pins).toEqual(["Water"]);
    // with a way out to where it is, and a guess at when you reach it, which a time typed replaces
    const water = row(0).get(".plan__onhike");
    expect(water.get("a").attributes("href")).toContain("google.com/maps");
    const time = water.get<HTMLInputElement>(".wprow__time");
    expect(time.element.placeholder).toMatch(/^~\d+:\d\d [AP]M$/);
    void time.setValue("10:15 to 10:30 am");
    expect(controller.updateWaypoint).toHaveBeenLastCalledWith("w1", { time: "10:15", until: "10:30" });
    void time.setValue("soon");
    expect(controller.updateWaypoint).toHaveBeenCalledTimes(1);
    void time.setValue("");
    expect(controller.updateWaypoint).toHaveBeenLastCalledWith("w1", { time: "" });
    const says = (sel: string) => row(0).get(`${sel} .wprow__sub`).text();
    expect(says(".plan__onhike")).toMatch(/^\d+(\.\d)? mi/);
    // the start of the route is no distance along it, and the finish is the whole trip's
    expect(says(".plan__entry--walk")).not.toMatch(/^\d/);
    expect(says(".plan__entry--trailend")).not.toMatch(/\d mi/);
    expect(row(0).get(".plan__entry--trailend").find('[aria-label="The finish"]').exists()).toBe(true);
    // and the day says its finish once, on that row
    expect(row(0).find('input[aria-label^="Name for the finish"]').exists()).toBe(false);
  });

  // a file's trailhead pin where day 2 starts is a place of the file's, not the route's start
  it("keeps any other trailhead or end a row of its own, one where a day starts too", () => {
    const m = Math.round(routeM);
    const half = Math.round(m / 2);
    mountWith(
      [
        { id: "d1", sortOrder: 0, distanceM: half },
        { id: "d2", sortOrder: 1, distanceM: m - half },
      ],
      {
        endDate: "2026-07-02",
        trailDistanceM: m,
        routeGeometry: ROUTE,
        waypoints: [
          { id: "route-start", kind: "trailhead", alongM: 0 },
          { id: "file-trailhead", kind: "trailhead", alongM: half, label: "Lac Blanc trailhead" },
          { id: "route-end", kind: "end", alongM: m },
        ],
      },
    );
    const pins = (i: number) => row(i).findAll<HTMLInputElement>(".plan__onhike .wprow__name input").map((n) => n.element.value);
    expect(pins(0)).toEqual([]);
    expect(pins(1)).toEqual(["Lac Blanc trailhead"]);
    // it's where day 2 starts, which is no distance into it
    expect(row(1).get(".plan__onhike").text()).not.toMatch(/\d mi/);
    expect(row(1).get(".plan__entry--trailend").find('[aria-label="The finish"]').exists()).toBe(true);
  });

  it("clears an end whose field is emptied, and leaves one left as it was alone", async () => {
    mountRoute();
    await setDays([
      { id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk", from: { label: "Timberline trailhead" }, to: { label: "Cloud Cap" } }] },
    ]);
    expect(field("ends").element.value).toBe("Cloud Cap");
    await field("starts").trigger("blur");
    expect(controller.updateDay).not.toHaveBeenCalled();
    await field("ends").setValue("");
    await field("ends").trigger("blur");
    expect(controller.updateDay).toHaveBeenLastCalledWith("d1", {
      entries: [{ id: "w", label: "Hike", kind: "walk", from: { label: "Timberline trailhead" } }],
    });
  });
});

describe("a map file on the Trip tab", () => {
  const linked = (id: string, slug: string): TripDay => ({
    id,
    sortOrder: 0,
    entries: [{ id: `${id}-w`, label: "Hike", kind: "walk", trailUrl: `https://www.alltrails.com/trail/japan/${slug}` }],
  });
  const picker = () => wrapper!.find('.plan__file input[type="file"]');

  it("goes in on a trip of several trails, whose header has no panel for it", () => {
    mountWith([linked("d1", "taisen"), linked("d2", "aso")]);
    expect(picker().exists()).toBe(true);
  });

  it("is left to the header's trail panel on a trip of one", () => {
    mountWith([linked("d1", "taisen"), linked("d2", "taisen")]);
    expect(picker().exists()).toBe(false);
  });
});
