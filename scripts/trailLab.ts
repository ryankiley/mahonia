// The trail engine against the live map tiles, for measuring by hand. Not run in CI: it
// fetches from OpenFreeMap.
//
//   npm run trail:lab -- ~/Downloads/Tour_du_Mont_Blanc_TMB.gpx
//
// Reads a route file, fetches the tiles along it once, and matches four lines onto them: the
// file's own line (a planner's GPX sits on the trail already, so it should come back nearly
// whole), a simulated watch recording of it (5 m of wander), and two pencil sketches of it
// (corners cut to 60 m and 120 m, wobbling 20 m and 35 m). Each is scored against the file's
// line: how much of the matched line lies on it, and how much of it the match covers.
import { readFileSync } from "node:fs";
import { MAP_STYLE_ORIGIN } from "../config/security";
import { readRouteFile } from "../shared/gpx";
import type { LatLon } from "../shared/routeCodec";
import { readXmlTree } from "../server/utils/xmlTree";
import { fromGlobal, metresPerUnit, tilesAlong, toGlobal, unitsToM } from "../shared/trails/grid";
import { fetchTiles, tileTemplate } from "../shared/trails/tiles";
import { buildNetwork } from "../shared/trails/network";
import { matchLine, SKETCH, TRACK, type MatchPreset } from "../shared/trails/match";
import { MIN_COVERAGE } from "../shared/trails/limits";

const file = process.argv[2];
if (!file) {
  console.error("usage: npm run trail:lab -- <route file>");
  process.exit(1);
}
const read = await readRouteFile(new Blob([readFileSync(file)]), readXmlTree);
if (read === "too-big") throw new Error("file over the limit");
const route: LatLon[] = read.points.map((p) => ({ lat: p.lat, lon: p.lon }));

// --- the line in global units, and lines made from it -------------------------------------
type Pt = [number, number];
const G: Pt[] = route.map(toGlobal);
const lenM = (P: Pt[]) => P.slice(1).reduce((s, q, i) => s + unitsToM(P[i]![0], P[i]![1], q[0], q[1]), 0);
const km = (P: Pt[]) => (lenM(P) / 1000).toFixed(2);

function resample(P: Pt[], stepM: number): Pt[] {
  const out: Pt[] = [P[0]!];
  let carry = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1]!;
    const b = P[i]!;
    const L = unitsToM(a[0], a[1], b[0], b[1]);
    let d = stepM - carry;
    while (d <= L) {
      out.push([a[0] + ((b[0] - a[0]) * d) / L, a[1] + ((b[1] - a[1]) * d) / L]);
      d += stepM;
    }
    carry = L - (d - stepM);
  }
  out.push(P[P.length - 1]!);
  return out;
}

function simplify(P: Pt[], tolM: number): Pt[] {
  const keep = new Uint8Array(P.length);
  keep[0] = keep[P.length - 1] = 1;
  const stack: [number, number][] = [[0, P.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = 0;
    let at = -1;
    for (let i = lo + 1; i < hi; i++) {
      const d = toSegM(P[i]!, P[lo]!, P[hi]!);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at !== -1 && worst > tolM) {
      keep[at] = 1;
      stack.push([lo, at], [at, hi]);
    }
  }
  return P.filter((_, i) => keep[i]);
}

function toSegM(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) * metresPerUnit(p[1]);
}

let seed = 7;
const rnd = () => {
  seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
  return seed / 2 ** 32;
};
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

/** A watch's fix: wandering about the true line, correlated over ~20 samples. */
function recording(sigmaM: number): Pt[] {
  const phi = Math.exp(-1 / 20);
  const q = sigmaM * Math.sqrt(1 - phi * phi);
  let ex = 0;
  let ey = 0;
  return resample(G, 1.3).map((p) => {
    ex = phi * ex + q * gauss();
    ey = phi * ey + q * gauss();
    const m = metresPerUnit(p[1]);
    return [p[0] + ex / m, p[1] + ey / m];
  });
}

/** A line drawn by hand over the route: corners cut to `tolM`, wobbling `wobbleM`. */
function pencil(tolM: number, wobbleM: number): Pt[] {
  const rough = resample(simplify(G, tolM), 10);
  const ph = rnd() * 6;
  const ph2 = rnd() * 6;
  let s = 0;
  return rough.map((p, i) => {
    if (i) s += unitsToM(rough[i - 1]![0], rough[i - 1]![1], p[0], p[1]);
    const m = metresPerUnit(p[1]);
    return [p[0] + (wobbleM * Math.sin(s / 180 + ph)) / m, p[1] + (wobbleM * Math.sin(s / 230 + ph2)) / m];
  });
}

/** The share of `from`'s length within `limM` of `to`, by a grid over `to`'s segments. */
function within(from: Pt[], to: Pt[], limM: number): string {
  const cell = 256;
  const grid = new Map<string, number[]>();
  for (let j = 1; j < to.length; j++) {
    const a = to[j - 1]!;
    const b = to[j]!;
    for (let cx = Math.floor(Math.min(a[0], b[0]) / cell) - 1; cx <= Math.floor(Math.max(a[0], b[0]) / cell) + 1; cx++)
      for (let cy = Math.floor(Math.min(a[1], b[1]) / cell) - 1; cy <= Math.floor(Math.max(a[1], b[1]) / cell) + 1; cy++) {
        const k = `${cx},${cy}`;
        const list = grid.get(k);
        if (list) list.push(j);
        else grid.set(k, [j]);
      }
  }
  let on = 0;
  let all = 0;
  for (let i = 1; i < from.length; i++) {
    const a = from[i - 1]!;
    const b = from[i]!;
    const seg = unitsToM(a[0], a[1], b[0], b[1]);
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let best = Infinity;
    for (const j of grid.get(`${Math.floor(mid[0] / cell)},${Math.floor(mid[1] / cell)}`) ?? [])
      best = Math.min(best, toSegM(mid, to[j - 1]!, to[j]!));
    all += seg;
    if (best <= limM) on += seg;
  }
  return `${((100 * on) / all).toFixed(1)}%`;
}

// --- the tiles, once ------------------------------------------------------------------------
let tiles = 0;
let bytes = 0;
const counting: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (String(input).endsWith(".pbf")) {
    tiles++;
    bytes += Number(res.headers.get("content-length") ?? 0);
  }
  return res;
};
const t0 = performance.now();
// the tiles along the line, read once and matched four times over (the service's own steps,
// shared/trails/service.ts, without its caches)
const template = await tileTemplate(MAP_STYLE_ORIGIN, counting);
const net = buildNetwork((await fetchTiles(template, tilesAlong(route, SKETCH.reachM + 100), counting)).flat());
console.log(
  `${file.split("/").pop()}: ${km(G)} km, ${route.length} points | ${tiles} tiles, ${(bytes / 1e6).toFixed(1)} MB on the wire,` +
    ` read and built in ${((performance.now() - t0) / 1000).toFixed(1)} s | network ${net.n} nodes`,
);

const cases: [string, Pt[], MatchPreset][] = [
  ["the file's own line", G, TRACK],
  ["a recording of it, 5 m wander", recording(5), TRACK],
  ["pencil, corners cut to 60 m, ±20 m", pencil(60, 20), SKETCH],
  ["pencil, corners cut to 120 m, ±35 m", pencil(120, 35), SKETCH],
];
for (const [label, input, preset] of cases) {
  const t = performance.now();
  const m = matchLine(
    net,
    input.map(([x, y]) => fromGlobal(x, y)),
    preset,
  );
  const ms = performance.now() - t;
  const out: Pt[] = m.points.map(toGlobal);
  const off = m.stretches.filter((s) => !s.onTrail);
  console.log(
    `\n${label}\n  input ${km(input)} km, on the file's line ${within(input, G, 25)}` +
      `\n  matched ${km(out)} km in ${(ms / 1000).toFixed(2)} s, coverage ${(100 * m.coverage).toFixed(1)}%` +
      `${m.coverage < MIN_COVERAGE ? " (under the bar: the file's line would be kept)" : ""}` +
      `\n  of the matched line on the file's line (≤25 m): ${within(out, G, 25)}; of the file's line covered: ${within(G, out, 25)}` +
      `\n  ${off.length} stretches kept as drawn, ${(off.reduce((s, x) => s + lenM(x.points.map(toGlobal)), 0) / 1000).toFixed(2)} km`,
  );
}
