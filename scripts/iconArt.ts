import type { IconArt, IconNode } from "../app/utils/icon";

// How wide a glyph's art is, which is how wide SvgIcon draws it. Worked out here and written
// into the glyph's own file (trim-icons.ts), so the page has nothing to measure.

/** half a 1.5px line on a 20px glyph, in grid units: the ink reaches this far past its path */
const HALF_LINE = 0.9;
const round = (n: number) => Math.round(n * 10) / 10;
/** Points along a round arc from (x, y), by the ends-to-centre sums in SVG's appendix B.2.4. */
function arcXs(x: number, y: number, [r = 0, , , large, sweep, ex = 0, ey = 0]: number[]): number[] {
  const [hx, hy] = [(x - ex) / 2, (y - ey) / 2];
  const half = Math.hypot(hx, hy);
  const radius = Math.max(r, half);
  const k = (large === sweep ? -1 : 1) * (Math.sqrt(radius ** 2 - half ** 2) / half);
  const [cx, cy] = [(x + ex) / 2 + k * hy, (y + ey) / 2 - k * hx];
  const from = Math.atan2(y - cy, x - cx);
  let turn = Math.atan2(ey - cy, ex - cx) - from;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  return Array.from({ length: 17 }, (_, i) => cx + radius * Math.cos(from + (turn * i) / 16));
}

/** The art's left edge and its width on the 24 grid, its line's thickness included; a curve is
 *  or an arc is read at points along it. */
export function artOf(icon: IconNode): IconArt {
  const xs: number[] = [];
  for (const [, a] of icon) {
    const r = +(a.r ?? a.rx ?? 0);
    if (a.cx) xs.push(+a.cx - r, +a.cx + r);
    if (a.width) xs.push(+a.x!, +a.x! + +a.width);
    let x = 0;
    let y = 0;
    for (const [, cmd, rest] of `${a.d}`.matchAll(/([A-Z])([^A-Z]*)/g)) {
      const n = rest!.match(/-?[\d.]+/g)?.map(Number) ?? [];
      if (cmd === "A") {
        xs.push(...arcXs(x, y, n));
        [x, y] = [n[5]!, n[6]!];
        continue;
      }
      const curve = cmd === "C";
      if (cmd !== "V")
        for (let i = 0; i < n.length; i += curve ? 6 : cmd === "H" ? 1 : 2) {
          const end = n[curve ? i + 4 : i]!;
          for (let t = 0, u; curve && (u = 1 - t); t += 1 / 16) xs.push(u ** 3 * x + 3 * u * t * (u * n[i]! + t * n[i + 2]!) + t ** 3 * end);
          xs.push((x = end));
        }
      if (cmd !== "H" && n.length) y = n.at(-1)!;
    }
  }
  const left = Math.min(...xs) - HALF_LINE;
  return [round(left), round(Math.max(...xs) + HALF_LINE - left)];
}
