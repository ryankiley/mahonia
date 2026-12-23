#!/usr/bin/env node
// Brotli bundle-budget gate. The product shaves grams; the site shaves bytes.
//
// Two lines, and neither is meant to move in a feature PR:
//
//   FIRST LOAD    the JS/CSS a visitor to the editor downloads before it is
//                 interactive, read from the assets the prerendered /e references.
//                 One cap, with room under it. Crossing it is a product conversation:
//                 shave, or decide the editor may be heavier and move the cap.
//   LARGEST CHUNK what a heavy dependency fails, wherever it lands. A lazy chunk
//                 never touches first load, so this is the only line that sees one.
//
// And one named exception to the second line, held to lines of its own: the trip map's
// renderer (MAP_CHUNKS, below).
//
// What a PR costs is not this script's job to argue. CI posts every PR's delta against
// main, by source (scripts/bundle-delta.mjs), and that comment is the record. The
// tripwire and the total backstop that used to sit beside the cap were re-anchored by
// almost every feature PR that touched them; their history, and the cap's, is in
// scripts/bundle-budget-ledger.md.
//
// It also checks that the framework chunk is still a leaf (see nuxt.config's vendor
// group for why a vendor chunk that imports app code is a boot crash).
//
// Run after `nuxt build`: `npm run build && npm run bundle-budget`. With
// `--report=<path>` it also writes the measurement as JSON, per file, and per source
// when the build carried hidden sourcemaps (CI's does: BUNDLE_MAPS=1, see nuxt.config).

import { readdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, gzipSync, constants } from "node:zlib";
import { kb } from "./bundleReport.mjs";

// 175 KB brotli, set 2026-11-25 at 161.6 measured. Of that, about 66 KB is the
// framework (vue, nuxt, vue-router, unhead, ofetch), which only a framework change
// moves. When it bites, the levers in order: a surface that only opens on a click goes
// Lazy; the account and My Gear machinery goes behind a signed-in check; an icon
// sprite as a static asset. Moved to 177 on 2026-12-08 at 175.3 measured, main at 174.7:
// the trip map's palette, by day and by night, is design tokens on every page (the
// ledger has the measurement). Moved to 178 on 2026-12-22 at 177.0 measured, main at 176.8:
// icons beside text are trimmed to their art, and the kept numbers used the last of the room.
const FIRST_LOAD_CAP_KB = 178;
// The framework chunk is 54. It has never moved, and shouldn't for a dependency.
const MAX_CHUNK_BUDGET_KB = 72;
// THE ONE EXCEPTION, by name: the trip map, drawn on the phone by MapLibre GL from vector
// tiles (2026-12-07). MapLibre was ruled out on the line above while the map was Leaflet's
// 36 KB over raster tiles; what changed is that the map became the thing a walker opens on the
// trail, and a raster one was soft on every phone and light only. It ships as one chunk with
// its contour plugin (nuxt.config's `maplibre` group) and a worker it starts, ~250 and ~122 KB
// brotli measured, and both are lazy: they load on the first map's mount (utils/mapKit.ts), so
// nobody making a packing list downloads either. Each is held to its own ceiling, a few KB over
// what it measured, so a MapLibre upgrade that grows it is a decision rather than a drift.
// Anything else that crosses 72 KB still fails, and so does either of these growing past its
// line. The weighing is in the wiki: projects/mahonia/route-map-basemap-2026-08-06.
const MAP_CHUNKS = [
  { name: "MapLibre and its contour plugin", file: /^maplibre\.[\w-]+\.js$/, capKb: 260 },
  { name: "MapLibre's worker", file: /^maplibre-gl-worker\.[\w-]+\.mjs$/, capKb: 130 },
];
const mapChunk = (f) => MAP_CHUNKS.find((c) => c.file.test(f));

// First build output that exists: node-server / static generate, or the Vercel
// preset. One root for both the chunks and the page firstLoadAssets reads, so the
// first-load ratchet can never be skipped, or paired with another build's chunks,
// because two lists of roots disagreed. (No dist/: that's a Nuxt 2 layout this repo
// can't produce.)
const root = [".output/public", ".vercel/output/static"].find((r) => existsSync(join(r, "_nuxt")));
if (!root) {
  console.error("✗ No build output found — run `npm run build` first.");
  process.exit(1);
}
const dir = join(root, "_nuxt");
// Nitro's prerender does not fail the build when a page fails, so a build can finish
// without /e. Without the page there is no first load to hold to the cap.
const editorPage = join(root, "e/index.html");
if (!existsSync(editorPage)) {
  console.error(`✗ ${editorPage} is not in the build output — the prerender of /e failed, so the first load can't be measured. See the build log.`);
  process.exit(1);
}

const brotli = (buf) =>
  brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;

/**
 * The assets the editor's first load pulls — read from the prerendered /e HTML,
 * which is exactly what the browser fetches before the app is interactive.
 *
 * BLOCKING REFS ONLY. The HTML points at files in two quite different voices:
 * <script src>, rel="modulepreload", rel="stylesheet" and rel="preload" mean
 * "I can't start without this"; rel="prefetch" means "fetch this at idle,
 * later, in case it's wanted". Only the first kind is first load.
 *
 * This used to be one regex over the whole document, which counted both — 15
 * prefetched files, ~11 KB brotli, among them VaultPane.css, ImportModal.css and
 * CatalogCorrectionModal.css. That contradicted this file's own header (lazy panes
 * and modals belong to the TOTAL backstop) and, worse, inverted the incentive the
 * split exists to create: making the vault pane lazy is supposed to move its weight
 * off the ratchet, but with its prefetch still counted it earned nothing, and every
 * KB the lazy pane grew was billed to first load anyway.
 */
function firstLoadAssets() {
  const html = readFileSync(editorPage, "utf8");
  const assets = new Set();
  const add = (href) => href && assets.add(href);
  const asset = (tag) => (tag.match(/\/_nuxt\/([A-Za-z0-9_.-]+\.(?:js|css))/) || [])[1];
  for (const [tag] of html.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)) add(asset(tag));
  for (const [tag] of html.matchAll(/<link\b[^>]*>/g)) {
    const rel = (tag.match(/\brel="([^"]+)"/) || [])[1] || "";
    if (rel === "modulepreload" || rel === "stylesheet" || rel === "preload") add(asset(tag));
  }
  return assets;
}

// .mjs too: MapLibre's worker is one, emitted as an asset rather than a chunk
const files = readdirSync(dir).filter((f) => /\.(m?js|css)$/.test(f));
const firstLoad = firstLoadAssets();
let totalRaw = 0;
let totalBr = 0;
let totalGz = 0;
const rows = [];
for (const f of files) {
  const buf = readFileSync(join(dir, f));
  const br = brotli(buf);
  const gz = gzipSync(buf, { level: 9 }).length;
  totalRaw += buf.length;
  totalBr += br;
  totalGz += gz;
  rows.push({ f, buf, raw: buf.length, br, first: firstLoad.has(f) });
}
rows.sort((a, b) => b.br - a.br);

const firstBr = rows.filter((r) => r.first).reduce((n, r) => n + r.br, 0);
const firstBrKb = firstBr / 1024;
// the largest chunk the 72 KB line holds: every one but the map's, which have lines of their own
const maxChunk = rows.find((r) => !mapChunk(r.f)) ?? { f: "—", br: 0 };
const maxChunkBrKb = maxChunk.br / 1024;

/**
 * Where the bytes come from, by source — when the build carried hidden client
 * sourcemaps (BUNDLE_MAPS=1 → nuxt.config's sourcemap.client). Chunk names are
 * hashes, so a per-file delta says "the 29 KB chunk grew 1.1 KB", which is nothing;
 * a per-source one says "ItemRow.vue +0.8, the icon set +0.3", which is something a
 * reviewer can act on. Hidden maps leave the JS byte-identical, so the numbers above
 * don't move with them (a local build without maps simply reports no attribution).
 *
 * EVERY BYTE IS CHARGED TO SOMETHING, so the rows sum to the totals they explain:
 * a mapped chunk's segments go to their source files, the bytes before a line's
 * first segment and on lines with no segment (the `import{…}from` headers and the
 * preload tables the bundler writes, which grow with the chunk graph) to "(glue)",
 * a CSS file to `css:<its stem>` (a .css has no map, but its name is stable across
 * hashes), and a script with no map to "(unmapped chunk)". Without this the receipt
 * could say "+1.5 KB" up top and "nothing moved" underneath — the CSS-only change.
 *
 * A source's brotli is estimated at its chunk's own compression ratio — an
 * estimate, and a fair one: a file compresses about the same whichever chunk it
 * lands in. Each chunk is walked once; first-load and total are two sums over it.
 */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function vlq(str) {
  const out = [];
  let shift = 0;
  let value = 0;
  for (const ch of str) {
    let digit = B64.indexOf(ch);
    const more = digit & 32;
    digit &= 31;
    value += digit << shift;
    if (more) {
      shift += 5;
      continue;
    }
    out.push(value & 1 ? -(value >> 1) : value >> 1);
    value = 0;
    shift = 0;
  }
  return out;
}

// A source path → the name a reviewer reads. node_modules collapse to the package;
// the repo's own files keep their path from the repo root; the bundler's virtual
// modules and Nuxt's generated ones are "(virtual)". Matched anywhere in the path,
// not at its start: a source is usually `../../app/…`, but a build whose
// node_modules is a symlink (a scratch worktree) records the absolute target.
function sourceName(s) {
  if (s.startsWith("(") || s.startsWith("css:")) return s;
  const pkg = s.match(/node_modules\/(?:\.cache\/[^/]+\/)?((?:@[^/]+\/)?[^/]+)/);
  if (pkg) return `npm:${pkg[1]}`;
  if (/^virtual:|^\0|^#|(?:^|\/)\.nuxt\//.test(s)) return "(virtual)";
  const own = s.replace(/\?.*$/, "").replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
  // an absolute path outside the repo we can't place: keep its last three segments
  return own.startsWith("/") ? own.split("/").slice(-3).join("/") : own;
}

// bytes per source for ONE built file, at that file's compression ratio
function chunkSources(r) {
  const ratio = r.br / r.raw;
  const out = new Map();
  const charge = (src, raw) => out.set(src, (out.get(src) ?? 0) + raw * ratio);
  if (r.f.endsWith(".css")) {
    charge(`css:${r.f.replace(/\.[A-Za-z0-9_-]{8}\.css$/, "")}`, r.raw);
    return { sources: out, mapped: false };
  }
  const mapPath = join(dir, r.f + ".map");
  if (!existsSync(mapPath)) {
    charge("(unmapped chunk)", r.raw);
    return { sources: out, mapped: false };
  }
  const map = JSON.parse(readFileSync(mapPath, "utf8"));
  if (typeof map.mappings !== "string" || !Array.isArray(map.sources)) throw new Error(`${r.f}.map has no mappings`);
  const lines = r.buf.toString("utf8").split("\n");
  let srcIdx = 0;
  map.mappings.split(";").forEach((line, li) => {
    const lineLen = (lines[li] ?? "").length + 1;
    const cols = [];
    let genCol = 0;
    for (const seg of line.split(",")) {
      if (!seg) continue;
      const v = vlq(seg);
      genCol += v[0];
      if (v.length >= 4) srcIdx += v[1];
      cols.push({ col: genCol, src: v.length >= 4 ? map.sources[srcIdx] : null });
    }
    // the run before the first segment — or the whole line, when it has none
    charge("(glue)", Math.min(cols.length ? cols[0].col : lineLen, lineLen));
    for (let i = 0; i < cols.length; i++) {
      const end = i + 1 < cols.length ? cols[i + 1].col : lineLen;
      charge(cols[i].src ?? "(glue)", Math.max(0, end - cols[i].col));
    }
  });
  return { sources: out, mapped: true };
}

/**
 * { firstLoadSources, totalSources } — each a name → brotli-bytes map sorted by
 * size, or both null when no chunk carried a map (a build without BUNDLE_MAPS).
 *
 * NEVER THE GATE'S PROBLEM. A map that won't parse, or a shape this walker doesn't
 * expect, costs the receipt its per-source rows and nothing else: the budget is
 * decided on the files' own bytes, above, and the report is still written. Before
 * this a broken map on a push to main failed the check and uploaded no baseline.
 */
function attribute() {
  try {
    const first = new Map();
    const total = new Map();
    let mapped = false;
    for (const r of rows) {
      const c = chunkSources(r);
      mapped ||= c.mapped;
      for (const [src, br] of c.sources) {
        const name = sourceName(src);
        total.set(name, (total.get(name) ?? 0) + br);
        if (r.first) first.set(name, (first.get(name) ?? 0) + br);
      }
    }
    if (!mapped) return { firstLoadSources: null, totalSources: null };
    const sorted = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v)]));
    return { firstLoadSources: sorted(first), totalSources: sorted(total) };
  } catch (e) {
    console.warn(`  ! per-source attribution skipped: ${e.message}\n`);
    return { firstLoadSources: null, totalSources: null };
  }
}

const reportPath = (process.argv.find((a) => a.startsWith("--report=")) ?? "").slice(9);
if (reportPath) {
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        firstLoad: firstBr,
        total: totalBr,
        maxChunk: { file: maxChunk.f, br: maxChunk.br },
        budgets: { firstLoad: FIRST_LOAD_CAP_KB, maxChunk: MAX_CHUNK_BUDGET_KB },
        // `raw` beside `br`: the uncompressed size is the one figure the compressor
        // can't move, and the receipt reads it to tell a PR's bytes from brotli's own
        // variance (bundle-delta.mjs, "compression noise")
        files: rows.map((r) => ({ file: r.f, br: r.br, raw: r.raw, first: r.first })),
        // bytes by source on the first load, and across every chunk — both brotli
        ...attribute(),
      },
      null,
      2,
    ) + "\n",
  );
}

console.log(`Client bundle (${files.length} files from ${dir}):`);
for (const r of rows.slice(0, 8)) {
  console.log(
    `  ${(r.first ? "▸ " : "  ") + r.f.padEnd(28)} ${(kb(r.raw) + "KB").padStart(9)} raw → ${(kb(r.br) + "KB").padStart(8)} br`,
  );
}
if (rows.length > 8) console.log(`  …and ${rows.length - 8} more`);
console.log("");
console.log(`  (▸ = on the editor's first load)`);
console.log("");
console.log(`  FIRST LOAD   : ${kb(firstBr)} KB brotli  (cap ${FIRST_LOAD_CAP_KB} KB)  ← what every visitor downloads`);
console.log(`  total raw    : ${kb(totalRaw)} KB`);
console.log(`  total gzip   : ${kb(totalGz)} KB`);
console.log(`  total brotli : ${kb(totalBr)} KB`);
console.log(
  `  largest chunk: ${kb(maxChunk.br)} KB brotli — ${maxChunk.f}  (budget ${MAX_CHUNK_BUDGET_KB} KB)`,
);
for (const r of rows) {
  const c = mapChunk(r.f);
  if (c) console.log(`  the map      : ${kb(r.br)} KB brotli — ${r.f}  (its own line, ${c.capKb} KB)`);
}
if (reportPath) console.log(`  report       : ${reportPath}`);
console.log("");

const failures = [];
// The framework chunk (`vendor`, named in nuxt.config's chunkFileNames) must stay a
// LEAF. It is cut from the boot graph without capturing dependencies, on the promise
// that nothing in it imports app code; a node_modules module on the boot path that
// reaches for #app or #imports would break that promise, land here, and make this
// chunk and the boot chunk import each other — and a circular pair can evaluate app
// code before the vue bindings it reads exist, which is a ReferenceError on every
// page's first paint. No test runs the built bundle, so this is the only place that
// would see it before a deploy.
const vendor = files.find((f) => /^vendor\./.test(f));
if (!vendor) failures.push("no vendor.*.js chunk — the framework chunk lost its name (see nuxt.config chunkFileNames)");
else {
  const vendorImports = [...readFileSync(join(dir, vendor), "utf8").matchAll(/\b(?:from|import)\s*["']\.\/([^"']+)["']/g)].map((m) => m[1]);
  if (vendorImports.length)
    failures.push(`vendor chunk ${vendor} imports ${vendorImports.join(", ")} — it must be a leaf (see nuxt.config's vendor group)`);
}
if (firstBrKb > FIRST_LOAD_CAP_KB)
  failures.push(
    `first load ${kb(firstBr)} KB is over the ${FIRST_LOAD_CAP_KB} KB cap. The PR's bundle comment says what grew. Shave it here (the levers are beside the constant), or decide the editor may be heavier and move the cap`,
  );
if (maxChunkBrKb > MAX_CHUNK_BUDGET_KB)
  failures.push(
    `largest chunk ${kb(maxChunk.br)} KB > ${MAX_CHUNK_BUDGET_KB} KB budget (${maxChunk.f})`,
  );
for (const r of rows) {
  const c = mapChunk(r.f);
  if (c && r.br / 1024 > c.capKb)
    failures.push(`${c.name}, ${kb(r.br)} KB, is over its ${c.capKb} KB line (${r.f}). See MAP_CHUNKS for why it has one`);
}

if (failures.length) {
  console.error("✗ Over budget:");
  for (const m of failures) console.error(`  - ${m}`);
  console.error("\n  See scripts/bundle-budget.mjs for what each line is for.");
  process.exit(1);
}
console.log(
  `✓ Within budget: first load ${kb(firstBr)}/${FIRST_LOAD_CAP_KB} KB, largest chunk ${kb(maxChunk.br)}/${MAX_CHUNK_BUDGET_KB} KB, total ${kb(totalBr)} KB; ${vendor} is a leaf.`,
);
