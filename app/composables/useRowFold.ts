import { nextTick, onBeforeUnmount, onMounted, onUnmounted, type Ref } from "vue";
import { motionIsInstant } from "~/plugins/inputModality.client";
import { springCss } from "~/utils/spring";

/**
 * A REMOVED ROW FOLDS SHUT, and an undone one folds back open: the box runs between nothing
 * and its height on a spring while what's in it fades, and the rows below ride along.
 *
 * The edit never waits for it. A remove is dispatched at once (the totals, the save and the
 * Undo bar all start there), Vue takes the row out, and the element it took out is put back
 * for the length of the fold, inert and out of every row lookup. So a second remove, a drag
 * or a poll landing mid-fold meets a list that is already right.
 *
 * Only what `foldRow` names moves. A row also unmounts when it changes folder, or the page
 * goes, and those stay still.
 */
type Way = "shut" | "open";
const folding = new Map<string, Way>();
/** the element of a row still folding shut, for an Undo that comes before it is done */
const shutting = new Map<string, HTMLElement>();
const running = new WeakMap<Element, Animation[]>();

/** Run an edit that takes a row or a folder out (or puts it back), with its fold. */
export function foldRow(id: string, way: Way, edit: () => void) {
  folding.set(id, way);
  edit();
  // the edit has queued its render, so this is after it
  nextTick(() => folding.delete(id));
}

const inView = (r: DOMRect) => r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
/** what goes with the row: its whole nest, when it is the only one in it */
const boxOf = (el: HTMLElement) => {
  const nest = el.parentElement?.closest<HTMLElement>(".nestcollapse");
  return nest?.querySelectorAll(".item-wrap").length === 1 ? nest : el;
};
const px = (n: number) => `${n}px`;

/** its box as it stands, for a keyframe: `auto` can't be run to */
function boxNow(el: HTMLElement): Keyframe {
  const { paddingTop, paddingBottom, borderTopWidth, marginBottom } = getComputedStyle(el);
  return { height: px(el.offsetHeight), paddingTop, paddingBottom, borderTopWidth, marginBottom };
}

function run(el: HTMLElement, way: Way, from: Keyframe, faded: number, done: () => void) {
  const gap = parseFloat(getComputedStyle(el.parentElement!).rowGap) || 0;
  const flat = { height: "0px", paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px", marginBottom: px(-gap) };
  const { duration, easing } = springCss("move");
  const fade = springCss("fade");
  const shut = way === "shut";
  const to = shut ? flat : boxNow(el);
  el.style.overflow = "clip";
  const anims = [
    el.animate([shut ? from : { ...flat, ...from }, to], { duration, easing, fill: shut ? "forwards" : "none" }),
    el.animate(shut ? [{ opacity: faded }, { opacity: 0 }] : [{ opacity: faded }, {}], {
      duration: fade.duration,
      easing: fade.easing,
      fill: shut ? "forwards" : "none",
    }),
  ];
  running.set(el, anims);
  anims[0]!.onfinish = done;
}

export function useRowFold(root: Ref<HTMLElement | null>, id: () => string) {
  let left: { el: HTMLElement; place: HTMLElement; tall: Keyframe; faded: number; menus: [HTMLElement, DOMRect][] } | undefined;

  onBeforeUnmount(() => {
    const row = root.value;
    if (!row || folding.get(id()) !== "shut" || typeof row.animate !== "function" || motionIsInstant()) return;
    const el = boxOf(row);
    const rect = el.getBoundingClientRect();
    if (!el.parentElement || !inView(rect)) return;
    // its place held until it is back in it: without it the page is a row shorter for a
    // moment, and one scrolled near its end is moved up for good
    const place = document.createElement("div");
    place.style.height = px(el.offsetHeight);
    const above = el.previousElementSibling;
    if (above) above.after(place);
    else el.parentElement.prepend(place);
    left = {
      el,
      place,
      // where it is, which mid-way through opening is not its full height
      tall: boxNow(el),
      faded: Number(getComputedStyle(el).opacity),
      menus: [...el.querySelectorAll<HTMLElement>(".popover")].map((m) => [m, m.getBoundingClientRect()]),
    };
  });

  onUnmounted(() => {
    if (!left?.place.isConnected) return;
    const { el, place, tall, faded, menus } = left;
    const key = id();
    for (const a of running.get(el) ?? []) a.cancel();
    place.replaceWith(el);
    el.inert = true;
    el.setAttribute("aria-hidden", "true");
    el.classList.add("is-folding");
    for (const r of [el, ...el.querySelectorAll("[data-item-id]")]) r.removeAttribute("data-item-id");
    el.removeAttribute("data-folder");
    for (const [m, r] of menus) dismiss(m, r);
    shutting.set(key, el);
    run(el, "shut", tall, faded, () => {
      el.remove();
      if (shutting.get(key) === el) shutting.delete(key);
    });
  });

  onMounted(() => {
    const row = root.value;
    if (!row || folding.get(id()) !== "open" || typeof row.animate !== "function" || motionIsInstant()) return;
    const el = boxOf(row);
    // back before it had gone: the row takes over from the height it had reached
    const was = shutting.get(id());
    shutting.delete(id());
    const from = was?.isConnected ? { height: was.offsetHeight, faded: Number(getComputedStyle(was).opacity) } : { height: 0, faded: 0 };
    was?.remove();
    const rect = el.getBoundingClientRect();
    if (!inView(rect)) return;
    run(el, "open", { height: px(from.height) }, from.faded, () => {
      el.style.overflow = "";
    });
  });
}

/** The menu "Remove item" was pressed in closes as a menu does, rather than being cut off
 *  by the row folding under it. */
function dismiss(menu: HTMLElement, at: DOMRect) {
  Object.assign(menu.style, { position: "fixed", inset: "auto", top: px(at.top), left: px(at.left), width: px(at.width), margin: "0", translate: "none" });
  menu.inert = true;
  document.body.append(menu);
  const { duration, easing } = springCss("step");
  menu.animate([{}, { opacity: 0, transform: "translateY(-2px)" }], { duration: duration * 0.6, easing, fill: "forwards" }).onfinish = () => menu.remove();
}
