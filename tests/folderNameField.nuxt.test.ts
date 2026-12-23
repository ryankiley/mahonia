// A heading's name wraps in a textarea and is still one line of text: Enter commits it, and
// a line break pasted into it becomes a space before anything is saved.
import { afterEach, describe, expect, it } from "vitest";
import { h } from "vue";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import FolderNameField from "~/components/FolderNameField.vue";

enableAutoUnmount(afterEach);

describe("a heading's name field", () => {
  it("commits on Enter instead of opening a line", async () => {
    const w = mount(FolderNameField, { props: { value: "Shelter" }, attachTo: document.body });
    w.element.focus();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    w.element.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(w.element);
  });

  it("turns a pasted line break into a space", async () => {
    const saved: string[] = [];
    // from a parent, as every heading renders it
    const w = mount({ render: () => h(FolderNameField, { value: "", onChange: (e: Event) => void saved.push((e.target as HTMLTextAreaElement).value) }) });
    const field = w.get<HTMLTextAreaElement>("textarea");
    await field.setValue("Sleep \n system");
    await field.trigger("change");
    expect(saved).toContain("Sleep system");
  });
});
