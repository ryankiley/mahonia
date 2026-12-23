// The surfaces that hang off the list's meta row: the trail panel, the link card and the
// dates picker. They overlap in the same space, so at most one may be up, and each way of
// closing one must leave the others alone. Driven through the page's own controls: the
// row holds which surface is up as one value, and these are the paths into and out of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { effectScope, nextTick } from "vue";
import DateRangePicker from "~/components/DateRangePicker.vue";
import ListHead from "~/components/ListHead.vue";
import { headIdle } from "./helpers/listHead";
import { useDialogs } from "~/composables/useDialogs";
import { onKeyStroke } from "~/composables/dom";
import { snapshotFor } from "./helpers/list";

const setMeta = vi.fn();
const changeDates = vi.fn();
mockNuxtImport("useGearList", () => () => ({ setMeta, changeDates, epochRef: { value: 1 } }));

let wrapper: VueWrapper;

const name = () => wrapper.get("button.head__link");
const datesButton = () => wrapper.get("button.head__datesbtn");
const panel = () => wrapper.find(".linkpanel");
const card = () => wrapper.find(".linkcard");
const dates = () => wrapper.find(".head__datespanel");
const pinned = () => card().exists() && card().classes("is-pinned");

/** A click somewhere, with the pointerdown onClickOutside reads its start from. */
async function clickOn(el: Element) {
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  await nextTick();
}

/** A key as a person presses it: down, then up, on whatever holds focus by then. */
async function press(key: string) {
  const held = () => document.activeElement ?? document.body;
  held().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  await nextTick();
  held().dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  await nextTick();
}

beforeEach(async () => {
  setMeta.mockClear();
  changeDates.mockClear();
  wrapper = mount(ListHead, {
    props: {
      snapshot: {
        ...snapshotFor({ shareCode: "SNAPCODE0001", slug: "test-list-aaa111", title: "Timberline" }),
        trailUrl: "https://example.com/timberline",
      },
    },
    attachTo: document.body,
  });
  await headIdle(wrapper);
});

afterEach(() => {
  wrapper.unmount();
  document.body.innerHTML = "";
});

describe("one surface at a time", () => {
  it("pins the card on a press of the name, and unpins it on the next", async () => {
    await name().trigger("click");
    expect(pinned()).toBe(true);
    expect(name().attributes("aria-expanded")).toBe("true");
    await name().trigger("click");
    expect(pinned()).toBe(false);
    expect(name().attributes("aria-expanded")).toBe("false");
  });

  it("replaces a pinned card with the calendar, and the calendar with the card", async () => {
    await name().trigger("click");
    await datesButton().trigger("click");
    expect(pinned()).toBe(false);
    expect(dates().exists()).toBe(true);

    await name().trigger("click");
    expect(pinned()).toBe(true);
    expect(dates().exists()).toBe(false);
  });

  it("replaces the calendar with the trail panel, and the panel with the calendar", async () => {
    await datesButton().trigger("click");
    await card().findAll("button").find((b) => b.text() === "Edit")!.trigger("click");
    await nextTick();
    expect(panel().exists()).toBe(true);
    expect(dates().exists()).toBe(false);

    await datesButton().trigger("click");
    expect(panel().exists()).toBe(false);
    expect(dates().exists()).toBe(true);
  });

  it("toggles the calendar from its own button", async () => {
    await datesButton().trigger("click");
    expect(dates().exists()).toBe(true);
    await datesButton().trigger("click");
    expect(dates().exists()).toBe(false);
  });
});

describe("closing one surface", () => {
  const openPanel = async () => {
    await card().findAll("button").find((b) => b.text() === "Edit")!.trigger("click");
    await nextTick();
    expect(panel().exists()).toBe(true);
  };

  // My Gear closes on Escape from a listener on the window. The panel used to close on
  // the key's release and leave the press unhandled, so the pane beside it went too.
  it("closes the trail panel on Escape, and nothing around it", async () => {
    const closePane = vi.fn();
    const around = effectScope();
    around.run(() => onKeyStroke("Escape", closePane));
    await openPanel();
    await press("Escape");
    expect(panel().exists()).toBe(false);
    expect(closePane).not.toHaveBeenCalled();
    around.stop();
  });

  it("closes only the unit menu on Escape in it, and the panel on the next", async () => {
    await openPanel();
    const unit = () => panel().find(".optmenu__btn");
    await unit().trigger("click");
    expect(unit().attributes("aria-expanded")).toBe("true");

    await press("Escape");
    expect(unit().attributes("aria-expanded")).toBe("false");
    expect(panel().exists()).toBe(true);

    await press("Escape");
    expect(panel().exists()).toBe(false);
  });

  // Escape is "never mind", as it is in a row's name. A browser fires a field's change
  // as focus leaves it, and Escape sends focus back to the row, so the blur here does
  // what no test DOM does by itself.
  it("puts the panel away on Escape without saving what was typed", async () => {
    await openPanel();
    const title = wrapper.get<HTMLInputElement>('input[id$="-title"]').element;
    title.focus();
    title.value = "Timberline Tr";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    title.addEventListener("blur", () => title.dispatchEvent(new Event("change", { bubbles: true })), { once: true });

    await press("Escape");
    expect(panel().exists()).toBe(false);
    expect(setMeta).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(name().element);
  });

  it("closes the calendar on Escape", async () => {
    await datesButton().trigger("click");
    expect(dates().exists()).toBe(true);
    await press("Escape");
    expect(dates().exists()).toBe(false);
  });

  it("closes a pinned card on Escape", async () => {
    await name().trigger("click");
    await press("Escape");
    expect(pinned()).toBe(false);
  });

  // the commit itself is the field's change, which fires on the blur only for an edit a
  // person typed; that half is checked in a real browser, not here
  it("closes the trail panel on Enter in a field", async () => {
    await openPanel();
    await wrapper.get("input[type=url]").trigger("keydown", { key: "Enter" });
    expect(panel().exists()).toBe(false);
  });

  // a keyboard opens the panel on Enter's keydown, and the same key's keyup then lands
  // in the field the panel focused: that keyup is not a request to close it again
  it("stays open when the Enter that opened it is released in its field", async () => {
    await openPanel();
    await wrapper.get("input[type=url]").trigger("keyup", { key: "Enter" });
    expect(panel().exists()).toBe(true);
  });

  it("leaves the calendar up on a click inside it, and closes it on one past the row", async () => {
    await datesButton().trigger("click");
    await clickOn(dates().element);
    expect(dates().exists()).toBe(true);
    await clickOn(document.body);
    expect(dates().exists()).toBe(false);
  });

  it("closes a pinned card on a click past the row, and leaves it up on one inside", async () => {
    await name().trigger("click");
    await clickOn(card().element);
    expect(pinned()).toBe(true);
    await clickOn(document.body);
    expect(pinned()).toBe(false);
  });
});

// The calendar's "Clear" row is there only when there is something to clear, and it
// unfolds: mounted bare on the first pick it made the panel jump 40px under the pointer,
// and laid out but hidden it left an empty band under the grid before any date was picked.
describe("the calendar's Clear row", () => {
  const clear = () => wrapper.find<HTMLButtonElement>("button.head__dateclear");

  it("takes no room while there is nothing to clear", async () => {
    await datesButton().trigger("click");
    expect(clear().exists()).toBe(false);
    expect(wrapper.find(".head__clearrow").exists()).toBe(false);
  });

  it("arrives in the row that unfolds, once there is a date", async () => {
    await datesButton().trigger("click");
    await wrapper.setProps({ snapshot: { ...(wrapper.props() as { snapshot: object }).snapshot, startDate: "2026-08-04" } });
    expect(clear().exists()).toBe(true);
    // the app's reveal: a grid row that opens, with the gap above it folding too
    expect(clear().element.parentElement?.className).toBe("reveal head__clearrow");
  });
});

// The calendar puts itself away once the range is whole, a beat after the second date
// so the range is seen to land. One date is half a job and it stays for the other.
describe("the calendar once a range is picked", () => {
  async function openPicker() {
    await datesButton().trigger("click");
    await flushPromises(); // the Lazy chunk
    await nextTick();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    return wrapper.findComponent(DateRangePicker);
  }
  afterEach(() => vi.useRealTimers());

  it("stays up on a start alone", async () => {
    const picker = await openPicker();
    picker.vm.$emit("update", { start: "2026-08-04" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(dates().exists()).toBe(true);
    expect(setMeta).toHaveBeenLastCalledWith({ startDate: "2026-08-04", endDate: "" });
  });

  it("closes a beat after the end, not on the press", async () => {
    const picker = await openPicker();
    picker.vm.$emit("update", { start: "2026-08-04", end: "2026-08-06" });
    await nextTick();
    expect(dates().exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(349);
    expect(dates().exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(dates().exists()).toBe(false);
  });

  it("stays for the new end when a fresh start is picked inside the beat", async () => {
    const picker = await openPicker();
    picker.vm.$emit("update", { start: "2026-08-04", end: "2026-08-06" });
    await vi.advanceTimersByTimeAsync(200);
    picker.vm.$emit("update", { start: "2026-08-10" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(dates().exists()).toBe(true);
  });

  it("hands focus back to the dates button when it was in the grid", async () => {
    const picker = await openPicker();
    const cell = (picker.element as HTMLElement).querySelector<HTMLElement>("[data-iso]")!;
    cell.focus();
    picker.vm.$emit("update", { start: "2026-08-04", end: "2026-08-06" });
    await vi.advanceTimersByTimeAsync(350);
    expect(document.activeElement).toBe(datesButton().element);
  });
});

describe("a trip whose hikes link to several trails", () => {
  it("says how many as a plain fact, with nothing here to open", async () => {
    await wrapper.setProps({
      snapshot: {
        ...snapshotFor({ shareCode: "SNAPCODE0001", slug: "test-list-aaa111", title: "Timberline" }),
        trailUrl: "https://example.com/timberline",
        days: ["taisen", "takadake"].map((t, i) => ({
          id: t,
          sortOrder: i,
          entries: [{ id: `${t}-hike`, label: "Hike", kind: "walk" as const, trailUrl: `https://www.alltrails.com/trail/japan/${t}` }],
        })),
      },
    });
    await vi.waitFor(() => expect(wrapper.find(".head__count").exists()).toBe(true));
    expect(wrapper.get(".head__count").text()).toBe("2 trails");
    expect(wrapper.get(".head__count").element.closest("button")).toBeNull();
    expect(wrapper.get(".head__trail").findAll("button")).toHaveLength(1); // the dates
    expect(card().exists()).toBe(false);
    expect(panel().exists()).toBe(false);
  });

  it("takes an open panel away for good when a second trail is linked", async () => {
    const list = (n: number) => ({
      ...snapshotFor({ shareCode: "SNAPCODE0001", slug: "test-list-aaa111", title: "Timberline" }),
      days: ["taisen", "takadake"].slice(0, n).map((t, i) => ({
        id: t,
        sortOrder: i,
        entries: [{ id: `${t}-hike`, label: "Hike", kind: "walk" as const, trailUrl: `https://www.alltrails.com/trail/japan/${t}` }],
      })),
    });
    await wrapper.setProps({ snapshot: list(1) });
    await wrapper.get("button.head__add").trigger("click");
    expect(panel().exists()).toBe(true);
    await wrapper.setProps({ snapshot: list(2) });
    await wrapper.setProps({ snapshot: list(1) });
    await flushPromises();
    expect(panel().exists()).toBe(false);
  });
});

// The first press on a whole range clears its end, so what the trip's dates were is kept until
// the second, for the days to be carried by (shared/tripDates).
describe("new dates over a trip with days", () => {
  const WAS = { startDate: "2026-08-04", endDate: "2026-08-06" };
  async function pickOver(start: string, end: string) {
    const snapshot = () => (wrapper.props() as { snapshot: object }).snapshot;
    await wrapper.setProps({ snapshot: { ...snapshot(), ...WAS, days: [{ id: "a", sortOrder: 0, title: "Up" }] } });
    await datesButton().trigger("click");
    await flushPromises();
    const picker = wrapper.findComponent(DateRangePicker);
    picker.vm.$emit("update", { start });
    await wrapper.setProps({ snapshot: { ...snapshot(), startDate: start, endDate: undefined } });
    setMeta.mockClear();
    picker.vm.$emit("update", { start, end });
  }
  const { confirmState, settleConfirm } = useDialogs();

  it("adds a day at the front for an earlier start", async () => {
    await pickOver("2026-08-03", WAS.endDate);
    await vi.waitFor(() => expect(changeDates).toHaveBeenCalledOnce());
    expect(changeDates.mock.calls[0]![0].said).toMatchObject({ verb: "Added", label: "a day" });
    expect(confirmState.open).toBe(false);
  });

  it("asks before a day with plans goes, and puts the dates back on a no", async () => {
    await pickOver("2026-08-05", WAS.endDate);
    await vi.waitFor(() => expect(confirmState.open).toBe(true));
    expect(confirmState.message).toBe("Day 1 has plans, and the trip would start after it.");
    expect(changeDates).not.toHaveBeenCalled();
    settleConfirm(false);
    await flushPromises();
    expect(changeDates).not.toHaveBeenCalled();
    expect(setMeta).toHaveBeenLastCalledWith(WAS);
  });

  it("takes it off on a yes", async () => {
    await pickOver("2026-08-05", WAS.endDate);
    await vi.waitFor(() => expect(confirmState.open).toBe(true));
    settleConfirm(true);
    await vi.waitFor(() => expect(changeDates).toHaveBeenCalledOnce());
    expect(changeDates.mock.calls[0]![0].removed).toBe(1);
  });
});
