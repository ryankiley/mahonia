// A gear row draws its maker, model and size as separate spans, each in its own ink. The
// gaps between them were margins, so the text itself had none: selecting a row on a
// shared My Gear page (/g) and copying it gave "DurstonX-Mid 2· Long". The gaps are real
// spaces now, and the name reads in the text the way it reads on screen.
import { afterEach, describe, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import VaultGearRow from "~/components/VaultGearRow.vue";
import type { VaultRowView } from "~~/shared/vault";

enableAutoUnmount(afterEach);

const entry = (over: Partial<VaultRowView>) =>
  ({ id: 1, name: "X-Mid 2", commonName: "Tent", weightMg: 820_000, ...over }) as VaultRowView;

const nameText = (over: Partial<VaultRowView>) =>
  mount(VaultGearRow, { props: { entry: entry(over), unit: "g", bare: true } }).get(".gear__name").element.textContent;

describe("a gear row's name, as text", () => {
  it("has a space between the maker and the model", () => {
    expect(nameText({ brand: "Durston" })).toBe("Durston X-Mid 2");
  });
  it("has a space before the size", () => {
    expect(nameText({ brand: "Durston", variant: "Long" })).toBe("Durston X-Mid 2 · Long");
  });
  it("has no stray space without a maker or a size", () => {
    expect(nameText({})).toBe("X-Mid 2");
  });
});
