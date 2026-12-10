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
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import ItemRowMenu from "~/components/ItemRowMenu.vue";
import OptionMenu from "~/components/OptionMenu.vue";
import { useItemMenu } from "~/composables/useItemMenu";

enableAutoUnmount(afterEach);
const realTransitions = { global: { stubs: { transition: false } } };

/** The list's classes in the tick it opened, before a frame has passed. */
const listClasses = (w: VueWrapper) => w.find(".menu__list").classes();

function optionMenu() {
  return mount(OptionMenu, {
    props: { options: [{ key: "a", label: "Shelter" }, { key: "b", label: "Kitchen" }], current: "a", label: "Folder to add into" },
    slots: { trigger: "<span>Shelter</span>" },
    attachTo: document.body,
    ...realTransitions,
  });
}
function rowMenu() {
  return mount(ItemRowMenu, {
    props: { rowId: "row-1", kind: "menu", label: "More actions" },
    slots: { default: '<li><button type="button" role="menuitem" class="menu__item">Duplicate</button></li>' },
    attachTo: document.body,
    ...realTransitions,
  });
}
/** Let the enter run out: Vue ends it a frame or two on, with no CSS durations here. */
const settle = async () => {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await flushPromises();
  }
};

describe("a menu's first open", () => {
  afterEach(() => useItemMenu().close());

  it("enters like every later open (OptionMenu)", async () => {
    const w = optionMenu();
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
    const w = rowMenu();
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
    const w = rowMenu();
    await flushPromises();
    expect(w.find(".menu__list").exists()).toBe(true);
    expect(listClasses(w)).not.toContain("menu-enter-active");
    expect(listClasses(w)).not.toContain("menu-enter-from");
  });
});
