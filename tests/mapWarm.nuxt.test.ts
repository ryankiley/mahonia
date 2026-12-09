// The trip map is started by the press or the hover that says Trip is coming, before Trip is
// open: its code and its ground are ~380 KB and a few round trips, and the view that asks for
// them mounts a good tenth of a second after the pointer went down (useMapWarm, ModeBar's
// `intent`). Only on a list with a route, as the map itself is, and once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import ModeBar from "~/components/ModeBar.vue";
import ReadonlyListView from "~/components/ReadonlyListView.vue";
import { useReadonlyList } from "~/composables/useReadonlyList";
import { useMapWarm } from "~/composables/useMapWarm";
import { IconBackpack, IconMap } from "~/icons/central";
import type { ListSnapshot } from "~~/shared/types";
import { encodePolyline } from "~~/shared/polyline";
import { blankList } from "./helpers/list";
import { fake, resetFake } from "./helpers/fakeMapKit";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  resetFake();
});

/** the import behind a warm-up, given its turn */
const settled = async () => {
  await flushPromises();
  await new Promise((r) => setTimeout(r, 0));
  await flushPromises();
};

describe("the bar that picks a view", () => {
  const MODES = [
    { key: "gear", label: "Gear", icon: IconBackpack },
    { key: "trip", label: "Trip", icon: IconMap },
  ];
  const bar = () => mount(ModeBar, { props: { modes: MODES, current: "gear", label: "View" }, attachTo: document.body });
  const trip = (w: VueWrapper) => w.findAll('[role="radio"]').find((b) => b.text().includes("Trip"))!;

  it.each(["pointerenter", "pointerdown", "focus"])("says which view is coming on %s, before it is picked", async (event) => {
    const w = bar();
    await trip(w).trigger(event);
    expect(w.emitted("intent")).toEqual([["trip"]]);
    expect(w.emitted("pick")).toBeUndefined();
  });
});

describe("the map started ahead of Trip", () => {
  const Starter = defineComponent({
    props: { route: Boolean },
    setup(props) {
      const warm = useMapWarm(() => props.route);
      return () => h("button", { onClick: warm });
    },
  });

  it("is started once, however many times it is asked for", async () => {
    const w = mount(Starter, { props: { route: true } });
    await w.trigger("click");
    await w.trigger("click");
    await settled();
    expect(fake.warmed).toBe(1);
  });

  it("is not started for a reader whose browser is saving data: their map loads when it's opened", async () => {
    vi.stubGlobal("navigator", { ...navigator, connection: { saveData: true } });
    const w = mount(Starter, { props: { route: true } });
    await w.trigger("click");
    await settled();
    expect(fake.warmed).toBe(0);
  });

  it("is not started for a list with no route, and is once the list has one", async () => {
    const w = mount(Starter, { props: { route: false } });
    await w.trigger("click");
    await settled();
    expect(fake.warmed).toBe(0);
    await w.setProps({ route: true });
    await w.trigger("click");
    await settled();
    expect(fake.warmed).toBe(1);
  });
});

describe("Trip on a shared list", () => {
  // the page's own wiring: the view-model's props, bound whole
  const mountView = (list: ListSnapshot) =>
    mount(
      defineComponent({
        setup: () => {
          const { viewProps } = useReadonlyList(ref(list));
          return () => h(ReadonlyListView, { ...viewProps.value });
        },
      }),
      { attachTo: document.body },
    );
  const DAYS = { startDate: "2026-07-01", endDate: "2026-07-02", days: [{ id: "d1", sortOrder: 0, distanceM: 12_000 }] };
  const ROUTE = encodePolyline([{ lat: 45.9, lon: 6.8 }, { lat: 45.95, lon: 6.9 }]);
  const option = (w: VueWrapper, label: string) => w.findAll('[role="radio"]').find((b) => b.text().includes(label))!;

  it("starts the map when the pointer comes over it, on a list with a route", async () => {
    const w = mountView(blankList({ ...DAYS, routeGeometry: ROUTE }));
    await option(w, "Trip").trigger("pointerenter");
    await settled();
    expect(fake.warmed).toBe(1);
  });

  it("starts nothing for Gear, which has no map behind it", async () => {
    const w = mountView(blankList({ ...DAYS, routeGeometry: ROUTE }));
    await option(w, "Gear").trigger("pointerenter");
    await option(w, "Gear").trigger("pointerdown");
    await settled();
    expect(fake.warmed).toBe(0);
  });

  it("starts nothing on a trip with days and no route, which has no map to open", async () => {
    const w = mountView(blankList(DAYS));
    await option(w, "Trip").trigger("pointerenter");
    await option(w, "Trip").trigger("pointerdown");
    await settled();
    expect(fake.warmed).toBe(0);
  });
});
