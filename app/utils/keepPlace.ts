import { motionIsInstant } from "~/plugins/inputModality.client";
import { rowsOnScreen } from "./rowsOnScreen";
import { springCss } from "./spring";

// Your place on the page, across a change of everything on it: Edit and Done swap a list's
// reading side for its editing side, whose rows are other elements at other heights. What
// was at the top of the screen goes back to where it was.

/** A folder's body comes before its rows: rowsOnScreen skips the rows of one off screen. */
const SPOTS = "[data-folder], [data-read-folder], [data-spot], .item-wrap[data-item-id], [data-read-item], .tripday__day";

/** What a spot is on either side: the row's or the folder's id, or which day of the trip. */
function keyed(root: HTMLElement): Map<HTMLElement, string> {
  const spots = new Map<HTMLElement, string>();
  let day = 0;
  for (const el of root.querySelectorAll<HTMLElement>(SPOTS)) {
    if (!el.getClientRects().length) continue; // the side that isn't shown
    const d = el.dataset;
    spots.set(el, d.folder ?? d.readFolder ?? d.spot ?? d.itemId ?? d.readItem ?? `day ${day++}`);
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

/** What a row, a folder or the page's end has on one side only, so it fades: the editing
 *  side's controls and add links, and the reading side's carrier and calories. The rest of
 *  a row is the same in the same place on both, and holds still. */
const ONE_SIDED = [
  ".item__unitchev",
  ".item__clsbtn:not(.item__mark)",
  ".item__actions > *",
  ".item__catnote",
  ".folder__actions",
  ".item__carrier",
  ".item__class",
  ".item__gkcalinline",
  ".item__rocount",
].join(", ");
/** The editing side's own lines. Each stands where the next row is still drawn until that
 *  row has slid clear, so it waits for its gap to open. */
const ADDED = ".item-nest__add, .folder__add, .editor__addfolder > *, .head__add";

const boxes = (root: HTMLElement) => rowsOnScreen([...keyed(root).keys()], window.innerHeight).map(({ el }) => el);
/** The spot's own marks, not those of the rows inside it, which are spots themselves. */
const marksOf = (spots: HTMLElement[], marks = `${ONE_SIDED}, ${ADDED}`) =>
  spots.flatMap((spot) => [...spot.querySelectorAll<HTMLElement>(marks)].filter((m) => m.closest(SPOTS) === spot));
/** A class mark that's set. It is on both sides, and only the ground under it is the editor's. */
const SET = ".item__clsbtn.item__mark";

/** Before Done: what only the editing side has fades where it stands, so the rows close up
 *  over nothing. Answers once it's gone; the marks come back with `end`. */
export async function fadeMarks(root: HTMLElement): Promise<() => void> {
  if (motionIsInstant()) return () => {};
  const { duration, easing } = springCss("fade");
  const spots = boxes(root);
  const timing: KeyframeAnimationOptions = { duration: duration / 2, easing, fill: "forwards" };
  const fades = [
    ...marksOf(spots).map((m) => m.animate({ opacity: 0 }, timing)),
    ...marksOf(spots, SET).map((m) => m.animate({ backgroundColor: "transparent" }, timing)),
  ];
  await Promise.allSettled(fades.map((f) => f.finished));
  return () => fades.forEach((f) => f.cancel());
}

let moving: Animation[] = [];

/**
 * Note where everything on screen is drawn. Returns the move to where it is once the page
 * has changed: each folder and row slides there, and what only the arriving side has fades
 * in. Call it again whenever the page settles further, and the move carries on to the new
 * place. `settle` (keepPlace's way back) runs with the move lifted: it measures the rows,
 * and one on its way isn't where it is.
 */
export function slideRows(root: HTMLElement): (settle?: () => void) => void {
  if (motionIsInstant()) return (settle) => settle?.();
  const keys = keyed(root);
  const was = new Map(boxes(root).map((el) => [keys.get(el)!, el.getBoundingClientRect().top]));
  for (const a of moving) a.cancel(); // read first, so a turn taken back starts where it's drawn
  moving = [];
  const { duration, easing } = springCss("step");
  let began: number | undefined;
  return (settle) => {
    for (const a of moving) a.cancel();
    moving = [];
    settle?.();
    const now = keyed(root);
    const spots = boxes(root);
    // every read, then every write. One that wasn't on screen comes in with the one above it.
    const by = new Map<Element, number>();
    let last = 0;
    for (const el of spots) {
      const from = was.get(now.get(el)!);
      if (from !== undefined) last = from - el.getBoundingClientRect().top;
      by.set(el, last);
    }
    const marks = marksOf(spots);
    const set = marksOf(spots, SET);
    began ??= performance.now();
    const at = performance.now() - began;
    const run = (el: HTMLElement, ...from: Keyframe[]) => {
      const a = el.animate([...from, {}], { duration, easing });
      a.currentTime = at;
      moving.push(a);
    };
    for (const [el, shift] of by) {
      // a row rides its folder, and a nested one its group: each moves by what's left over
      const own = shift - (by.get(el.parentElement!.closest(SPOTS)!) ?? 0);
      if (Math.abs(own) >= 1) run(el as HTMLElement, { translate: `0 ${own}px` });
    }
    for (const m of marks) {
      if (m.matches(ADDED)) run(m, { opacity: 0 }, { opacity: 0, offset: 0.8 });
      else run(m, { opacity: 0 });
    }
    for (const m of set) run(m, { backgroundColor: "transparent" });
  };
}
