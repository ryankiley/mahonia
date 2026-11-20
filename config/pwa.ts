import type { ModuleOptions } from "@vite-pwa/nuxt";
import type { Nuxt } from "nuxt/schema";

// Stamps the precached pages. It must be new on every build, or a deploy keeps the old copy.
const BUILD_REVISION = String(Date.now());

// The PWA: service worker, runtime caching, and what an offline visit still does.
//
// Lifted out of nuxt.config.ts because it is a self-contained subsystem with its own
// reasoning — ~80 lines about cache strategies and kill switches that has nothing to
// say about the rest of the Nuxt config, and buried the things that do.
//
// Read as: what gets precached, what is fetched network-first, and what an offline
// visitor still sees. The env kill switch (NUXT_PUBLIC_OFFLINE=false) is honoured by
// the caller — see nuxt.config.ts.
//
// @vite-pwa generates the service worker + Workbox runtime. `injectRegister: false`
// = no auto-registration — a gated client plugin, app/plugins/pwa.client.ts,
// registers /sw.js by hand only while the offline flag is on, so the env kill switch
// fully disables it. `manifest: false` = the module doesn't GENERATE a manifest; the
// hand-written public/manifest.webmanifest (name/icons/standalone) is linked from
// app.head and is what makes the site installable. Updates are silent, never a
// "new version, reload?" prompt (see registerType). `devOptions.enabled:false` = no
// SW under `nuxt dev` (in dev the virtual registerSW is a no-op, so the gated plugin is
// harmless there).
//
// DELIBERATE DUPLICATION, in the same spirit as tokens.scss's breakpoints: because
// the manifest is hand-written and static, `name` and `description` in
// public/manifest.webmanifest are a second copy of the title and description in
// nuxt.config.ts's app.head, byte for byte. Change one and change the other — an
// installed app whose name disagrees with its own page title is the failure, and
// nothing catches it. Generating the manifest from one constant (the way
// robots.txt.ts and sitemap.xml.ts are generated) is the real fix; it is not taken
// here because turning a precached static asset into a route is a PWA change, not a
// tidy-up.
export const PWA_OPTIONS: Partial<ModuleOptions> = {
  // "prompt", though no prompt is ever shown: the prompt lives in the registration
  // code this app doesn't use (it registers by hand). Since @vite-pwa/nuxt 2 an
  // "autoUpdate" worker gets skipWaiting forced on over the false stated below, so a
  // deploy would take over open tabs and delete the chunks they run on. "prompt"
  // builds the 1.x worker: skips waiting only when a page asks, claims a first visit.
  registerType: "prompt",
  injectRegister: false,
  // @vite-pwa/nuxt ships its OWN client plugin that auto-registers the SW
  // unconditionally — disable it so registration is solely our gated plugin
  // (app/plugins/pwa.client.ts). Without this the SW registers even with the
  // flag off, defeating the dormancy.
  client: { registerPlugin: false },
  manifest: false,
  devOptions: { enabled: false },
  // The bare address, the manifest's start_url, precached by name. It is a prerendered
  // static shell that only resolves on the client (app/pages/index.vue), so it belongs
  // in the precache — an installed app launched offline gets it instantly, then the
  // client resolves to the last list in-app, which needs no HTML at all. It can't
  // come in through the glob below: this worker is generated during the client build,
  // before Nitro prerenders index.html, so the file isn't there to glob. Listed by URL
  // instead, and stamped per build so a deploy replaces the cached copy — `null` here
  // would tell Workbox the URL versions itself, and "/" never changes its name.
  // Without any of this the offline launch was a browser error page: nothing below
  // matches "/", and navigateFallback is deliberately empty.
  //
  // "/_shell" rides along for the same reason: it is the offline fallback for every
  // edit link, below.
  //
  // Top level, not inside generateSW: since @vite-pwa/nuxt 2 the resolver writes this
  // top-level value over any copy nested there, so a nested list is silently replaced
  // by undefined and the worker ships without either page (tests/pwaConfig.test.ts).
  additionalManifestEntries: [
    { url: "/", revision: BUILD_REVISION },
    { url: "/_shell", revision: BUILD_REVISION },
  ],
  generateSW: {
    // A first visit is offline-ready at once: the new worker takes control of the
    // page without a reload. An UPDATE does not take over by itself (skipWaiting
    // stays off); it waits for every Mahonia page to close, because activating it
    // deletes the chunks an open tab is running on (app/plugins/pwa.client.ts).
    // Stated here because registerType is "prompt" (above), which sets neither.
    skipWaiting: false,
    clientsClaim: true,
    // 1.x turned this on by default and 2.x leaves it off: on activate it clears a
    // precache an older Workbox wrote in a format this one no longer reads.
    cleanupOutdatedCaches: true,
    // The install fetches the precache five at a time, not one after another. Workbox
    // leaves it sequential by default, and on a first visit that was ~135 requests in a
    // row before the worker could take over: offline-ready seconds later on a slow
    // link, and a tab closed sooner never finished installing at all. Five is Workbox's
    // own cap, under Chrome's ERR_INSUFFICIENT_RESOURCES ceiling, and the worker only
    // registers once the app is ready (pwa.client.ts), so it doesn't race the first paint.
    parallel: { enabled: true, concurrency: 5 },
    // precache the client shell (hashed JS/CSS/fonts) so it boots from cache; "/" and
    // "/_shell" come in through additionalManifestEntries above
    globPatterns: ["**/*.{js,css,woff2}"],
    // ...but not the trip map's renderer (MapLibre, its stylesheet and its worker, ~380 KB
    // brotli): precached, every visitor's install would download it for a map most never
    // open. It is kept on the device the first time a map loads it instead (the
    // "map-renderer" rule below). The first entry is Workbox's own default, which a list
    // here replaces.
    //
    // Nor the catalog product pages. @vite-pwa/nuxt appends `**/_payload.json` to the
    // patterns above whenever a route rule prerenders (the static pages' payloads, which
    // the shell renders them from), and /catalog/** prerenders thousands of pages with a
    // payload each. Left in, they made the worker's manifest 2,468 entries and the
    // worker itself 254 KB, and every new visitor fetched thousands of files of gear
    // weights in the background to boot an app that never shows them offline. The
    // pages exist to cost nothing at runtime (see nuxt.config's /catalog rule), and
    // a precache is the one thing that could undo that. A product page visited
    // online still reaches its payload the ordinary way.
    globIgnores: ["**/node_modules/**/*", "**/_nuxt/maplibre*", "catalog/**"],
    // Disable the plugin's default catch-all navigation fallback: it binds to a
    // non-precached "/" (the auto-precache of the fallback only runs in dev, not
    // the prod build), so it would throw on every navigation. The `/e` route
    // below handles the editor shell explicitly instead.
    navigateFallback: "",
    runtimeCaching: [
      // the app's own pages — /e and /e/{shareCode}, a share link (/s/{code}), /gear,
      // /account, and the static /help, /about and /legal. Online it is always the
      // network: the bare /e and the static pages are prerendered, the rest rendered per
      // request. Offline, every one of them gets the precached client-only /_shell
      // (nuxt.config routeRules), never a copy of the page itself. Only /e had this at
      // first, so an installed app that reopened on /gear, or a reload there, was the
      // browser's error page while every chunk the page needed sat in the precache
      // (2026-11-09). The static pages' payloads are precached by the glob, so the shell
      // renders them whole. /authorize and /auth/callback need the network.
      //
      // It used to be a runtime cache of each page (NetworkFirst, 16 entries, a
      // week), and that copy was broken offline after any deploy: its HTML names the
      // hashed chunks of the build it came from, and the updated worker deletes those
      // from the precache when it activates, so the page loaded as a blank editor.
      // The precached shell is replaced along with the chunks it names, so it always
      // matches them. It boots at the address it was opened for, and the editor takes
      // its list from the #token fragment (or the account) and the copy in IndexedDB,
      // so nothing on /e/{shareCode} offline needs that route's own HTML; /gear draws
      // the account's gear from this device's copy (app/composables/useVaultList.ts).
      //
      // A share link is server-rendered with its list inside the HTML, so the browser
      // never asks for the list and this worker never sees it; the shell alone would
      // have nothing to show. The page keeps the list it was given on the device and
      // reads it back when the server can't be reached (app/utils/sharedListCopy.ts).
      // The worker keeps no copy of a list, as a page or as data: it couldn't say that
      // an answer was a copy or how old, and it would go on holding a list the server
      // has since answered 404 for.
      {
        // Navigations only, matched on the path: /api/s/e or /e/_payload.json must
        // never be answered with app HTML, and neither must /s/{code}.md, the page's
        // Markdown twin (a share code has no dot in it). The pattern is written inline
        // because Workbox copies this function's source into sw.js, where nothing
        // outside it exists.
        urlPattern: ({ request, url }) =>
          request.mode === "navigate" &&
          /^\/(?:e(?:\/[^/]+)?|s\/[^/.]+|gear|account|help|about|legal)\/?$/.test(url.pathname),
        handler: "NetworkOnly",
        // No networkTimeoutSeconds: Workbox accepts it only on NetworkFirst, which
        // would store the page — the copy this rule exists not to keep.
        options: { precacheFallback: { fallbackURL: "/_shell" } },
      },
      // THE TRIP MAP'S RENDERER, kept the first time a map loads it, and served from the
      // device after: a walker who opened their map once online can open it on the trail
      // without a signal, the route and their position drawn on plain ground (RouteMap's
      // "bare"). Cache first, because the files are named by their content (nuxt.config's
      // `maplibre` group): a name only changes when MapLibre does, so a copy is never stale,
      // and a deploy that didn't touch MapLibre asks for the very files already kept. Six:
      // its three files, at two versions across an upgrade. A RegExp rather than a function:
      // Workbox matches one only against this origin's URLs unless it matches from the
      // start, so the map's hosts can never be answered from here.
      {
        urlPattern: /\/_nuxt\/maplibre[.-][\w.-]+\.(?:m?js|css)$/,
        handler: "CacheFirst",
        options: { cacheName: "map-renderer", expiration: { maxEntries: 6 } },
      },
      // NO RULE FOR /api/edit/mutate, and no worker-side queue of writes. The editor
      // already keeps every edit the server hasn't acknowledged in IndexedDB and sends
      // it again itself, rebased on what the server holds (app/composables/useGearList).
      // A Workbox background-sync queue sat here as well until 2026-11: it kept a copy
      // of each send that failed and replayed it whenever the browser next woke the
      // worker, by which time the editor's own retry and newer edits could have
      // landed. Ops merge by arrival and carry no version, so the late copy put back
      // what those edits had changed (tests/pwaConfig.test.ts shows it on the reducer).
    ],
  },
};

// @vite-pwa/nuxt 2 puts two components (<NuxtPwaAssets>, <NuxtPwaManifest>) and a stub
// $pwa plugin into every client bundle. The app uses none of them: the manifest is
// hand-written and the worker is registered by app/plugins/pwa.client.ts. They were
// 0.2 KB of first load. An inline module listed after @vite-pwa/nuxt in nuxt.config, so
// its hooks run after the ones that add them; the same hooks in nuxt.config's own
// `hooks` run first and find nothing to remove.
export function dropUnusedPwaRuntime(_options: unknown, nuxt: Nuxt) {
  nuxt.hook("components:extend", (components) => {
    for (let i = components.length - 1; i >= 0; i--) {
      if (/^NuxtPwa(?:Assets|Manifest)$/.test(components[i]!.pascalName)) components.splice(i, 1);
    }
  });
  nuxt.hook("app:resolve", (app) => {
    app.plugins = app.plugins.filter((p) => !p.src.includes("@vite-pwa/nuxt/dist/runtime/plugins/"));
  });
}
