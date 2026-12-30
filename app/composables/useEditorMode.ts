// Which of a list's two views you're in, the gear or the trip. A module singleton, like
// useItemDnd and for the same reason: one editor, one mode. Client-only by nature
// (GearEditor is a .client component); the storage read is guarded anyway so importing this
// in a server context stays inert.

import { recall, remember } from "../utils/remember";
import { motionIsInstant } from "../plugins/inputModality.client";
import { springCss } from "../utils/spring";

export type EditorMode = "edit" | "plan";
export const MODE_ORDER: EditorMode[] = ["edit", "plan"];
export type EditorView = "gear" | "plan";
export const viewOf = (m: EditorMode): EditorView => (m === "plan" ? "plan" : "gear");
// Planning is somewhere you WORK across sittings, so the mode is remembered.
const MODE_KEY = "gear.mode.v1";

let singleton: ReturnType<typeof create> | undefined;

function create() {
  const stored = (): EditorMode => {
    const m = recall(MODE_KEY) as EditorMode | null; // null in private mode / no storage
    return m && MODE_ORDER.includes(m) ? m : "edit"; // "pack", once a mode of its own, is the gear
  };
  const mode = ref<EditorMode>(import.meta.client ? stored() : "edit");

  // The plan panel mounts the first time planning is entered and then STAYS, hidden by CSS:
  // the panel is lazy for the visits that never plan, and the route map keeps its pan and
  // zoom across switches.
  const everPlan = ref(mode.value === "plan");

  // WHICH VIEW IS ON SCREEN: the mode's own, half a fade late. A switch is a crossfade
  // through the page's background, and the fade is a cover's, not the views'
  // (atoms/modeswitch.scss): it comes down over the view that leaves, the views change places
  // under it, and it lifts off the one that arrives. So the views swap when the cover is
  // opaque, and until then the one that leaves is the one shown. A switch with no motion
  // swaps at once, and one taken back while the cover is still coming down never swaps.
  const shown = ref<EditorView>(viewOf(mode.value));
  let swapTimer: ReturnType<typeof setTimeout> | undefined;

  watch(mode, (m) => {
    remember(MODE_KEY, m);
    if (m === "plan") {
      everPlan.value = true;
      tally("trip_opened");
    }
    clearTimeout(swapTimer);
    const to = viewOf(m);
    if (motionIsInstant()) shown.value = to;
    else if (to !== shown.value) swapTimer = setTimeout(() => (shown.value = to), springCss("fade").duration / 2);
  });

  return { mode, shown, everPlan };
}

export function useEditorMode() {
  // Built in a DETACHED scope: `watch` binds to whichever component is in setup at
  // the time, and the first caller is the editor of whatever list the page opened
  // on. Reopening another list (or a draft becoming a saved list, /e → /e/{code})
  // unmounts that editor and would take the watcher with it, leaving `mode` moving
  // and `shown` frozen.
  return (singleton ??= effectScope(true).run(create)!);
}
