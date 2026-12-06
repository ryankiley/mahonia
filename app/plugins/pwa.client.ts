// Gated, manual service-worker registration. @vite-pwa generates the SW + Workbox
// runtime at build, but we register it ONLY when the offline flag is on — so in
// production with the flag off, no SW is ever registered and real users are wholly
// unaffected (nuxt.config sets injectRegister:false, so nothing else registers it).
//
// Registered by hand rather than through virtual:pwa-register: the virtual module
// lazy-loads workbox-window (~2 KB brotli of client bundle), and all this needs is
// register(). In dev no SW is emitted (devOptions.enabled:false) and
// /sw.js 404s — register() just rejects into the swallow, so the plugin stays
// harmless there.
//
// AN UPDATE NEVER TAKES OVER A PAGE THAT IS OPEN. A deploy's worker installs in
// the background and waits (config/pwa.ts leaves skipWaiting off) until no Mahonia
// page is left: the last tab closing or navigating away, or the installed app
// being closed. The browser then activates it before the next page loads, so that
// page boots straight onto the new shell with no reload. Activating it any earlier
// deletes the previous build's chunks from the precache while a tab is still
// running on them ("/" and "/e" boot from that precache), and every lazy chunk the
// tab hasn't loaded yet (dialogs, the sharing menu, the exporters) then fails, as
// does Vercel for old hashes online. Forcing it at launch was tried and dropped: an
// open page can hold activation off for as long as an event in the old worker runs,
// so the reload landed mid-session after all.
export default defineNuxtPlugin(() => {
  if (useOfflineEnabled()) {
    if (!("serviceWorker" in navigator)) return;
    // The worker used to queue failed edits here for replay (config/pwa.ts says why it
    // stopped). Each entry is a whole request, edit key included, and nothing reads
    // them now; the edits themselves are still in the editor's own on-device copy.
    try {
      indexedDB.deleteDatabase("workbox-background-sync");
    } catch {
      // no IndexedDB here (some private modes): nothing was ever queued either
    }
    // After the page is up and the browser idle, not during boot: a first visit's
    // install precaches every chunk in the app, and that shouldn't compete with the
    // page's own chunks and its hydration (nor a return visit's update check).
    onNuxtReady(() => navigator.serviceWorker.register("/sw.js").catch(() => {}));
    return;
  }
  // Flag off: actively tear down any service worker + Workbox caches a previously
  // ENABLED build may have left registered, so toggling the flag back off is a
  // clean, complete rollback (a SW otherwise persists until manually unregistered).
  // Touches only the Cache Storage the SW created — NOT IndexedDB, where Tier-1's
  // always-on on-device drafts live.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister()))
      .catch(() => {});
  }
  if (typeof caches !== "undefined") {
    caches
      .keys()
      .then((keys) => keys.forEach((k) => caches.delete(k)))
      .catch(() => {});
  }
});
