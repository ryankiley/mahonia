// Where a tip card sits beside the control it explains. Pure, so the arithmetic is
// tested on its own; TipCard measures and calls it, and only TipCard imports it.

export interface TipBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface TipPlacement {
  top: number;
  left: number;
  side: "below" | "above";
  /** Over the anchor's centre, from the card's left edge: where its entrance grows from. */
  originX: number;
}

/**
 * Below the anchor unless it only fits above, and the roomier side when it fits
 * neither. Centred on the anchor, then held inside the viewport's gutters, so a card
 * for a button at the bar's end slides in rather than running off the screen. Its
 * origin stays over the anchor's centre, but never closer to an edge than `corner`,
 * inside the card's rounded corner.
 */
export function placeTip(
  anchor: TipBox,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
  o: { gutter: number; gap: number; corner: number },
): TipPlacement {
  const below = viewport.height - (anchor.top + anchor.height) - o.gap - o.gutter;
  const above = anchor.top - o.gap - o.gutter;
  const side = card.height <= below || (card.height > above && below >= above) ? "below" : "above";
  const top = side === "below" ? anchor.top + anchor.height + o.gap : anchor.top - o.gap - card.height;
  const centre = anchor.left + anchor.width / 2;
  const maxLeft = Math.max(o.gutter, viewport.width - o.gutter - card.width);
  const left = Math.min(Math.max(centre - card.width / 2, o.gutter), maxLeft);
  const originX = Math.min(Math.max(centre - left, o.corner), card.width - o.corner);
  return { top, left, side, originX };
}
