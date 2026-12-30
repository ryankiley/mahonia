// One pixel of the type, as a number: exactly 1 up to the 1920px anchor, and growing with
// the root font-size past it. The script side of the stylesheet's --px (tokens.scss), for the
// gaps a script places things with (a menu's distance from its trigger, a tooltip's from
// the window's edge), so they open up with the spacing the CSS draws around them instead
// of staying at their px values beside 27px type on a 3000px window.
//
// Read off the root, a sixteenth of whose font-size is what --px is. Keep this file
// IMPORT-FREE, like app/utils/site.ts: anything can import it without pulling a chunk.

export function typeScale(): number {
  if (typeof document === "undefined") return 1;
  return parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
}
