/** The Trip tab's first hike with a trail link, brought into view: where the head's
 *  "3 trails" goes. The tab may still be loading when it's asked for, so it looks for a
 *  moment. */
export function showTrailLinks(tries = 120): void {
  const row = [...document.querySelectorAll<HTMLElement>("[data-trail-link]")].find((el) => el.getClientRects().length);
  if (row) row.scrollIntoView({ block: "center" });
  else if (tries > 0) requestAnimationFrame(() => showTrailLinks(tries - 1));
}
