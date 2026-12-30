// Vercel's page-view count, started once the page is up and idle, with its code fetched then
// and not before. The package's own Nuxt module (@vercel/analytics/nuxt) registers a plugin that
// imports this same runtime up front, which made it part of every first load; what the runtime
// then does is wait for this same idle moment to add its script. So nothing is counted later
// than it was: the first view is sent from the idle callback as before, and each route change
// after it. A view navigated away from before the page was ever idle went uncounted then too.
//
// The in-app tallies (utils/tally) come through the same chunk.
//
// Nothing is sent with a query string or a fragment on its address (beforeSend, which the
// runtime puts in front of page views and tallies alike). A list's edit token is the
// fragment of its address, and the sign-in callback carries its one-time token as ?t=;
// neither is anything a count of views needs. Cut at the first of either, with no parsing
// to fail: an address that is neither still loses everything after it.
import type { BeforeSend } from "@vercel/analytics/nuxt/runtime";

export const withoutQueryOrFragment: BeforeSend = (event) => ({ ...event, url: event.url.replace(/[?#][\s\S]*$/, "") });

export default defineNuxtPlugin((nuxtApp) => {
  onNuxtReady(() => {
    import("@vercel/analytics/nuxt/runtime")
      // its injectAnalytics reads the router, which wants the app it belongs to
      .then((m) => nuxtApp.runWithContext(() => m.injectAnalytics({ beforeSend: withoutQueryOrFragment })))
      // analytics is never load-bearing
      .catch(() => {});
  });
});
