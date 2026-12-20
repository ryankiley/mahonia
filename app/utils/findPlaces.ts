import type { PlaceHit } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";

/** Our own place search (server/api/places.get.ts, Photon behind it): places called `q`, leaning
 *  toward `near`, rounded to about a kilometer. */
export async function findPlaces(q: string, o: { near?: LatLon | null; signal?: AbortSignal } = {}): Promise<PlaceHit[]> {
  const { near, signal } = o;
  const { places } = await $fetch<{ places: PlaceHit[] }>("/api/places", {
    query: { q, ...(near ? { lat: near.lat.toFixed(2), lon: near.lon.toFixed(2) } : {}) },
    signal,
  });
  return places;
}
