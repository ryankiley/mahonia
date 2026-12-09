// Vercel's page-view count, started once the page is up and idle, with its code fetched then
// and not before. The package's own Nuxt module (@vercel/analytics/nuxt) registers a plugin that
// imports this same runtime up front, which made it part of every first load; what the runtime
// then does is wait for this same idle moment to add its script. So nothing is counted later
// than it was: the first view is sent from the idle callback as before, and each route change
// after it. A view navigated away from before the page was ever idle went uncounted then too.
//
// The in-app tallies (utils/tally) come through the same chunk.
export default defineNuxtPlugin((nuxtApp) => {
  onNuxtReady(() => {
    import("@vercel/analytics/nuxt/runtime")
      // its injectAnalytics reads the router, which wants the app it belongs to
      .then((m) => nuxtApp.runWithContext(() => m.injectAnalytics()))
      // analytics is never load-bearing
      .catch(() => {});
  });
});
