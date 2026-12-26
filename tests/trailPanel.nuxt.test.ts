// The panel a list's trail is set in: its link, its distance, and a press inside it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import ListHead from "~/components/ListHead.vue";
import { CLEARS_WITH_LINK } from "~~/shared/trailLink";
import type { ListSnapshot } from "~~/shared/types";
import { headIdle, headSnapshot } from "./helpers/listHead";

const setMeta = vi.fn();
mockNuxtImport("useGearList", () => () => ({ setMeta }));

let wrapper: VueWrapper;
beforeEach(() => setMeta.mockClear());
afterEach(() => {
  wrapper.unmount();
  document.body.innerHTML = "";
});

// The trail panel's Link field, and what it does with a value that isn't a link.
//
// It used to hand whatever was typed to the reducer, which stores only an http(s) URL
// and ignores the rest: the panel closed, the text went with it, and the row still said
// "Add a trail". A pasted "alltrails.com/trail/…" went the same way, for want of a
// scheme. Now a bare web address is committed as https, and anything that still isn't a
// link stays in the box with a line under it, through the gesture that committed it.
describe("the Link field", () => {
  const panel = () => wrapper.find(".linkpanel");
  const field = () => wrapper.get<HTMLInputElement>("input[type=url]");
  const line = () => wrapper.find(".linkpanel__note[role=alert]");

  async function open(over: Partial<ListSnapshot> = {}) {
    wrapper = mount(ListHead, { props: { snapshot: headSnapshot(over) }, attachTo: document.body });
    await headIdle(wrapper);
    if (over.trailUrl) {
      await wrapper.get("button.head__link").trigger("click");
      await wrapper.findAll(".linkcard button").find((b) => b.text() === "Edit")!.trigger("click");
    } else await wrapper.get("button.head__add").trigger("click");
    await nextTick();
    expect(panel().exists()).toBe(true);
  }

  /** Type into the Link field: the value, and the input event a keystroke fires. */
  async function type(value: string) {
    field().element.value = value;
    await field().trigger("input");
  }

  /** A typed edit commits on blur. No test DOM fires that change itself, so the blur does. */
  function commitOnBlur() {
    const el = field().element;
    el.addEventListener("blur", () => el.dispatchEvent(new Event("change", { bubbles: true })), { once: true });
  }

  /** A click on the page past the row, with the press that blurs the field first. */
  async function clickAway() {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    field().element.blur();
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await nextTick();
  }

  it("commits a bare web address as https", async () => {
    await open();
    await type("alltrails.com/trail/us/california/rae-lakes-loop");
    await field().trigger("change");
    expect(setMeta).toHaveBeenCalledWith({ trailUrl: "https://alltrails.com/trail/us/california/rae-lakes-loop" });
    expect(line().exists()).toBe(false);
  });

  it("keeps a value that isn't a link, says so, and sends nothing", async () => {
    await open();
    await type("rae lakes loop");
    await field().trigger("change");
    expect(setMeta).not.toHaveBeenCalled();
    expect(line().text()).toBe("That isn’t a link.");
    // the line's arrival re-renders the panel, which is what used to empty the box
    expect(field().element.value).toBe("rae lakes loop");
    expect(field().attributes("aria-invalid")).toBe("true");
    expect(field().attributes("aria-describedby")).toBe(line().attributes("id"));
  });

  it("drops the line as soon as the field is edited", async () => {
    await open();
    await type("rae lakes loop");
    await field().trigger("change");
    await type("rae lakes loo");
    expect(line().exists()).toBe(false);
    expect(field().element.value).toBe("rae lakes loo");
    expect(field().attributes("aria-invalid")).toBeUndefined();
  });

  it("stays open on the Enter that committed a refused link, with the caret back in the field", async () => {
    await open();
    await type("rae lakes loop");
    commitOnBlur();
    await field().trigger("keydown", { key: "Enter" });
    expect(panel().exists()).toBe(true);
    expect(line().exists()).toBe(true);
    expect(document.activeElement).toBe(field().element);
    // and is not a trap: Escape closes it, and the refused text does not come back
    await field().trigger("keydown", { key: "Escape" });
    expect(panel().exists()).toBe(false);
    await wrapper.get("button.head__add").trigger("click");
    await nextTick();
    expect(field().element.value).toBe("");
    expect(line().exists()).toBe(false);
  });

  it("stays open through the click away that committed a refused link, and closes on the next", async () => {
    await open();
    await type("rae lakes loop");
    commitOnBlur();
    await clickAway();
    expect(panel().exists()).toBe(true);
    expect(line().exists()).toBe(true);
    await clickAway();
    expect(panel().exists()).toBe(false);
  });

  it("still closes on Enter when the link is good", async () => {
    await open();
    await type("https://example.com/timberline");
    commitOnBlur();
    await field().trigger("keydown", { key: "Enter" });
    expect(setMeta).toHaveBeenCalledWith({ trailUrl: "https://example.com/timberline" });
    expect(panel().exists()).toBe(false);
  });

  it("still removes the trail when the field is emptied", async () => {
    await open({ trailUrl: "https://example.com/timberline" });
    await type("");
    await field().trigger("change");
    // one write, the same one Remove link makes
    expect(setMeta.mock.calls).toEqual([[{ trailUrl: "", ...CLEARS_WITH_LINK }]]);
    expect(line().exists()).toBe(false);
  });

  it("leaves the stored link alone when its replacement is refused", async () => {
    await open({ trailUrl: "https://example.com/timberline" });
    await type("javascript:alert(1)");
    await field().trigger("change");
    expect(setMeta).not.toHaveBeenCalled();
    expect(line().exists()).toBe(true);
  });
});

// A trip's distance is typed whether or not the list has a trail link.
//
// It used to live only in the panel that edits a link, and it was cleared with the link,
// so a list with no route page to point at had no way to say how far the trip went.
// Now the Add a trail panel takes it too, and removing a link leaves it. The row itself
// doesn't say it: that's the Trip tab's big number.
describe("a trip distance without a trail link", () => {
  it("can be typed in the Add a trail panel", async () => {
    wrapper = mount(ListHead, { props: { snapshot: headSnapshot() }, attachTo: document.body });
    await headIdle(wrapper);
    await wrapper.find("button.head__add").trigger("click");
    await nextTick();
    const field = wrapper.find<HTMLInputElement>("input.head__distinput");
    expect(field.exists()).toBe(true);
    field.element.value = "12 km";
    await field.trigger("change");
    expect(setMeta).toHaveBeenCalledWith({ trailDistanceM: 12_000 });
  });

  it("is in the panel to change, and left to the Trip tab's big number to say", async () => {
    wrapper = mount(ListHead, { props: { snapshot: headSnapshot({ trailDistanceM: 12_000, trailDistanceUnit: "km" }) } });
    await headIdle(wrapper);
    const row = wrapper.find("button.head__add");
    expect(row.text()).toBe("Add a trail");
    await row.trigger("click");
    await nextTick();
    expect(wrapper.find<HTMLInputElement>("input.head__distinput").element.value).toBe("12");
  });

  it("is kept when the link is removed", async () => {
    wrapper = mount(ListHead, {
      props: { snapshot: headSnapshot({ trailUrl: "https://example.com/trail/rae-lakes", trailDistanceM: 66_000 }) },
    });
    await headIdle(wrapper);
    await wrapper.find("button.linkcard__edit").trigger("click");
    await nextTick();
    await wrapper.find("button.linkpanel__remove").trigger("click");
    const patch = setMeta.mock.calls.at(-1)![0] as Record<string, unknown>;
    expect(patch.trailUrl).toBe("");
    expect(patch).not.toHaveProperty("trailDistanceM");
    expect(CLEARS_WITH_LINK).not.toHaveProperty("trailDistanceM");
  });
});

// A press inside the trail panel must not close the trail panel.
//
// The panel closes when focus leaves it — that is how tabbing past its last control
// puts the row back to rest. But a mouse press moves focus too, and on a node that
// can't take focus itself (the "Import map file" label, a field's label, a strip of padding)
// every engine hands it to the nearest ancestor that CAN. In the editor that ancestor
// was <main tabindex="-1">, the skip link's target, which is outside the panel: the
// panel read the press as a departure and closed on the mousedown, so the mouseup
// landed on the page underneath and the click never reached the label. The file
// picker never opened, and nothing on screen said why.
//
// The fix makes the panel itself focusable, so the press stops there. These cases
// drive the press the way the browser does — the walk up to the first focusable
// ancestor, then focus() — rather than dispatching a focusout with a hand-picked
// relatedTarget, because the walk is the whole bug: a hand-picked target would pass
// against the broken panel too.
describe("the trail panel under a mouse press", () => {
  /**
   * What a mouse press does to focus, in every engine: the pressed node takes it if it
   * can, else the nearest ancestor that can, else whatever had it lets go. The selector
   * is the click-focusable set — form controls, links, anything with a tabindex, which
   * includes tabindex="-1" (mouse-focusable, just not in the Tab order).
   */
  function press(node: Element) {
    const target = node.closest<HTMLElement>("input, textarea, select, button, a[href], [tabindex]");
    if (target) target.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  // The editor's shell around the component: <main id="main-content" tabindex="-1"> is
  // what GearEditor renders, and the button after it is the next Tab stop out of the
  // panel — the thing a keyboard departure lands on.
  let main: HTMLElement;
  let after: HTMLButtonElement;

  beforeEach(async () => {
    main = document.createElement("main");
    main.id = "main-content";
    main.tabIndex = -1;
    document.body.appendChild(main);
    const mountPoint = document.createElement("div");
    main.appendChild(mountPoint);
    after = document.createElement("button");
    after.textContent = "next stop";
    main.appendChild(after);
    wrapper = mount(ListHead, { props: { snapshot: headSnapshot() }, attachTo: mountPoint });
    await headIdle(wrapper);
    // "Add a trail" opens the panel and puts the caret in the Link field — the state
    // every press in these cases starts from
    await wrapper.find("button.head__add").trigger("click");
    await nextTick();
    expect(wrapper.find(".linkpanel").exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper.find("input[type=url]").element);
  });

  // The report: "Import map file" did nothing. The press closed the panel before the
  // click could open the picker.
  it("stays open when the map-file label is pressed, and the click reaches the file input", async () => {
    const label = wrapper.find("label.routefile__btn");
    const picker = vi.fn();
    label.find("input[type=file]").element.addEventListener("click", (e) => {
      picker();
      e.preventDefault(); // the chooser itself is the browser's; only the activation is ours
    });

    press(label.element);
    await nextTick();
    expect(wrapper.find(".linkpanel").exists()).toBe(true);

    // the mouseup that follows lands on the same label, so the click fires — and the
    // label hands it to its input, which is what opens the chooser
    await label.trigger("click");
    expect(picker).toHaveBeenCalledTimes(1);
  });

  // The same walk from anything else in the panel that isn't a control: the field's
  // label, now that the panel has no lede, is the text a stray press lands on.
  it("stays open when its own text is pressed", async () => {
    press(wrapper.find(".linkpanel__label").element);
    await nextTick();
    expect(wrapper.find(".linkpanel").exists()).toBe(true);
    // focus went to the panel, not past it to the editor's <main>
    expect(wrapper.find(".linkpanel").element.contains(document.activeElement)).toBe(true);
  });

  // Held: the keyboard path is what the focusout closer exists for. Focus actually
  // leaving — for a control beyond the panel — still puts the row to rest.
  it("still closes when focus moves to a control outside it", async () => {
    after.focus();
    await nextTick();
    expect(wrapper.find(".linkpanel").exists()).toBe(false);
  });
});
