// The menus' shared behaviour: how one opens, and what closes it. Where one opens is in
// menuPlacement.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { defineComponent, effectScope, h, ref } from "vue";
import KebabMenu from "~/components/KebabMenu.vue";
import ItemRowMenu from "~/components/ItemRowMenu.vue";
import OptionMenu from "~/components/OptionMenu.vue";
import { useItemMenu } from "~/composables/useItemMenu";
import { onKeyStroke, useMenuDismiss } from "~/composables/dom";

enableAutoUnmount(afterEach);

let wrapper: VueWrapper;
type MountOptions = { global?: { stubs: Record<string, boolean> } };

/** the smallest real menu: a trigger, a popover and nothing else */
function mountMenu(options: MountOptions = {}) {
  wrapper = mount(OptionMenu, {
    props: {
      options: [
        { key: "a", label: "Shelter" },
        { key: "b", label: "Kitchen" },
      ],
      current: "a",
      label: "Folder to add into",
    },
    slots: { trigger: "<span>Shelter</span>" },
    attachTo: document.body,
    ...options,
  });
  return wrapper;
}
/** a gear row's menu shell */
function mountRowMenu(options: MountOptions = {}) {
  wrapper = mount(ItemRowMenu, {
    props: { rowId: "row-1", kind: "menu", label: "More actions" },
    slots: { default: '<li><button type="button" role="menuitem" class="menu__item">Duplicate</button></li>' },
    attachTo: document.body,
    ...options,
  });
  return wrapper;
}
const isOpen = () => wrapper.find(".menu__list").exists();

// The ⋯ shell's `open` event, under a parent that BINDS the model. With the model
// bound, defineModel's getter returns the prop, which has not re-rendered by the line
// after the write, so a toggle that read open.value back announced the menu on close.
describe("KebabMenu", () => {
  it("announces the opening, once, and never the closing, when a parent holds its state", async () => {
    const onOpen = vi.fn();
    const Parent = defineComponent(() => {
      const open = ref(false);
      return () => h(KebabMenu, { open: open.value, "onUpdate:open": (v: boolean) => (open.value = v), onOpen });
    });
    const w = mount(Parent, { attachTo: document.body });
    const trigger = w.get('[aria-label="More actions"]');

    await trigger.trigger("click");
    expect(trigger.attributes("aria-expanded")).toBe("true");
    expect(onOpen).toHaveBeenCalledTimes(1);

    await trigger.trigger("click");
    expect(trigger.attributes("aria-expanded")).toBe("false");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

// A menu's first open plays the same entrance as every open after it.
//
// A row carries several closed menus, a list a few hundred rows, and each menu's
// <Transition> used to be built with the row whether or not the menu was ever opened:
// 837 of the 2,097 transitions a 220-row list mounted. So a menu's Transition now
// comes into being the first time it opens (useFirstOpen, useItemMenu.ts), and that
// first open has to animate in exactly as it did when the Transition was already there:
// the list arrives carrying the enter classes, not simply appearing. A menu that is
// already open when it mounts (its row rebuilt while it stood open) appears without one,
// as it always has. Driven through OptionMenu and ItemRowMenu with the real <Transition>
// (test-utils stubs it by default, which would show every open as instant).
describe("a menu's first open", () => {
  const realTransitions = { global: { stubs: { transition: false } } };

  /** The list's classes in the tick it opened, before a frame has passed. */
  const listClasses = (w: VueWrapper) => w.find(".menu__list").classes();

  /** Let the enter run out: Vue ends it a frame or two on, with no CSS durations here. */
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await flushPromises();
    }
  };

  afterEach(() => useItemMenu().close());

  it("enters like every later open (OptionMenu)", async () => {
    const w = mountMenu(realTransitions);
    expect(w.find(".menu__list").exists()).toBe(false);

    await w.find(".optmenu__btn").trigger("click");
    expect(listClasses(w)).toEqual(expect.arrayContaining(["menu-enter-from", "menu-enter-active"]));
    await settle();
    expect(listClasses(w)).not.toContain("menu-enter-active");

    await w.find(".optmenu__btn").trigger("click"); // closed
    await settle();
    expect(w.find(".menu__list").exists()).toBe(false);
    await w.find(".optmenu__btn").trigger("click");
    expect(listClasses(w)).toEqual(expect.arrayContaining(["menu-enter-from", "menu-enter-active"]));
  });

  it("enters like every later open (a row's menu)", async () => {
    const w = mountRowMenu(realTransitions);
    expect(w.find(".menu__list").exists()).toBe(false);

    await w.find("button[aria-haspopup]").trigger("click");
    expect(listClasses(w)).toEqual(expect.arrayContaining(["menu-enter-from", "menu-enter-active"]));
    await settle();

    useItemMenu().close();
    await settle();
    expect(w.find(".menu__list").exists()).toBe(false);
    await w.find("button[aria-haspopup]").trigger("click");
    expect(listClasses(w)).toEqual(expect.arrayContaining(["menu-enter-from", "menu-enter-active"]));
  });

  it("does not animate a menu that is already open when its row mounts", async () => {
    useItemMenu().openId.value = "row-1:menu";
    const w = mountRowMenu(realTransitions);
    await flushPromises();
    expect(w.find(".menu__list").exists()).toBe(true);
    expect(listClasses(w)).not.toContain("menu-enter-active");
    expect(listClasses(w)).not.toContain("menu-enter-from");
  });
});

// useMenuDismiss's touchmove listener (composables/dom.ts) — the mobile dismissal every
// anchored menu gets beside its outside click. A menu hangs off a trigger that is usually STICKY, so
// scrolling neither carries it away nor takes it down; on a phone that leaves a card
// parked over the content you were trying to read, dismissable only by finding dead
// space and tapping it.
//
// Driven through OptionMenu because it is the smallest real consumer — a trigger, a
// popover and nothing else — so what's under test is the dismissal rather than a
// component's own state. happy-dom lays nothing out, but this behaviour is about event
// PATHS (did the drag start inside the card?) rather than geometry, so nothing needs
// faking: the listener's whole decision is one composedPath() check.
describe("menus dismiss on a touch scroll", () => {
  const open = () => wrapper.find(".optmenu__btn").trigger("click");
  // touchmove is the gesture itself — see useMenuDismiss for why it watches that and not
  // `scroll`, which fires for keyboard-avoidance scrolls nobody performed
  const drag = async (target: Element | Window) => {
    target.dispatchEvent(new Event("touchmove", { bubbles: true, cancelable: false }));
    await flushPromises();
  };

  it("closes when the drag starts outside the menu", async () => {
    mountMenu();
    await open();
    expect(isOpen()).toBe(true);

    await drag(document.body);
    expect(isOpen()).toBe(false);
  });

  it("stays open when the drag is scrolling the menu's own content", async () => {
    mountMenu();
    await open();

    // the lists switcher caps its rows at 15rem and scrolls them — dragging THAT is the
    // opposite of leaving, so the path check has to hold the card open
    await drag(wrapper.find(".menu__list").element);
    expect(isOpen()).toBe(true);
  });

  it("is not listening while the menu is closed", async () => {
    mountMenu();
    expect(isOpen()).toBe(false);

    // a drag with nothing open must not leave anything armed for the next open
    await drag(document.body);
    await open();
    expect(isOpen()).toBe(true);
  });
});

// Escape inside a menu closes the menu and nothing around it. useMenuDismiss takes the
// key on the way down and marks it handled; onKeyStroke (composables/dom.ts), which a
// dialog and the gear pane close on, skips a handled key. The gear pane once listened
// without that check, so Escape in its "Add to" menu closed the whole pane.
//
// Driven through OptionMenu, the smallest real menu, with a bare onKeyStroke standing in
// for the surface around it.
//
// A row's popovers (its ⋯, carrier and nesting menus, the worn and calorie cards) share
// one open id and one set of listeners (useItemMenu) rather than a useMenuDismiss each,
// and that set once closed on Escape without marking the key handled: with My Gear open
// beside the list, Escape in a row's menu closed the pane too. Driven through
// ItemRowMenu, the row's menu shell.
//
// And a menu INSIDE a surface that useMenuDismiss also closes (a unit picker in a panel
// of fields) is two open at once, both hearing the key: it belongs to the innermost.
const escape = async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await flushPromises();
};

describe("Escape in a menu", () => {
  it("closes the menu only, then the surface on the next press", async () => {
    const closeSurface = vi.fn();
    const scope = effectScope();
    scope.run(() => onKeyStroke("Escape", closeSurface));
    mountMenu();
    await wrapper.find(".optmenu__btn").trigger("click");
    expect(isOpen()).toBe(true);

    await escape();
    expect(isOpen()).toBe(false);
    expect(closeSurface).not.toHaveBeenCalled();

    await escape();
    expect(closeSurface).toHaveBeenCalledTimes(1);
    scope.stop();
  });
});

describe("Escape in a row's popover", () => {
  afterEach(() => useItemMenu().close());

  it("closes the popover only, then the surface on the next press", async () => {
    const closeSurface = vi.fn();
    const scope = effectScope();
    scope.run(() => onKeyStroke("Escape", closeSurface));
    mountRowMenu();
    await wrapper.find("button[aria-haspopup]").trigger("click");
    await flushPromises();
    expect(isOpen()).toBe(true);

    await escape();
    expect(isOpen()).toBe(false);
    expect(closeSurface).not.toHaveBeenCalled();

    await escape();
    expect(closeSurface).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it("puts focus back on the trigger when it was inside the popover", async () => {
    mountRowMenu();
    const trigger = wrapper.find("button[aria-haspopup]");
    await trigger.trigger("click");
    await flushPromises();
    (wrapper.find(".menu__item").element as HTMLElement).focus();

    await escape();
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
  });

  // the same listeners close it on a press outside, which is the other half of what
  // moved when the row's popovers took useMenuDismiss
  it("still closes on a click outside it, and stays open on one inside", async () => {
    mountRowMenu();
    await wrapper.find("button[aria-haspopup]").trigger("click");
    await flushPromises();
    expect(isOpen()).toBe(true);

    await wrapper.find(".menu__item").trigger("click");
    expect(isOpen()).toBe(true);

    document.body.click();
    await flushPromises();
    expect(isOpen()).toBe(false);
  });
});

describe("Escape in a menu inside a panel that closes the same way", () => {
  const Panel = defineComponent({
    setup() {
      const open = ref(false);
      const root = ref<HTMLElement | null>(null);
      useMenuDismiss(open, root);
      return () =>
        h("div", { ref: root }, [
          h("button", { type: "button", class: "opener", onClick: () => (open.value = true) }, "Edit"),
          open.value &&
            h("div", { class: "panel" }, [
              h(
                OptionMenu,
                { options: [{ key: "mi", label: "mi" }, { key: "km", label: "km" }], current: "mi", label: "Distance unit" },
                { trigger: () => h("span", "mi") },
              ),
            ]),
        ]);
    },
  });

  it("closes the menu only, then the panel, then the surface around both", async () => {
    const closeSurface = vi.fn();
    const scope = effectScope();
    scope.run(() => onKeyStroke("Escape", closeSurface));
    wrapper = mount(Panel, { attachTo: document.body });
    await wrapper.find(".opener").trigger("click");
    await wrapper.find(".optmenu__btn").trigger("click");
    expect(isOpen()).toBe(true);

    await escape();
    expect(isOpen()).toBe(false);
    expect(wrapper.find(".panel").exists()).toBe(true);

    await escape();
    expect(wrapper.find(".panel").exists()).toBe(false);
    expect(closeSurface).not.toHaveBeenCalled();

    await escape();
    expect(closeSurface).toHaveBeenCalledTimes(1);
    scope.stop();
  });
});
