// A hike's own trail link in the editor: offered while its row is edited, set and named in
// the panel the list's own link uses (LinkCard, LinkPanel), read as its site's name.
import { afterEach, describe, expect, it } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import HikeTrail from "~/components/HikeTrail.vue";

enableAutoUnmount(afterEach);
registerEndpoint("/api/trail-favicon", () => ({ dataUrl: null }));

const TAISEN = "https://www.alltrails.com/trail/japan/oita/mount-taisen";
const mountTrail = (hike = {}, active = false) => mount(HikeTrail, { props: { day: 2, hike, active }, attachTo: document.body });
const button = (w: VueWrapper, text: string) => w.findAll("button").find((b) => b.text() === text)!;
const url = (w: VueWrapper) => w.get<HTMLInputElement>("input[type=url]");
async function edit(w: VueWrapper) {
  await button(w, "AllTrails").trigger("click");
  await button(w, "Edit").trigger("click");
}

describe("a hike's trail link", () => {
  it("is offered only while the row is edited, and takes a bare address", async () => {
    const w = mountTrail();
    expect(w.find("button").exists()).toBe(false);
    await w.setProps({ active: true });
    await button(w, "Add trail link").trigger("click");
    // the panel holds the offer up after the row's own field has let go
    await w.setProps({ active: false });
    await url(w).setValue("alltrails.com/trail/japan/oita/mount-taisen");
    await url(w).trigger("change");
    expect(w.emitted("change")![0]).toEqual([{ trailUrl: "https://alltrails.com/trail/japan/oita/mount-taisen", trailLabel: undefined }]);
  });

  it("keeps a refused address in its field with the reason", async () => {
    const w = mountTrail({}, true);
    await button(w, "Add trail link").trigger("click");
    await url(w).setValue("not a link");
    await url(w).trigger("change");
    expect(url(w).element.value).toBe("not a link");
    expect(w.get('[role="alert"]').text()).toBe("That isn’t a link.");
    expect(w.emitted("change")).toBeUndefined();
  });

  it("reads as its site, with the page a press away in the card", async () => {
    const w = mountTrail({ trailUrl: TAISEN });
    expect(button(w, "AllTrails").attributes("aria-expanded")).toBe("false");
    await button(w, "AllTrails").trigger("click");
    expect(button(w, "AllTrails").attributes("aria-expanded")).toBe("true");
    expect(w.get("a").attributes("href")).toBe(TAISEN);
    expect(w.get("a").attributes("rel")).toContain("ugc");
  });

  it("is renamed in the panel, keeping its address", async () => {
    const w = mountTrail({ trailUrl: TAISEN });
    await edit(w);
    const title = w.findAll("input")[1]!;
    await title.setValue("Taisen loop");
    await title.trigger("change");
    expect(w.emitted("change")!.at(-1)).toEqual([{ trailUrl: TAISEN, trailLabel: "Taisen loop" }]);
    await w.setProps({ hike: { trailUrl: TAISEN, trailLabel: "Taisen loop" } });
    expect(button(w, "Taisen loop").exists()).toBe(true);
  });

  it("comes off with Remove link, and not by Escape from an emptied field", async () => {
    const w = mountTrail({ trailUrl: TAISEN });
    await edit(w);
    url(w).element.value = "";
    await url(w).trigger("input");
    await url(w).trigger("keydown", { key: "Escape" });
    await nextTick();
    expect(w.find("input").exists()).toBe(false);
    expect(w.emitted("change")).toBeUndefined();
    await edit(w);
    await button(w, "Remove link").trigger("click");
    expect(w.emitted("change")).toEqual([[{}]]);
  });
});
