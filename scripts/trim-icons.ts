import { readFileSync, writeFileSync } from "node:fs";
import type { IconNode } from "../app/utils/icon";
import * as central from "../app/icons/central/index";
import * as ours from "../app/icons/mahonia/index";
import { artOf } from "./iconArt";

// `npm run icons:trim -- IconMapPin StairsGlyph`: writes the art of the glyphs named, and of
// every glyph that already has it, into its own file (utils/icon.ts IconArt). Run it when a
// glyph is first drawn with `trim`, or when a trimmed one is redrawn.
const ART = String.raw`(?:, ?\[[-\d., ]+\])?`;
const SETS = [
  { dir: "app/icons/central", glyphs: central, first: new RegExp(String.raw`(= \[\["\w+",\{[^}]*\})${ART}(?=\])`), gap: "," },
  { dir: "app/icons/mahonia", glyphs: ours, first: new RegExp(String.raw`(= glyph\(\s*line\("[^"]*")${ART}(?=\))`), gap: ", " },
];

const asked = new Set(process.argv.slice(2));
for (const { dir, glyphs, first, gap } of SETS)
  for (const [name, icon] of Object.entries(glyphs) as unknown as [string, IconNode][]) {
    const named = asked.delete(name);
    if (!named && !icon[0]?.[2]) continue;
    const file = `${dir}/${name}.ts`;
    const src = readFileSync(file, "utf8");
    const art = `[${artOf(icon).join(gap)}]`;
    if (first.test(src)) writeFileSync(file, src.replace(first, (_, part: string) => part + gap + art));
    else console.error(`${file}: write its art by hand, ${art}`);
  }
if (asked.size) {
  console.error(`No such glyph: ${[...asked].join(", ")}`);
  process.exitCode = 1;
}
