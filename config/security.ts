// The security surface: the two external hosts, the Content-Security-Policy built
// from them, and the headers every route carries.
//
// Lifted out of nuxt.config.ts so it can be IMPORTED. tests/csp.test.ts is the
// reason: it is the file that keeps this policy honest, and to read these values it
// had to readFileSync nuxt.config.ts and pull them out with regexes — parsing the
// CSP array out of source text and interpolating the tile origin by hand, with an
// assertion whose failure message was "did the CSP block move?". A test that can
// be broken by reformatting the thing it guards is a weak guard. Now it imports
// them.
//
// Build-time config, so it lives here rather than in shared/ (which means the
// browser and the server both need it while serving a request) or server/utils/
// (request-time helpers). nuxt.config.ts is the only runtime consumer.

// The two hosts this site talks to besides itself, both for the map under a planned route,
// which MapLibre draws from vector tiles in the device's light or dark mode (2026-12-07):
//
//   - OPENFREEMAP serves the map itself: the style (Liberty for light, Dark for dark), the
//     OpenStreetMap tiles, the fonts its labels are set in and the sprite of its icons, all
//     from one host. No account, no key, no usage ceiling, no non-commercial clause, and it
//     asks nothing of the Referer.
//   - MAPTERHORN serves elevation, as terrain tiles: the shading of the slopes, and the
//     contours, which a worker traces from the same tiles (maplibre-contour). Open terrain
//     data, no account, no key.
//
// Until then the map was OpenTopoMap's raster: the densest walking map there is, and it won
// on that, but it is 256 px tiles only (soft on every phone), light only, and free only for
// NON-COMMERCIAL use under ~400k tiles a month. The vector map draws the same things it was
// chosen for (contours you can count, streams, trails, peaks with heights) crisply at any
// density, in either scheme, from two hosts that ask for neither an account nor a licence
// that could trip. Its rendering costs MapLibre, which is lazy (utils/mapKit.ts) and named
// in bundle-budget.mjs. The weighing is in the wiki: projects/mahonia/route-map-basemap-2026-08-06.
//
// If either host goes, the map says so and still draws the route on a plain ground
// (RouteMap's "bare" state); swapping one is its constant here and its URLs in
// utils/topoStyle.ts. MapTiler and Stadia serve the same shape of thing, each with an
// account, a public key in the page and a monthly ceiling.
//
// WHAT IS NOT AN OPTION, whatever its cartography or price: anything that puts THIRD-PARTY
// SCRIPT in the page. Apple MapKit JS and Mapbox GL JS from its CDN are the live examples —
// they must be loaded from another origin, so they need `script-src https://…`. A list's edit
// capability lives in the URL FRAGMENT (`/e/{code}#{token}`), and any script in the page can
// read `location.hash`. That is a capability leak, not a preference, and no map is worth it.
// MapLibre and its worker are bundled and served from our own origin for that reason.
export const MAP_STYLE_ORIGIN = "https://tiles.openfreemap.org";
export const MAP_ELEVATION_ORIGIN = "https://tiles.mapterhorn.com";

// Content-Security-Policy — defense-in-depth for a public, anyone-can-write app.
// `'unsafe-inline'` is required for script + style: Nuxt SSR/prerender emits inline
// bootstrap/payload scripts and Vue `:style` produces inline styles, and there's no
// per-request nonce for prerendered static files. Everything else is same-origin —
// Vercel Analytics injects `/_vercel/insights` (self), and the PWA service worker,
// fonts, and images are all served from our own origin.
//
// ONE exception, and deliberately only one: the map. MapLibre fetches its style, tiles,
// fonts and elevation (from its worker and the contour worker, which take the page's
// policy), so the map costs exactly its two hosts in `connect-src` and nothing else;
// `img-src` stays our own (MapLibre decodes what it fetches into blob: images). Every
// other `connect-src` stays `'self'`, which is why place search and the weather are
// asked by our own server rather than called from the browser.
//
// `script-src` stays same-origin too, and that is not a style preference: the edit
// capability for a list lives in the URL fragment, and any third-party script in the
// page can read `location.hash`. A CDN <script> would be a capability leak, which is
// why MapLibre is bundled rather than linked. `worker-src blob:` is the contour worker,
// which maplibre-contour builds from its own bundled source.
//
// On the folder-colorKey `url()` beacon this used to backstop: the surface is the map's
// two hosts wide, and that is immaterial. A beacon that can only fire at a tile CDN tells
// an attacker nothing, because they cannot read its logs. The two real guards —
// SAFE_COLOR_KEY in the reducer and the re-check in categoryColor() — are untouched.
export const CSP = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  `connect-src 'self' ${MAP_STYLE_ORIGIN} ${MAP_ELEVATION_ORIGIN}`,
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join("; ");

export const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  // Keep the share code in `/e/{code}` out of the Referer. NOT the edit token — the
  // token lives in the fragment, and fragments are never sent in Referer by spec, so
  // this header was never what protected it. What it protects is the PATH.
  //
  // The map's requests carry none either: neither of its hosts asks for one, so a tile
  // request says nothing about which page, or which list, it was drawn for.
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY", // legacy clickjacking guard (frame-ancestors covers modern browsers)
  // The device features no page here uses, switched off for the page and for anything it
  // could ever frame, so a script that got in can't ask for them under the site's name.
  // Location stays, for the page alone: the trip map's "show my location" (useHere). A
  // feature the app comes to use is taken off this list, or given (self), in that change.
  "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=()",
};
