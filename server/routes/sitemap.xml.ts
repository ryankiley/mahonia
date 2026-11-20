import { defineEventHandler, getRequestURL, setHeader } from "h3";
import { SITEMAP_PATHS } from "../../shared/site";
import { catalogPages } from "../utils/catalogPages";
// Hand-rolled sitemap (no module / dep): the pages meant to be found, which
// shared/site.ts names and says why, and every catalog product page
// (/catalog/{brand}/{product}), listed from the committed CSV rather than the database.
// The host comes from the request, so it works on any deploy domain without configuring
// a canonical URL.
const esc = (s: string) =>
  s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
export default defineEventHandler(async (event) => {
  const origin = esc(getRequestURL(event).origin);
  // the CSV carries no dates, so the product pages get no <lastmod>: a crawler that
  // reads one as "unchanged" would be wrong more often than one that reads none
  const products = await catalogPages().catch(() => new Map());
  const urls = [
    ...SITEMAP_PATHS.map((path) => `  <url><loc>${origin}${path}</loc></url>`),
    ...[...products.keys()].map((address) => `  <url><loc>${origin}/catalog/${esc(address)}</loc></url>`),
  ];
  setHeader(event, "Content-Type", "application/xml; charset=utf-8");
  setHeader(event, "Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
});
