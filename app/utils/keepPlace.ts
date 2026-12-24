import type { Ref } from "vue";
import { motionIsInstant } from "../plugins/inputModality.client";
import { rowsOnScreen } from "./rowsOnScreen";

// What a switch between reading, editing and packing needs only while it runs: your place on
// the page, the folders that turn late, and the rows' heights. The editor loads it once it's up.
//
// Your place on the page, across a change of everything on it: Edit and Done open and close
// the add rows between a list's folders, and swap a trip's days for others at other heights.
// What was at the top of the screen goes back to where it was.

/** A folder's body comes before its rows: rowsOnScreen skips the rows of one off screen. */
const SPOTS = "[data-folder], [data-spot], .item-wrap[data-item-id], .tripday__day";

const spotsOnScreen = (root: HTMLElement) => rowsOnScreen([...root.querySelectorAll<HTMLElement>(SPOTS)], window.innerHeight);

const bodyOf = (editor?: HTMLElement | null) => editor?.querySelector<HTMLElement>(".editor__body");
const barOf = (editor: HTMLElement) => editor.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0;

/** What a spot is on either side: the row's or the folder's id, or which day of the trip. */
function keyOf(el: HTMLElement, root: HTMLElement): string {
  const d = el.dataset;
  const day = () => [...(el.closest("[data-side]") ?? root).querySelectorAll(".tripday__day")].indexOf(el);
  return d.folder ?? d.spot ?? d.itemId ?? `day ${day()}`;
}

/**
 * Note what is on screen in `root`, under `top` px of toolbar. Returns the way back to it,
 * to call once the page has changed. At the very top of the page there is nothing to keep.
 *
 * It's called every frame while the page moves (holdPlace), so it measures the one spot it
 * holds and no other: asking every row of a long list where it was cost most of each frame,
 * and the switch stuttered (Ryan, 2026-12-23).
 */
export function keepPlace(root: HTMLElement, top: number, shown = spotsOnScreen(root)): () => void {
  if (window.scrollY <= 0) return () => {};
  const all = () => [...root.querySelectorAll<HTMLElement>(SPOTS)];
  const seen = shown.map(({ el }) => ({ el, key: keyOf(el, root), y: el.getBoundingClientRect().top }));
  // the first that starts under the toolbar; failing that, the one the screen is inside
  const first = seen.findIndex((s) => s.y >= top);
  const spots = first < 0 ? seen.reverse() : [...seen.slice(first), ...seen.slice(0, first).reverse()];
  const boxOf = (el: HTMLElement) => {
    const box = root.contains(el) ? el.getBoundingClientRect() : null;
    return box?.height ? box : null; // the side that isn't shown has none
  };
  let held: (typeof spots)[number] | undefined = spots[0];
  return () => {
    let box = held && boxOf(held.el);
    if (!box) {
      // what was held is on the other side now, or on one side only (a blank row, an empty
      // folder), so the next will do
      const now = all();
      held = undefined;
      for (const s of spots) {
        const el = now.find((e) => keyOf(e, root) === s.key && boxOf(e));
        if (!el) continue;
        held = { ...s, el };
        box = boxOf(el);
        break;
      }
    }
    if (!held || !box) return;
    const moved = box.top - held.y;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
  };
}

let leaving: HTMLElement[] = [];
/** The gear's face has changed and its rows' hasn't yet: mark the rows on screen, so what only
 *  their old face has fades out on them (atoms/item.scss) and on no others. `to` is the face
 *  that comes, or null when the press was taken back. Returns keepPlace's way back. */
export function leaveRows(root: HTMLElement, top: number, to: string | null): () => void {
  const shown = spotsOnScreen(root);
  const back = keepPlace(root, top, shown); // every read, then the marks: the other way round lays the page out twice
  endLeaving();
  if (to && !motionIsInstant()) leaving = shown.map(({ el }) => el).filter((el) => el.dataset.itemId);
  for (const el of leaving) el.dataset.leaving = to!;
  return back;
}
function endLeaving() {
  for (const el of leaving) el.removeAttribute("data-leaving");
  leaving = [];
}

/** A folder whose rows wait their turn to change face (useStagedFace). */
export interface Turning {
  /** how far off screen it stands, in px */
  distance(): number;
  turn(): void;
}
const waiting = new Set<Turning>();

/** Are there folders still to turn? The place is held until they have. */
export const turning = () => waiting.size > 0;

/** Turn the folders that waited, one a frame, nearest first, once nothing is `moving`; or as
 *  soon as you go to scroll to them. */
export async function turnLater(folder: Turning, moving: () => boolean): Promise<void> {
  const draining = turning();
  waiting.add(folder);
  if (draining) return;
  let hurry = false;
  const own = new AbortController();
  for (const by of ["wheel", "touchmove", "keydown"]) window.addEventListener(by, () => (hurry = true), { passive: true, signal: own.signal });
  while (waiting.size) {
    await new Promise(requestAnimationFrame);
    if (moving() && !hurry) continue;
    const next = [...waiting].map((w) => ({ w, d: w.distance() })).reduce((a, b) => (b.d < a.d ? b : a)).w;
    next.turn();
    waiting.delete(next);
  }
  own.abort();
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

/** The gear is about to turn to the face `to`, its rows still wearing `now`: their old marks
 *  fade, and your place is held until nothing is `moving` and every folder has turned. */
export function turnGear(editor: HTMLElement | null, to: string, now: string, moving: Readonly<Ref<boolean>>): void {
  const body = bodyOf(editor);
  if (!body) return;
  const back = leaveRows(body, barOf(editor!), to === now ? null : to);
  void nextTick(() => holdPlace(back, () => moving.value || turning()));
}

/**
 * Turn a trip between its two sides, which change too much inside to move between, so they
 * turn at once. The side that arrives is waited for: a Lazy component takes a few frames to
 * be there, and turned to first, the page stood empty for them.
 */
export async function turnTrip(editor: HTMLElement, on: boolean, turn: () => void): Promise<void> {
  const views = editor.querySelector(".editor__views")!;
  const built = `[data-side="${on ? "edit" : "read"}"][data-view="plan"] > *`;
  const frame = () => new Promise(requestAnimationFrame);
  let wait = views.querySelector(built) ? 0 : 30;
  for (; wait > 0; wait--) {
    await frame();
    // and a few more for what loads inside it (the trip's map)
    if (views.querySelector(built)) wait = Math.min(wait, 4);
  }
  const back = keepPlace(bodyOf(editor)!, barOf(editor));
  turn();
  await nextTick();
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

// READING ↔ EDITING ↔ PACKING: THE ROWS' HEIGHT. Each row swaps faces in one frame
// (atoms/item.scss). The two faces are one design and mostly one height, but not always:
// a name too long for its field wraps when it's read, and a long note can wrap a line
// sooner beside the checkbox. A row that changed height in one frame shoved every row below
// it (the checklist face once carried no note at all, and every noted row did). Here
// the row's height is one of the switch's slots: read each on-screen row's
// height before the render that flips data-rowface, read it again after, and ease every
// one that changed from the old to the new on the move spring, with the
// add rows (--t-slot, atoms/modeswitch.scss). The list's head, whose two sides turn with
// the lock, folds the same way. The faces swap when the slots start to
// move, half a fade after the press (useEditorMode's rowFace), so the fold starts with
// the swap: swapped at the press, the face that arrived stood in the old row's box for
// that half fade, a checklist row over the gap its note had left, or a note cut through
// and pressed onto the rule under it (Ryan, 2026-12-15). The row clips its own overflow
// already (its content-visibility brings paint containment), so the face that is
// taller than the row for now is cut at the row's edge, not drawn over the next. Rows
// off screen keep a remembered size and are skipped. A switch caught mid-fold starts
// from the height the row is drawn at.
// Layout, not transform — the one height animation in the switch that isn't a grid
// track — because the thing that changes is how much room the row takes, and only a
// height says that to the rows under it; it rides frames the slots above are already
// laying out.
// WHAT ARRIVES FADES IN AND THE NAME SLIDES, on the rows that are on screen and no
// others: the checkbox or the edit row's marks, and the name the checkbox's width. Both
// are CSS (atoms/item.scss) and the rows they play on are marked here, data-entering (the
// face they leave), for as long as they run. It used to be gated on the switch's beat alone, which started an
// animation on every row of the list, and again on a return from Trip, where the rows
// arrive under the crossfade's cover and need no fade of their own. A browser pays for
// an animation on a row it will never draw: in WebKit about half a millisecond each to
// style and a layer each to start, 190ms on a 190-row list, for the dozen on screen.
let rowFolds: Animation[] = [];
let entering: HTMLElement[] = [];
let enteringTimer: ReturnType<typeof setTimeout> | undefined;
function clearEntering() {
  clearTimeout(enteringTimer);
  for (const el of entering) el.removeAttribute("data-entering");
  entering = [];
}

/** Stop any fold and unmark its rows. */
export function endFolds(): void {
  for (const a of rowFolds) a.cancel();
  rowFolds = [];
  clearEntering();
  endLeaving();
}

/** Ease the rows on screen from the height they have now, wearing `was`, to the one the next
 *  render gives them. No `editor`, nothing to fold: only what still runs is ended. */
export function foldRows(editor: HTMLElement | null, was: string): void {
  const body = bodyOf(editor);
  const still = !body || motionIsInstant();
  // in-flight heights are read BEFORE the cancel, so a reversal starts where it's drawn.
  // rowsOnScreen leaves the rows inside an off-screen group unasked (utils/rowsOnScreen.ts),
  // and the sections go in ahead of their rows for the same reason: the rows of a folder
  // skipped off screen (FolderSection) would each lay the whole folder out to answer.
  const onScreen = (what: string) => (still ? [] : rowsOnScreen([...body.querySelectorAll<HTMLElement>(what)], window.innerHeight));
  const rows = onScreen(".folder__bodyinner, .editor__ungrouped, .item-wrap").filter(({ el }) => el.classList.contains("item-wrap"));
  const [head] = onScreen(".editor__head");
  endFolds();
  if (!(rows.length || head)) return;
  // marked before the render that swaps the faces, so the face is styled with its
  // animations the moment it is displayed, which is what starts them
  entering = rows.map(({ el }) => el);
  for (const el of entering) el.setAttribute("data-entering", was);
  const { duration, easing } = springCss("move");
  // the slide runs a move; the marks' fade waits half a move and runs a step
  enteringTimer = setTimeout(clearEntering, Math.max(duration, duration / 2 + springCss("step").duration) + 50);
  void nextTick(() => {
    const now = head && onScreen(".editor__head")[0];
    if (now && now.el !== head.el) {
      now.el.setAttribute("data-entering", was);
      entering.push(now.el);
      rows.push({ el: now.el, from: head.from });
    }
    const to = rows.map(({ el }) => el.getBoundingClientRect().height); // every read, then every write
    rows.forEach(({ el, from }, i) => {
      if (!duration || Math.abs(to[i]! - from) < 1) return;
      rowFolds.push(el.animate([{ height: `${from}px` }, { height: `${to[i]}px` }], { duration, easing }));
    });
  });
}
