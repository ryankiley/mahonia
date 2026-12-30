import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick } from "vue";
import ToastRegion from "~/components/ToastRegion.vue";
import UndoBar from "~/components/UndoBar.vue";
import { readingMs, useToast } from "~/composables/useToast";
import { useUndo } from "~/composables/useUndo";

describe("how long a toast stays", () => {
  it("is two seconds for a few words, and longer with the line", () => {
    expect(readingMs("Edit link copied")).toBe(2000);
    expect(readingMs("Couldn’t delete that list. It’s still here, so try again in a bit.")).toBeGreaterThan(3500);
  });
});

describe("a page's toasts", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  // a page as the editor and My Gear are: one message, one undo, one region
  function page() {
    const undo = useUndo();
    let flash!: ReturnType<typeof useToast>["flash"];
    const w = mount(
      defineComponent(() => {
        const t = useToast();
        flash = t.flash;
        return () =>
          h(ToastRegion, { toast: t.toast.value }, () =>
            undo.stack.value.map((u, i) =>
              h(UndoBar, {
                key: u.id,
                undo: u,
                depth: undo.stack.value.length - 1 - i,
                onTake: () => void undo.take(),
                onHold: (held: boolean) => (held ? undo.hold() : undo.release()),
              }),
            ),
          );
      }),
    );
    return { w, undo, flash };
  }
  const offer = (label: string) => ({ label, restore: () => {} });
  // a bare Event with the field set: happy-dom's trigger() drops pointerType
  const point = (el: Element, type: string, pointerType: string) =>
    el.dispatchEvent(Object.assign(new Event(type), { pointerType }));

  it("shows a message said while an undo is up, and keeps the undo", async () => {
    const { w, undo, flash } = page();
    undo.offer(offer("Stove"));
    flash("Edit link copied");
    await nextTick();
    expect(w.findAll(".toast").map((t) => t.text())).toEqual(["Edit link copied", expect.stringContaining("Removed Stove")]);
  });

  it("brings each one in as its own object, the same words twice included", async () => {
    const { w, flash } = page();
    flash("Edit link copied");
    await nextTick();
    const before = w.get(".toast").element;
    flash("Edit link copied");
    await nextTick();
    expect(w.get(".toast").element).not.toBe(before);
  });

  it("stacks removals made in a row, and undoes them newest first", async () => {
    const { w, undo } = page();
    const back: string[] = [];
    for (const label of ["Stove", "Pot", "Spoon"]) undo.offer({ label, restore: () => back.push(label) });
    await nextTick();
    const front = () => w.findAll(".undobar").filter((b) => b.attributes("inert") === undefined);
    expect(w.findAll(".undobar")).toHaveLength(3);
    expect(front().map((b) => b.text())).toEqual([expect.stringContaining("Spoon")]);

    await front()[0]!.get("button").trigger("click");
    expect(front().map((b) => b.text())).toEqual([expect.stringContaining("Pot")]);
    // the clock starts over, so there's time for the next one
    vi.advanceTimersByTime(9_000);
    await front()[0]!.get("button").trigger("click");
    vi.advanceTimersByTime(9_000);
    await front()[0]!.get("button").trigger("click");
    expect(back).toEqual(["Spoon", "Pot", "Stove"]);
    expect(undo.pending.value).toBeNull();
  });

  it("lets one Undo land before the next one starts", async () => {
    const { undo } = page();
    const log: string[] = [];
    let land!: () => void;
    undo.offer({ label: "Pot", restore: () => void log.push("Pot") });
    undo.offer({ label: "Spoon", restore: () => (log.push("Spoon"), new Promise<void>((r) => (land = r))) });
    void undo.take();
    void undo.take();
    await nextTick();
    expect(log).toEqual(["Spoon"]);
    land();
    await vi.waitFor(() => expect(log).toEqual(["Spoon", "Pot"]));
  });

  it("waits under a mouse, and not after a tap", async () => {
    const { w, undo } = page();
    undo.offer(offer("Stove"));
    await nextTick();
    point(w.get(".undobar").element, "pointerenter", "mouse");
    await nextTick();
    vi.advanceTimersByTime(60_000);
    expect(undo.pending.value).not.toBeNull();

    point(w.get(".undobar").element, "pointerleave", "mouse");
    await nextTick();
    point(w.get(".undobar").element, "pointerenter", "touch");
    await nextTick();
    vi.advanceTimersByTime(10_000);
    expect(undo.pending.value).toBeNull();
  });
});
