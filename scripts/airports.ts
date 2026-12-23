/**
 * The airports a trip's flights run between (server/utils/airports.ts), from Virtual Radar
 * Server's standing data (CC0, github.com/vradarserver/standing-data): each airport a route uses
 * that has a three-letter code.
 * Run on a checkout of it, now and then, for new airports: npx jiti scripts/airports.ts <folder>
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsv } from "../shared/exporters/csv";

const root = process.argv[2];
if (!root) throw new Error("Name the folder the standing data is in");
const read = (path: string) => {
  const [head = [], ...rows] = parseCsv(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  return rows.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
};
const files = (kind: string) => {
  const at = join(root, kind, "schema-01");
  return readdirSync(at, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".csv")).map((f) => join(at, f));
};

/** the city an airport is in, by its first name: "Arcata/Eureka", "Anqing, Anhui Province" */
const cityOf = (location: string) => location.split(/[/,]/)[0]!.trim();

const used = new Set<string>();
for (const f of files("routes"))
  for (const r of read(f)) for (const code of r.AirportCodes!.split("-")) used.add(code);
const airports = files("airports")
  .flatMap(read)
  .filter((a) => a.IATA && used.has(a.Code!))
  .map((a) => [a.IATA!, a.Name!, cityOf(a.Location!), Number(Number(a.Latitude).toFixed(4)), Number(Number(a.Longitude).toFixed(4))])
  .sort((a, b) => (a[0]! < b[0]! ? -1 : 1));

const rows = (list: unknown[]) => list.map((r) => `  ${JSON.stringify(r)}`).join(",\n");
writeFileSync("server/data/airports.json", `[\n${rows(airports)}\n]\n`);
console.log(`${airports.length} airports`);
