import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { h, nextTick, ref } from "vue";
import { foldRow } from "~/utils/rowFold";

const TALL = 40.75;
type Run = { el: HTMLElement; frames: Keyframe[]; ms: number; finished: Promise<void>; onfinish?: () => void; cancel: () => void };
let runs: Run[];
const ids = ref<string[]>([]);
let list: ReturnType<typeof mount>;

const rows = () => [...list.element.children] as HTMLElement[];
/** the rows the list is laid out with: one on its way out stands over it, not in it */
const laid = () => rows().filter((e) => e.style.position !== "absolute");
const names = (els: HTMLElement[]) => els.map((e) => e.textContent);
const take = (id: string) => foldRow(id, "shut", () => (ids.value = ids.value.filter((i) => i !== id)));
const giveBack = (id: string, all: string[]) => foldRow(id, "open", () => (ids.value = all));
const land = () => runs.forEach((r) => r.onfinish?.());
/** what glided, and from how far off its place */
const glides = () => runs.filter((r) => r.frames[0]!.translate).map((r) => [r.el.textContent, r.frames[0]!.translate]);

beforeEach(() => {
  runs = [];
  Element.prototype.animate = function (this: HTMLElement, frames: Keyframe[], { duration }: { duration: number }) {
    const run: Run = { el: this, frames, ms: duration, finished: new Promise(() => {}), cancel: () => {} };
    runs.push(run);
    return run as unknown as Animation;
  } as typeof Element.prototype.animate;
  // each row stands under the one before it, as the page would lay them out
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const at = list ? laid().indexOf(this as HTMLElement) : -1;
    const top = at < 0 ? parseFloat((this as HTMLElement).style.top) || 0 : at * TALL;
    return { top, bottom: top + TALL, height: TALL, left: 0, width: 300 } as DOMRect;
  });
  ids.value = ["Tent", "Stove", "Spoon"];
  list = mount(() => h("div", ids.value.map((id) => h("div", { key: id, "data-item-id": id }, id))), { attachTo: document.body });
});
afterEach(() => {
  list.unmount();
  vi.restoreAllMocks();
  delete (Element.prototype as { animate?: unknown }).animate;
});

describe("a removed row", () => {
  it("is out of the list at once, and fades over its old place while the rest closes up", async () => {
    take("Stove");
    await nextTick();
    expect(names(laid())).toEqual(["Tent", "Spoon"]);
    const gone = rows().find((e) => e.textContent === "Stove")!;
    expect(gone.inert).toBe(true);
    expect(gone.hasAttribute("data-item-id")).toBe(false);
    expect(glides()).toEqual([["Spoon", "0 40.75px"]]);
    land();
    expect(names(rows())).toEqual(["Tent", "Spoon"]);
  });

  it("goes with any other taken in the same moment, as one move", async () => {
    take("Tent");
    take("Stove");
    await nextTick();
    expect(glides()).toEqual([["Spoon", "0 81.5px"]]);
    land();
    expect(names(rows())).toEqual(["Spoon"]);
  });

  it("comes back from as far as it had gone when Undo beats it", async () => {
    take("Stove");
    await nextTick();
    rows().find((e) => e.textContent === "Stove")!.style.clipPath = "inset(0px 0px 20px)";
    runs = [];
    giveBack("Stove", ["Tent", "Stove", "Spoon"]);
    await nextTick();
    expect(names(rows())).toEqual(["Tent", "Stove", "Spoon"]);
    expect(glides()).toEqual([["Spoon", "0 -40.75px"]]);
    const shown = runs.find((r) => r.el.textContent === "Stove" && r.frames[0]!.clipPath)!;
    expect(shown.frames.map((f) => f.clipPath)).toEqual(["inset(0px 0px 20px)", "inset(0px 0px 0px)"]);
    // it fades in for as long as it takes to open, or the fade is over before it can be seen
    const fade = runs.find((r) => r.el.textContent === "Stove" && r.frames[0]!.opacity !== undefined)!;
    expect(fade.frames[1]!.opacity).toBe(1);
    expect(fade.ms).toBe(shown.ms);
  });

  it("closes up the rows showing around Safari's floating bar, which its window height stops above", async () => {
    vi.spyOn(window, "innerHeight", "get").mockReturnValue(TALL * 0.9);
    take("Tent");
    await nextTick();
    expect(glides()).toEqual([["Stove", "0 40.75px"], ["Spoon", "0 40.75px"]]);
  });

  it("moves nothing for a row that only went elsewhere, or under reduced motion", async () => {
    ids.value = ["Tent", "Spoon"];
    await nextTick();
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    take("Spoon");
    await nextTick();
    expect(names(rows())).toEqual(["Tent"]);
    expect(runs).toEqual([]);
  });
});
