// vaultNormKey remembers its answers (shared/vault.ts): the editor asks for every row's
// key after every edit, and folding the same few hundred names again each time was
// measurable work. A remembered answer has to be the answer, so what's pinned is that a
// key asked for again, before or after the memory has filled and been cleared, is the
// key the fold gives, which is what vault.test.ts pins the meaning of.
import { describe, expect, it } from "vitest";
import { vaultNormKey } from "~~/shared/vault";
import { foldForSearch } from "~~/shared/searchText";

const names: [string | null, string, string | null][] = [
  ["Zpacks", "Duplex", null],
  ["ZPACKS", "  duplex  ", null],
  ["Café Gear", "Crème Bag", "Large"],
  ["", "登山杖（裸杖）", null],
  [null, "Sawyer Squeeze", "Mini"],
];

describe("vaultNormKey, asked again", () => {
  it("answers a repeated question as the fold does", () => {
    for (const [brand, name, variant] of names) {
      const first = vaultNormKey(brand, name, variant);
      expect(first).toBe(foldForSearch([brand, name, variant].filter(Boolean).join(" ")));
      expect(vaultNormKey(brand, name, variant)).toBe(first);
    }
    expect(vaultNormKey("ZPACKS", "  duplex  ", null)).toBe(vaultNormKey("Zpacks", "Duplex", null));
  });

  it("still answers rightly after more names than it keeps have gone through", () => {
    const before = names.map(([b, n, v]) => vaultNormKey(b, n, v));
    for (let i = 0; i < 10_000; i++) {
      const name = `Item ${i} Ü`;
      expect(vaultNormKey("Brand", name, null)).toBe(foldForSearch(`Brand ${name}`));
    }
    expect(names.map(([b, n, v]) => vaultNormKey(b, n, v))).toEqual(before);
  });

  it("gives a nameless row no key, remembered or not", () => {
    expect(vaultNormKey("Zpacks", "   ", null)).toBe("");
    expect(vaultNormKey("Zpacks", null, "Large")).toBe("");
  });
});
