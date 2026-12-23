// The share page's Trip view against the editor's: where its mode bar sits, the glyph a
// day's climb wears, and where each night is spent.
//
// The bar is the editor's own component in the same seat, under the same toolbar, and it
// sat 20px lower here: this page's column kept the top padding a title wants. A class on
// the column is what takes that padding down to the editor's when there is a bar, so it
// is what's checked (a test DOM lays nothing out). The climb wore an up-right arrow where
// the editor's day row wears the stairs.
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { createError, getQuery } from "h3";
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import ReadonlyListView from "~/components/ReadonlyListView.vue";
import { useReadonlyList } from "~/composables/useReadonlyList";
import { IconHomeRoofDoor } from "~/icons/central";
import { StairsGlyph } from "~/icons/mahonia";
import type { DayEntry, ListSnapshot, Unit } from "~~/shared/types";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";
import type { PersonSelection } from "~~/shared/people";
import { cumulativeM, encodePolyline } from "~~/shared/polyline";
import { isoDate, shiftIsoDate } from "~~/shared/calendar";
import { blankList, item } from "./helpers/list";

enableAutoUnmount(afterEach);

// The forecast where a day ends, answered only for points in the US west (Yosemite's high
// country) and with a winter storm on today and tomorrow; everywhere else the forecast fails,
// so a day keeps its link's placeholder.
const TODAY = isoDate(new Date());
registerEndpoint("/api/forecast", (event) => {
  if (Number(getQuery(event).lon) > -100) throw createError({ statusCode: 502 });
  const until = Date.parse(`${shiftIsoDate(TODAY, 1)}T16:00:00-08:00`);
  return {
    forecast: {
      source: "nws",
      madeAt: new Date().toISOString(),
      days: [{ date: TODAY, lowC: -14.4, highC: -9.4, wetMm: 12 }],
      alerts: [{ event: "Winter Storm Warning", from: TODAY, to: shiftIsoDate(TODAY, 1), until, zone: "America/Los_Angeles" }],
    },
  };
});

// What a day that's over had where it ended: a wet day, the same everywhere.
registerEndpoint("/api/past-weather", (event) => ({ day: { date: String(getQuery(event).date), lowC: 5.2, highC: 14.4, wetMm: 6.3, cloudPct: 90 } }));

// the page's own wiring: the view-model's props, bound whole, and the reader's unit picks
const mountView = (list: ListSnapshot) =>
  mount(
    defineComponent({
      setup: () => {
        const { viewProps, unit, distanceUnit, personFilter } = useReadonlyList(ref(list));
        return () =>
          h(ReadonlyListView, {
            ...viewProps.value,
            "onSet-unit": (u: Unit) => (unit.value = u),
            "onSet-distance-unit": (u: DisplayDistanceUnit) => (distanceUnit.value = u),
            "onPick-person": (id: PersonSelection) => (personFilter.value = id),
          });
      },
    }),
    { attachTo: document.body },
  );

const withTrip = (over: Partial<ListSnapshot> = {}) =>
  blankList({
    ...over,
    startDate: "2026-07-01",
    endDate: "2026-07-02",
    days: [
      { id: "d1", sortOrder: 0, distanceM: 12_000, ascentM: 900 },
      { id: "d2", sortOrder: 1, distanceM: 9_000, ascentM: 400 },
    ],
  });

// the Trip view loads when a reader opens it (LazyReadonlyTrip), so its days are there
// once the chunk has resolved
const openTrip = async (w: VueWrapper) => {
  await w.findAll('[role="radio"]').find((b) => b.text().includes("Trip"))!.trigger("click");
  await vi.waitFor(async () => {
    await flushPromises();
    expect(w.find(".trip__day").exists()).toBe(true);
  });
  return w.findAll(".trip__day");
};

describe("the share page's mode bar", () => {
  it("starts the column at the editor's step when there is a bar", () => {
    const w = mountView(withTrip());
    expect(w.find('[role="radiogroup"]').exists()).toBe(true);
    expect(w.get("main.view").classes()).toContain("has-modes");
  });

  it("keeps the title's own top padding on a list with no trip, which has no bar", () => {
    const w = mountView(blankList());
    expect(w.find('[role="radiogroup"]').exists()).toBe(false);
    expect(w.get("main.view").classes()).not.toContain("has-modes");
  });

  // Ryan, 2026-12-07: "hide the packing gear line on the trip tab". What the pack is
  // made of is the Gear tab's business. Then, of the big number: "swap it and use our nice
  // number updating motion we already use". The Trip tab's figure is the trip's length, as
  // the editor's is, and it is the same figure as the Gear tab's weight, so a tab switch
  // counts from one to the other instead of mounting a second number.
  it("draws one figure: the pack's weight on the Gear tab, the trip's length on the Trip tab", async () => {
    const w = mountView(withTrip());
    const figure = w.get(".headline").element;
    const said = () => w.get(".headline .optmenu__btn").attributes("aria-label");
    expect(said()).toBe("0 g, change unit");
    expect(w.get(".totals__breakdown").isVisible()).toBe(true);

    await openTrip(w);
    // 12 km and 9 km of days, in the owner's unit (miles when the list names none)
    expect(said()).toBe("13 mi, change unit");
    expect(w.get(".headline").element).toBe(figure);
    expect(w.get(".totals__breakdown").isVisible()).toBe(false);

    await w.findAll('[role="radio"]').find((b) => b.text().includes("Gear"))!.trigger("click");
    expect(said()).toBe("0 g, change unit");
    expect(w.get(".headline").element).toBe(figure);
  });

  // Ryan, 2026-12-07: "the big number matches between editor and read only views". The
  // editor's Trip tab reads a trip with no distance yet as 0, and so does this one.
  it("reads a trip whose days give no distance as the editor's Trip tab does", async () => {
    const w = mountView(blankList({ days: [{ id: "d1", sortOrder: 0 }] }));
    await openTrip(w);
    expect(w.get(".headline .optmenu__btn").attributes("aria-label")).toBe("0 mi, change unit");
  });

  // ...and narrowed to one person, the weight says whose it is, as the editor's does
  it("says whose pack the weight is once the reader narrows to someone", async () => {
    const w = mountView(
      withTrip({
        people: [{ id: "sam", name: "Sam", sortOrder: 0 }],
        items: [item({ id: "can", name: "Bear can", unitWeightMg: 1_000_000, personId: "sam" })],
      }),
    );
    expect(w.find(".headline__caption").exists()).toBe(false);
    await w.findAll('[role="radio"]').find((b) => b.text().includes("Sam"))!.trigger("click");
    expect(w.get(".headline__caption").text()).toBe("Sam’s pack");
    await openTrip(w);
    expect(w.find(".headline__caption").exists()).toBe(false);
  });

  // the reader's pick, like the weight's: never saved, and every distance on the tab follows it
  it("re-units the trip when the reader picks another distance unit", async () => {
    const w = mountView(withTrip());
    const days = await openTrip(w);
    await w.get(".headline .optmenu__btn").trigger("click");
    await [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "km")!.click();
    await flushPromises();
    expect(w.get(".headline .optmenu__btn").attributes("aria-label")).toBe("21 km, change unit");
    expect(days[0]!.text()).toContain("Distance 12.0 km");
  });
});

describe("a shared day's figures", () => {
  // the walk's row: Trailhead, now that its trail end has a row of its own for when it's reached
  const hike = (day: DOMWrapper<Element>) => day.findAll(".trip__pins > .trip__row").find((r) => r.get(".trip__what").text() === "Trailhead")!;

  it("wears the stairs on the climb the editor's hike row does", async () => {
    const days = await openTrip(mountView(withTrip()));
    const up = hike(days[0]!).findAll(".tripday__hikeline--figs .tripday__hikepart").find((f) => f.text().startsWith("Climb"))!;
    const stairs = (StairsGlyph[0]![1] as { d: string }).d;
    expect(up.get("svg path").attributes("d")).toBe(stairs);
    expect(up.text()).toBe("Climb 2,950 ft");
  });

  // as the editor has them (Ryan, 2026-12-06: "details like the hike info all being in
  // the hike area")
  it("says how far, how long and how much it climbs under the hike's row, not at the top of the day", async () => {
    const days = await openTrip(mountView(withTrip()));
    expect(hike(days[0]!).findAll(".tripday__hikeline--figs .tripday__hikepart").map((f) => f.text())).toEqual([
      "Distance 7.46 mi",
      "Walking time 4–4.5 hr",
      "Climb 2,950 ft",
    ]);
    const top = days[0]!.findAll(":scope > :not(.trip__pins)").map((e) => e.text()).join(" ");
    expect(top).not.toMatch(/Distance|Climb|Walking/);
  });

  // the walking time is the pack's and the gradient's, so the reader gets it; the calories
  // beside it in the editor would give away the owner's body weight, so they stay there
  it("says how long the day walks, and never what it burns", async () => {
    const days = await openTrip(mountView(withTrip()));
    expect(days[0]!.text()).toContain("4–4.5 hr");
    expect(days[0]!.text()).not.toMatch(/kcal/);
  });
});

// "why doesn't shared have this info?" (Ryan, 2026-12-22, of the editor's row)
describe("the shared trip's figures", () => {
  it("are the editor's, all but the burn, which would give away a body weight", async () => {
    const list = withTrip({
      items: [item({ id: "nuts", name: "Nuts", unitWeightMg: 500_000, kcal: 3000, classification: "consumable" })],
      trailAscentM: 1200,
      trailDescentM: 900,
    });
    const w = mountView(list);
    await openTrip(w);
    const labels = w.findAll(".tripfigs .chip .t-label").map((l) => l.text());
    expect(labels).toEqual(["Route climb", "Route descent", "Carried", "Walking time", "Food packed"]);
    // no names to pick here, so nothing tells the reader to pick one
    expect(w.get(".trip").text()).not.toContain("Pick a name");
  });

  const figure = (w: VueWrapper, label: string) =>
    w.findAll(".tripfigs .chip").find((c) => c.get(".t-label").text() === label)?.get(".t-num").text();

  it("share the whole list between its people, whoever is picked on Gear", async () => {
    const w = mountView(withTrip({
      people: [{ id: "sam", name: "Sam", sortOrder: 0 }, { id: "alex", name: "Alex", sortOrder: 1 }],
      items: [
        item({ id: "tent", name: "Tent", unitWeightMg: 1_000_000, personId: "sam" }),
        item({ id: "stove", name: "Stove", unitWeightMg: 500_000, personId: "alex" }),
      ],
    }));
    w.findComponent({ name: "PeopleBar" }).vm.$emit("pick", "sam");
    await openTrip(w);
    expect(figure(w, "Carried")).toBe("750 g a person");
  });

  it("add up the climbs of the days the dates show, not one kept past them", async () => {
    const list = withTrip();
    list.days!.push({ id: "d3", sortOrder: 2, ascentM: 5000 });
    const w = mountView(list);
    await openTrip(w);
    expect(figure(w, "Total climb")).toBe("4,270 ft");
  });
});

// The share link is how the people coming along read the plan, and where each night is
// spent was the one thing about a day it didn't say.
describe("a shared day's night", () => {
  const trip = () =>
    blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-03",
      days: [
        { id: "d0", sortOrder: 0, rest: true, label: "Les Houches", night: "hotel" },
        { id: "d1", sortOrder: 1, distanceM: 12_000, label: "Rifugio Bonatti", night: "hut" },
        { id: "d2", sortOrder: 2, distanceM: 9_000, label: "Courmayeur" },
      ],
    });
  it("names where each day ends, in the kind its owner picked, the last day finishing", async () => {
    const days = await openTrip(mountView(trip()));
    expect(days.map((d) => d.get(".trip__night .trip__what").text())).toEqual([
      "Hotel: Les Houches",
      "Hut: Rifugio Bonatti",
      "Finish: Courmayeur",
    ]);
    const hut = (IconHomeRoofDoor[0]![1] as { d: string }).d;
    expect(days[1]!.get(".trip__night svg path").attributes("d")).toBe(hut);
  });

  it("leaves a night in transit to its flight's row, unless it is named or no flight says it", async () => {
    const night = async (day: object) => {
      const list = trip();
      list.days![0] = { id: "d0", sortOrder: 0, night: "transit", ...day };
      const row = (await openTrip(mountView(list)))[0]!.find(".trip__night .trip__what");
      return row.exists() && row.text();
    };
    const entries = [{ id: "o", label: "Check out", kind: "stay" as const }, { id: "f", label: "Flight" }];
    expect(await night({ entries })).toBe(false);
    expect(await night({ entries, label: "Over the Pacific" })).toBe("In transit: Over the Pacific");
    expect(await night({ entries: [{ id: "b", label: "Night train", kind: "train" }] })).toBe("In transit");
  });

  it("gives a day with no hike no figures, and doesn't remark on it", async () => {
    const days = await openTrip(mountView(trip()));
    expect(days[0]!.find(".tripday__data").exists()).toBe(false);
    expect(days[0]!.text()).not.toContain("No walking");
  });

  // the finish's row said the hotel's place again (Ryan, 2026-12-06: "I don't know where
  // this came from either"), so it folds into the hotel's as any night does
  it("lists no finish row on a last day whose hotel has a row of its own", async () => {
    const list = trip();
    list.days![2] = { ...list.days![2]!, entries: [{ id: "e1", label: "Hotel", place: "Courmayeur", kind: "stay" }] };
    const days = await openTrip(mountView(list));
    expect(days[2]!.find(".trip__night").exists()).toBe(false);
    expect(days[2]!.findAll(".trip__pins .trip__what").map((p) => p.text())).toContain("Courmayeur");
  });

  // every trail end says its height (Ryan, 2026-12-22: "Always show it"), whichever row the
  // night went into, and the finish an end pin marks as well
  it("says the trail end's height for a night folded into its hotel, and where an end pin marks the finish", async () => {
    const line = [{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }];
    const heights = (withPin: boolean) =>
      blankList({
        startDate: "2026-07-01",
        endDate: "2026-07-01",
        trailDistanceM: 8000,
        routeGeometry: encodePolyline(line),
        trailProfile: "1000,1200,1400",
        waypoints: withPin ? [{ id: "route-end", kind: "end", alongM: Math.round(cumulativeM(line).at(-1)!) }] : [],
        days: [{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [{ id: "w", label: "Hike", kind: "walk" }, { id: "h", label: "Hotel", kind: "stay" }] }],
      });
    const said = async (withPin: boolean) => {
      const [day] = await openTrip(mountView(heights(withPin)));
      return day!.text().includes("Height ") || day!.text().includes("Ends at");
    };
    expect(await said(false)).toBe(true);
    expect(await said(true)).toBe(true);
  });

  // the height is where the last hike stops, so the first one's trail end has none to say
  it("says it once on a day of two hikes and a hotel, at the last one's trail end", async () => {
    const line = [{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }];
    const hike = (id: string, to: string) => ({ id, label: "Hike", kind: "walk" as const, distanceM: 4000, to: { label: to } });
    const [day] = await openTrip(mountView(blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-01",
      trailDistanceM: 8000,
      routeGeometry: encodePolyline(line),
      trailProfile: "1000,1200,1400",
      days: [{ id: "d1", sortOrder: 0, distanceM: 8000, entries: [hike("w1", "Lac Blanc"), hike("w2", "Le Tour"), { id: "h", label: "Hotel", kind: "stay" }] }],
    })));
    const ends = day!.findAll(".trip__pins .trip__row").filter((r) => /Lac Blanc|Le Tour/.test(r.text()));
    expect(ends.map((r) => r.text().includes("Height "))).toEqual([false, true]);
  });

  it("keeps it at the trail end on a day that ends in transit, whose night row has none", async () => {
    const [day] = await openTrip(mountView(blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-02",
      trailDistanceM: 8000,
      routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
      trailProfile: "1000,1200,1400",
      days: [
        { id: "d1", sortOrder: 0, distanceM: 4000, night: "transit", entries: [{ id: "w", label: "Hike", kind: "walk", to: { label: "Le Tour" } }] },
        { id: "d2", sortOrder: 1, distanceM: 4000 },
      ],
    })));
    expect(day!.get(".tripday__trailend").text()).toContain("Height ");
    expect(day!.get(".trip__night").text()).not.toMatch(/ m$| ft$/);
  });

  it("reads a day the route doesn't reach, with nothing in it, the same way", async () => {
    const list = blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-02",
      trailDistanceM: 8000,
      routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
      days: [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, label: "Chamonix" },
      ],
    });
    const days = await openTrip(mountView(list));
    expect(days[1]!.find(".tripday__data").exists()).toBe(false);
    expect(days[1]!.text()).not.toContain("No walking");
  });

  // a 3-day trip whose Day 3 nobody had typed into yet showed two days on its link
  it("shows every day the dates cover, as the editor does, the untouched ones too", async () => {
    const list = blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-03",
      days: [{ id: "d1", sortOrder: 0, distanceM: 8000 }],
    });
    const days = await openTrip(mountView(list));
    expect(days).toHaveLength(3);
    expect(days[2]!.get(".folder__name").text()).toBe("Day 3");
    expect(days[2]!.text()).toContain("July 3");
  });

  // the Trip tab's headline is the trip's length, and the link said 8.5 mi under 17; on the
  // Gear tab alone it read as two tabs disagreeing (Ryan, 2026-12-21)
  it("leaves the trail's length to the Trip tab, and says it by the link where there is none", async () => {
    const list = blankList({
      trailDistanceM: 8000,
      trailUrl: "https://example.com/trail",
      trailLabel: "Coast Trail",
      days: [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, distanceM: 8000 },
      ],
    });
    const w = mountView(list);
    expect(w.find(".view__dist").exists()).toBe(false);
    await openTrip(w);
    expect(w.find(".view__dist").exists()).toBe(false);
    expect(mountView({ ...list, days: [] }).find(".view__dist").exists()).toBe(true);
  });

  // (Ryan, 2026-12-20, on day 1 listing Trailhead, Trailhead 0.0 mi, End 8.5 mi and Trail
  // end: "this one has bothered me a bit"), on the share page as on the editor's
  it("says the route's own ends in the day's Trailhead and Trail end, and its night there too", async () => {
    const line = [{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }];
    // a pin's distance is the line's own; the route's ends are at its two ends
    const lineM = Math.round(cumulativeM(line).at(-1)!);
    const list = blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-01",
      trailDistanceM: 8000,
      routeGeometry: encodePolyline(line),
      waypoints: [
        { id: "route-start", kind: "trailhead", alongM: 0 },
        { id: "w1", kind: "water", alongM: Math.round(lineM / 2), label: "Spring", time: "10:15", note: "Dry in winter" },
        { id: "route-end", kind: "end", alongM: lineM },
      ],
      days: [{ id: "d1", sortOrder: 0, distanceM: 8000, label: "Lac Blanc", entries: [{ id: "w", label: "Hike", kind: "walk", to: { label: "Lac Blanc" } }] }],
    });
    const [day] = await openTrip(mountView(list));
    const rows = day!.findAll(".trip__pins .trip__row");
    expect(rows.map((r) => r.get(".trip__what").text())).toEqual(["Trailhead", "Water: Spring", "Finish: Lac Blanc"]);
    // the start of the route is no distance along it
    expect(rows[0]!.get(".trip__sub").text()).not.toMatch(/\d mi/);
    // the water's own time and note, and the way out to where it is
    expect(rows[1]!.findAll(".tripday__part").map((p) => p.text())).toEqual(["2.5 mi", "10:15 AM", "Dry in winter"]);
    expect(rows[1]!.get("a").attributes("href")).toContain("google.com/maps");
    // the finish is as far along as the trip is long, which the page opens with
    expect(rows[2]!.text()).not.toMatch(/\d mi/);
  });

  // Ryan, 2026-12-20, yes to keeping it only on a day close enough to have a forecast:
  // further out, the page it opens is this week's weather, for dates that aren't the trip's
  it("links the forecast where a day ends only on a day close enough to have one", async () => {
    const from = (start: string) =>
      blankList({
        startDate: start,
        endDate: shiftIsoDate(start, 1),
        trailDistanceM: 16_000,
        routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
        days: [
          { id: "d1", sortOrder: 0, distanceM: 8000 },
          { id: "d2", sortOrder: 1, distanceM: 8000 },
        ],
      });
    const today = isoDate(new Date());
    // Chamonix's forecast runs nine days: the ninth and tenth days from today straddle its end
    const links = async (start: string) =>
      (await openTrip(mountView(from(start)))).map((d) => d.find(".tripday__forecast").exists());
    expect(await links(today)).toEqual([true, true]);
    // before its weather has come back, the link is the word, and says where it goes
    const [first] = await openTrip(mountView(from(today)));
    expect(first!.get(".tripday__forecast").text()).toBe("Forecast");
    expect(first!.get(".tripday__forecast").attributes("aria-label")).toBe("Forecast, on yr.no");
    expect(await links(shiftIsoDate(today, 9))).toEqual([true, false]);
    expect(await links(shiftIsoDate(today, 30))).toEqual([false, false]);
  });

  // Ryan, 2026-12-20: "can we pull in significant weather events?"
  it("names a warning in force where a day ends on each day it touches, and the forecast in bare figures", async () => {
    const list = blankList({
      startDate: TODAY,
      endDate: shiftIsoDate(TODAY, 2),
      trailDistanceM: 24_000,
      routeGeometry: encodePolyline([{ lat: 37.79, lon: -119.27 }, { lat: 37.8, lon: -119.25 }]),
      days: [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, distanceM: 8000 },
        { id: "d3", sortOrder: 2, distanceM: 8000 },
      ],
    });
    const days = await openTrip(mountView(list));
    await vi.waitFor(async () => {
      await flushPromises();
      // the days' forecasts are asked together, and come back in any order
      expect(days.slice(0, 2).every((d) => d.find(".tripday__alert").exists())).toBe(true);
    });
    expect(days[0]!.get(".tripday__alert").text()).toBe("Winter Storm Warning");
    expect(days[1]!.get(".tripday__alert").text()).toMatch(/^Winter Storm Warning until 4:00/);
    expect(days[2]!.find(".tripday__alert").exists()).toBe(false);
    // the line beside the snow is its figures alone; a screen reader hears what they are
    const link = days[0]!.get(".tripday__forecast");
    expect(link.text()).toMatch(/^-?\d.*°/);
    expect(link.attributes("aria-label")).toMatch(/^Forecast .*, snow, on weather\.gov$/);
  });

  // a trip of several trails sets the list's own route aside (shared/hikes), here one left in
  // the Alps: its weather and its Sun are its hike's, in Yosemite
  it("reads a day's weather on the trail its hike walks, not on the list's route set aside", async () => {
    const list = blankList({
      startDate: TODAY,
      endDate: TODAY,
      trailDistanceM: 8000,
      routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
      routes: [{ id: "r1", geometry: encodePolyline([{ lat: 37.79, lon: -119.27 }, { lat: 37.8, lon: -119.25 }]), distanceM: 8000 }],
      days: [{ id: "d1", sortOrder: 0, entries: [{ id: "w", label: "Hike", kind: "walk", routeId: "r1" }] }],
    });
    const [day] = await openTrip(mountView(list));
    expect(day!.get(".tripday__forecast").attributes("aria-label")).toMatch(/on weather\.gov$/);
  });

  // Ryan, 2026-12-20: "I'd like to keep that weather listed on a trip after the fact"
  it("shows what a day that's over had where it ended, plain, with its words in full for a screen reader", async () => {
    const start = shiftIsoDate(TODAY, -3);
    const list = blankList({
      startDate: start,
      endDate: shiftIsoDate(start, 1),
      trailDistanceM: 16_000,
      routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
      days: [
        { id: "d1", sortOrder: 0, distanceM: 8000 },
        { id: "d2", sortOrder: 1, distanceM: 8000 },
      ],
    });
    const days = await openTrip(mountView(list));
    const weather = (d: DOMWrapper<Element>) => d.findAll(".tripday__data .tripday__cell").find((c) => c.text().includes("Was "));
    await vi.waitFor(async () => {
      await flushPromises();
      expect(days.every((d) => weather(d))).toBe(true);
    });
    for (const day of days) {
      expect(day.find(".tripday__forecast").exists()).toBe(false);
      // beside the rain, its range and how much fell; the rest is the glyph's to say
      expect(weather(day)!.get(".t-num").text()).toMatch(/^\d+–\d+°[CF], [\d.]+ (mm|in)$/);
      expect(weather(day)!.get(".visually-hidden").text()).toMatch(/^Was \d+–\d+°[CF], [\d.]+ (mm|in) rain$/);
    }
  });

  it("lists a day's places off the route by name, under the day, and the night it ends in last", async () => {
    const list = trip();
    list.days![1] = { ...list.days![1]!, entries: [{ id: "e1", label: "Bus from Les Houches" }, { id: "e2", label: "Bakery" }] };
    const days = await openTrip(mountView(list));
    // the hike among them, its two ends, before the bakery, as the day's evening starts
    // there; the night after them all, as the editor lists it
    expect(days[1]!.findAll(".trip__pins .trip__what").map((p) => p.text())).toEqual([
      "Bus from Les Houches",
      "Trailhead",
      "Trail end",
      "Bakery",
      "Hut: Rifugio Bonatti",
    ]);
    expect(days[0]!.findAll(".trip__pins .trip__what").map((p) => p.text())).toEqual(["Hotel: Les Houches"]);
  });

  // each row where it is, then what it is, as a gear row's product is over its type (Ryan,
  // 2026-12-23: "I think we might want to invert it")
  it("reads where a row is, which opens in Google Maps where it was picked, then what it is", async () => {
    const list = trip();
    list.days![1] = {
      ...list.days![1]!,
      entries: [
        { id: "e1", label: "Hotel", place: "Hotel Bouton d'Or", lat: 45.79222, lon: 6.96443, kind: "stay" },
        { id: "e2", label: "Dinner", place: "Le Serpolet", time: "19:00" },
        { id: "e3", label: "Bakery" },
      ],
    };
    const days = await openTrip(mountView(list));
    const [hike, , hotel, dinner, bakery] = days[1]!.findAll(".trip__pins .trip__row");
    expect(hike!.get(".trip__what").text()).toBe("Trailhead");
    expect(hotel!.findAll(".trip__sub .tripday__part")[0]!.text()).toBe("Hotel");
    const out = hotel!.get(".trip__what a");
    expect(out.text()).toBe("Hotel Bouton d'Or");
    expect(out.attributes("href")).toBe("https://www.google.com/maps/search/Hotel+Bouton+d'Or/@45.79222,6.96443,17z");
    // typed by name, it's just its name
    expect(dinner!.get(".trip__what").text()).toBe("Le Serpolet");
    expect(dinner!.find("a").exists()).toBe(false);
    expect(dinner!.findAll(".trip__sub .tripday__part").map((p) => p.text())).toEqual(["Dinner", "7:00 PM"]);
    // nothing but the time the editor guesses for it
    expect(bakery!.findAll(".trip__sub .tripday__part").map((p) => p.text())).toEqual(["About ~7:30 PM"]);
  });

  it("reads the hike's ends as two rows, each named by where it is", async () => {
    const list = trip();
    list.days![1] = {
      ...list.days![1]!,
      entries: [{ id: "w", label: "Hike", kind: "walk", from: { label: "Les Houches", lat: 45.89, lon: 6.8 }, to: { label: "Les Contamines" } }],
    };
    const days = await openTrip(mountView(list));
    const rows = days[1]!.findAll(".trip__pins .trip__row");
    expect(rows.map((r) => r.get(".trip__what").text())).toEqual(["Trailhead: Les Houches", "Trail end: Les Contamines", "Hut: Rifugio Bonatti"]);
    expect(rows[0]!.get(".trip__what a").text()).toBe("Les Houches");
    expect(rows[1]!.find(".trip__what a").exists()).toBe(false);
  });
});

// Ryan, 2026-12-07: "show all time on shared page". Every time the editor shows a day's
// rows, the share page shows too: what was typed; for a row with none, the editor's guess
// at it (shared/dayTimes guessDayTimes), in a quieter shade behind a "~"; and when the hike
// reaches its trail end, worked out from the trailhead's time and the walking time.
describe("a shared day's times", () => {
  const day = (entries: DayEntry[]) => {
    const list = withTrip();
    list.days![0] = { ...list.days![0]!, entries };
    return list;
  };
  /** each row's name and its time part, as read (the screen reader's words included) */
  const times = (d: DOMWrapper<Element>) =>
    d.findAll(".trip__pins .trip__row").map((r) => [r.get(".trip__what").text(), r.find(".trip__when").exists() ? r.get(".trip__when").text() : ""]);

  it("guesses each untimed row's time as the editor does, and when the hike reaches its trail end", async () => {
    const days = await openTrip(mountView(day([{ id: "b", label: "Breakfast" }, { id: "h", label: "Hotel", kind: "stay" }])));
    expect(times(days[0]!)).toEqual([
      ["Breakfast", "About ~7:00 AM"],
      ["Trailhead", "About ~8:00 AM"],
      ["Trail end", "Reached about ~12:15 PM"],
      ["Hotel", "About ~3:00 PM"],
    ]);
    expect(days[0]!.findAll(".trip__when.trip__guess")).toHaveLength(4);
  });

  it("works the trail end out from a trailhead's typed time, and says a typed time plainly", async () => {
    const days = await openTrip(mountView(day([{ id: "w", label: "Hike", kind: "walk", time: "07:30" }])));
    expect(times(days[0]!)).toEqual([
      ["Trailhead", "7:30 AM"],
      // the night with no name of its own is the trail end's, on its row (nightIsTrailEnd)
      ["Camp: Trail end", "Reached about ~11:45 AM"],
    ]);
    expect(days[0]!.findAll(".trip__when.trip__guess")).toHaveLength(1);
  });

  it("says a hike's typed start at its trailhead and its end at its trail end", async () => {
    const days = await openTrip(mountView(day([{ id: "w", label: "Hike", kind: "walk", time: "06:00", until: "16:00" }])));
    expect(times(days[0]!).slice(0, 2)).toEqual([
      ["Trailhead", "6:00 AM"],
      ["Camp: Trail end", "Reached at 4:00 PM"],
    ]);
  });
});

// A day picked in the chips under the map narrows the days below to it, as on the editor's
// Trip tab (planDayFocus) and as the people chips narrow the gear (Ryan, 2026-12-07:
// "Should the date chips also filter out the days in the list below?").
// (Ryan, 2026-12-21: a stray "10.5 mi" under the lodge, on a trip with no route)
describe("how far along a night is", () => {
  it.each([[true], [false]])("is said only where there is a route to be along (%s)", async (routed) => {
    const w = mountView(
      blankList({
        routeGeometry: routed ? encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]) : undefined,
        days: [
          { id: "d1", sortOrder: 0, label: "Hokkein lodge", distanceM: 2000 },
          { id: "d2", sortOrder: 1, distanceM: 2000 },
        ],
      }),
    );
    const [first] = await openTrip(w);
    expect(first!.get(".trip__night .trip__what").text()).toContain("Hokkein lodge");
    expect(/\d mi/.test(first!.get(".trip__night").text())).toBe(routed);
  });
});

describe("a day picked under the share page's map", () => {
  it("narrows the days to it, and All days brings them all back", async () => {
    const list = blankList({
      startDate: "2026-07-01",
      endDate: "2026-07-03",
      trailDistanceM: 8000,
      routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
      // a spring on the 2 km no day walks
      waypoints: [{ id: "w1", kind: "water", alongM: 9000 }],
      days: [
        { id: "d1", sortOrder: 0, distanceM: 2000, label: "Les Houches" },
        { id: "d2", sortOrder: 1, distanceM: 2000, label: "Rifugio Bonatti" },
        { id: "d3", sortOrder: 2, distanceM: 2000, label: "Courmayeur" },
      ],
    });
    const w = mountView(list);
    await openTrip(w);
    const chip = (label: string) => w.findAll(".daykey [role='radio']").find((c) => c.text().startsWith(label))!;
    const shown = () => w.findAll(".trip__day").filter((d) => d.isVisible()).map((d) => d.get(".trip__night .trip__what").text());
    // the days stop 2 km short of the trail's end, so the last night is a camp, as the editor reads it
    expect(shown()).toEqual(["Camp: Les Houches", "Camp: Rifugio Bonatti", "Camp: Courmayeur"]);
    expect(w.find(".trip__rest").exists()).toBe(true);

    await chip("Day 2").trigger("click");
    expect(shown()).toEqual(["Camp: Rifugio Bonatti"]);
    expect(w.find(".trip__rest").exists()).toBe(false);

    await chip("All days").trigger("click");
    expect(shown()).toHaveLength(3);
    expect(w.find(".trip__rest").exists()).toBe(true);
  });

  // the Trip view stays mounted behind the gear, and a pick held across a look there hid
  // two of three days on the way back, as the editor's did (2026-12-20 walkthrough)
  it("starts every return to the Trip view on all of them", async () => {
    const w = mountView(
      blankList({
        startDate: "2026-07-01",
        endDate: "2026-07-02",
        routeGeometry: encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]),
        days: [
          { id: "d1", sortOrder: 0, distanceM: 2000 },
          { id: "d2", sortOrder: 1, distanceM: 2000 },
        ],
      }),
    );
    await openTrip(w);
    const visible = () => w.findAll(".trip__day").filter((d) => d.isVisible()).length;
    await w.findAll(".daykey [role='radio']").find((c) => c.text().startsWith("Day 2"))!.trigger("click");
    expect(visible()).toBe(1);
    await w.findAll('[role="radio"]').find((b) => b.text().includes("Gear"))!.trigger("click");
    await openTrip(w);
    expect(visible()).toBe(2);
  });
});

// (Ryan, 2026-12-21: "the truth of a multi-day trip changes with multiple links")
describe("a trip whose hikes have their own trail links", () => {
  const hike = (id: string, trailUrl: string): DayEntry => ({ id, label: "Hike", kind: "walk", trailUrl });

  it("says how many at the top in place of one link, as a plain fact", async () => {
    const list = withTrip({ trailUrl: "https://www.alltrails.com/trail/japan/oita/kuju-mountain-range" });
    list.days![0]!.entries = [hike("a", "https://www.alltrails.com/trail/japan/oita/mount-taisen")];
    const one = mountView(structuredClone(list));
    expect(one.get(".view__where").text()).toContain("Kuju Mountain Range");
    list.days![1] = { id: "d2", sortOrder: 1, entries: [{ ...hike("b", "https://www.alltrails.com/trail/japan/kumamoto/mount-takadake"), trailLabel: "Taisen, short way" }] };
    const w = mountView(list);
    expect(w.get(".view__where").text()).toContain("2 trails");
    expect(w.get(".view__where").find("a, button").exists()).toBe(false);
    const days = await openTrip(w);
    // the second has no distance, and its hike is listed for its link
    expect(days.map((d) => d.get("a.hiketrail").text())).toEqual(["Mount Taisen", "Taisen, short way"]);
  });
});
