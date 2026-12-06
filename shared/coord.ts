// A place's coordinate: what is kept of it and whether it is one. Its own module because
// shared/ops.ts, on every editor's first load, needs these two and nothing else of
// shared/places.ts (the place search's bias, the kind words and their regexes).

/** A coordinate rounded to 5 places, about a metre: what a place keeps. */
export function storedCoord(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

/** Whether a number is a usable latitude and longitude pair. */
export function isLatLon(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}
