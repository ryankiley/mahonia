import type { ZoneOf } from "~~/shared/flights";

// The time zone at a point, for a trip's sunrises and its flights: one table for every view,
// loaded once, when something first has a zone to ask for.
export const zoneOf = shallowRef<ZoneOf | null>(null);
let zonesLoading: Promise<void> | null = null;
export function loadZones() {
  zonesLoading ??= import("@photostructure/tz-lookup").then((m) => {
    zoneOf.value = (m.default ?? m) as ZoneOf;
  });
  return zonesLoading;
}
