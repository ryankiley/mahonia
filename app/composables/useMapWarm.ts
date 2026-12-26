/**
 * The trip map, started before Trip is open: its code, its worker and its ground are ~380 KB and
 * a few round trips, and the press or the hover that says Trip is coming arrives a good tenth of
 * a second before the map's own component has mounted and asked for them (utils/mapKit).
 *
 * Only for a list with a route, as the map itself is: a packing list with no route still never
 * asks for a byte of it. And not for a reader who has asked their browser to save data: a
 * pointer passing over Trip is a guess, and theirs is the connection a wrong guess costs on, so
 * their map loads when it is opened, as it always did. Once a page, and a failure is the map's
 * to answer for when it opens. The import is the whole cost here: mapKit and what it leans on
 * stay off the first load.
 */
export function useMapWarm(hasRoute: () => boolean): () => void {
  const config = useRuntimeConfig().public;
  let warmed = false;
  return () => {
    if (warmed || !hasRoute() || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    warmed = true;
    // never on the server, said so the build can see it: without this MapLibre ships in the
    // server bundle, 3.6 MB nothing there can run
    if (import.meta.server) return;
    import("~/utils/mapKit")
      .then((m) => m.warmMap({ style: config.mapStyleOrigin, elevation: config.mapElevationOrigin }))
      .catch(() => {});
  };
}
