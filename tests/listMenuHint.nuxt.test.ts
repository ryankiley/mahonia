// The "Your packs" hint (ListMenu): the pointer to your other lists, on a blank draft in a
// browser that has some. No button on it, as on the first-visit tips (Ryan, 2026-12-09:
// "ditch the x"): a tap anywhere ends it, the hint included, and so does an Escape that
// isn't a field's own. Ending it is the parent's to keep (dismiss-hint).
import { afterEach, describe, expect, it } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { snapshotFor } from "./helpers/list";
import { stubLocalStorage } from "./helpers/storage";
import ListMenu from "~/components/ListMenu.vue";

stubLocalStorage();

let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  document.body.innerHTML = "";
});

async function withHint() {
  useMyLists().registerCreated(
    { editToken: "hint-token", snapshot: snapshotFor({ shareCode: "HINT00000001", slug: "hint-aaa111", title: "Last summer" }) },
    "opened",
  );
  wrapper = await mountSuspended(ListMenu, { props: { currentShareCode: null, hint: true }, attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const hint = () => document.querySelector<HTMLElement>(".lm__hint");

describe("the Your packs hint", () => {
  it("shows its sentence with nothing to press on it", async () => {
    await withHint();
    expect(hint()?.textContent).toContain("Pick up where you left off");
    expect(hint()!.querySelector("button")).toBeNull();
  });

  it("ends on a tap outside it", async () => {
    const w = await withHint();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(w.emitted("dismiss-hint")).toHaveLength(1);
  });

  it("ends on a tap on the hint itself", async () => {
    const w = await withHint();
    hint()!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    hint()!.click();
    expect(w.emitted("dismiss-hint")).toHaveLength(1);
  });

  it("ends on Escape, but not on an Escape that cancels a field", async () => {
    const w = await withHint();
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(w.emitted("dismiss-hint")).toBeUndefined();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(w.emitted("dismiss-hint")).toHaveLength(1);
  });
});
