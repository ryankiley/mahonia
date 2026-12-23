import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { IconNode } from "../app/utils/icon";
import * as central from "../app/icons/central/index";
import * as ours from "../app/icons/mahonia/index";
import { artOf } from "./iconArt";

// `npm run icons:trim`: writes every glyph's art (utils/icon.ts IconArt) into its own file.
// Run it after a glyph is added or redrawn; tests/icon.nuxt.test.ts fails until it has been.
const ART = String.raw`\[[-\d., ]+\]`;
const SETS = [
  // a new Central glyph has no art yet: it goes after the first part's attributes
  { dir: "app/icons/central", glyphs: central, at: (name: string) => new RegExp(String.raw`(${name}: IconNode = \[\["\w+",\{[^}]*\})(?:,${ART})?(?=\])`), art: (a: string) => `,[${a}]`, gap: "," },
  // ours take it as glyph()'s first argument
  { dir: "app/icons/mahonia", glyphs: ours, at: (name: string) => new RegExp(String.raw`(${name} = glyph\(\s*)${ART}`), art: (a: string) => `[${a}]`, gap: ", " },
];

for (const { dir, glyphs, at, art, gap } of SETS) {
  const files = readdirSync(dir).map((f) => `${dir}/${f}`);
  for (const [name, icon] of Object.entries(glyphs) as unknown as [string, IconNode][]) {
    const want = artOf(icon);
    if (String(icon[0]?.[2]) === String(want)) continue;
    const file = files.find((f) => at(name).test(readFileSync(f, "utf8")));
    if (file) writeFileSync(file, readFileSync(file, "utf8").replace(at(name), (_, before: string) => before + art(want.join(gap))));
    else console.error(`${name}: write its art by hand, [${want.join(", ")}]`);
  }
}
