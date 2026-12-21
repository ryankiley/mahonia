// The marks the trip map stands on its ground: what a pin is shaped like, and the elements it is
// built from. Drawing only: where a pin goes, when it gives way and what a press on one opens are
// the map's (RouteMap), and how it looks at rest, raised or as a dot is the stylesheet's
// (assets/styles/routemap/pins.scss).

import type { Marker } from "maplibre-gl";
import type { IconNode } from "~/utils/icon";
import { PIN_HUES, type PinHue } from "~/utils/pinHues";
import { waypointKindMeta } from "~/utils/waypointKinds";

/**
 * THE PIN'S SHAPE, measured off a reference map's own pin at 3× (Ryan, 2026-12-07: "really
 * measure and replicate their map pin. even the 'point' of it has a small rounding"), in that
 * pin's own points with the disc's centre at 0,0. A disc in a rim, the rim running on below it
 * into a short point whose sides curve in and whose tip is rounded, and under that a ringed dot
 * on the exact spot. The point's two sides are cubics fitted to the measured outline row by
 * row, to within a fifth of a device pixel.
 */
const BALLOON = {
  /** the disc's outer radius, and its rim */
  r: 29.833,
  rim: 3,
  /** how far below the centre the point's rounded tip reaches */
  tip: 35.933,
  /** the outline: the disc, then down the right side to the tip, round it, and back up */
  path:
    "M9.341 28.333C5.225 29.69 2.683 31.074 0.699 35.481A0.767 0.767 0 0 1 -0.699 35.481" +
    "C-2.683 31.074 -5.225 29.69 -9.341 28.333A29.833 29.833 0 1 1 9.341 28.333Z",
  /** the glyph's 24-unit box, centred on the disc */
  glyph: 36,
  /** the dot: its centre below the disc's, its radius and its ring */
  pointY: 41,
  pointR: 3.667,
  ring: 1.333,
};
/**
 * The SQUARE HEAD, for getting about: a phone's own map draws an airport as a rounded square
 * where its other points are round (Ryan, 2026-12-08: "[it] seems to use shape for things like
 * airports. we should too"), and here every way of getting about wears one, bus, train, lift
 * and plane, so the shape says "a way on" before the glyph says which. The same width as the
 * disc, its fill's corner 27% of its side as measured off that map at 3x, the rim round it as
 * wide as the disc's, and the same point under it, its sides starting from the flat foot and
 * its tip where the disc's is, so the pin stands on its point exactly as a round one does.
 */
const SQUARE = (() => {
  const { r, rim } = BALLOON;
  const inner = r - rim;
  const k = 0.27 * 2 * inner;
  const K = k + rim;
  const n = (v: number) => Number(v.toFixed(3));
  return {
    /** the fill's corner radius */
    corner: n(k),
    path:
      `M9.341 ${r}C5.225 30.922 2.683 32.033 0.699 35.481A0.767 0.767 0 0 1 -0.699 35.481` +
      `C-2.683 32.033 -5.225 30.922 -9.341 ${r}L${n(-r + K)} ${r}A${n(K)} ${n(K)} 0 0 1 ${-r} ${n(r - K)}` +
      `L${-r} ${n(-r + K)}A${n(K)} ${n(K)} 0 0 1 ${n(-r + K)} ${-r}L${n(r - K)} ${-r}` +
      `A${n(K)} ${n(K)} 0 0 1 ${r} ${n(-r + K)}L${r} ${n(r - K)}A${n(K)} ${n(K)} 0 0 1 ${n(r - K)} ${r}Z`,
  };
})();
/**
 * TWO SIZES, as a phone's own map draws its places (Ryan, 2026-12-08, of matching its sizes:
 * "Match it exactly"). At rest a place is a MARKER, a round badge centred on its spot, its
 * glyph inside; the one picked (its card open) or picked up (dragged) rises into the BALLOON,
 * the drop pin with its point on the spot. That map never stands a field of balloons: they
 * are its way of saying "this one".
 *
 * The balloon's disc, across: 60, as that map draws it.
 */
const PIN_PX = 60;
const PIN_SCALE = PIN_PX / (2 * BALLOON.r);
/**
 * The marker, measured off that map's search results at 3x (2026-12-08): a 19.7 disc in a
 * 1.3 rim, so 22.3 across, its glyph's box 14. The same family colours, top to foot.
 */
export const MARK = { px: 22.333, rim: 1.333, glyph: 14 };
/** the disc and its point, the gap under it, and the dot */
const BALLOON_PX = (BALLOON.r + BALLOON.tip) * PIN_SCALE;
const PIN_GAP_PX = (BALLOON.pointY - BALLOON.pointR - BALLOON.tip) * PIN_SCALE;
const POINT_PX = 2 * BALLOON.pointR * PIN_SCALE;
/** A marker given way to a pin (declutter) folds to a dot this big. */
export const DOT_PX = 10;
/** The pin's whole box: the disc and its point, the gap, the dot. */
export const PIN_BOX_PX = BALLOON_PX + PIN_GAP_PX + POINT_PX;
/**
 * How far down the box the pin's POINT falls: the middle of the balloon's dot, not the box's
 * bottom edge, which would put every balloon half a dot below the metre of route it marks. The
 * marker is centred there. Also how far a raised balloon stands above its point, which its card
 * keeps clear of.
 */
export const PIN_TIP_PX = (BALLOON.r + BALLOON.pointY) * PIN_SCALE;
/** From a marker to its name beside it (nameTag): 5, as measured off that map. */
const NAME_GAP_PX = 5;
/** how far a name's near edge stands from its pin's middle: half the disc and the gap */
export const NAME_REACH_PX = MARK.px / 2 + NAME_GAP_PX;
/** What a marker covers, for whether a name fits beside it (namesToShow): centred on its spot. */
export const PIN_SHAPE = { disc: MARK.px, rise: 0, gap: NAME_GAP_PX, dot: DOT_PX };
const PIN_GLYPH_PX = 17;
const PIN_GLYPH_STROKE = 2;
/**
 * A glyph as an SVG STRING, for a pin built as DOM rather than by <SvgIcon>: the icon data is
 * a plain `[tag, attrs][]` array (app/utils/icon.ts), which is why this is a dozen lines
 * rather than a dependency.
 *
 * The stroke width is set once on the <svg>, as <SvgIcon> does, and the paths inherit a
 * weight chosen for the size they're actually drawn at; a part that carries its own (a
 * filled dot's hairline) keeps it.
 */
export function iconSvg(icon: IconNode): string {
  return `<svg viewBox="0 0 24 24" width="${PIN_GLYPH_PX}" height="${PIN_GLYPH_PX}" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconParts(icon)}</svg>`;
}
function iconParts(icon: IconNode): string {
  return icon
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .map(([k, v]) => `${k}="${String(v).replace(/[<>&"]/g, "")}"`)
        .join(" ");
      return `<${tag} ${a}/>`;
    })
    .join("");
}

/**
 * The pin every mark on the map wears: a waypoint, a day boundary, the finish and a place
 * alike, so none can be cut to a different size or anchored at a different point.
 *
 * The GLYPH inside the disc, not a bare dot. Colours alone asked the reader to hold a
 * legend in their head that the map has nowhere to print; a droplet says "water" without
 * one, and it still says it to somebody who can't separate the blue from the violet. The
 * kind's family fills the disc and its dot.
 *
 * INVERTED (the `--dark` variant): the itinerary's own marks, and the route's two ends, wear
 * ink whatever their kind. A disc in a kind's colour says "one of the things you will pass":
 * water, a landmark. A camp is where the plan puts you and the ends are where the route begins
 * and stops, statements the ROUTE makes rather than categories of thing, and ink says so at a
 * glance. A DAY BOUNDARY wears exactly this (renderBounds): a tent, because that is what the end
 * of a day is, and the same disc, hover, lift and grab as a waypoint; on the map it IS one. (A
 * place, off the route, wears its own kind's family: renderPlaces.)
 */
export function pinEl(kind: string, variant = "", icon?: IconNode, name?: string): HTMLElement {
  const meta = waypointKindMeta(kind);
  return dropEl(variant.includes("routemap__pin--dark") ? "ink" : meta.hue, icon ?? meta.icon, variant, name);
}
/** Each pin's own gradient needs its own id: an SVG id is the document's, and a second pin's
 *  `url(#…)` would otherwise paint with the first pin's colours. */
let pinSeq = 0;
/**
 * The pin itself, in a glyph and a family: pinEl's, and a place's (renderPlaces). The BALLOON is
 * the <i>, one SVG drawn in BALLOON's own units: the outline in the rim's colour, the disc's fill
 * over it as a gradient from its family's top down to its foot, and the glyph; the dot under it
 * is the <b>, in the foot's colour. The MARKER is the .routemap__pinmark, centred on the spot: a rim, the same
 * gradient in a disc, the glyph. Which one shows is the CSS's (is-open, is-lifted). Getting
 * about wears a rounded square in both (SQUARE). Its name, if it has one, beside it (nameTag).
 */
export function dropEl(hue: PinHue, icon: IconNode, variant = "", name?: string): HTMLElement {
  const el = document.createElement("div");
  el.className = `routemap__pin${variant}`;
  el.style.width = `${PIN_PX}px`;
  el.style.height = `${PIN_BOX_PX}px`;
  el.style.setProperty("--pin-top", PIN_HUES[hue].top);
  el.style.setProperty("--pin-bottom", PIN_HUES[hue].base);
  el.style.setProperty("--pin-name", PIN_HUES[hue].name);
  el.style.setProperty("--pin-balloon", `${BALLOON_PX}px`);
  el.style.setProperty("--pin-point-px", `${POINT_PX}px`);
  el.style.setProperty("--pin-ring", `${BALLOON.ring * PIN_SCALE}px`);
  el.style.setProperty("--pin-tip", `${PIN_TIP_PX}px`);
  el.style.setProperty("--pin-mark", `${MARK.px}px`);
  el.style.setProperty("--pin-fold", String(MARK.px / PIN_PX));
  el.style.setProperty("--pin-dot-scale", String(DOT_PX / MARK.px));
  el.style.setProperty("--pin-name-gap", `${NAME_GAP_PX}px`);
  const { r, rim, tip, glyph: g } = BALLOON;
  const id = `routemap-pin-${++pinSeq}`;
  const square = hue === "transit";
  el.innerHTML =
    `<i><svg viewBox="${-r} ${-r} ${2 * r} ${r + tip}" aria-hidden="true">` +
    `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" style="stop-color:var(--pin-top)"/><stop offset="1" style="stop-color:var(--pin-bottom)"/>` +
    `</linearGradient></defs>` +
    `<path d="${square ? SQUARE.path : BALLOON.path}" style="fill:var(--map-pin-rim)"/>` +
    (square
      ? `<rect x="${rim - r}" y="${rim - r}" width="${2 * (r - rim)}" height="${2 * (r - rim)}" rx="${SQUARE.corner}" fill="url(#${id})"/>`
      : `<circle r="${r - rim}" fill="url(#${id})"/>`) +
    `<svg x="${-g / 2}" y="${-g / 2}" width="${g}" height="${g}" viewBox="0 0 24 24" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round">${iconParts(icon)}</svg>` +
    `</svg></i><b></b>` +
    markEl(id, square, icon);
  nameTag(el, name);
  return el;
}
/** The marker, in MARK's own pixels: the rim, the family's gradient over it, and the glyph. */
function markEl(id: string, square: boolean, icon: IconNode): string {
  const { px, rim, glyph: g } = MARK;
  const h = px / 2;
  const fill = h - rim;
  const shape = (half: number, extra: string) =>
    square
      ? `<rect x="${-half}" y="${-half}" width="${2 * half}" height="${2 * half}" rx="${0.27 * 2 * fill + (half - fill)}" ${extra}/>`
      : `<circle r="${half}" ${extra}/>`;
  return (
    `<span class="routemap__pinmark"><svg viewBox="${-h} ${-h} ${px} ${px}" aria-hidden="true">` +
    `<defs><linearGradient id="${id}m" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" style="stop-color:var(--pin-top)"/><stop offset="1" style="stop-color:var(--pin-bottom)"/>` +
    `</linearGradient></defs>` +
    shape(h, `style="fill:var(--map-pin-rim)"`) +
    shape(fill, `fill="url(#${id}m)"`) +
    `<svg x="${-g / 2}" y="${-g / 2}" width="${g}" height="${g}" viewBox="0 0 24 24" fill="none" stroke-width="${PIN_GLYPH_STROKE}" stroke-linecap="round" stroke-linejoin="round">${iconParts(icon)}</svg>` +
    `</svg></span>`
  );
}
/**
 * A PIN'S NAME, beside it: to the right of its disc and level with it, in its family's colour
 * over a halo of the ground, as a phone's own map names its points (Ryan, 2026-12-08: "don't
 * [they] put the label off of the icon, too?"). Only a name somebody gave it: a waypoint left
 * unnamed is said by its glyph, and a night by its tent. It gives way to every pin, dot and
 * name it would cover (declutter, namesToShow), and to the pin's own dot.
 *
 * Text, never html: a name is typed by whoever holds the list's link (see pressable).
 */
export function nameTag(el: HTMLElement, name: string | undefined) {
  let tag = el.querySelector<HTMLElement>(".routemap__pinname");
  if (!name?.trim()) return tag?.remove();
  if (!tag) {
    tag = document.createElement("span");
    tag.className = "routemap__pinname";
    tag.setAttribute("aria-hidden", "true");
    el.append(tag);
  }
  if (tag.textContent === name) return;
  tag.textContent = name;
  // the halo is the same words drawn under them (the CSS), read from here: still text
  tag.dataset.name = name;
  nameSize.delete(tag);
}
/** a name's size, read once it is on the map; its words change only through nameTag */
const nameSize = new WeakMap<HTMLElement, { w: number; h: number }>();
export function nameBox(mark: Marker): { w: number; h: number } | undefined {
  const tag = mark.getElement().querySelector<HTMLElement>(".routemap__pinname");
  if (!tag) return undefined;
  let size = nameSize.get(tag);
  if (!size) {
    size = { w: tag.offsetWidth, h: tag.offsetHeight };
    if (size.w) nameSize.set(tag, size);
  }
  return size;
}

/**
 * Where a popup's tip goes from the point it's about, by the side MapLibre opens it on: above
 * the raised balloon rather than on its tip, or its card sat over the very pin it was about (Ryan,
 * 2026-12-06: "can you not cover the map icon when popover arrives"), and under its dot when the
 * card opens below.
 */
export const POPUP_OFFSET = {
  center: [0, -PIN_TIP_PX / 2],
  top: [0, POINT_PX / 2],
  "top-left": [0, POINT_PX / 2],
  "top-right": [0, POINT_PX / 2],
  bottom: [0, -PIN_TIP_PX],
  "bottom-left": [0, -PIN_TIP_PX],
  "bottom-right": [0, -PIN_TIP_PX],
  left: [PIN_PX / 2, -PIN_TIP_PX / 2],
  right: [-PIN_PX / 2, -PIN_TIP_PX / 2],
} satisfies Record<string, [number, number]>;
