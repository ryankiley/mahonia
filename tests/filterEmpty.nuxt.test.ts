// The line where a person's filter empties the list: "Nothing is Sam’s yet." For a
// person named Me it was "Nothing is Me’s yet" (2026-12-20 walkthrough).
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import FilterEmpty from "~/components/FilterEmpty.vue";

enableAutoUnmount(afterEach);

const said = (name: string) => mount(FilterEmpty, { props: { name } }).get("p").text().replace(/\s*Show everyone$/, "");

describe("an emptied person's filter", () => {
  it("says whose nothing is, and mine for Me", () => {
    expect(said("Sam")).toBe("Nothing is Sam’s yet.");
    expect(said(" me ")).toBe("Nothing is mine yet.");
    expect(said("Mel")).toBe("Nothing is Mel’s yet.");
  });
});
