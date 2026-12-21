const CREDIT_SHOWN = "gear.map.credit.v1";
const CREDIT_MS = 5000;

/**
 * THE CREDIT, open as the map first shows and then folded to an (i) that opens it again
 * (Ryan, 2026-12-07, of the full line: "can any of these be hidden more"). OpenStreetMap's
 * attribution guidelines allow exactly this: the credit may collapse on the reader's first
 * interaction with the map, or five seconds after it appears, as long as an (i) keeps it a
 * tap away. It is also what MapLibre's own credit does on a map this narrow, which is how
 * OpenFreeMap's and Mapterhorn's own examples show theirs. Five seconds of the map ON
 * SCREEN, not since it was drawn: the inline map can draw below the fold, and a credit that
 * folded before anyone saw it would have been shown to no one.
 *
 * And only on the first map this browser shows: every map after that starts as the (i)
 * (Ryan, 2026-12-09, having asked for it closed always: "can it show first time only?").
 * The same guidelines say attribution shown at startup "does not need to be presented to the
 * user every time"; a credit that never opened on its own at all is outside them. It counts
 * as shown once it has been on screen open, which is when the five seconds start.
 */
export function useMapCredit() {
  const open = ref(recall(CREDIT_SHOWN) === null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen: IntersectionObserver | undefined;
  function foldOnceSeen(el: HTMLElement) {
    if (!open.value || typeof IntersectionObserver === "undefined") return;
    seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen?.disconnect();
        remember(CREDIT_SHOWN, String(Date.now()));
        timer = setTimeout(() => (open.value = false), CREDIT_MS);
      },
      { threshold: 0.5 },
    );
    seen.observe(el);
  }
  onScopeDispose(() => {
    seen?.disconnect();
    clearTimeout(timer);
  });

  return { open, foldOnceSeen };
}
