// Which of a list's three views you're in — lifted out of GearEditor so the row
// components can reach it WITHOUT it being a prop.
//
// That distinction is the whole point of this file. As a prop (`packed`), every mode
// switch re-rendered all ~150 ItemRows — each one diffing an ~80-node subtree to change,
// in the end, one thing: which of its two row faces is displayed. The switch is now
// CSS-driven (a data-rowface attribute on the editor body; see atoms/item.scss), and the
// rows subscribe to nothing that changes per switch:
//
//   · event handlers (a blur guard, say) read `mode.value` at call time — handler reads
//     don't register reactive dependencies, so no row re-renders when mode flips;
//   · the two latches below are read in row templates, and each flips at most ONCE per
//     page life, so they cost one re-render ever, not one per switch.
//
// Module singleton, like useItemDnd and for the same reason: one editor, one mode.
// Client-only by nature (GearEditor is a .client component); the storage read is
// guarded anyway so importing this in a server context stays inert.

import { recall, remember } from "../utils/remember";
import { motionIsInstant } from "../plugins/inputModality.client";
import { springCss } from "../utils/spring";
import { hasRealContent } from "~~/shared/localList";
import type { ListSnapshot } from "~~/shared/types";

export type EditorMode = "edit" | "pack" | "plan";
export const MODE_ORDER: EditorMode[] = ["edit", "pack", "plan"];
/** The two views a list has: the gear, which Gear and Packing show in two faces, and the plan. */
export type EditorView = "gear" | "plan";
export const viewOf = (m: EditorMode): EditorView => (m === "plan" ? "plan" : "gear");
// Unlike the other gear.*.v1 preferences this one is genuinely new behaviour: mode used
// to reset on reload. Planning is somewhere you WORK across sittings, so it stays put.
const MODE_KEY = "gear.mode.v1";

/** Whether a list opens unlocked: one with nothing in it yet has nothing to read. */
export const opensInEditing = (list: ListSnapshot): boolean => !hasRealContent(list);

// How long a switch's motion runs, which is how long the beat has to hold: the slots
// that fold on --t-slot land at --mode-end (half a fade, then a move), and what arrives
// on --t-in lands last (half a fade and half a move, then a step; atoms/modeswitch.scss).
// Read off the same tokens, so a retune can't leave the beat short: it was a flat 420ms,
// which ended before either, and a transition the beat gates (the add links' fade-in)
// was cut where it stood. The 30ms is two frames past the last landing.
function switchMs(): number {
  const fade = springCss("fade").duration;
  const move = springCss("move").duration;
  return fade / 2 + Math.max(move, move / 2 + springCss("step").duration) + 30;
}

let singleton: ReturnType<typeof create> | undefined;

function create() {
  const stored = (): EditorMode => {
    const m = recall(MODE_KEY) as EditorMode | null; // null in private mode / no storage
    return m && MODE_ORDER.includes(m) ? m : "edit";
  };
  const mode = ref<EditorMode>(import.meta.client ? stored() : "edit");

  // READING OR EDITING. A list you've built opens to be read, as its share page reads, and
  // the Edit button unlocks it (EditPill); one with nothing in it opens unlocked. Never
  // stored: every list opens by that rule, each time.
  // The rows don't subscribe to this either: the editor's body carries it as an attribute
  // and CSS shows one side or the other (atoms/modeswitch.scss).
  const editing = ref(true);

  // Mount latches. Each row face mounts the first time its mode is entered and then
  // STAYS mounted, hidden by CSS in the other modes — so a switch stops tearing down
  // and rebuilding 150 subtrees, and a list opened straight into packing mode never
  // builds edit rows it hasn't shown. false → true once per list, never back. (The views
  // have latches of their own, GearEditor's sides.)
  const everEdit = ref(mode.value === "edit");
  const everPacked = ref(mode.value === "pack");

  // WHICH FACE THE GEAR WEARS: the mode, except in Trip, where it stays what it last
  // was. The pack bar, the totals' fold and the folders' add rows are all keyed on this
  // one (the body's data-face), and the rows' faces on it half a fade late (rowFace,
  // below), not on the mode, because Trip shows
  // none of them: keyed on the mode, leaving Packing for Trip turned every row on
  // screen to its edit face inside the view that was fading out (restyled and laid out
  // for a sixth of a second of fade, and seen), and a list opened in Packing, which has
  // no edit faces yet, lost its rows outright. A page opened in Trip has no last face,
  // and takes the edit one.
  const face = ref<Exclude<EditorMode, "plan">>(mode.value === "pack" ? "pack" : "edit");

  // WHICH FACE THE ROWS WEAR: the face, half a fade late, when the switch's slots start
  // to move (--mode-slot, atoms/modeswitch.scss). A row's two faces aren't one height
  // (the edit face carries the note), and the row's height is one of those slots
  // (GearEditor's row fold). Swapped at the press, the face that arrived stood in the
  // old row's box for that half fade: a checklist row over the gap its note had left,
  // or a note cut through and pressed onto the rule under it (Ryan, 2026-12-15: "when a
  // gear list has notes and I switch to packing, the animation is poor"). The folders'
  // edit chrome goes with the rows. The header's slots, the pack bar and the add rows
  // stay on `face`: what leaves them fades at the press.
  const rowFace = ref(face.value);

  // WHICH VIEW IS ON SCREEN, the gear or the plan: the mode's own, half a fade late. A
  // switch to or from Trip is a crossfade through the page's background, and the fade is
  // a cover's, not the views' (atoms/modeswitch.scss): it comes down over the view that
  // leaves, the views change places under it, and it lifts off the one that arrives. So
  // the views swap when the cover is opaque, --mode-slot after the press, and until then
  // the one that leaves is the one shown. A switch with no motion swaps at once, and one
  // taken back while the cover is still coming down never swaps at all.
  const shown = ref<EditorView>(viewOf(mode.value));
  let swapTimer: ReturnType<typeof setTimeout> | undefined;

  // Whether what's on screen is the reading side. Packing has only its own, whichever way
  // the list is held: its rows are the editor's.
  const reading = computed(() => !editing.value && (shown.value === "plan" || rowFace.value === "edit"));

  // The session (useGearList's epoch) the opening rule was last asked for. Kept here, not in
  // the editor, because a draft that saves can remount the editor: it is still the list you
  // were typing in, so it stays unlocked.
  let openedFor: number | undefined;
  /** A list is on screen: hold it by the opening rule, once per session. */
  function opened(session: number, list: ListSnapshot) {
    if (session === openedFor) return;
    openedFor = session;
    editing.value = opensInEditing(list);
    // the last list's rows are gone, so the faces start again with what this one needs
    everEdit.value = editing.value && mode.value === "edit";
    everPacked.value = mode.value === "pack";
  }
  // sync, so the edit faces are built in the render that shows them
  watch(
    editing,
    (on) => {
      if (on && shown.value === "gear" && rowFace.value === "edit") everEdit.value = true;
    },
    { flush: "sync" },
  );

  // True for a beat after each switch. The CSS fade (atoms/item.scss) is gated on this
  // so it plays exactly when the old <Transition> enter played — on a mode switch — and
  // not when a row APPEARS for any other reason (a newly added item, the latch's
  // first mount on initial load). A switch with no motion to run — made from the
  // keyboard, or with reduced motion on — raises no beat at all: nothing would play
  // inside it, and the starting styles it gates would only be there to undo.
  const switching = ref(false);
  let switchTimer: ReturnType<typeof setTimeout> | undefined;

  watch(mode, (m) => {
    remember(MODE_KEY, m);
    if (m !== "plan") face.value = m;
    if (m === "pack") tally("packing_opened");
    else if (m === "plan") tally("trip_opened");
    clearTimeout(switchTimer);
    clearTimeout(swapTimer);
    const to = viewOf(m);
    // The views and the rows' faces change together, half a fade after the press. A row
    // face is built when the rows first turn to it, not at the press: built then it
    // stood hidden for the half fade, and a note measured by hand (Safari, dom.ts
    // fitTextarea) took the hidden box's height of nothing.
    const settle = () => {
      shown.value = to;
      rowFace.value = face.value;
      if (to !== "gear") return;
      if (rowFace.value === "pack") everPacked.value = true;
      else if (editing.value) everEdit.value = true;
    };
    if (motionIsInstant()) {
      settle();
      switching.value = false;
      return;
    }
    if (to !== shown.value || face.value !== rowFace.value) swapTimer = setTimeout(settle, springCss("fade").duration / 2);
    switching.value = true;
    switchTimer = setTimeout(() => (switching.value = false), switchMs());
  });

  return { mode, face, rowFace, shown, editing, reading, opened, everEdit, everPacked, switching };
}

export function useEditorMode() {
  // Built in a DETACHED scope: `watch` binds to whichever component is in setup at
  // the time, and the first caller is the editor of whatever list the page opened
  // on. Reopening another list (or a draft becoming a saved list, /e → /e/{code})
  // unmounts that editor and would take the latch watchers with it — the singleton
  // lived on with `mode` still moving but everPacked/switching frozen, so packing
  // mode showed "0 of N packed" over a folder with no rows in it.
  return (singleton ??= effectScope(true).run(create)!);
}
