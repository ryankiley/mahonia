// Every page the sitemap lists is one Google may index and names itself as the one to
// keep: no noindex, an absolute canonical on its own address, and a social card that is
// the page's own rather than the site's. Legal isn't in the sitemap but carries the same
// head, so a link to it unfurls as itself.
//
// The sitemap's paths come from SITEMAP_PATHS, so a page added there without a page here
// fails the first test rather than going out listed and unchecked. The catalog's product
// pages, which the sitemap lists from the CSV, are held by one of them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import type { Component } from "vue";
import About from "~/pages/about.vue";
import CatalogProduct from "~/pages/catalog/[brand]/[product].vue";
import Help from "~/pages/help.vue";
import Legal from "~/pages/legal.vue";
import TrailSpin from "~/pages/trail-spin.vue";
import { SITEMAP_PATHS } from "~~/shared/site";

enableAutoUnmount(afterEach);

const PAGES: Record<string, Component> = {
  "/about": About,
  "/help": Help,
  "/legal": Legal,
  "/trail-spin": TrailSpin,
  "/catalog/durston/x-mid-2": CatalogProduct,
};

// a product page's data, as the CSV-backed endpoint answers it
registerEndpoint("/api/catalog/page", () => ({
  page: {
    slug: "durston/x-mid-2",
    brand: "Durston",
    name: "X-Mid 2",
    commonName: "Tent",
    categoryHint: "shelter",
    variants: [{ variant: null, weightMg: 887_000, weightSource: "manufacturer", sourceUrl: "https://durstongear.com/x-mid-2", quote: "Complete Tent: 31.3 oz / 890 g" }],
  },
}));

const head = () => {
  const meta = (attr: string, key: string) =>
    document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute("content") ?? null;
  return {
    title: document.title,
    canonical: [...document.head.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute("href")),
    robots: meta("name", "robots"),
    description: meta("name", "description"),
    ogUrl: meta("property", "og:url"),
    ogTitle: meta("property", "og:title"),
    ogDescription: meta("property", "og:description"),
  };
};

describe("the pages meant to be found", () => {
  it("are each a page this file mounts", () => {
    for (const path of SITEMAP_PATHS) expect(Object.keys(PAGES)).toContain(path);
  });

  it.each(Object.entries(PAGES))("%s is indexable, canonical to itself, and unfurls as itself", async (path, page) => {
    // the trail-spin stage draws with WebGL, which the test DOM hasn't got; its head is the point here
    await mountSuspended(page, { route: path, global: { stubs: { RouteSpin: true } } });
    await vi.waitFor(() => expect(head().canonical).toHaveLength(1), { interval: 25 });
    const h = head();
    const origin = window.location.origin;
    expect(h.robots).toBeNull();
    expect(h.canonical).toEqual([`${origin}${path}`]);
    expect(h.ogUrl).toBe(`${origin}${path}`);
    // the card is the page's own: its title and description, not the site's
    expect(h.title).toMatch(/ — Mahonia$/);
    expect(h.title).not.toBe("Mahonia — pack lists, weighed");
    expect(h.ogTitle).toBe(h.title);
    expect(h.description).toBeTruthy();
    expect(h.ogDescription).toBe(h.description);
  });
});
