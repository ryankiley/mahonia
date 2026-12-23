import type { PlaceHit } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";

/** Our own place search (server/api/places.get.ts, Photon behind it): places called `q`, leaning
 *  toward `near`, rounded to about a kilometer. `wide`: where a trip goes, so no streets. `air`: a flight's end, so airports by their
 *  codes too. */
export async function findPlaces(q: string, o: { near?: LatLon | null; wide?: boolean; air?: boolean; signal?: AbortSignal } = {}): Promise<PlaceHit[]> {
  const { near, wide, air, signal } = o;
  const { places } = await $fetch<{ places: PlaceHit[] }>("/api/places", {
    query: { q, ...(wide ? { wide: 1 } : {}), ...(air ? { air: 1 } : {}), ...(near ? { lat: near.lat.toFixed(2), lon: near.lon.toFixed(2) } : {}) },
    signal,
  });
  return places;
}
