import { motionIsInstant } from "../plugins/inputModality.client";
import { springCss } from "../utils/spring";

/** How long after the press the views change places: a third of the fade, by when the cover,
 *  on its steep curve, hides what's under it. Waiting out the rest only held the page blank. */
export const swapDelayMs = () => springCss("fade").duration / 3;

/**
 * Which of two views is ON SCREEN, for a page that crossfades between them: the one picked,
 * a beat late. The fade is a cover's, not the views' (.viewswap, atoms/modeswitch.scss):
 * it comes down over the view that leaves, the views change places under it, and it lifts off
 * the one that arrives. `switching` is the cover down; `shown` is what the views hide on.
 *
 * A switch with no motion swaps at once, and one taken back while the cover is still coming
 * down never swaps. Writing `shown` beside the pick swaps with no fade, for a change nobody
 * pressed for.
 */
export function useShownView<T extends string>(picked: () => T) {
  const shown = ref(picked()) as Ref<T>;
  let swapTimer: ReturnType<typeof setTimeout> | undefined;
  watch(picked, (to) => {
    clearTimeout(swapTimer);
    if (motionIsInstant()) shown.value = to;
    else if (to !== shown.value) swapTimer = setTimeout(() => (shown.value = to), swapDelayMs());
  });
  onScopeDispose(() => clearTimeout(swapTimer));
  return { shown, switching: computed(() => shown.value !== picked()) };
}
