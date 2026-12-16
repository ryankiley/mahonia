import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { straightApostrophes } from "./helpers/apostrophes";
import { ROOT, walkSources } from "./helpers/sources";

// Text a person reads takes the curly apostrophe, ’, never the typewriter ' (Ryan, 2026-12-16,
// for all his projects). That covers the app, emails, error messages and what the connector
// tells an assistant, which it quotes. A pattern that reads typed text takes both marks.

// The catalog writes its fit labels with the straight mark ("Women's") in every seed row, so
// the code that produces them does too: they are data, matched as stored.
const EXCEPT = new Set(["server/utils/catalogSizes.ts"]);

describe("copy takes the curly apostrophe", () => {
  it("has no straight apostrophe between letters", () => {
    const hits: string[] = [];
    for (const f of walkSources(["app", "server", "shared"], ["ts", "vue"])) {
      if (EXCEPT.has(f.slice(ROOT.length))) continue;
      const src = readFileSync(f, "utf8");
      for (const at of straightApostrophes(f, src)) {
        const line = src.slice(0, at).split("\n").length;
        hits.push(`${f.slice(ROOT.length)}:${line}  ${src.split("\n")[line - 1]!.trim().slice(0, 100)}`);
      }
    }
    expect(hits, "write ’ (a pattern for typed text takes [’'])").toEqual([]);
  });

  it("reads strings and template text, not comments, patterns or code", () => {
    const vue = `<template><p>It's here</p><code>a='b'</code><Row label="Ryan's" /></template>
<script setup lang="ts">
// it's a comment
const a = "don't";
const re = /women'?s/;
throw createError({ statusMessage: "isn't" });
</script>`;
    const found = straightApostrophes("x.vue", vue).map((i) => vue.slice(i - 3, i + 2));
    expect(found.sort()).toEqual([">It's", "don't", "yan's"]);
  });
});
