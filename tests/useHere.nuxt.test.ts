// "Show my location" on a trip's map (app/composables/useHere): the browser is asked only
// when the button is pressed, a fix is placed against the plan, a refusal is said plainly,
// and the position goes nowhere but the screen. The privacy page promises that last part
// (legal.vue), so it is watched here: no request, no storage, while it runs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { useHere } from "~/composables/useHere";
import { pointAlong, type LatLon } from "~~/shared/polyline";
import type { TripDay } from "~~/shared/types";

// 7 km due east out of Chamonix: day 1 the first 3 km, day 2 the rest
const ROUTE: LatLon[] = Array.from({ length: 15 }, (_, i) => ({ lat: 45.92, lon: 6.87 + i * 0.00645 }));
const RANGES = [
  { fromM: 0, toM: 3000 },
  { fromM: 3000, toM: 6990 },
];
const DAYS = [
  { id: "d1", sortOrder: 0, entries: [{ id: "w", label: "Hike", kind: "walk", to: { label: "Refuge Bonatti" } }] },
  // a night named on its own row, with no hotel booked and no trail end picked
  { id: "d2", sortOrder: 1, label: "Refuge de Miage" },
] as TripDay[];

type Ok = (p: GeolocationPosition) => void;
type Fail = (e: GeolocationPositionError) => void;
let ok: Ok;
let fail: Fail;
const geo = {
  watchPosition: vi.fn((s: Ok, e: Fail, _options?: PositionOptions) => {
    ok = s;
    fail = e;
    return 7;
  }),
  clearWatch: vi.fn(),
};
const fixAt = (p: LatLon, accuracy = 12) =>
  ok({ coords: { latitude: p.lat, longitude: p.lon, accuracy } } as GeolocationPosition);
const failWith = (code: number) => fail({ code } as GeolocationPositionError);

function setup() {
  const focusDay = ref<number | null>(null);
  const scope = effectScope();
  const { here, toggle } = scope.run(() =>
    useHere({
      snapshot: ref({ trailDistanceM: undefined, trailAscentM: undefined, startDate: undefined }),
      days: ref(DAYS),
      routePoints: ref(ROUTE),
      ranges: ref(RANGES),
      profile: ref([1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700]),
      profileM: ref(6990),
      jumpsM: ref([]),
      unit: ref("km" as const),
      focusDay,
    }),
  )!;
  return { here, toggle, focusDay, scope };
}

beforeEach(() => {
  geo.watchPosition.mockClear();
  geo.clearWatch.mockClear();
  Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useHere", () => {
  it("asks nothing until the button is pressed", () => {
    const { here } = setup();
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(here.value).toEqual({ state: "off", fix: null, message: null });
  });

  it("pressed, asks the browser and says it's looking", () => {
    const { here, toggle } = setup();
    toggle();
    expect(geo.watchPosition).toHaveBeenCalledTimes(1);
    expect(geo.watchPosition.mock.calls[0]![2]).toMatchObject({ enableHighAccuracy: true });
    expect(here.value.state).toBe("asking");
    expect(here.value.message).toBe("Finding you…");
  });

  it("places a fix on the route in the plan, and puts the map on that day once", async () => {
    const { here, toggle, focusDay } = setup();
    toggle();
    fixAt(pointAlong(ROUTE, 1000)!);
    await nextTick();
    expect(here.value.state).toBe("on");
    expect(here.value.fix).toMatchObject({ kind: "on", day: 0, accuracyM: 12 });
    expect(here.value.message).toMatch(/^1 km done · 2 km and \d+ m up to Refuge Bonatti$/);
    expect(focusDay.value).toBe(0);
    // walking on, or a day picked to look ahead at, isn't taken back by the next fix
    focusDay.value = 1;
    fixAt(pointAlong(ROUTE, 1200)!);
    await nextTick();
    expect(focusDay.value).toBe(1);
    expect(here.value.fix!.day).toBe(0);
    // and with another day's chip picked, the line says which day it counts
    expect(here.value.message).toMatch(/^Day 1 · /);
  });

  it("names the night row's place where the day has nothing else to end at", async () => {
    const { here, toggle } = setup();
    toggle();
    fixAt(pointAlong(ROUTE, 4000)!);
    await nextTick();
    expect(here.value.message).toMatch(/^1 km done · 3 km and \d+ m up to Refuge de Miage$/);
  });

  it("a far first answer doesn't count; the first one on the route puts the map on its day", async () => {
    const { toggle, focusDay } = setup();
    toggle();
    fixAt({ lat: 45.52, lon: -122.68 }, 5000);
    await nextTick();
    fixAt(pointAlong(ROUTE, 4000)!);
    await nextTick();
    expect(focusDay.value).toBe(1);
  });

  it("far from the route, says how far and leaves the day alone", async () => {
    const { here, toggle, focusDay } = setup();
    toggle();
    fixAt({ lat: 45.52, lon: -122.68 }, 30);
    await nextTick();
    expect(here.value.fix!.kind).toBe("far");
    expect(here.value.message).toMatch(/^You’re 8,\d{3} km from this route\.$/);
    expect(focusDay.value).toBeNull();
  });

  it("pressed again, stops watching and forgets the position", async () => {
    const { here, toggle } = setup();
    toggle();
    fixAt(pointAlong(ROUTE, 1000)!);
    await nextTick();
    toggle();
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(here.value).toEqual({ state: "off", fix: null, message: null });
  });

  it("a refusal stops watching and says why; pressing again asks again", () => {
    const { here, toggle } = setup();
    toggle();
    failWith(1);
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(here.value.state).toBe("denied");
    expect(here.value.message).toMatch(/isn’t allowed/);
    toggle();
    expect(geo.watchPosition).toHaveBeenCalledTimes(2);
  });

  it("says why there's no fix for a while, and then the button is as it was", () => {
    vi.useFakeTimers();
    const { here, toggle } = setup();
    toggle();
    failWith(1);
    vi.advanceTimersByTime(4_000);
    expect(here.value.message).toMatch(/isn’t allowed/);
    vi.advanceTimersByTime(4_000);
    expect(here.value).toEqual({ state: "off", fix: null, message: null });
    // a failure is said as long, and a press meanwhile starts its own clock: the first
    // line's end doesn't cut "Finding you…" off, nor the line that follows it
    toggle();
    failWith(3);
    expect(here.value.state).toBe("unavailable");
    vi.advanceTimersByTime(4_000);
    toggle();
    vi.advanceTimersByTime(4_000);
    expect(here.value.state).toBe("asking");
    failWith(1);
    vi.advanceTimersByTime(4_000);
    expect(here.value.state).toBe("denied");
  });

  it("a fix that can't be had is said, unless there's already one to show", async () => {
    const first = setup();
    first.toggle();
    failWith(3);
    expect(first.here.value.state).toBe("unavailable");

    const second = setup();
    second.toggle();
    fixAt(pointAlong(ROUTE, 1000)!);
    await nextTick();
    failWith(3);
    expect(second.here.value.state).toBe("on");
    expect(second.here.value.fix).not.toBeNull();
  });

  it("stops watching when the map goes away", () => {
    const { toggle, scope } = setup();
    toggle();
    scope.stop();
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
  });

  it("without a browser that can say, is unavailable rather than broken", () => {
    Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
    const { here, toggle } = setup();
    toggle();
    expect(here.value.state).toBe("unavailable");
  });

  it("sends the position nowhere and keeps it nowhere", async () => {
    const sent = vi.spyOn(globalThis, "fetch");
    const kept = vi.spyOn(Storage.prototype, "setItem");
    const { toggle, scope } = setup();
    toggle();
    fixAt(pointAlong(ROUTE, 1000)!);
    await nextTick();
    fixAt(pointAlong(ROUTE, 4000)!);
    await nextTick();
    toggle();
    scope.stop();
    expect(sent).not.toHaveBeenCalled();
    expect(kept).not.toHaveBeenCalled();
  });
});
