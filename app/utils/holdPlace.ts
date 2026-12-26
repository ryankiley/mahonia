/** frames in a row with nothing moving before the page counts as still */
const STILL_FRAMES = 12;

/**
 * Keep what's at the top of the screen where it is while the page changes height above it.
 * Safari doesn't: leaving Packing moved the page 11-55px as the add rows opened.
 *
 * `seen` is what's on screen, in document order, and `top` where the toolbar ends. Call it
 * before the change. It corrects every frame while the page is `moving`, and after that until
 * what it holds has stood still a while: a slow first frame starts the motion late, so it
 * ends after the switch's own timer. Scrolling the page yourself ends it, and so does what
 * it returns. At the very top of the page there is nothing to keep.
 *
 * Only what it holds is measured each frame, not every row.
 */
export function holdPlace(seen: readonly HTMLElement[], top: number, moving: () => boolean): () => void {
  const own = new AbortController();
  const letGo = () => own.abort();
  if (window.scrollY <= 0) return letGo;
  const spots = seen.map((el) => ({ el, y: el.getBoundingClientRect().top }));
  // the first that starts under the toolbar; failing that, the last, which the screen is inside
  const held = spots.find((s) => s.y >= top) ?? spots.at(-1);
  if (!held) return letGo;
  for (const by of ["wheel", "touchmove", "keydown"]) window.addEventListener(by, letGo, { passive: true, signal: own.signal });
  let was = Infinity; // where it stood on the page, last frame
  let still = 0;
  const step = () => {
    if (own.signal.aborted) return;
    const box = held.el.getBoundingClientRect();
    if (!box.height) return letGo(); // gone from the page
    const scrolled = window.scrollY; // read before the correction, as the box was
    const moved = box.top - held.y;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
    const now = box.top + scrolled;
    still = moving() || Math.abs(now - was) > 0.1 ? 0 : still + 1;
    was = now;
    if (still < STILL_FRAMES) requestAnimationFrame(step);
    else letGo();
  };
  void nextTick(step);
  return letGo;
}
