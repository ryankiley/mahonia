// Where focus goes when a dialog closes. BaseModal puts it back on whatever held it
// when the dialog opened, and for a dialog opened from a menu row that was the row:
// the menu closed on the same press, the row was gone, and focus fell to <body>
// (Keyboard shortcuts, People, Import and Feedback from the editor's ⋯, and the same in
// the read view's and My Gear's menus). It goes to the menu's trigger now.
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { defineAsyncComponent, defineComponent, nextTick, ref } from "vue";
import BaseModal from "~/components/BaseModal.vue";
import KebabMenu from "~/components/KebabMenu.vue";

enableAutoUnmount(afterEach);

// A page with a ⋯ menu whose row opens a dialog, a plain button that opens the same
// dialog, and a second dialog the first one's action can open.
const Page = defineComponent({
  components: { BaseModal, KebabMenu },
  props: {
    /** the dialog's chunk arrives after the menu has closed (a Lazy dialog's first open) */
    late: Boolean,
    /** the parent mounts the dialog open with v-if and never tells it it closed (People) */
    mountedOpen: Boolean,
  },
  setup(props) {
    const open = ref(false);
    const here = ref(!props.late);
    const second = ref(false);
    function openDialog() {
      open.value = true;
      if (props.late) setTimeout(() => (here.value = true));
    }
    return { open, here, second, openDialog };
  },
  template: `
    <div>
      <button id="plain" type="button" @click="openDialog">Open</button>
      <KebabMenu>
        <template #default="{ close }">
          <li role="none">
            <button id="row" type="button" role="menuitem" class="menu__item" @click="close(); openDialog()">Open…</button>
          </li>
        </template>
      </KebabMenu>
      <template v-if="here">
        <BaseModal v-if="mountedOpen ? open : true" :open="mountedOpen ? true : open" label="First" @close="open = false">
          <button id="done" type="button" @click="open = false">Done</button>
          <button id="next" type="button" @click="second = true">Next</button>
        </BaseModal>
      </template>
      <BaseModal :open="second" label="Second" @close="second = false">
        <button id="inner" type="button" @click="open = false">Close the first</button>
      </BaseModal>
    </div>`,
});

const settle = async () => {
  await flushPromises();
  await new Promise((r) => setTimeout(r));
  await flushPromises();
  await nextTick();
};

/** Press a control the way a browser does: it takes focus, then it is clicked. */
async function press(w: ReturnType<typeof mount>, selector: string) {
  const el = w.get<HTMLElement>(selector);
  el.element.focus();
  await el.trigger("click");
  await settle();
}

const page = (props: { late?: boolean; mountedOpen?: boolean } = {}) => mount(Page, { props, attachTo: document.body });
const trigger = (w: ReturnType<typeof mount>) => w.get<HTMLElement>(".menu__btn").element;

describe("focus after a dialog closes", () => {
  it("returns to the button that opened it", async () => {
    const w = page();
    await press(w, "#plain");
    expect(w.get('[aria-label="First"]').element.contains(document.activeElement)).toBe(true);
    await press(w, "#done");
    expect(document.activeElement).toBe(w.get("#plain").element);
  });

  it("returns to the ⋯ when a menu row opened it", async () => {
    const w = page();
    await press(w, ".menu__btn");
    await press(w, "#row");
    expect(w.find("#row").exists()).toBe(false);
    await press(w, "#done");
    expect(document.activeElement).toBe(trigger(w));
  });

  it("returns to the ⋯ when the dialog only arrived after the menu had gone", async () => {
    const w = page({ late: true });
    await press(w, ".menu__btn");
    await press(w, "#row");
    await press(w, "#done");
    expect(document.activeElement).toBe(trigger(w));
  });

  it("returns to the ⋯ when the dialog is unmounted rather than closed", async () => {
    const w = page({ mountedOpen: true });
    await press(w, ".menu__btn");
    await press(w, "#row");
    await press(w, "#done");
    expect(w.find('[aria-label="First"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger(w));
  });

  it("leaves focus in a second dialog that is still open when the first closes", async () => {
    const w = page();
    await press(w, ".menu__btn");
    await press(w, "#row");
    await press(w, "#next");
    await press(w, "#inner");
    expect(w.find("#done").exists()).toBe(false);
    expect(w.get('[aria-label="Second"]').element.contains(document.activeElement)).toBe(true);
  });
});

// Moving IN. The dialogs are Lazy: the first open of each mounts it already open, as an
// async chunk inside the page's <Suspense>, and that mount lands later than a tick
// after `open` is seen. BaseModal waited exactly a tick, found no card, and left focus
// on the page behind the scrim, where the next thing typed went.
describe("focus as a dialog opens", () => {
  it("moves into the card", async () => {
    const w = page();
    await press(w, "#plain");
    expect(document.activeElement).toBe(w.get('[aria-label="First"]').element);
  });

  it("moves in on a first open that arrives as a chunk inside <Suspense>", async () => {
    const Late = defineAsyncComponent(
      () =>
        new Promise<ReturnType<typeof defineComponent>>((r) =>
          setTimeout(() =>
            r(
              defineComponent({
                components: { BaseModal },
                template: `<BaseModal :open="true" label="Late"><button id="in" type="button">In</button></BaseModal>`,
              }),
            ),
          ),
        ),
    );
    const Host = defineComponent({
      components: { Late },
      setup: () => ({ on: ref(false) }),
      template: `<Suspense><div><button id="open" type="button" @click="on = true">Open</button><Late v-if="on" /></div></Suspense>`,
    });
    const w = mount(Host, { attachTo: document.body });
    await settle();
    await press(w, "#open");
    await settle();
    expect(document.activeElement).toBe(w.get('[aria-label="Late"]').element);
  });
});

describe("a menu row that closes its menu", () => {
  it("hands focus back to the trigger", async () => {
    const w = page({ late: true });
    await press(w, ".menu__btn");
    w.get<HTMLElement>("#row").element.focus();
    await w.get("#row").trigger("click");
    await nextTick();
    expect(document.activeElement).toBe(trigger(w));
  });
});

// The trap heard Tab only from inside the dialog. A control taken away while it held
// focus (a form swapped for its result, a row removed) drops focus to <body>, and the
// next Tab walked out onto the page behind the scrim.
describe("Tab, once focus has fallen out of an open dialog", () => {
  const tab = (shiftKey = false) => {
    const e = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    return e;
  };

  it("comes back to the dialog's first control, or its last on Shift", async () => {
    const w = page();
    await press(w, "#plain");
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    expect(tab().defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(w.get("#done").element);

    (document.activeElement as HTMLElement).blur();
    tab(true);
    expect(document.activeElement).toBe(w.get("#next").element);
  });

  it("is left alone while focus is inside, and when no dialog is open", async () => {
    const w = page();
    expect(tab().defaultPrevented).toBe(false);
    await press(w, "#plain");
    w.get<HTMLElement>("#done").element.focus();
    expect(tab().defaultPrevented).toBe(false);
  });

  it("goes to the dialog on top when one is open over another", async () => {
    const w = page();
    await press(w, "#plain");
    await press(w, "#next");
    (document.activeElement as HTMLElement | null)?.blur();
    tab();
    expect(document.activeElement).toBe(w.get("#inner").element);
  });
});

// The keyboard on a phone. The page is locked under a dialog, but iOS scrolls it all the
// same to bring a field in the card above the keys, and the card shrinks to what's left.
describe("a dialog and the phone's keyboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("hands the page back where it was", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    vi.stubGlobal("scrollY", 120);
    const w = page();
    await press(w, "#plain");
    vi.stubGlobal("scrollY", 466);
    await press(w, "#done");
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 120, behavior: "instant" });
  });

  it("keeps the field you're in above the card's edge as the card shrinks", async () => {
    let resized = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
    const w = mount(BaseModal, { props: { open: true, label: "Edit" }, slots: { default: '<input id="link">' }, attachTo: document.body });
    await settle();
    const card = w.get<HTMLElement>(".dlg").element;
    const link = w.get<HTMLInputElement>("#link").element;
    card.getBoundingClientRect = () => ({ top: 16, bottom: 368 }) as DOMRect;
    link.getBoundingClientRect = () => ({ top: 468, bottom: 500 }) as DOMRect;
    resized();
    expect(card.scrollTop).toBe(0); // nothing in it has the caret
    link.focus();
    resized();
    expect(card.scrollTop).toBe(500 - (368 - 12));
  });
});
