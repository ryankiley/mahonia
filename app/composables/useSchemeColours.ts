// The line and background /trail-spin draws in: the theme's own until someone picks one. Until
// then they are the theme's foreground and page tokens (--foreground-primary on
// --background-primary) as the device's light or dark mode resolves them, and they change with
// it. The first pick, of either colour, fixes BOTH where they stand, and from then on the mode is
// ignored: a red line picked on black stays on black when the phone turns light at sunrise.
// Nothing is remembered, so a fresh page follows the device again.
//
// From the TOKENS, not copies of their values: the stage is a clear canvas over the page, whose
// background is already the token, so the line, the colour chips and the saved video's ground
// read from the same place, and the preview stays the video if the theme's black and white move.

import { hexOf } from "~~/shared/contrast";

export interface SchemeColours {
  ink: string;
  ground: string;
}

/** What the server and the prerendered page say, which nothing shows: the colours are drawn
 *  once the page is running, and read from the theme then. */
const BEFORE_THE_BROWSER: SchemeColours = { ink: "#ffffff", ground: "#000000" };

/**
 * The theme's foreground and page colours as they resolve right now, as hex for a colour
 * input. Read off a hidden element painted with the two tokens, because the variables
 * themselves can't be read as colours: in development they hold `light-dark(…)` as written, and
 * in production LightningCSS's pair of fallback variables. The element resolves either.
 */
export function themeColours(): SchemeColours {
  const probe = document.createElement("span");
  probe.style.cssText =
    "position: absolute; visibility: hidden; color: var(--foreground-primary); background-color: var(--background-primary)";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const read = { ink: hexOf(style.color), ground: hexOf(style.backgroundColor) };
  probe.remove();
  return { ink: read.ink ?? BEFORE_THE_BROWSER.ink, ground: read.ground ?? BEFORE_THE_BROWSER.ground };
}

/** `read` is how the theme's colours are found: the page's own tokens (themeColours), or a
 *  test's stand-in. It runs once in the browser and again whenever the device changes mode. */
export function useSchemeColours(read: () => SchemeColours = themeColours) {
  const theme = shallowRef(BEFORE_THE_BROWSER);
  const picked = shallowRef<SchemeColours | null>(null);
  if (import.meta.client) {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => (theme.value = read());
    sync();
    query.addEventListener("change", sync);
    onScopeDispose(() => query.removeEventListener("change", sync));
  }
  const current = computed(() => picked.value ?? theme.value);
  const ink = computed(() => current.value.ink);
  const ground = computed(() => current.value.ground);
  /** a colour someone chose: it and the other one, as they stand, are fixed from now on */
  const pick = (which: keyof SchemeColours, value: string) => {
    picked.value = { ...current.value, [which]: value };
  };
  return { ink, ground, picked: computed(() => picked.value !== null), pick };
}
