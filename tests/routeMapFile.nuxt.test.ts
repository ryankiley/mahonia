// A map file given to the map: dropped on it, or picked in its edit's tools (Ryan, 2026-12-22).
// The map hands the file on; the Trip tab asks before it takes a route's place.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { nextTick, reactive, ref } from "vue";
import ListHead from "~/components/ListHead.vue";
import RouteFileField from "~/components/RouteFileField.vue";
import TrailPlanPanel from "~/components/TrailPlanPanel.vue";
import { encodePolyline } from "~~/shared/polyline";
import type { RouteFileState } from "~/composables/useRouteFile";
import type { ListSnapshot } from "~~/shared/types";
import { resetFake } from "./helpers/fakeMapKit";
import { stubResizeObserver } from "./helpers/dom";
import { blankList } from "./helpers/list";
import { headIdle } from "./helpers/listHead";
import { mountRouteMap, WALK } from "./helpers/routeMap";

vi.mock("~/utils/mapKit", () => import("./helpers/fakeMapKit"));
const controller = { snapshot: ref<ListSnapshot | undefined>(undefined), addWaypoint: vi.fn(), epochRef: ref(1) };
mockNuxtImport("useGearList", () => () => controller);
const { confirm, open } = vi.hoisted(() => ({ confirm: vi.fn(), open: vi.fn() }));
mockNuxtImport("useDialogs", () => () => ({ confirm }));
const { state } = vi.hoisted(() => ({ state: { said: false, error: "" } as Record<string, unknown> }));
mockNuxtImport("useRouteFile", () => () => ({ busy: false, snapping: false, open, ...state }));
enableAutoUnmount(afterEach);
afterEach(() => {
  vi.unstubAllGlobals();
  resetFake();
  confirm.mockReset();
  open.mockReset();
});

const GPX = new File(["<gpx/>"], "kuju.gpx");
/** a drag event as the browser sends one, `types` what's being carried */
function drag(type: string, on: Element, types = ["Files"]) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { dataTransfer: { types, files: [GPX], dropEffect: "" }, relatedTarget: null });
  on.dispatchEvent(e);
  return e;
}
const says = (root: HTMLElement) => root.querySelector(".routemap__drop")?.textContent;

describe("a file dragged over the map", () => {
  const idle = { busy: false, snapping: false };

  it("is taken on the map, and nowhere else on the page", async () => {
    const { wrapper, root } = await mountRouteMap({ file: idle });
    expect(drag("dragover", document.body).defaultPrevented).toBe(true);
    await nextTick();
    expect(says(root)).toBe("Drop a map file here");
    // let go beside the map: nothing, and not the browser opening the file
    expect(drag("drop", document.body).defaultPrevented).toBe(true);
    expect(wrapper.emitted("file")).toBeUndefined();
    drag("drop", root.querySelector(".routemap__canvas")!);
    expect(wrapper.emitted("file")).toEqual([[GPX]]);
  });

  it("is left to the browser where the map takes none, and so is a drag of anything else", async () => {
    const { wrapper, root } = await mountRouteMap({ file: idle });
    expect(drag("dragover", root, ["text/plain"]).defaultPrevented).toBe(false);
    await wrapper.setProps({ file: undefined });
    expect(drag("dragover", root).defaultPrevented).toBe(false);
    drag("drop", root);
    expect(wrapper.emitted("file")).toBeUndefined();
  });

  it("is said at the map's foot while it's read", async () => {
    const { wrapper, root } = await mountRouteMap({ file: { busy: true, snapping: false } });
    expect(root.querySelector(".routemap__here")?.textContent).toBe("Reading…");
    await wrapper.setProps({ file: idle });
    expect(root.querySelector(".routemap__here")).toBeNull();
  });
});

describe("a file given to a trip's map", () => {
  const panel = async (over: Partial<ListSnapshot>) => {
    stubResizeObserver();
    const w = mount(TrailPlanPanel, { props: { snapshot: blankList(over), personFilter: null }, attachTo: document.body });
    await vi.waitFor(() => expect(w.find(".routemap__canvas").exists()).toBe(true), { timeout: 5_000, interval: 25 });
    return w;
  };

  it("goes straight in where there's no route", async () => {
    const w = await panel({});
    drag("drop", w.get(".routemap__canvas").element);
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(GPX));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("says on the map what became of it", async () => {
    Object.assign(state, { said: true, error: "Couldn’t read a route out of that file." });
    const w = await panel({ routeGeometry: encodePolyline(WALK), trailDistanceM: 1500 });
    await vi.waitFor(() => expect(w.find(".routemap__filenote").exists()).toBe(true));
    expect(w.get(".routemap [role=alert]").text()).toBe("Couldn’t read a route out of that file.");
    Object.assign(state, { said: false, error: "" });
  });

  it("asks before it takes a route's place, and leaves the route on a no", async () => {
    const w = await panel({ routeGeometry: encodePolyline(WALK), trailDistanceM: 1500 });
    confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    drag("drop", w.get(".routemap__canvas").element);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(open).not.toHaveBeenCalled();
    drag("drop", w.get(".routemap__canvas").element);
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(GPX));
  });

  it("can be picked in the edit's tools, which are left for it", async () => {
    const { wrapper, root } = await mountRouteMap({ file: { busy: false, snapping: false }, saveRoute: async () => {} });
    await wrapper.get('[aria-label="Edit the route"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[aria-label="Replace the route with a map file"]').exists()).toBe(true), { timeout: 2_000, interval: 10 });
    const input = wrapper.get<HTMLInputElement>("input[type=file]");
    Object.defineProperty(input.element, "files", { value: [GPX] });
    await input.trigger("change");
    expect(wrapper.emitted("file")).toEqual([[GPX]]);
    expect(await (wrapper.vm as unknown as { leave: () => Promise<boolean> }).leave()).toBe(true);
    await vi.waitFor(() => expect(root.classList.contains("is-editing")).toBe(false));
  });
});

// The waypoints placed on a route go with its line, so a file that replaces it asks first. In the
// header the dialog takes the focus, which closes the trail panel: it comes back, since it's
// where the file's notices are said.
describe("a file picked in the header's trail panel", () => {
  const route = { trailUrl: "https://example.com/kuju", routeGeometry: encodePolyline(WALK), trailProfile: "1,2,3", trailDistanceM: 1500 };
  const ends = [{ id: "wp-start", kind: "trailhead" as const, alongM: 0 }, { id: "wp-end", kind: "end" as const, alongM: 1500 }];
  const water = { id: "w", kind: "water" as const, alongM: 700 };
  async function pick(waypoints: ListSnapshot["waypoints"]) {
    const w = mount(ListHead, { props: { snapshot: blankList({ ...route, waypoints }) }, attachTo: document.body });
    await headIdle(w);
    await w.get(".linkcard").findAll("button").find((b) => b.text() === "Edit")!.trigger("click");
    await nextTick();
    const input = w.get<HTMLInputElement>(".linkpanel input[type=file]");
    Object.defineProperty(input.element, "files", { value: [GPX] });
    await input.trigger("change");
    return w;
  }

  it("goes straight in when only the route's own ends would go", async () => {
    await pick(ends);
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(GPX));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("says how many waypoints go, and leaves them on a no", async () => {
    let answer!: (yes: boolean) => void;
    confirm.mockReturnValue(new Promise<boolean>((r) => (answer = r)));
    const w = await pick([...ends, water]);
    expect(confirm.mock.calls[0]![0].message).toContain("1 waypoint on the old route is removed.");
    // the dialog takes the focus, and the panel closes
    w.get(".linkpanel").element.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    await nextTick();
    expect(w.find(".linkpanel").exists()).toBe(false);
    answer(false);
    await vi.waitFor(() => expect(w.find(".linkpanel").exists()).toBe(true));
    expect(open).not.toHaveBeenCalled();
  });

  it("takes the route's place on a yes", async () => {
    confirm.mockResolvedValue(true);
    await pick([...ends, water, { ...water, id: "w2", alongM: 900 }]);
    expect(confirm.mock.calls[0]![0].message).toContain("2 waypoints on the old route are removed.");
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(GPX));
  });
});

it("says what a file left one thing at a time, the route before its pins", async () => {
  const s = reactive({ error: "", snapped: { kind: "sparse" }, replaced: { wasM: 8000, nowM: 7500 }, pending: { pins: [1] }, confirmPins: vi.fn() });
  const w = mount(RouteFileField, { props: { state: s as unknown as RouteFileState, notices: true, card: true, hasRoute: false, unit: "km" } });
  const read = () => [w.get(".routefile__text").text(), ...w.findAll("button").map((b) => b.text())];
  expect(read()).toEqual(["Kept your file’s line. The map has few trails here.", "OK"]);
  await w.get("button").trigger("click");
  expect(read()).toEqual(["Distance changed from 8 km to the file’s 7.5 km.", "OK", "Keep 8 km"]);
  await w.get("button").trigger("click");
  expect(read()).toEqual(["Your file has 1 waypoint to add.", "No thanks", "Add"]);
  await w.findAll("button")[1]!.trigger("click");
  expect(s.confirmPins).toHaveBeenCalled();
});
