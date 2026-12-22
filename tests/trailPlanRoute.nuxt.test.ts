// The route-plan model used to be private implementation inside TrailPlanPanel. These
// assertions pin the contract at its new seam: route allocation remains half-open, the
// final endpoint stays with the last owned day, and a boundary drag updates only the
// affected adjacent days.
import { computed, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { createEdits } from "~/composables/useGearListEdits";
import { useTrailPlanRoute } from "~/composables/useTrailPlanRoute";
import { cloneListData } from "~~/shared/clone";
import { dayTimeline } from "~~/shared/tripDay";
import { applyOps, type DayPatch } from "~~/shared/ops";
import { encodePolyline } from "~~/shared/polyline";
import { pickListMeta, type ListSnapshot, type TripDay } from "~~/shared/types";
import { snapshotFor } from "./helpers/list";

function snapshot(): ListSnapshot {
  return snapshotFor({
    shareCode: "TRAILPLAN01",
    slug: "trail-plan-test",
    title: "Trail plan",
    trailDistanceM: 3_000,
    routeGeometry: "encoded-route",
    waypoints: [
      { id: "start", kind: "trailhead", alongM: 0 },
      { id: "boundary", kind: "water", alongM: 1_000 },
      { id: "finish", kind: "end", alongM: 3_000 },
    ],
  });
}

function open(days: TripDay[]) {
  const live = ref({ ...snapshot(), days });
  const stored = computed(() => live.value.days);
  const controller = { updateDay: vi.fn<(id: string, patch: DayPatch) => void>() };
  const plan = useTrailPlanRoute({
    snapshot: live,
    days: stored,
    controller,
  });
  return { controller, live, plan };
}

describe("useTrailPlanRoute", () => {
  it("groups boundary pins with the following day and the final endpoint with the last owned day", () => {
    const days: TripDay[] = [
      { id: "d1", sortOrder: 0, distanceM: 1_000 },
      { id: "d2", sortOrder: 1, distanceM: 2_000 },
    ];
    const { plan } = open(days);

    expect(plan.grouped.value.byDay.map((group) => group.map((waypoint) => waypoint.id))).toEqual([
      ["start"],
      ["boundary", "finish"],
    ]);
    expect(plan.grouped.value.rest).toEqual([]);
  });

  it("trades a moved boundary with the next owned day in exactly two updates", () => {
    const days: TripDay[] = [
      { id: "d1", sortOrder: 0, distanceM: 1_000 },
      { id: "d2", sortOrder: 1, distanceM: 2_000 },
    ];
    const { controller, plan } = open(days);

    plan.onBoundary({ index: 0, alongM: 1_250 });

    expect(controller.updateDay).toHaveBeenCalledTimes(2);
    expect(controller.updateDay).toHaveBeenNthCalledWith(1, "d1", { distanceM: 1_250 });
    expect(controller.updateDay).toHaveBeenNthCalledWith(2, "d2", { distanceM: 1_750 });
  });

  // A copy's pins arrive with fresh ids, its route's two ends among them, and the plan
  // opens on the list as it is stored. Driven through the editor's own edits and the
  // reducer, so anything the plan dispatches on opening lands in the list it shows.
  it("opens a duplicated route with the one trailhead and the one finish it was copied with", () => {
    const source = applyOps(snapshotFor(), [
      {
        t: "setMeta",
        patch: {
          routeGeometry: encodePolyline([
            { lat: 45.33, lon: -121.71 },
            { lat: 45.36, lon: -121.68 },
            { lat: 45.4, lon: -121.6 },
          ]),
        },
      },
      { t: "addWaypoint", waypoint: { id: "spring", kind: "water", alongM: 1_500 } },
    ]);
    const live = ref<ListSnapshot>({ ...snapshotFor(), ...pickListMeta(source), ...cloneListData(source) });
    const stored = computed(() => live.value.days ?? []);
    const controller = createEdits({
      snapshot: live,
      dispatch: (op) => void applyOps(live.value, [op]),
      offerUndo: () => {},
      pendingBlankId: ref(null),
    });

    const plan = useTrailPlanRoute({ snapshot: live, days: stored, controller });

    expect(plan.waypoints.value.map((waypoint) => waypoint.kind)).toEqual(["trailhead", "water", "end"]);
  });

  it("preserves the itinerary length when each boundary update applies synchronously", () => {
    const { controller, live, plan } = open([
      { id: "d1", sortOrder: 0, distanceM: 1_000 },
      { id: "blank", sortOrder: 1, distanceM: 0 },
      { id: "d2", sortOrder: 2, distanceM: 2_000 },
    ]);
    controller.updateDay.mockImplementation((id, patch) => {
      applyOps(live.value, [{ t: "updateDay", id, patch }]);
    });

    plan.onBoundary({ index: 0, alongM: 1_250 });

    expect(plan.dayDistancesM.value).toEqual([1_250, 0, 1_750]);
    expect(plan.restFromM.value).toBe(3_000);
  });

  it("keeps a pinned finish on the last owned day and clears it when ground is left unplanned", () => {
    const { live, plan } = open([
      { id: "d1", sortOrder: 0, distanceM: 1_000 },
      { id: "d2", sortOrder: 1, distanceM: 2_000 },
      { id: "blank", sortOrder: 2, distanceM: 0 },
    ]);

    expect(plan.finishDayIndex.value).toBe(1);
    expect(plan.dayEnds.value).toEqual([{ kind: "camp", alongM: 1_000 }, null, null]);
    live.value.days[1]!.distanceM = 1_500;
    expect(plan.finishDayIndex.value).toBe(-1);
    expect(plan.dayEnds.value[1]).toEqual({ kind: "camp", alongM: 2_500 });
  });
});

// A day's rows are read again on every edit to any of them, since the walk is among them.
// What the map and the charts are drawn from has to come out as the same arrays when the
// edit moved no ground, or each of them draws again: the map took a new distances array as
// a new route and rebuilt its day lines and their layers, and every day's chart redrew.
describe("useTrailPlanRoute across an edit that moves no ground", () => {
  // a line about 3 km long, due north, and a chart of it that climbs and drops
  const line = encodePolyline(Array.from({ length: 31 }, (_, k) => ({ lat: 45 + k * 0.0009, lon: 6.8 })));
  const days = (): TripDay[] => [
    { id: "d1", sortOrder: 0, distanceM: 1_000, entries: [{ id: "b1", label: "Breakfast" }] },
    { id: "d2", sortOrder: 1, distanceM: 2_000, entries: [{ id: "b2", label: "Lunch" }] },
  ];
  function openOnLine() {
    const opened = open(days());
    opened.live.value = {
      ...opened.live.value,
      routeGeometry: line,
      trailProfile: Array.from({ length: 30 }, (_, k) => 1_000 + 200 * Math.sin(k / 4)).map(Math.round).join(","),
      trailAscentM: 420,
    };
    return opened;
  }
  const read = (plan: ReturnType<typeof open>["plan"]) => ({
    dayDistancesM: plan.dayDistancesM.value,
    dayColors: plan.dayColors.value,
    dayHikes: plan.dayHikes.value,
    dayProfiles: plan.dayProfiles.value,
    facts: plan.facts.value,
    ranges: plan.ranges.value,
  });

  it("keeps every reading the map and the charts draw from when a row is renamed", () => {
    const { live, plan } = openOnLine();
    const before = read(plan);
    expect(before.dayProfiles.every(Boolean)).toBe(true);
    applyOps(live.value, [{ t: "updateDay", id: "d2", patch: { entries: [{ id: "b2", label: "Lunch at the hut", note: "cash only" }] } }]);
    const after = read(plan);
    // the edit was read: the day's rows are the new ones
    expect(live.value.days[1]!.entries![0]!.label).toBe("Lunch at the hut");
    for (const k of Object.keys(before) as (keyof typeof before)[]) expect(after[k], k).toBe(before[k]);
  });

  it("gives a day whose ground moved new readings, and keeps the other day's chart", () => {
    const { live, plan } = openOnLine();
    const before = read(plan);
    applyOps(live.value, [{ t: "updateDay", id: "d2", patch: { distanceM: 1_500 } }]);
    const after = read(plan);
    expect(after.dayDistancesM).toEqual([1_000, 1_500]);
    expect(after.dayDistancesM).not.toBe(before.dayDistancesM);
    expect(after.dayProfiles[1]).not.toEqual(before.dayProfiles[1]);
    expect(after.dayProfiles[0]).toBe(before.dayProfiles[0]);
    expect(after.dayColors).toBe(before.dayColors);
  });
});

// A trip of several trails (ListData.routes) sets the list's own aside: its hikes walk
// their own, and a day is its hikes together (shared/hikes, shared/hikeReadings).
describe("useTrailPlanRoute on a trip of several trails", () => {
  const zion = encodePolyline([
    { lat: 37.259, lon: -112.951 },
    { lat: 37.269, lon: -112.947 },
  ]);
  const days: TripDay[] = [
    {
      id: "d1",
      sortOrder: 0,
      entries: [
        { id: "angels", label: "Angels Landing", kind: "walk", routeId: "r1" },
        { id: "riverside", label: "Riverside Walk", kind: "walk", distanceM: 3_500 },
      ],
    },
  ];

  it("reads each hike off its own trail, and the day as both", () => {
    const { live, plan } = open(days);
    live.value = { ...live.value, routes: [{ id: "r1", geometry: zion, distanceM: 8_700, ascentM: 450 }] };
    expect(plan.hikeOf("angels")?.distanceM).toBe(8_700);
    expect(plan.hikeOf("riverside")?.distanceM).toBe(3_500);
    expect(plan.dayDistancesM.value).toEqual([12_200]);
    // the list's own trail, its pins and its tail are set aside
    expect(plan.routePoints.value).toEqual([]);
    expect(plan.waypoints.value).toEqual([]);
    expect(plan.hasRest.value).toBe(false);
  });

  it("ends the day on the last of its hikes with a trail of its own, and a day with none nowhere", () => {
    const { live, plan } = open([...days, { id: "d2", sortOrder: 1, entries: [{ id: "town", label: "Springdale", kind: "walk", distanceM: 2_000 }] }]);
    live.value = { ...live.value, routes: [{ id: "r1", geometry: zion, distanceM: 8_700 }] };
    const [d1, d2] = plan.dayPlaces.value;
    // the trail's length is longer than its line measures, and still ends where the line does
    expect(d1!.end!.lat).toBeCloseTo(37.269, 5);
    expect(d1!.end!.lon).toBeCloseTo(-112.947, 5);
    expect(d1!.middle!.lat).toBeCloseTo(37.264, 4);
    expect(d2).toEqual({ middle: null, end: null });
  });
});

describe("the map's trail ends", () => {
  /** a day whose hike ends at a picked place, a kilometre apart so no two are one spot */
  const day = (n: number, extra: Partial<TripDay> = {}): TripDay => ({
    id: `d${n}`,
    sortOrder: n - 1,
    distanceM: 1_000,
    entries: [{ id: `w${n}`, label: "", kind: "walk", to: { label: `Place ${n}`, lat: 45 + n / 100, lon: 7 } }],
    ...extra,
  });
  const endsOf = (days: TripDay[], apart?: (i: number) => boolean) => {
    const { plan } = open(days);
    const rows = computed(() => days.map((d) => dayTimeline(d.entries, d.id, true)));
    return plan.foldDays(rows, apart).mapPlaces.value.map((p) => p.end);
  };

  it("say what their rows do: the night, its kind, and the finish", () => {
    expect(endsOf([day(1), day(2, { night: "hut" }), day(3)])).toEqual(["camp", "hut", "finish"]);
  });

  it("are the trail end alone where the night is somewhere else", () => {
    expect(endsOf([day(1, { label: "Refuge" }), day(2), day(3)])).toEqual([undefined, "camp", "finish"]);
    expect(endsOf([day(1), day(2), day(3)], (i) => i === 1)).toEqual(["camp", undefined, "finish"]);
  });
});
