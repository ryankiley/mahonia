import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref, useTemplateRef } from "vue";
import { foldRow, useRowFold } from "~/composables/useRowFold";

const Row = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props) {
    useRowFold(useTemplateRef<HTMLElement>("root"), () => props.id);
    return () => h("div", { ref: "root", class: "item-wrap", "data-item-id": props.id }, props.id);
  },
});

type Run = { el: Element; frames: Keyframe[]; onfinish?: () => void; cancel: () => void };
let runs: Run[];
const ids = ref<string[]>([]);
let list: ReturnType<typeof mount>;

const names = () => [...list.element.children].map((e) => e.textContent);
const live = () => [...list.element.querySelectorAll("[data-item-id]")].map((e) => e.textContent);
const take = (id: string) => foldRow(id, "shut", () => (ids.value = ids.value.filter((i) => i !== id)));
const land = () => runs.forEach((r) => r.onfinish?.());

beforeEach(() => {
  runs = [];
  Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
    const run: Run = { el: this, frames, cancel: () => {} };
    runs.push(run);
    return run as unknown as Animation;
  } as typeof Element.prototype.animate;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 10, bottom: 50, height: 40 } as DOMRect);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
  ids.value = ["Tent", "Stove", "Spoon"];
  list = mount(() => h("div", ids.value.map((id) => h(Row, { key: id, id }))), { attachTo: document.body });
});
afterEach(() => {
  list.unmount();
  vi.restoreAllMocks();
  delete (Element.prototype as { animate?: unknown }).animate;
});

describe("a removed row's fold", () => {
  it("keeps the row in its place while it folds, out of every lookup, then lets it go", async () => {
    take("Stove");
    await nextTick();
    expect(names()).toEqual(["Tent", "Stove", "Spoon"]);
    expect(live()).toEqual(["Tent", "Spoon"]);
    expect((list.element.children[1] as HTMLElement).inert).toBe(true);
    expect(runs[0]!.frames.map((f) => f.height)).toEqual(["40px", "0px"]);
    land();
    expect(names()).toEqual(["Tent", "Spoon"]);
  });

  it("holds each of several rows taken at once where it was", async () => {
    take("Tent");
    take("Stove");
    await nextTick();
    expect(names()).toEqual(["Tent", "Stove", "Spoon"]);
    land();
    expect(names()).toEqual(["Spoon"]);
  });

  it("opens an undone row, which takes over from one still folding", async () => {
    take("Stove");
    await nextTick();
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(25);
    foldRow("Stove", "open", () => (ids.value = ["Tent", "Stove", "Spoon"]));
    await nextTick();
    expect(names()).toEqual(["Tent", "Stove", "Spoon"]);
    expect(live()).toEqual(["Tent", "Stove", "Spoon"]);
    expect(runs.at(-2)!.frames[0]!.height).toBe("25px");
  });

  it("leaves a row that only moved away, or went under reduced motion, alone", async () => {
    ids.value = ["Tent", "Spoon"];
    await nextTick();
    expect(names()).toEqual(["Tent", "Spoon"]);
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    take("Spoon");
    await nextTick();
    expect(names()).toEqual(["Tent"]);
    expect(runs).toEqual([]);
  });
});
