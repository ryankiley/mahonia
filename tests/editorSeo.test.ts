// The editor's social card names a list by its title, and a list never named not at all.
import { describe, expect, it } from "vitest";
import { editorSeo } from "~/utils/editorSeo";

describe("the editor's card, by the list's title", () => {
  it("names a list by its title, a copy's as the copy is called", () => {
    expect(editorSeo(" Lost Coast ", null).name).toBe("Lost Coast");
    expect(editorSeo("Lost Coast (copy)", null).name).toBe("Lost Coast (copy)");
  });

  it("names no list never named, nor a copy of one", () => {
    for (const title of [undefined, "", "Untitled list", "Untitled list (copy)", "Untitled list (copy) (copy)"]) expect(editorSeo(title, null).name).toBe("");
  });
});
