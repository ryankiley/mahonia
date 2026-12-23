import { motionIsInstant } from "~/plugins/inputModality.client";
import { springCss } from "~/utils/spring";

/**
 * AN ADD LINK BECOMES THE ROW, on a trip day, as "Add an item" does in a gear folder
 * (FolderRows' item-in and ItemRow's foldAway; Ryan, 2026-12-22: "the same we use on gear
 * page"): the row's name stands where the link was, in the link's own words until you type, and
 * doesn't move. Its box grows under it on the step spring while the rest of it fades in, and the
 * links fade in as the growth carries them down. By script and not a class because a trip row is
 * itself a grid of lines, with no one track to grow, so its height is read and run.
 *
 * A row `apart` from its link is on a day with nothing else listed, whose links stand at the
 * page's margin: no link's words are where its name goes, so the name fades with the rest,
 * and the links, holding their place across, stay in sight and ride the growth.
 */
const canMove = (el: Element) => typeof el.animate === "function" && !motionIsInstant();
const beat = (name: "step" | "fade") => {
  const { duration, easing } = springCss(name);
  return { duration, easing };
};
/** a row's lines held at the size they are: squeezed, the name's own gave 3px and moved it */
const lines = (row: Element) => ({ gridTemplateRows: getComputedStyle(row).gridTemplateRows });
/** what fades in a row: everything but its name, which holds still, or the name too where
 *  the row is apart from its link */
const fades = (row: Element, apart = false) => [...row.children].filter((c) => apart || !c.classList.contains("wprow__name"));
/** the space over a row's name, which links riding under it make up at the closed end */
const pulled = (row: Element) => `-${getComputedStyle(row).paddingTop}`;
/** THE DAY'S LINE DRAWS DOWN to a row that opens under another (Ryan, 2026-12-23: "make the
 *  dotted line draw to the next item when we start entry"), and back up as it folds. It's the row
 *  above's (.tripday__rail's li::before), uncovered from its top, so its dots stand still. */
const drawLine = (row: Element, timing: KeyframeAnimationOptions, back = false) => {
  const line = [{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0)" }];
  return row.previousElementSibling?.animate(back ? line.reverse() : line, { ...timing, pseudoElement: "::before" });
};
/** the glyph the line runs to, which waits for it */
const isGlyph = (el: Element) => el.classList.contains("wprow__rail");

/**
 * `rows` have just been listed: the first where the link was, any after it (a hike's trail
 * end) unfolding with it. `links` are the add links under them, and `figures` a line of the
 * day's own that came with the row, above it. `linksStay` where the links are the same ones
 * after as before, so on a row apart they needn't fade. `from` is the height of a row the
 * first one takes over from, which it grows on from rather than from nothing.
 */
export function revealRows(
  rows: readonly HTMLElement[],
  links?: HTMLElement | null,
  { figures, apart = false, linksStay = false, from = 0 }: { figures?: HTMLElement | null; apart?: boolean; linksStay?: boolean; from?: number } = {},
) {
  const [first] = rows;
  if (!first || !canMove(first)) return;
  const step = beat("step");
  const fade = beat("fade");
  // read before anything runs, so no height is one already moving
  const full = rows.map((r) => ({ height: `${r.offsetHeight}px`, ...lines(r) }));
  const figuresHeight = figures ? `${figures.offsetHeight}px` : "";
  const ride = apart && linksStay;
  // the links ride down through where the row's words come in, so those wait for them
  const wait = ride ? { delay: step.duration / 3, fill: "backwards" as const } : {};
  // one taking over from another row has its line already
  const drawn = !from && drawLine(first, step);
  rows.forEach((r, k) => {
    // the first keeps the space over its name, which is what holds the name still
    const start = !k && from ? { height: `${from}px` } : { height: 0, paddingBottom: 0, ...(k ? { paddingTop: 0 } : {}) };
    r.animate([{ ...full[k], ...start }, full[k]!], step);
    for (const el of k ? r.children : fades(r, apart)) {
      const after = drawn && !k && isGlyph(el) ? { delay: step.duration / 3, fill: "backwards" as const } : wait;
      el.animate([{ opacity: 0 }, {}], { ...fade, ...after });
    }
  });
  if (ride) links?.animate([{ marginTop: pulled(first) }, { marginTop: 0 }], step);
  else {
    if (!from) links?.animate([{ paddingTop: 0 }, {}], step);
    links?.animate([{ opacity: 0 }, {}], { ...fade, delay: step.duration / 3, fill: "backwards" });
  }
  figures?.animate([{ height: 0, marginTop: 0, opacity: 0, overflow: "clip" }, { height: figuresHeight, overflow: "clip" }], step);
}

/** The reverse: a blank row left folds back into the link. Null where nothing moves, and the
 *  row should simply go; else the run, held at its end for the caller to take the row off. */
export function foldRow(row: HTMLElement, links?: HTMLElement | null, apart = false): Animation[] | null {
  if (!canMove(row)) return null;
  const step = { ...beat("step"), fill: "forwards" as const };
  const held = lines(row);
  const runs = [row.animate([{ ...held, height: `${row.offsetHeight}px` }, { ...held, height: 0, paddingBottom: 0 }], step)];
  // apart, the links come back up through its words, which are gone before they get there
  const fade = { ...beat("fade"), ...(apart ? { duration: step.duration / 3 } : {}), fill: "forwards" as const };
  for (const el of fades(row, apart)) runs.push(el.animate([{}, { opacity: 0 }], fade));
  const line = drawLine(row, step, true);
  if (line) runs.push(line);
  if (links) {
    // pulled up by the space over the row's name, which goes with the row; out of sight
    // where the name is standing in for them
    const seen = apart ? {} : { opacity: 0 };
    runs.push(links.animate([{ ...seen, marginTop: 0 }, { ...seen, marginTop: pulled(row) }], step));
  }
  return runs;
}
