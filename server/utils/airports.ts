import rows from "../data/airports.json";
import { haversineM } from "../../shared/routeCodec";
import type { PlaceHit } from "../../shared/places";
import type { LatLon } from "../../shared/polyline";

// THE AIRPORTS A FLIGHT RUNS BETWEEN, by code: Virtual Radar Server's standing data, gathered by
// its users and public domain (CC0), kept here (scripts/airports.ts).

type Row = [iata: string, name: string, city: string, lat: number, lon: number];
const AIRPORTS = rows as Row[];
/** an airport's own point and the map's are up to a runway or two apart */
const NEAR_M = 4_000;
/** the code and city of the airport at a point, the nearest where two are in reach */
export function airportAt(at: LatLon): { code: string; city: string } | undefined {
  let best: { code: string; city: string; m: number } | undefined;
  for (const [code, , city, lat, lon] of AIRPORTS) {
    if (Math.abs(lat - at.lat) > 0.1) continue;
    const m = haversineM(at, { lat, lon });
    if (m <= NEAR_M && m < (best?.m ?? Infinity)) best = { code, city, m };
  }
  return best && { code: best.code, city: best.city };
}
/** a flight's place menu: the airport a code names first, and the code and city of each other that is one */
export function withAirports(q: string, places: PlaceHit[], limit: number): PlaceHit[] {
  const coded = places.map((p) => (p.category === "Aerodrome" ? { ...p, ...airportAt(p) } : p));
  const row = AIRPORTS.find(([iata]) => iata === q.toUpperCase());
  if (!row) return coded.slice(0, limit);
  const [code, name, city, lat, lon] = row;
  const named: PlaceHit = { name, detail: [code, city].filter(Boolean).join(" · "), lat, lon, kind: "departure", code, city };
  return [named, ...coded.filter((p) => p.code !== code)].slice(0, limit);
}
