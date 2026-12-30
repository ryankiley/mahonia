import { nextTick } from "vue";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { springCss } from "~/utils/spring";

/**
 * A REMOVED ROW GOES AS THE LIST CLOSES OVER IT, and an undone one comes back as it opens.
 *
 * The edit never waits: it is dispatched at once (the totals, the save and the Undo bar all
 * start there) and the list is laid out as it ends. What moved because of it then glides from
 * where it was, on `translate`, and the row that left is put back over its old place, inert,
 * to fade and be covered. So a second remove, a drag or a poll landing mid-way meets a list
 * that is already right, and one more remove carries on from what is on screen.
 *
 * On `translate` and not a height: text placed by layout is drawn at whole pixels, each line
 * rounding on its own frame, so rows closing a gap by layout jitter against one another.
 *
 * Only an edit run through here moves anything. A row changing folder or a filter doesn't.
 */
type Way = "shut" | "open";
interface Place {
  top: number;
  bottom: number;
}
interface Batch {
  ways: Map<string, Way>;
  before: Map<Element, Place>;
  /** each row going, and what it stood in, innermost first */
  chains: Map<string, HTMLElement[]>;
}
let batch: Batch | undefined;
/** rows on their way out, by id */
const leaving = new Map<string, HTMLElement>();
const moving = new Set<Animation>();
/** the boxes that clip, let out while what they hold is on its way in */
const lifted = new Set<HTMLElement>();

const ROWS = "[data-item-id], [data-folder]";
/** What My Gear's lines go by here: a piece or a kit, and a line of a kit (a piece can be in
 *  several, so its own id wouldn't say which). */
export const gearLine = (id: number) => `gear-${id}`;
export const kitLine = (kit: number, part: number | "own") => `kit-${kit}-${part}`;
const px = (n: number) => `${n}px`;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"], [data-folder="${CSS.escape(id)}"]`);
/** An iPhone's window height stops above Safari's floating bar, with the page still showing
 *  around and below it (98px on an iPhone 18 Pro), so a row there is in view too. */
const UNDER_BAR = 120;
const inView = ({ top, bottom }: Place) => bottom > 0 && top < window.innerHeight + UNDER_BAR;
/** from under the rule line, which a row gains or loses with being first */
function placeOf(el: Element): Place {
  const { top, bottom } = el.getBoundingClientRect();
  return { top: top + el.clientTop, bottom };
}
/** Everything on the page a row's going could move, down to the rows. A folder off screen is
 *  measured and not looked into: reading in one would lay out all it had skipped. */
function measure(root: Element = document.body, places = new Map<Element, Place>()) {
  for (const el of root.children) {
    const at = placeOf(el);
    places.set(el, at);
    if (inView(at) && el.querySelector(ROWS)) measure(el, places);
  }
  return places;
}
function chainOf(el: HTMLElement) {
  const chain = [el];
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) chain.push(up);
  return chain;
}

/** Run an edit that takes a row or a folder out (or puts it back), and move the list to suit. */
export function foldRow(id: string, way: Way, edit: () => void) {
  const row = way === "shut" ? find(id) : null;
  const still = motionIsInstant() || typeof document.body.animate !== "function" || (way === "shut" && (!row || !inView(placeOf(row))));
  if (still) return edit();
  const first = !batch;
  batch ??= { ways: new Map(), before: measure(), chains: new Map() };
  batch.ways.set(id, way);
  if (row) {
    batch.chains.set(id, chainOf(row));
    for (const m of menusOf(row)) menuAt.set(m, m.getBoundingClientRect());
  }
  edit();
  // the edit has queued its render, so this is after it and before the paint
  if (first)
    nextTick(() => {
      const done = batch!;
      batch = undefined;
      play(done);
    });
}

/** One edit that takes several out, or none. */
export const foldRows = (ids: string[], way: Way, edit: () => void) => ids.reduce((run, id) => () => foldRow(id, way, run), edit)();

/** how much of a row is showing, and how faded it is */
function stateOf(el: HTMLElement) {
  const { clipPath, opacity } = getComputedStyle(el);
  const cut = Number(/^inset\(0px 0px ([\d.]+)px/.exec(clipPath)?.[1] ?? 0);
  return { shown: el.getBoundingClientRect().height - cut, faded: Number(opacity) };
}
function reveal(el: HTMLElement, from: { shown: number; faded: number }, to: { shown: number; faded: number }) {
  const { height } = el.getBoundingClientRect();
  const clip = (shown: number) => ({ clipPath: `inset(0px 0px ${px(height - shown)})` });
  const fill = to.shown ? "none" : "forwards";
  const move = springCss("move");
  // Going, a row fades ahead of being covered. Coming back it fades as it is uncovered: on the
  // quicker curve it was solid before there was enough of it showing to see it fade.
  const fade = to.shown ? move : springCss("fade");
  el.animate([{ opacity: from.faded }, { opacity: to.faded }], { duration: fade.duration, easing: fade.easing, fill });
  return el.animate([clip(from.shown), clip(to.shown)], { duration: move.duration, easing: move.easing, fill });
}

function settle() {
  for (const a of moving) a.cancel();
  moving.clear();
  for (const el of lifted) el.style.overflow = el.style.contentVisibility = "";
  lifted.clear();
}

function play({ ways, before, chains }: Batch) {
  settle(); // a move caught mid-way: `before` has where it had got to
  const rows: HTMLElement[] = [];
  for (const [id, way] of ways) {
    const row = way === "shut" ? putBack(id, chains.get(id)!, before) : comeBack(id);
    if (row) rows.push(row);
  }

  const held = new Set(rows.flatMap((r) => chainOf(r).slice(1)));
  const main = document.querySelector("main");
  for (const el of held) {
    if (!main?.contains(el) || el === main) continue;
    el.style.overflow = el.style.contentVisibility = "visible";
    lifted.add(el);
  }
  const { duration, easing } = springCss("move");
  const moves: [HTMLElement, number][] = [];
  for (const box of [document.body, ...held]) {
    for (const el of box.children as HTMLCollectionOf<HTMLElement>) {
      const was = before.get(el);
      if (!was || held.has(el)) continue;
      const now = placeOf(el);
      if (Math.abs(was.top - now.top) > 0.01 && (inView(was) || inView(now))) moves.push([el, was.top - now.top]);
    }
  }
  for (const [el, by] of moves) moving.add(el.animate([{ translate: `0 ${px(by)}` }, { translate: "0 0" }], { duration, easing }));
  const run = [...moving];
  // a cancel is the next move taking over, which settles this one itself
  Promise.all(run.map((a) => a.finished)).then(settle, () => {});
}

/** The row that left, over the place it had: out of the layout, the tab order and every
 *  lookup by id. With it goes what left because it did, a nest or the Unfiled section whose
 *  last row this was. */
function putBack(id: string, chain: HTMLElement[], before: Map<Element, Place>) {
  const at = chain.findIndex((el, i) => !el.isConnected && chain[i + 1]?.isConnected);
  const el = chain[at];
  const box = chain[at + 1];
  const was = el && before.get(el);
  const boxWas = box && before.get(box);
  if (!was || !boxWas) return null;
  const menus = menusOf(el);
  el.inert = true;
  el.setAttribute("aria-hidden", "true");
  for (const r of [el, ...el.querySelectorAll(ROWS)]) {
    r.removeAttribute("data-item-id");
    r.removeAttribute("data-folder");
  }
  const { offsetWidth } = box;
  Object.assign(el.style, { position: "absolute", top: "0", left: "0", width: px(offsetWidth), margin: "0" });
  box.append(el);
  const line = el.clientTop;
  el.style.borderTopColor = "transparent";
  const { left, top } = el.getBoundingClientRect();
  const now = placeOf(box);
  el.style.top = px(now.top + (was.top - boxWas.top) - line - top);
  el.style.left = px(box.getBoundingClientRect().left - left);
  for (const m of menus) dismiss(m);
  leaving.set(id, el);
  reveal(el, stateOf(el), { shown: 0, faded: 0 }).onfinish = () => {
    el.remove();
    if (leaving.get(id) === el) leaving.delete(id);
  };
  return el;
}

/** An undone row, from nothing, or from as far as it had gone. */
function comeBack(id: string) {
  const row = find(id);
  const was = leaving.get(id);
  leaving.delete(id);
  const from = was ? stateOf(was) : { shown: 0, faded: 0 };
  was?.remove();
  if (!row) return null;
  const whole = row.parentElement?.closest<HTMLElement>(".nestcollapse, .editor__ungrouped, .vsec");
  const el = whole?.querySelectorAll("[data-item-id]").length === 1 ? whole : row;
  reveal(el, from, { shown: el.getBoundingClientRect().height, faded: 1 });
  return el;
}

/** The menu "Remove item" was pressed in closes as a menu does, rather than being cut off
 *  with the row it hung from. */
const menuAt = new WeakMap<Element, DOMRect>();
const menusOf = (el: Element) => [...el.querySelectorAll<HTMLElement>(".popover")];
function dismiss(menu: HTMLElement) {
  const at = menuAt.get(menu);
  if (!at) return menu.remove();
  Object.assign(menu.style, { position: "fixed", inset: "auto", top: px(at.top), left: px(at.left), width: px(at.width), margin: "0", translate: "none" });
  menu.inert = true;
  document.body.append(menu);
  const { duration, easing } = springCss("step");
  menu.animate([{}, { opacity: 0, transform: "translateY(-2px)" }], { duration: duration * 0.6, easing, fill: "forwards" }).onfinish = () => menu.remove();
}
