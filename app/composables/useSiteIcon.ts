import type { MaybeRefOrGetter } from "vue";
import { displayHost, safeUrl } from "~~/shared/trailLink";

// The mark of the site a hike's trail link goes to, as a data: URL, or null for the globe.
// The browser can't fetch another site's icon under this one's CSP, so /api/trail-favicon
// answers with it inlined, from one row a host (server/utils/trailFavicon). Asked for by
// HOST alone: a trip's five AllTrails pages are one question, and the page a hike links to
// isn't sent. Only ever asked in the browser, so the server renders the globe.
const icons = reactive(new Map<string, string | null>());

export function useSiteIcon(href: MaybeRefOrGetter<string | undefined>) {
  const host = computed(() => {
    const url = safeUrl(toValue(href));
    return url ? displayHost(url) : "";
  });
  const shown = ref(false);
  onMounted(() => {
    shown.value = true;
    watch(
      host,
      async (h) => {
        if (!h || icons.has(h)) return;
        icons.set(h, null);
        const res = await $fetch<{ dataUrl: string | null }>("/api/trail-favicon", { query: { url: `https://${h}` } }).catch(() => null);
        icons.set(h, res?.dataUrl ?? null);
      },
      { immediate: true },
    );
  });
  return computed(() => (shown.value ? (icons.get(host.value) ?? null) : null));
}
