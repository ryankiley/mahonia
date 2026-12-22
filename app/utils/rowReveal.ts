import { motionIsInstant } from "~/plugins/inputModality.client";
import { springCss } from "~/utils/spring";

/**
 * AN ADD LINK BECOMES THE ROW, on a trip day, as "Add an item" does in a gear folder
 * (FolderRows' item-in and ItemRow's foldAway; Ryan, 2026-12-22: "the same we use on gear
 * page"): the row's name stands where the link was and doesn't move, its box grows under it
 * on the step spring while the rest of it fades in, and the links fade in as the growth
 * carries them down. By script and not a class because a trip row is itself a grid of lines,
 * with no one track to grow, so its height is read and run.
 */
const canMove = (el: Element) => typeof el.animate === "function" && !motionIsInstant();
const beat = (name: "step" | "fade") => {
  const { duration, easing } = springCss(name);
  return { duration, easing };
};
/** a row's lines held at the size they are: squeezed, the name's own gave 3px and moved it */
const lines = (row: Element) => ({ gridTemplateRows: getComputedStyle(row).gridTemplateRows });
/** everything in a row but its name, which holds still */
const details = (row: Element) => [...row.children].filter((c) => !c.classList.contains("wprow__name"));

/**
 * `rows` have just been listed: the first where the link was, any after it (a hike's trail
 * end) unfolding with it. `links` are the add links under them, and `figures` a line of the
 * day's own that came with the row, above it.
 */
export function revealRows(rows: readonly HTMLElement[], links?: HTMLElement | null, figures?: HTMLElement | null) {
  const [first] = rows;
  if (!first || !canMove(first)) return;
  const step = beat("step");
  const fade = beat("fade");
  // read before anything runs, so no height is one already moving
  const full = rows.map((r) => ({ height: `${r.offsetHeight}px`, ...lines(r) }));
  const figuresHeight = figures ? `${figures.offsetHeight}px` : "";
  rows.forEach((r, k) => {
    // the first keeps the space over its name, which is what holds the name still
    r.animate([{ ...full[k], height: 0, paddingBottom: 0, ...(k ? { paddingTop: 0 } : {}) }, full[k]!], step);
    for (const el of k ? r.children : details(r)) el.animate([{ opacity: 0 }, {}], fade);
  });
  links?.animate([{ paddingTop: 0 }, {}], step);
  links?.animate([{ opacity: 0 }, {}], { ...fade, delay: step.duration / 3, fill: "backwards" });
  figures?.animate([{ height: 0, marginTop: 0, opacity: 0, overflow: "clip" }, { height: figuresHeight, overflow: "clip" }], step);
}

/** The reverse: a blank row left folds back into the link. Null where nothing moves, and the
 *  row should simply go; else the run, held at its end for the caller to take the row off. */
export function foldRow(row: HTMLElement, links?: HTMLElement | null): Animation[] | null {
  if (!canMove(row)) return null;
  const step = { ...beat("step"), fill: "forwards" as const };
  const held = lines(row);
  const runs = [row.animate([{ ...held, height: `${row.offsetHeight}px` }, { ...held, height: 0, paddingBottom: 0 }], step)];
  for (const el of details(row)) runs.push(el.animate([{}, { opacity: 0 }], { ...beat("fade"), fill: "forwards" }));
  if (links) {
    // out of sight, and pulled up by the space over the row's name, which goes with the row
    const pull = getComputedStyle(row).paddingTop;
    runs.push(links.animate([{ opacity: 0, marginTop: 0 }, { opacity: 0, marginTop: `-${pull}` }], step));
  }
  return runs;
}
