/** a place's time zone, as @photostructure/tz-lookup answers: its caller loads that, when a trip
 *  has a sunrise to say */
export type ZoneOf = (lat: number, lon: number) => string;

/** the zone at a point, or null before the lookup has loaded */
export function zoneAt(p: { lat: number; lon: number }, zoneOf: ZoneOf | null | undefined): string | null {
  try {
    return zoneOf?.(p.lat, p.lon) ?? null;
  } catch {
    return null;
  }
}
