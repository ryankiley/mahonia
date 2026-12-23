import { rowsOnScreen } from "./rowsOnScreen";

// Your place on the page, across a change of everything on it: Edit and Done open and close
// the add rows between a list's folders, and swap a trip's days for others at other heights.
// What was at the top of the screen goes back to where it was.

/** A folder's body comes before its rows: rowsOnScreen skips the rows of one off screen. */
const SPOTS = "[data-folder], [data-spot], .item-wrap[data-item-id], .tripday__day";

/** What a spot is on either side: the row's or the folder's id, or which day of the trip. */
function keyed(root: HTMLElement): Map<HTMLElement, string> {
  const spots = new Map<HTMLElement, string>();
  let day = 0;
  for (const el of root.querySelectorAll<HTMLElement>(SPOTS)) {
    if (!el.getClientRects().length) continue; // the side that isn't shown
    const d = el.dataset;
    spots.set(el, d.folder ?? d.spot ?? d.itemId ?? `day ${day++}`);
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

/** Go `back` every frame while the page is `moving`. Scrolling it yourself ends it. */
export async function holdPlace(back: () => void, moving: () => boolean): Promise<void> {
  const own = new AbortController();
  for (const by of ["wheel", "touchmove", "keydown"]) window.addEventListener(by, () => own.abort(), { passive: true, signal: own.signal });
  while (moving() && !own.signal.aborted) {
    back();
    await new Promise(requestAnimationFrame);
  }
  if (!own.signal.aborted) back();
  own.abort();
}

/**
 * Turn a trip between its two sides, which change too much inside to move between, so they
 * turn at once. `built` finds the side that arrives: a Lazy component takes a few frames to
 * be there, and turned to first, the page stood empty for them.
 */
export async function turnTrip(views: HTMLElement, built: string, place: () => (() => void) | null | undefined, turn: () => void): Promise<void> {
  const frame = () => new Promise(requestAnimationFrame);
  let wait = views.querySelector(built) ? 0 : 30;
  for (; wait > 0; wait--) {
    await frame();
    // and a few more for what loads inside it (the trip's map)
    if (views.querySelector(built)) wait = Math.min(wait, 4);
  }
  const back = place();
  turn();
  await nextTick();
  if (!back) return;
  // A few frames running: a trip's days are too few to guess at and too tall to guess
  // well, so they're all drawn for it. And whenever the height changes in between (a part
  // still loading), before that's painted.
  views.toggleAttribute("data-turning", true);
  const grown = new ResizeObserver(back);
  grown.observe(views);
  for (let i = 0; i < 4; i++) {
    back();
    await frame();
  }
  grown.disconnect();
  views.removeAttribute("data-turning");
}
