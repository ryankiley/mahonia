// A hike's own trail link in the editor: offered while its row is edited, read as a link
// once it has one, and only taken off by an address emptied or Remove.
import { afterEach, describe, expect, it } from "vitest";
import { registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import HikeTrailField from "~/components/HikeTrailField.vue";

enableAutoUnmount(afterEach);
registerEndpoint("/api/trail-favicon", () => ({ dataUrl: null }));

const TAISEN = "https://www.alltrails.com/trail/japan/oita/mount-taisen";
const mountField = (hike = {}, active = false) => mount(HikeTrailField, { props: { day: 2, hike, active }, attachTo: document.body });
const URL_FIELD = 'input[aria-label="Trail link for the hike on day 2"]';

describe("a hike's trail link", () => {
  it("is offered only while the row is edited, and takes a bare address", async () => {
    const w = mountField();
    expect(w.find("input").exists()).toBe(false);
    await w.setProps({ active: true });
    await w.get(URL_FIELD).setValue("alltrails.com/trail/japan/oita/mount-taisen");
    await w.get(URL_FIELD).trigger("keydown", { key: "Enter" });
    expect(w.emitted("change")).toEqual([[{ trailUrl: "https://alltrails.com/trail/japan/oita/mount-taisen", trailLabel: undefined }]]);
  });

  it("keeps a refused address in its field with the reason, after the row is left", async () => {
    const w = mountField({}, true);
    await w.get(URL_FIELD).setValue("not a link");
    await w.get(URL_FIELD).trigger("focusout");
    await w.setProps({ active: false });
    expect(w.get<HTMLInputElement>(URL_FIELD).element.value).toBe("not a link");
    expect(w.get('[role="alert"]').text()).toBe("That isn’t a link.");
    expect(w.emitted("change")).toBeUndefined();
  });

  it("reads as a link named for its site, and changes nothing when edited and left", async () => {
    const w = mountField({ trailUrl: TAISEN });
    expect(w.get("a").attributes("href")).toBe(TAISEN);
    expect(w.get("a").text()).toBe("AllTrails");
    await w.get('button[aria-label^="Edit"]').trigger("click");
    await w.get(URL_FIELD).trigger("focusout");
    expect(w.find("a").exists()).toBe(true);
    // Escape, and the field's own leaving after it, are "never mind"
    await w.get('button[aria-label^="Edit"]').trigger("click");
    await w.get(URL_FIELD).setValue("");
    await w.get(URL_FIELD).trigger("keydown", { key: "Escape" });
    expect(w.emitted("change")).toBeUndefined();
  });

  it("is renamed, and taken off by an emptied address", async () => {
    const w = mountField({ trailUrl: TAISEN });
    await w.get('button[aria-label^="Edit"]').trigger("click");
    await w.get('input[aria-label^="Name for the trail link"]').setValue("Taisen loop");
    await w.get(URL_FIELD).trigger("keydown", { key: "Enter" });
    expect(w.emitted("change")).toEqual([[{ trailUrl: TAISEN, trailLabel: "Taisen loop" }]]);
    await w.get('button[aria-label^="Edit"]').trigger("click");
    await w.get(URL_FIELD).setValue("");
    await w.get(URL_FIELD).trigger("keydown", { key: "Enter" });
    expect(w.emitted("change")![1]).toEqual([{}]);
  });
});
