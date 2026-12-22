// A hike's own trail link in the editor: always offered, set and named in
// the panel the list's own link uses (LinkCard, LinkPanel), read by its trail's name.
import { afterEach, describe, expect, it } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import HikeTrail from "~/components/HikeTrail.vue";

enableAutoUnmount(afterEach);
registerEndpoint("/api/trail-favicon", () => ({ dataUrl: null }));

const TAISEN = "https://www.alltrails.com/trail/japan/oita/mount-taisen";
const mountTrail = (hike = {}) => mount(HikeTrail, { props: { day: 2, hike }, attachTo: document.body });
const button = (w: VueWrapper, text: string) => w.findAll("button").find((b) => b.text() === text)!;
const url = (w: VueWrapper) => w.get<HTMLInputElement>("input[type=url]");
async function edit(w: VueWrapper) {
  await button(w, "Mount Taisen").trigger("click");
  await button(w, "Edit").trigger("click");
}

describe("a hike's trail link", () => {
  it("is offered with nothing being edited, and takes a bare address", async () => {
    const w = mountTrail();
    await button(w, "Add a trail link").trigger("click");
    await url(w).setValue("alltrails.com/trail/japan/oita/mount-taisen");
    await url(w).trigger("change");
    expect(w.emitted("change")![0]).toEqual([{ trailUrl: "https://alltrails.com/trail/japan/oita/mount-taisen", trailLabel: undefined }]);
  });

  it("keeps a refused address in its field with the reason", async () => {
    const w = mountTrail();
    await button(w, "Add a trail link").trigger("click");
    await url(w).setValue("not a link");
    await url(w).trigger("change");
    expect(url(w).element.value).toBe("not a link");
    expect(w.get('[role="alert"]').text()).toBe("That isn’t a link.");
    expect(w.emitted("change")).toBeUndefined();
  });

  it("reads as its trail, with the page a press away in the card", async () => {
    const w = mountTrail({ trailUrl: TAISEN });
    expect(button(w, "Mount Taisen").attributes("aria-expanded")).toBe("false");
    await button(w, "Mount Taisen").trigger("click");
    expect(button(w, "Mount Taisen").attributes("aria-expanded")).toBe("true");
    expect(w.get("a").attributes("href")).toBe(TAISEN);
    expect(w.get("a").attributes("rel")).toContain("ugc");
  });

  it("reads as its site where the address holds no name", () => {
    expect(button(mountTrail({ trailUrl: "https://www.strava.com/routes/3141592653589793" }), "Strava").exists()).toBe(true);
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
