import { rowsOnScreen } from "./rowsOnScreen";

// Your place on the page, across a change of everything on it: Edit and Done swap a list's
// reading side for its editing side, whose rows are other elements at other heights. What
// was at the top of the screen goes back to where it was.

/** A folder's body comes before its rows: rowsOnScreen skips the rows of one off screen. */
const SPOTS = "[data-folder], [data-read-folder], .item-wrap[data-item-id], [data-read-item], .tripday__day";

/** What a spot is on either side: the row's or the folder's id, or which day of the trip. */
function keyed(root: HTMLElement): Map<HTMLElement, string> {
  const spots = new Map<HTMLElement, string>();
  let day = 0;
  for (const el of root.querySelectorAll<HTMLElement>(SPOTS)) {
    if (!el.getClientRects().length) continue; // the side that isn't shown
    const d = el.dataset;
    spots.set(el, d.folder ?? d.readFolder ?? d.itemId ?? d.readItem ?? `day ${day++}`);
  }
  return spots;
}

/**
 * Note what is on screen in `root`, under `top` px of toolbar. Returns the way back to it,
 * to call once the page has changed. At the very top of the page there is nothing to keep.
 */
export function keepPlace(root: HTMLElement, top: number): () => void {
  if (window.scrollY <= 0) return () => {};
  const before = keyed(root);
  const seen = rowsOnScreen([...before.keys()], window.innerHeight).map(({ el }) => ({
    key: before.get(el)!,
    y: el.getBoundingClientRect().top,
  }));
  // the first that starts under the toolbar; failing that, the one the screen is inside
  const first = seen.findIndex((s) => s.y >= top);
  const spots = first < 0 ? seen.reverse() : [...seen.slice(first), ...seen.slice(0, first).reverse()];
  return () => {
    const after = new Map([...keyed(root)].map(([el, key]) => [key, el]));
    // a row can be on one side only (a blank one, an empty folder), so the next will do
    const spot = spots.find((s) => after.has(s.key));
    if (!spot) return;
    const moved = after.get(spot.key)!.getBoundingClientRect().top - spot.y;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
  };
}
