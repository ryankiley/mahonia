import { mountSuspended } from "@nuxt/test-utils/runtime";
import { describe, expect, it } from "vitest";
import NoteField from "~/components/NoteField.vue";

const mount = (value?: string) => mountSuspended(NoteField, { props: { value, label: "Note", voice: "item__note" } });

describe("a trip note's field", () => {
  it("links the address and the number in the note's own words, as typed", async () => {
    const w = await mount("Book at refuges.info/en or 06 12 34 56 78.");
    const [web, tel] = w.findAll("a");
    expect(web!.text()).toBe("refuges.info/en");
    expect(web!.attributes("href")).toBe("https://refuges.info/en");
    expect(tel!.attributes("href")).toMatch(/^tel:/);
    expect(w.get(".notefield__copy").element.textContent).toBe("Book at refuges.info/en or 06 12 34 56 78.");
    expect(w.find("svg").exists()).toBe(false);
  });

  it("follows the text while it is typed, and gives up the copy with the last link", async () => {
    const w = await mount("Cash only");
    expect(w.find(".notefield__copy").exists()).toBe(false);
    await w.get("textarea").setValue("See www.refuges.info");
    expect(w.get("a").text()).toBe("www.refuges.info");
    await w.get("textarea").setValue("See");
    expect(w.find("a").exists()).toBe(false);
    expect(w.get("textarea").element.value).toBe("See");
  });

  it("takes a note changed from outside", async () => {
    const w = await mount("Cash only");
    await w.setProps({ value: "refuges.info" });
    expect(w.get("textarea").element.value).toBe("refuges.info");
    expect(w.get("a").attributes("href")).toBe("https://refuges.info/");
  });
});
