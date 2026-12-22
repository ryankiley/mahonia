// The tooltip's POSITIONING logic — the only part of <Tooltip> that makes decisions.
// Needs the Nuxt environment for the same reason gearList.nuxt.test.ts does: the
// component leans on auto-imports (useTemplateRef, useId) and on a real DOM for the
// Teleport, and what's under test is geometry read off live rects, not a pure
// function that could be lifted out and checked as plain TS.
//
// happy-dom lays nothing out, so every rect is 0×0 unless told otherwise. The suite
// therefore drives layout from `geom` below — where the trigger sits, how big the
// popup measures, how wide the page column is — via one prototype stub that answers
// by class name. Each case sets its own geometry and asserts the placement +
// left/top the component computes from it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import Tooltip from "~/components/Tooltip.vue";

enableAutoUnmount(afterEach);

// What the device reports for `(hover: none)`. Stubbed once for the file: the component
// asks matchMedia once per page and keeps the handle, so a case that wants a touch-only
// device flips `matches` on the one answer rather than swapping the function.
const hoverNone = { matches: false, media: "(hover: none)" };
vi.stubGlobal("matchMedia", () => hoverNone as MediaQueryList);

type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };
const rect = (r: Partial<Rect>): DOMRect =>
  ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...r }) as DOMRect;

// The three boxes the component measures. `wrap` is the page column it clamps to —
// the real `.wrap` (main.scss) is a centred max-width block with a --space-4 gutter,
// so the host below carries a matching 16px padding-inline for getComputedStyle.
const geom = {
  trigger: {} as Partial<Rect>,
  tooltip: {} as Partial<Rect>,
  wrap: {} as Partial<Rect>,
};

let wrapper: ReturnType<typeof mount> | undefined;

// Mount inside a page column (or, with `inWrap: false`, floating outside any).
function mountTooltip(
  props: InstanceType<typeof Tooltip>["$props"],
  inWrap = true,
) {
  const host = document.createElement("div");
  if (inWrap) {
    host.className = "wrap";
    // longhands, not the `padding-inline` shorthand the real .wrap uses: happy-dom's
    // getComputedStyle doesn't expand logical shorthands (a browser does), and the
    // component reads paddingInlineStart/End off the computed style
    host.style.paddingInlineStart = "16px";
    host.style.paddingInlineEnd = "16px";
  }
  document.body.appendChild(host);
  wrapper = mount(Tooltip, { props, slots: { default: "<button>hover me</button>" }, attachTo: host });
  return wrapper;
}

const popup = () => document.body.querySelector<HTMLElement>(".tooltip");

/** Let this much time pass: the hover's wait runs on fake timers, performance.now included. */
async function pass(ms: number) {
  vi.advanceTimersByTime(ms);
  await flushPromises();
}

// Rest the pointer on it and hand back the positioned popup (null if none was shown).
async function hover() {
  await wrapper!.trigger("mouseenter");
  await pass(500);
  return popup();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.advanceTimersByTime(10_000); // the last name down is long gone by the next case
  vi.useRealTimers();
});

describe("Tooltip positioning", () => {
  beforeEach(() => {
    // a 1200×800 viewport, and a pointer that can actually hover
    Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
    // the horizontal clamp reads the LAYOUT viewport (no scrollbar column), not innerWidth
    Object.defineProperty(document.documentElement, "clientWidth", { value: 1200, configurable: true });
    hoverNone.matches = false;

    geom.trigger = { top: 400, bottom: 424, left: 500, width: 32, height: 24 };
    geom.tooltip = { width: 100, height: 24 };
    geom.wrap = { left: 100, right: 1100 };

    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.classList.contains("tooltip-trigger")) return rect(geom.trigger);
      if (this.classList.contains("wrap")) return rect(geom.wrap);
      return rect({});
    });
    // The popup is sized off offsetWidth/Height, not a client rect — see the comment
    // in positionTooltip(): it's measured while the enter transform is still applied,
    // so only the untransformed layout box gives the true size.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tooltip") ? (geom.tooltip.width ?? 0) : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tooltip") ? (geom.tooltip.height ?? 0) : 0;
    });
  });

  afterEach(() => {
    document.body.innerHTML = ""; // the cases append raw nodes beside the mount
    vi.restoreAllMocks();
  });

  it("prefers top, and centres the popup on the trigger", async () => {
    mountTooltip({ text: "Remove item" });
    const tip = (await hover())!;

    expect(tip.dataset.placement).toBe("top");
    // trigger centre 516 − half the 100px popup = 466. No --tip-shift here, as on most
    // triggers: an absent custom property reads back as "", which must mean 0, not NaN.
    expect(tip.style.left).toBe("466px");
    // 400 (trigger top) − 24 (popup height) − 8 (default offset)
    expect(tip.style.top).toBe("368px");
  });

  // A control may put its glyph to one side of its tap target rather than in the
  // middle — the editor's row actions right-align every glyph so the drag grip sits
  // flush at the row's edge. Centred on the BOX, the popup then points at the padding
  // beside the picture it names; measured on a real row, 8px left of a 16px glyph in a
  // 32px button, which reads as a broken tooltip rather than a deliberate one.
  it("centres on the trigger's ink when --tip-shift moves it off the box centre", async () => {
    const w = mountTooltip({ text: "Remove" });
    // the glyph sits 8px right of the button's centre
    w.element.style.setProperty("--tip-shift", "8px");
    const tip = (await hover())!;

    // trigger centre 516, ink centre 524, − half the 100px popup = 474
    expect(tip.style.left).toBe("474px");
  });

  it("flips to bottom when the space above can't hold it", async () => {
    // 20px from the top: 24 (popup) + 8 (offset) + 12 (edge padding) doesn't fit
    geom.trigger = { top: 20, bottom: 44, left: 500, width: 32, height: 24 };
    mountTooltip({ text: "Collapse folder" });
    const tip = (await hover())!;

    expect(tip.dataset.placement).toBe("bottom");
    expect(tip.style.top).toBe("52px"); // trigger bottom 44 + 8
  });

  it("flips a bottom-preferred tooltip back to top near the viewport floor", async () => {
    geom.trigger = { top: 760, bottom: 784, left: 500, width: 32, height: 24 };
    mountTooltip({ text: "Drag to reorder", preferredPlacement: "bottom" });
    const tip = (await hover())!;

    expect(tip.dataset.placement).toBe("top");
    expect(tip.style.top).toBe("728px"); // 760 − 24 − 8
  });

  it("clamps to the page column's content edges, not the viewport", async () => {
    // column runs 100…1100 with a 16px gutter → content edges 116 and 1084. The
    // trigger is an action icon hard against the column's right edge.
    geom.trigger = { top: 400, bottom: 424, left: 1052, width: 32, height: 24 };
    geom.tooltip = { width: 160, height: 24 };
    mountTooltip({ text: "Un-nest (move out)" });
    const tip = (await hover())!;

    // centred would be 988; clamped to 1084 − 160 = 924, still well inside the
    // viewport — which is the point of clamping to the column rather than the window
    expect(tip.style.left).toBe("924px");
  });

  it("falls back to a viewport clamp outside any page column", async () => {
    geom.trigger = { top: 400, bottom: 424, left: 0, width: 32, height: 24 };
    geom.tooltip = { width: 160, height: 24 };
    mountTooltip({ text: "Copy read-only link" }, false);
    const tip = (await hover())!;

    // centred would be −64; clamped to the 12px viewport buffer
    expect(tip.style.left).toBe("12px");
  });

  it("shows nothing on a touch-only device", async () => {
    hoverNone.matches = true;
    mountTooltip({ text: "Remove item" });

    expect(await hover()).toBeNull();
  });

  // The three ways a finger reaches a trigger, all of which used to raise one: the
  // emulated mouseenter a tap fires, the tap itself (which used to TOGGLE the popup),
  // and the focus a tap lands on the button underneath. Every tooltip in the app wraps
  // a control that already acts when pressed, so on a phone all three were describing
  // something the same tap had just done.
  it("raises nothing a touch can reach", async () => {
    hoverNone.matches = true;
    mountTooltip({ text: "Remove item" });

    for (const ev of ["mouseenter", "click", "focusin"]) {
      await wrapper!.trigger(ev);
      await pass(500);
      expect(document.body.querySelector(".tooltip"), `${ev} raised one`).toBeNull();
    }
  });

  // The reason focus reaches past hover at all: the planning view's (?) buttons explain
  // where an estimate came from, and a keyboard is exactly how someone who can't hover
  // gets to them. Whether a focus was a keyboard's is :focus-visible, the browser's own
  // answer, so the button is told which it was.
  it("opens at once on a keyboard's focus, and not on a press's", async () => {
    mountTooltip({ text: "Remove item" });
    const button = wrapper!.get("button");
    const visible = vi.spyOn(button.element, "matches").mockReturnValue(false);
    await button.trigger("focusin");
    await pass(500);
    expect(popup()).toBeNull();

    visible.mockReturnValue(true);
    await button.trigger("focusin");
    await flushPromises();
    expect(popup()).not.toBeNull();
  });

  it("waits for the pointer to rest, and says nothing to one passing over", async () => {
    mountTooltip({ text: "Remove item" });
    await wrapper!.trigger("mouseenter");
    await pass(499);
    expect(popup()).toBeNull();
    await wrapper!.trigger("mouseleave");
    await pass(1000);
    expect(popup()).toBeNull();
  });

  it("says the next control's name at once while one has just gone, then waits again", async () => {
    mountTooltip({ text: "Food" });
    const first = wrapper!;
    expect(await hover()).not.toBeNull();
    const second = mountTooltip({ text: "Shop" });

    await first.trigger("mouseleave");
    await second.trigger("mouseenter");
    await flushPromises();
    expect(popup()!.textContent).toBe("Shop");

    await second.trigger("mouseleave");
    await pass(300);
    await first.trigger("mouseenter");
    await flushPromises();
    expect(popup()).toBeNull();
  });

  it("is called off by a press or a scroll before it comes up", async () => {
    mountTooltip({ text: "Remove item" });
    for (const callOff of [() => wrapper!.trigger("pointerdown"), async () => window.dispatchEvent(new Event("scroll"))]) {
      await wrapper!.trigger("mouseenter");
      await callOff();
      await pass(1000);
      expect(popup()).toBeNull();
      await wrapper!.trigger("mouseleave");
    }
  });

  it("dismisses on scroll — a fixed popup would otherwise detach from its anchor", async () => {
    mountTooltip({ text: "Remove item" });
    expect(await hover()).not.toBeNull();

    window.dispatchEvent(new Event("scroll"));
    await flushPromises();
    expect(document.body.querySelector(".tooltip")).toBeNull();
  });

  it("describes the trigger only while the tooltip is up", async () => {
    mountTooltip({ text: "Remove item" });
    const trigger = wrapper!.element as HTMLElement;
    expect(trigger.getAttribute("aria-describedby")).toBeNull();

    const tip = (await hover())!;
    expect(trigger.getAttribute("aria-describedby")).toBe(tip.id);

    await wrapper!.trigger("mouseleave");
    await flushPromises();
    expect(trigger.getAttribute("aria-describedby")).toBeNull();
  });

  // The Teleport, and the Transition in it, mount on the first show with the popup
  // already inside — an initial render, which a Transition only animates with `appear`.
  // Without it each tooltip's first reveal snapped in and only the later ones rose.
  it("plays its enter on the very first show, not only on a return", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    // the real Transition: test-utils stubs it by default, and the stub adds no classes
    wrapper = mount(Tooltip, {
      props: { text: "Remove item" },
      slots: { default: "<button>hover me</button>" },
      attachTo: host,
      global: { stubs: { transition: false } },
    });

    // read on the tick it mounts, before a frame can move it on to enter-to
    await wrapper.trigger("mouseenter");
    vi.advanceTimersByTime(500);
    await nextTick();
    const tip = document.body.querySelector<HTMLElement>(".tooltip")!;
    expect(tip.classList.contains("tooltip-enter-from")).toBe(true);
    expect(tip.classList.contains("tooltip-enter-active")).toBe(true);
  });
});
