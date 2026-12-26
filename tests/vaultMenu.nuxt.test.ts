// My Gear's two menus: ⋯ and Sharing.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import VaultMenu from "~/components/VaultMenu.vue";
import VaultSharePanel from "~/components/VaultSharePanel.vue";

enableAutoUnmount(afterEach);

// My Gear's ⋯ menu had no way to send feedback, while Help points people at "Send
// feedback…" in the editor's ⋯ menu. The row sits where the editor's does: first in
// the site foot, above Help, About and Legal, for everyone.
describe("My Gear's ⋯ menu", () => {
  async function openMenu(props: { signedIn?: boolean; canExport?: boolean } = {}) {
    const w = mount(VaultMenu, { props, attachTo: document.body });
    await w.get(".menu__btn").trigger("click");
    return w;
  }
  const rows = (w: Awaited<ReturnType<typeof openMenu>>) => w.findAll('[role="menuitem"]').map((r) => r.text());

  it("offers Send feedback at the head of the site foot, signed out too", async () => {
    expect(rows(await openMenu())).toEqual(["Create a list", "Send feedback…", "Help", "About", "Legal"]);
    expect(rows(await openMenu({ signedIn: true, canExport: true }))).toEqual([
      "Create a list",
      "Import gear…",
      "Download CSV",
      "Download JSON",
      "Send feedback…",
      "Help",
      "About",
      "Legal",
    ]);
  });

  it("closes and tells the page which row was picked", async () => {
    const w = await openMenu();
    await w.findAll('[role="menuitem"]').find((r) => r.text() === "Send feedback…")!.trigger("click");
    expect(w.emitted("pick")).toEqual([["feedback"]]);
    expect(w.find('[role="menu"]').exists()).toBe(false);
  });
});

// My Gear's Sharing panel: the list's link row, and Stop sharing only while there is a
// link to stop. The panel closes before it hands the act to the page, as the list's does.
describe("My Gear's Sharing panel", () => {
  const labels = (w: ReturnType<typeof mount>) => w.findAll(".menu__item").map((r) => r.attributes("aria-label") ?? r.text());

  it("offers Stop sharing only while the link is on", () => {
    expect(labels(mount(VaultSharePanel, { props: { sharing: true } }))).toEqual(["Copy read-only link", "Stop sharing"]);
    expect(labels(mount(VaultSharePanel, { props: { sharing: false } }))).toEqual(["Copy read-only link"]);
    // not yet known: nothing it can't stand behind
    expect(labels(mount(VaultSharePanel, { props: { sharing: null } }))).toEqual(["Copy read-only link"]);
  });

  it("closes, then hands the copy or the stop to the page", async () => {
    const w = mount(VaultSharePanel, { props: { sharing: true } });
    const rows = w.findAll(".menu__item");
    await rows[0]!.trigger("click");
    await rows[1]!.trigger("click");
    expect(Object.keys(w.emitted())).toEqual(expect.arrayContaining(["close", "copy", "stop"]));
    expect(w.emitted("close")).toHaveLength(2);
  });
});
