// A route as a drawing that needs no map: its line in Web Mercator, north up, as SVG. For the
// two times the trip map has nothing to draw with (RouteMap's "unloaded" and "none"), where the
// line itself is still ours to show.

type At = { lat: number; lon: number; jump?: true };

// Web Mercator, as a fraction of the world: 0..1 across and down
const mx = (lon: number) => (lon + 180) / 360;
const my = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2;
};

/** the longer side of the drawing, in its own units: fine enough that a tenth of one is under a pixel */
const SPAN = 1000;

export interface RouteOutline {
  /** the drawing's box, for an <svg> that fits it whole and centred (`xMidYMid meet`) */
  viewBox: string;
  /** a line of the route, or a stretch of it, as a path in that box */
  path(points: readonly At[]): string;
}

/**
 * The box `track` is drawn in and how to draw a line in it, or null for a track with no extent
 * (under two points, or all of them one place). The box is the track's own, so the caller's
 * padding and stroke widths are in screen pixels (`vector-effect: non-scaling-stroke`), and a
 * route that runs dead straight north still gets a box with some width to it.
 */
export function routeOutline(track: readonly At[]): RouteOutline | null {
  if (track.length < 2) return null;
  const xs = track.map((p) => mx(p.lon));
  const ys = track.map((p) => my(p.lat));
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
  const span = Math.max(w, h);
  if (!(span > 0)) return null;
  const k = SPAN / span;
  const n = (v: number) => +(v * k).toFixed(1);
  return {
    viewBox: `0 0 ${Math.max(1, n(w))} ${Math.max(1, n(h))}`,
    // a route in pieces is drawn a piece at a time: a jump starts a new line (shared/routeCodec)
    path: (points) => points.map((p, i) => `${i && !p.jump ? "L" : "M"}${n(mx(p.lon) - x0)} ${n(my(p.lat) - y0)}`).join(""),
  };
}
