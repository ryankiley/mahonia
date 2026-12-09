// The map's elevation tiles, named once for the two things that read them: the map, which
// shades its relief and draws its contours from them (app/utils/topoStyle), and the trails
// worker, which reads a line's heights off the same ground (shared/trails/terrain).

/** Mapterhorn's elevation tiles: Terrarium-encoded WebP, 512 px. */
export const demTilesUrl = (origin: string) => `${origin}/{z}/{x}/{y}.webp`;

/**
 * The deepest zoom the elevation is asked for. Mapterhorn is 30 m everywhere and finer only in
 * some countries, so past this the tiles are stretched rather than asked for where there are none.
 */
export const DEM_MAXZOOM = 12;
