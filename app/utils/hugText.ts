// A card as wide as what's in it, not the width its words wrapped at.
//
// A box sized to its content is as wide as that content would be on one line, up to its
// max-width. Once a line wraps, the box stays at the max-width while the wrapped lines fall
// short of it, and the card reads as padded on one side. CSS can't ask for the widest line,
// so this measures how far right anything in the card reaches: every line of its text (a
// Range's client rects) and every control or picture (its box), and pulls the card in to
// that, plus its padding.
//
// AND MEASURES AGAIN. Narrowing the card can re-break its text: the app's paragraphs wear
// `text-wrap: pretty` (reset.scss), and WebKit, given the narrower card, pulled words down
// to keep a lone "video." off the last line, so the lines came out shorter than the width
// they were measured at and the card was left padded on one side again (Ryan's phone,
// 2026-11-28). So it narrows until the lines stop moving, three passes at most: a pass can
// only shrink the card, and two settle a two-line card.
//
// AND NO WIDER THAN ITS WIDEST UNBROKEN LINE, where that costs no line. A sentence that wraps
// fills its first line to the card's edge, past a shorter paragraph under it that sits on one
// line, and the card hugs the long line: "…turning in 3D, saved" over "as a video." and a
// line that stops well short of both edges (Trail Spin's (i) card, 2026-11-28). Pulled in to
// the unbroken line, the sentence breaks to match it ("…in 3D," over "saved as a video."). If
// that would take another line anywhere, the card stays as it was.
//
// A card of rows is left alone: its rows are buttons that run the card's full width, so
// nothing is short of the edge. MenuList calls this on every card it shows (app/components).
const PASSES = 3;
const CONTROLS = "button, input, select, textarea, img, svg, video, canvas";

export function hugText(el: HTMLElement): void {
  el.style.inlineSize = "";
  const s = getComputedStyle(el);
  const px = (v: string) => Number.parseFloat(v) || 0;
  const inset = px(s.borderLeftWidth) + px(s.paddingLeft);
  const outset = px(s.paddingRight) + px(s.borderRightWidth);
  const range = document.createRange();
  const fit = (used: number) => (el.style.inlineSize = `${Math.ceil(used + inset + outset)}px`);

  /** From the card's content edge, in layout pixels: how far right its words and controls
   *  reach, how far the ones that sit on one line do (and every control), the room it has,
   *  and how many lines its words take. */
  function measure() {
    const box = el.getBoundingClientRect();
    // A menu card arrives scaled (the .menu enter transition), and client rects are drawn
    // sizes: the layout width says how much to undo.
    const scale = box.width / el.offsetWidth || 1;
    const left = box.left + inset * scale;
    let reach = left;
    let unbroken = left;
    let lines = 0;
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = texts.nextNode(); t; t = texts.nextNode()) {
      if (!t.textContent?.trim()) continue;
      range.selectNodeContents(t);
      const rects = [...range.getClientRects()];
      if (!rects.length) continue;
      const right = Math.max(...rects.map((r) => r.right));
      const count = new Set(rects.map((r) => Math.round(r.top))).size;
      reach = Math.max(reach, right);
      if (count === 1) unbroken = Math.max(unbroken, right);
      lines += count;
    }
    for (const thing of el.querySelectorAll(CONTROLS)) {
      const right = thing.getBoundingClientRect().right;
      reach = Math.max(reach, right);
      unbroken = Math.max(unbroken, right);
    }
    return {
      used: (reach - left) / scale,
      unbroken: (unbroken - left) / scale,
      room: el.offsetWidth - inset - outset,
      lines,
    };
  }

  let m = measure();
  // nothing (more) to pull in: a card of rows, one whose words don't wrap, or one settled
  for (let pass = 0; pass < PASSES && m.used > 0 && m.used < m.room - 1; pass++) {
    fit(m.used);
    m = measure();
  }
  if (m.unbroken <= 0 || m.unbroken >= m.used - 1) return;
  const was = el.style.inlineSize;
  fit(m.unbroken);
  if (measure().lines > m.lines) el.style.inlineSize = was;
}
