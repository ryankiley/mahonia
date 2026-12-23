import type { IconArt, IconNode } from "../app/utils/icon";

// How wide a glyph's art is, for SvgIcon's `trim`. Worked out here and written into the glyph's
// own file (trim-icons.ts), so the page has nothing to measure.

/** half a 1.5px line on a 20px glyph, in grid units: the ink reaches this far past its path */
const HALF_LINE = 0.9;
const round = (n: number) => Math.round(n * 100) / 100;
/** The art's left edge and its width on the 24 grid, its line's thickness included; a curve is
 *  read at points along it. The whole slot for a glyph drawn with an arc, which isn't read. */
export function artOf(icon: IconNode): IconArt {
  const xs: number[] = [];
  for (const [, a] of icon) {
    const r = +(a.r ?? a.rx ?? 0);
    if (a.cx) xs.push(+a.cx - r, +a.cx + r);
    if (a.width) xs.push(+a.x!, +a.x! + +a.width);
    let x = 0;
    for (const [, cmd, rest] of `${a.d}`.matchAll(/([A-Z])([^A-Z]*)/g)) {
      if (cmd === "A") return [0, 24];
      const n = rest!.match(/-?[\d.]+/g)?.map(Number) ?? [];
      const curve = cmd === "C";
      if (cmd !== "V")
        for (let i = 0; i < n.length; i += curve ? 6 : cmd === "H" ? 1 : 2) {
          const end = n[curve ? i + 4 : i]!;
          for (let t = 0, u; curve && (u = 1 - t); t += 1 / 16) xs.push(u ** 3 * x + 3 * u * t * (u * n[i]! + t * n[i + 2]!) + t ** 3 * end);
          xs.push((x = end));
        }
    }
  }
  const left = Math.min(...xs) - HALF_LINE;
  return [round(left), round(Math.max(...xs) + HALF_LINE - left)];
}
