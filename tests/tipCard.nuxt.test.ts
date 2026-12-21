// A first-visit tip card (TipCard): it finds its control, sits beside it, never takes
// focus, and ends on a tap anywhere (itself included) or Escape. What it gets wrong it gets wrong
// quietly — a card that never leaves, or one that pulls the cursor out of the item
// name you're typing — so each of those is pinned here. And the welcome that comes
// before the cards (WelcomeModal): every way out of it closes it.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import TipCard from "~/components/TipCard.vue";
import WelcomeModal from "~/components/WelcomeModal.vue";
import type { CardTip } from "~/utils/tips";

enableAutoUnmount(afterEach);
afterEach(() => {
  document.body.innerHTML = "";
});

// happy-dom lays nothing out, so an anchor reports the box a real one would
function anchor(className: string): HTMLElement {
  const el = document.createElement("button");
  el.className = className;
  el.getBoundingClientRect = () => ({ top: 100, left: 40, width: 80, height: 32, bottom: 132, right: 120, x: 40, y: 100, toJSON: () => ({}) });
  document.body.appendChild(el);
  return el;
}

// the editor's top bar: the share button and AccountMenu's Sign in, signed out
function editorAnchors() {
  anchor("editor__share");
  anchor("btn btn--icon acct__signinbtn");
}

async function show(tip: CardTip) {
  const w = mount(TipCard, { props: { tip, open: true }, attachTo: document.body });
  await flushPromises();
  return w;
}
const card = () => document.querySelector<HTMLElement>(".tipcard");

describe("a tip card", () => {
  it.each<[CardTip, string]>([
    ["signin", "Sign in"],
    ["sharing", "Sharing"],
  ])("shows the %s card beside its control", async (tip, title) => {
    editorAnchors();
    const w = await show(tip);
    expect(card()?.querySelector(".tipcard__title")?.textContent).toBe(title);
    expect(card()?.classList.contains("is-unplaced")).toBe(false);
    // below the 32px control at y=100, a gap clear of it
    expect(parseFloat(card()!.style.top)).toBeGreaterThan(132);
    expect(w.emitted("later")).toBeUndefined();
  });

  it("doesn't take focus from the field being typed in", async () => {
    editorAnchors();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    await show("sharing");
    expect(document.activeElement).toBe(field);
  });

  it("steps aside, rather than ending, when its control isn't on screen", async () => {
    const w = await show("sharing");
    expect(w.emitted("later")).toHaveLength(1);
    expect(w.emitted("done")).toBeUndefined();
  });

  it("has no button: a tap on the card itself ends it", async () => {
    editorAnchors();
    const w = await show("sharing");
    expect(card()!.querySelector("button, a")).toBeNull();
    card()!.querySelector<HTMLElement>(".tipcard__body")!.click();
    expect(w.emitted("done")).toHaveLength(1);
  });

  it("ends on Escape, but not on an Escape that cancels a field", async () => {
    editorAnchors();
    const w = await show("sharing");
    const field = document.createElement("input");
    document.body.append(field);
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(w.emitted("done")).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(w.emitted("done")).toHaveLength(1);
  });

  it("ends on a click outside it", async () => {
    editorAnchors();
    const w = await show("sharing");
    const outside = document.querySelector<HTMLElement>(".acct__signinbtn")!;
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(w.emitted("done")).toHaveLength(1);
  });
});

describe("the welcome", () => {
  async function welcome() {
    const w = mount(WelcomeModal, { props: { open: true }, attachTo: document.body });
    await flushPromises();
    await nextTick();
    return w;
  }

  it("says what Mahonia is and where to start", async () => {
    await welcome();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-label")).toBe("Welcome to Mahonia");
    expect(dialog.querySelector("h2")?.textContent).toBe("Welcome to Mahonia");
    expect(dialog.textContent).toContain("Add an item and type a piece of gear");
  });

  it("closes on Got it, on How it works, and on Escape", async () => {
    const w = await welcome();
    const buttons = [...document.querySelectorAll<HTMLElement>(".dlg__actions > *")];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["How it works", "Got it"]);
    expect(buttons[0]!.getAttribute("href")).toBe("/help");
    // beside the list, not in its place
    expect(buttons[0]!.getAttribute("target")).toBe("_blank");
    buttons[1]!.click();
    expect(w.emitted("close")).toHaveLength(1);
    buttons[0]!.click();
    expect(w.emitted("close")).toHaveLength(2);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(w.emitted("close")).toHaveLength(3);
  });
});
