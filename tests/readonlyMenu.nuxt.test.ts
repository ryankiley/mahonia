// The read views' ⋯ menu — the one surface with no test at all, and the one whose rows
// stopped being hand-written <li>s and became a table plus a shared <MenuSection>.
//
// What that rewrite made worth pinning is not any single row's behaviour but the
// mechanisms it now leans on, each of which fails SILENTLY:
//   · a `Ref` nested inside a plain array is NOT auto-unwrapped by the template, so
//     "Duplicate" is disabled by `a.busy?.value` and not by `a.busy`. Move MENU_ACTIONS
//     into a reactive() or a computed and the binding starts reading `undefined` — the
//     button stops disabling, and nothing else changes.
//   · the export rows come from useListExports, so the two ⋯ menus can't word the same
//     format differently. A hand-written row added here would pass every other test.
//   · the exporter chunks warm when the SECTION opens, not when the menu does. The read
//     views are deliberately decoupled from the editor bundle, so a reader who opens ⋯
//     for "Copy link" must not fetch four parsers.
//   · Report is on every shared list, and opens the feedback box.
//   · a closed Export keeps its rows in the card, so the card is as wide as it will be
//     when Export opens, and they are inert there: nothing can focus, press or read them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import ReadonlyMenu from "~/components/ReadonlyMenu.vue";
import { useFeedback } from "~/composables/useFeedback";
import { blankList } from "./helpers/list";

enableAutoUnmount(afterEach);

const warmExporters = vi.fn();
const copyList = vi.fn(() => Promise.resolve(true));
const copying = ref(false);

// The real composable would pull the exporter chunks; the rows it returns are what the
// menu draws, so the stub keeps their shape (label + mark + act) and nothing else.
mockNuxtImport("useListExports", () => () => ({
  warmExporters,
  exportItems: [
    { key: "text", label: "Copy as plain text", icon: [], run: () => Promise.resolve() },
    { key: "markdown", label: "Copy as Markdown", icon: [], run: () => Promise.resolve() },
    { key: "csv", label: "Download CSV", icon: [], run: () => Promise.resolve() },
    { key: "json", label: "Download JSON", icon: [], run: () => Promise.resolve() },
  ],
}));
mockNuxtImport("useCopyList", () => () => ({ copying, copyList }));

// the rows a reader can reach: a closed section's rows are in the card, but inert
const rows = (w: ReturnType<typeof mount>) =>
  w
    .findAll('[role="menuitem"]')
    .filter((b) => !b.element.closest("[inert]"))
    .map((b) => b.text().trim());

async function openMenu(over: Parameters<typeof blankList>[0] = {}) {
  const w = mount(ReadonlyMenu, {
    props: { snapshot: blankList(over) },
    attachTo: document.body,
  });
  await w.get('[aria-label="More actions"]').trigger("click");
  return w;
}

describe("the read views' ⋯ menu", () => {
  it("reads in the editor's order, with Export last of the body", async () => {
    const w = await openMenu();
    // Report is the foot: under the hairline, after Export, on every shared list
    expect(rows(w)).toEqual(["Duplicate this list", "Copy link", "Send feedback…", "Report this list"]);
    // the header opens a group rather than doing anything, so it is not a menuitem
    const head = w.get(".menu__secthead");
    expect(head.text()).toContain("Export");
    expect(head.attributes("aria-expanded")).toBe("false");
  });

  it("keeps a closed Export's rows in the card, out of reach until it opens", async () => {
    const w = await openMenu();
    const folded = () => w.findAll(".menu__sectitem");
    expect(folded().map((b) => b.text().trim())).toContain("Copy as plain text");
    expect(folded().every((b) => b.element.closest("[inert]"))).toBe(true);
    await w.get(".menu__secthead").trigger("click");
    expect(folded().some((b) => b.element.closest("[inert]"))).toBe(false);
  });

  it("draws the export rows from useListExports, not from its own markup", async () => {
    const w = await openMenu();
    await w.get(".menu__secthead").trigger("click");
    // the four export rows sit between the plain rows and the Report foot
    expect(rows(w).slice(-5, -1)).toEqual([
      "Copy as plain text",
      "Copy as Markdown",
      "Download CSV",
      "Download JSON",
    ]);
  });

  it("warms the exporters when Export opens, not when the menu does", async () => {
    warmExporters.mockClear();
    const w = await openMenu();
    expect(warmExporters).not.toHaveBeenCalled();
    await w.get(".menu__secthead").trigger("click");
    expect(warmExporters).toHaveBeenCalledOnce();
  });

  it("disables Duplicate while a copy is in flight", async () => {
    copying.value = true;
    const w = await openMenu();
    const dup = w.findAll('[role="menuitem"]')[0]!;
    // reads `a.busy?.value` — a ref inside a plain array is not auto-unwrapped
    expect(dup.attributes("disabled")).toBeDefined();
    copying.value = false;
    await nextTick();
    expect(dup.attributes("disabled")).toBeUndefined();
  });

  it("offers Report on every shared list", async () => {
    // It used to be gated on isPublic, which no list ever was, so nobody ever saw it.
    // A report is feedback about one list now: the row opens the feedback box with the
    // list's address in the message.
    expect(rows(await openMenu())).toContain("Report this list");
  });

  it("opens the feedback box from Report, naming the list and not its link", async () => {
    const w = await openMenu({ title: "Wonderland", shareCode: "ABCD2345EFGH" });
    const report = w.findAll('[role="menuitem"]').find((b) => b.text().trim() === "Report this list")!;
    await report.trigger("click");
    const { state } = useFeedback();
    expect(state.open).toBe(true);
    expect(state.title).toBe("Report this list");
    expect(state.preset).toContain("“Wonderland”");
    expect(state.preset).toContain("ABCD");
    // feedback is filed where anyone can read it, so the whole code must not travel
    expect(state.preset).not.toContain("ABCD2345EFGH");
  });

  it("closes on the action, so a row can't be pressed twice", async () => {
    const w = await openMenu();
    await w.findAll('[role="menuitem"]')[0]!.trigger("click");
    expect(w.find(".menu__list").exists()).toBe(false);
    expect(copyList).toHaveBeenCalled();
  });
});
