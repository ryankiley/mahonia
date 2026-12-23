// A switch turns the folders you can see, and the rest once it has settled
// (composables/useStagedFace). The DOM here has no layout, so each folder is told where it
// stands.
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, useTemplateRef } from "vue";
import { useEditorMode } from "~/composables/useEditorMode";
import { useStagedFace } from "~/composables/useStagedFace";

const em = useEditorMode();
const Folder = defineComponent({
  props: { y: { type: Number, required: true } },
  setup(props) {
    const root = useTemplateRef<HTMLElement>("root");
    const face = useStagedFace(root);
    return () =>
      h("section", {
        ref: "root",
        "data-rowface": face.value,
        onVnodeMounted: (v) => {
          (v.el as HTMLElement).getBoundingClientRect = () => ({ top: props.y, bottom: props.y + 100 }) as DOMRect;
        },
      });
  },
});
const mounted = (...ys: number[]) => {
  const w = mount({ render: () => ys.map((y) => h(Folder, { y })) });
  return { w, faces: () => w.findAll("section").map((s) => s.attributes("data-rowface")) };
};
const frame = async () => {
  await vi.dynamicImportSettled(); // what turns the rest loads on its own
  vi.advanceTimersToNextFrame();
  await Promise.resolve();
  await nextTick();
};

beforeEach(() => {
  vi.useFakeTimers();
  em.rowFace.value = "read";
  em.switching.value = false;
});
afterEach(() => vi.useRealTimers());

describe("the folders' faces, across a switch", () => {
  it("turns what's on screen at once, and the rest when it's still, nearest first", async () => {
    const { w, faces } = mounted(100, 9000, 5000);
    em.switching.value = true;
    em.rowFace.value = "edit";
    await nextTick();
    expect(faces()).toEqual(["edit", "read", "read"]);
    await frame();
    expect(faces()).toEqual(["edit", "read", "read"]);
    em.switching.value = false;
    await frame();
    expect(faces()).toEqual(["edit", "read", "edit"]);
    await frame();
    expect(faces()).toEqual(["edit", "edit", "edit"]);
    w.unmount();
  });

  it("doesn't wait for a switch to settle once you scroll", async () => {
    const { w, faces } = mounted(100, 9000);
    em.switching.value = true;
    em.rowFace.value = "edit";
    await nextTick();
    await vi.dynamicImportSettled();
    window.dispatchEvent(new Event("wheel"));
    await frame();
    expect(faces()).toEqual(["edit", "edit"]);
    w.unmount();
  });

  it("ends on the last face when it's turned back before the rest have followed", async () => {
    const { w, faces } = mounted(100, 9000);
    em.switching.value = true;
    em.rowFace.value = "edit";
    await nextTick();
    em.rowFace.value = "read";
    em.switching.value = false;
    await nextTick();
    await frame();
    await frame();
    expect(faces()).toEqual(["read", "read"]);
    w.unmount();
  });
});
