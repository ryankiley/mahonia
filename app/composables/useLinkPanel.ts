import { normalizeTrailUrl } from "~~/shared/trailLink";

/** A text field holding a DRAFT while there is something typed in it (ListHead's title says
 *  why), and answering with the reason when `send` refuses a value. */
export function textDraft(stored: () => string, send: (value: string) => string | void) {
  const draft = ref<string | null>(null);
  const error = ref("");
  function commit() {
    if (draft.value === null || error.value) return;
    error.value = send(draft.value) ?? "";
    if (!error.value) draft.value = null;
  }
  return reactive({
    value: computed(() => draft.value ?? stored()),
    error,
    /** a keystroke; typed back to what is stored is nothing typed */
    input(e: Event) {
      const typed = (e.target as HTMLInputElement).value;
      draft.value = typed === stored() ? null : typed;
      error.value = "";
    },
    /** blur or Enter: commits what the box holds, so a half-typed value never reaches the reducer */
    change(e: Event) {
      draft.value = (e.target as HTMLInputElement).value;
      error.value = "";
      commit();
    },
    /** commits a draft that is still waiting on its blur */
    commit,
    reset() {
      draft.value = null;
      error.value = "";
    },
  });
}
export type TextDraft = ReturnType<typeof textDraft>;

/**
 * THE PANEL A TRAIL LINK IS SET AND NAMED IN (LinkPanel): the list's, under its title
 * (ListHead), and a hike's, on its figures' line (HikeTrail). Its two fields, what holds it
 * open and what puts it away; where the values go is the caller's.
 */
export function useLinkPanel(o: {
  open: Ref<boolean>;
  /** what a dismissal watches: the panel or a pinned card */
  up: Ref<boolean>;
  /** the element holding the panel and the buttons that open it */
  root: { readonly value: HTMLElement | null | undefined };
  url: () => string;
  label: () => string;
  /** an http(s) href, or "" to take the link off */
  setUrl: (href: string) => void;
  setLabel: (label: string) => void;
  /** put whatever is up away */
  hide: () => void;
}) {
  const id = useId();
  const drafts: TextDraft[] = [];
  /** A field of the panel. A change that arrives once the panel has been put away is not a
   *  commit: Escape closes it first and focus leaves the field after, which is when a
   *  browser fires the change (see dismiss). */
  const field: typeof textDraft = (stored, send) => {
    const d = textDraft(stored, (value) => (o.open.value ? send(value) : undefined));
    drafts.push(d);
    return d;
  };

  // A refused link holds the panel open through the gesture that committed it (the Enter,
  // or the press elsewhere that blurred the field), so the line saying why is seen. One
  // gesture can ask to close twice (a focusout, then the click), so the hold is a state
  // that the NEXT press or key ends, not a count.
  let held = false;
  function hold() {
    held = true;
    // capture, so an Enter that commits again releases this hold before its handler sets a new one
    for (const next of ["pointerdown", "keydown"] as const)
      window.addEventListener(next, () => (held = false), { capture: true, once: true, passive: true });
  }

  // What the reducer would refuse is not sent at all: it stays in the box with a line
  // under it saying why.
  // normalizeTrailUrl is the reducer's own test, and the href it returns is what goes in
  // the op, so "alltrails.com/…" is stored as https whichever build the server is running.
  const url = field(o.url, (typed) => {
    const value = typed.trim();
    if (!value) return o.setUrl("");
    const href = normalizeTrailUrl(value);
    if (!href) {
      hold();
      return "That isn’t a link.";
    }
    o.setUrl(href);
  });
  const label = field(o.label, o.setLabel);

  function onUrlInput(e: Event) {
    url.input(e);
    held = false;
  }
  function close() {
    if (!held) o.hide(); // a link was just refused: see held
  }
  // the link, or on a panel without one its first field
  const focusUrl = () => (document.getElementById(`${id}-url`) ?? document.querySelector<HTMLElement>(`#${id} input:not([type=file])`))?.focus();
  async function focus() {
    await nextTick();
    focusUrl();
  }

  // Enter commits and closes, on KEYDOWN. The Enter that opens the panel from a button
  // releases its keyup in the field the panel has just focused, so closing on keyup shut
  // the panel the moment a keyboard opened it. Blurring first fires the field's change,
  // which is its commit, before the panel goes.
  function commitAndClose(e: KeyboardEvent) {
    if (e.isComposing) return; // an IME confirming a composition, not a commit
    (e.target as HTMLInputElement).blur();
    // a link refused by that commit keeps the panel, and the caret goes back to fix it
    if (held) return void focusUrl();
    close();
  }
  // a draft and its line belong to one opening of the panel
  watch(o.open, (isOpen) => {
    if (isOpen) return;
    for (const d of drafts) d.reset();
    held = false;
  });

  // The dismissal every menu has (useMenuDismiss): a press anywhere outside, a touch
  // drag past it, Escape. The panel's focusout alone isn't enough: clicking a bare patch of
  // page focuses nothing, so the panel would sit open behind you.
  //
  // A press or a drag commits what is typed first. The fields commit on blur, and a drag
  // is a scroll, which blurs nothing: on a phone the text would go with the panel. Escape
  // is "never mind", as it is in a row's name: the panel goes, a refused link does not
  // hold it, and what was typed is not sent (field).
  //
  // Watched element is the whole ROW, not the panel: the name and the Edit/Add button
  // that open these live in that row, and a press on one of them is theirs to answer.
  function dismiss(e: Event) {
    if (e.type === "keydown") held = false;
    else for (const d of drafts) d.commit();
    close();
  }
  useMenuDismiss(o.up, o.root, dismiss);

  return { id, url, label, field, onUrlInput, commitAndClose, close, focus };
}
export type LinkPanelState = ReturnType<typeof useLinkPanel>;
