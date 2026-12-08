// The rows a switch has to move: the ones on screen, each with the height it is drawn at.
//
// A ROW INSIDE A ROW THAT IS OFF SCREEN IS NOT MEASURED. The editor's rows skip their own
// contents while they are off screen (content-visibility: auto, atoms/item.scss), and a
// group's contents are the rows nested in it. Asking for the box of one of those makes
// the browser style and lay out the whole skipped group to answer, a pass of its own per
// nested row, in the middle of the click, for rows nobody can see: on a list of 193 rows
// with 60 nested, a switch between Gear and Packing made 27 of them (Ryan, 2026-12-07:
// "I've noticed some lag"). Nothing is lost by not asking. A group that is off screen has
// no row on screen: its box holds its rows while it is drawn, and it draws none of them
// while it is skipped.
//
// Import-free and DOM-free, so the choice is tested without a page (tests/rowsOnScreen.test.ts).

/** What measuring needs of a row: its box, and whether another row sits inside it. */
interface Row<T> {
  getBoundingClientRect(): { top: number; bottom: number; height: number };
  contains(other: T): boolean;
}

/**
 * The rows on screen, with their drawn heights. `rows` is in document order (what
 * querySelectorAll gives): a group's row comes before the rows nested in it.
 */
export function rowsOnScreen<T extends Row<T>>(rows: readonly T[], viewportHeight: number): { el: T; from: number }[] {
  const shown: { el: T; from: number }[] = [];
  let off: T | undefined; // the last row found off screen: the rows inside it aren't asked
  for (const el of rows) {
    if (off?.contains(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.height && r.bottom > 0 && r.top < viewportHeight) shown.push({ el, from: r.height });
    else off = el;
  }
  return shown;
}
