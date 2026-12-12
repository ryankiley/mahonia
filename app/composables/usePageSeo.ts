// The head of a page meant to be found in search, set in one place: its tab title and
// description, the same two on its social card, and its own address as the canonical link
// and og:url.
//
// Before this, /about, /help and /legal set only a title and a description, so a link to
// any of them unfurled as the site's card (nuxt.config's static og:title and
// og:description). And no page named its own address: /about/ answers as well as /about,
// and an absolute canonical on the page itself is how Google is told which one to keep.
//
// For indexable pages only. A noindex page (the editor, the share views) gets no
// canonical: the two tell a crawler opposite things. Every page the sitemap lists calls
// this, and tests/pageSeo.nuxt.test.ts mounts each one to hold that.
export function usePageSeo(page: { title: string; description: string }): void {
  // the trailing slash dropped, so /about/ rendered per request names /about as well
  const path = useRoute().path.replace(/\/+$/, "") || "/";
  const url = `${useSiteOrigin()}${path}`;
  useHead({ title: page.title, link: [{ rel: "canonical", href: url }] });
  useSeoMeta({
    description: page.description,
    ogTitle: page.title,
    ogDescription: page.description,
    ogUrl: url,
  });
}
