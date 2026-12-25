// The app's one icon picker (IconPicker) draws its choices as glyphs with no words, so each
// square has to say its own name, mark the one there is, and still pick. Driven through its
// callers: a night's kind, and a piece of gear's icon, whose first row picks none.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import GearIconPicker from "~/components/GearIconPicker.vue";
import NightKindPicker from "~/components/NightKindPicker.vue";
import { GEAR_ICON_CHOICES } from "~/utils/gearIcons";
import { NIGHT_KIND_OPTIONS } from "~/utils/nightKinds";

enableAutoUnmount(afterEach);

async function openCard(w: VueWrapper) {
  await w.get('button[aria-haspopup="dialog"]').trigger("click");
  await flushPromises();
  return w.get('[role="dialog"]');
}
const names = (bs: ReturnType<VueWrapper["findAll"]>) => bs.map((b) => b.attributes("aria-label"));

describe("the icon picker", () => {
  it("names every square, marks the current one, and picks", async () => {
    const w = mount(NightKindPicker, { props: { kind: "hut", day: 1 }, attachTo: document.body });
    const card = await openCard(w);
    const cells = card.findAll("button");
    expect(names(cells)).toEqual(NIGHT_KIND_OPTIONS.map((o) => o.label));
    expect(cells.every((c) => c.text() === "")).toBe(true);
    expect(names(card.findAll('[aria-pressed="true"]'))).toEqual(["Hut"]);
    // the keyboard starts on the one it has
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Hut");

    await card.get('[aria-label="Hotel"]').trigger("click");
    expect(w.emitted("pick")).toEqual([["hotel"]]);
    expect(w.find('[role="dialog"]').exists()).toBe(false);
    // and goes back to the button that opened it
    expect(document.activeElement).toBe(w.get("button").element);
  });

  it("puts matching the gear type before a piece of gear's icons", async () => {
    const key = GEAR_ICON_CHOICES[0]!.key;
    const w = mount(GearIconPicker, {
      props: { modelValue: key, auto: GEAR_ICON_CHOICES[1]!.icon, label: "Icons" },
      slots: { trigger: `<template #trigger="{ toggle, attrs }"><button v-bind="attrs" @click="toggle">Icon</button></template>` },
      attachTo: document.body,
    });
    const card = await openCard(w);
    const [first, ...cells] = card.findAll("button");
    expect(first!.text()).toBe("Match the gear type");
    expect(names(cells)).toEqual(GEAR_ICON_CHOICES.map((c) => c.label));

    await first!.trigger("click");
    expect(w.emitted("update:modelValue")).toEqual([[null]]);
  });
});
