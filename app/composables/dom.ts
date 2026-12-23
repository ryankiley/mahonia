import type { Directive, EffectScope, Ref } from "vue";

// Hand-rolled stand-ins for the six @vueuse/core helpers the app actually
// called (useEventListener, onKeyStroke, onClickOutside, useNow, useOnline —
// plus useStorage, folded into useMyLists). The library backed those few call
// shapes with ~3 KB brotli of the entry chunk; these cover exactly the
// signatures the app uses. Note the window-less API: @vueuse/nuxt compiled a
// bare `window` argument to `undefined` in the server build, and without that
// module an SSR-rendered component (the /s read view) would throw on
// it — so the window reference lives HERE, behind import.meta.client, and
// callers never touch it.
//
// The rest of the file is the same kind of thing — small browser-side plumbing more
// than one surface reaches for (the reorder grip's keys, a growing textarea, a roving
// radiogroup, a mount latch, a fetch error's status) — kept together rather than one
// file each: on the editor's first load every module costs its own chunk glue, and a
// dozen two-function files added more of that than the code they held.

// Window listener bound to the component scope (auto-removed on unmount).
export function useWindowEvent<K extends keyof WindowEventMap>(
  type: K,
  handler: (e: WindowEventMap[K]) => void,
  options?: AddEventListenerOptions,
): void {
  if (!import.meta.client) return;
  window.addEventListener(type, handler, options);
  onScopeDispose(() => window.removeEventListener(type, handler, options));
}

// A key something nearer already handled (preventDefault) is not this shortcut: an
// Escape that closed a menu (useMenuDismiss) mustn't also close the dialog or the gear
// pane around it. Said here once rather than at each listener, which is how the pane
// missed it.
export function onKeyStroke(key: string, handler: (e: KeyboardEvent) => void): void {
  useWindowEvent("keydown", (e) => {
    if (e.key === key && !e.defaultPrevented) handler(e);
  });
}

// Fire when a click lands outside `target`. Two vueuse behaviors are kept
// deliberately: the press must START outside too (dragging from inside a menu
// and releasing outside is not an outside click), and a no-op click listener
// sits on <html> so iOS Safari synthesizes click events for taps on
// non-interactive dead space at all (WebKit only dispatches them when an
// ancestor looks clickable) — without it, outside taps can't close the menus.
let iosClickShim = false;
export function onClickOutside(
  // structural ref shape so plain refs and (readonly) template refs both fit
  target: { readonly value: HTMLElement | null | undefined },
  handler: (e: MouseEvent) => void,
): void {
  if (!import.meta.client) return;
  if (!iosClickShim) {
    iosClickShim = true;
    document.documentElement.addEventListener("click", () => {}, { passive: true });
  }
  let startedOutside = true;
  useWindowEvent(
    "pointerdown",
    (e) => {
      const el = target.value;
      startedOutside = !!el && !e.composedPath().includes(el);
    },
    { passive: true },
  );
  useWindowEvent(
    "click",
    (e) => {
      const el = target.value;
      if (!el || e.composedPath().includes(el)) return;
      if (startedOutside) handler(e);
    },
    // capture: still close when the outside click's own handler stops propagation
    { passive: true, capture: true },
  );
}

// navigator.onLine as a ref, tracked via the online/offline events. Lives in
// the editor's sync controller (client-only); a server render reads as online.
export function useOnline(): Ref<boolean> {
  const online = ref(import.meta.client ? navigator.onLine : true);
  useWindowEvent("online", () => (online.value = true));
  useWindowEvent("offline", () => (online.value = false));
  return online;
}

// A Date that re-renders consumers every 30 s (drives the ticking "x minutes ago"
// labels; finer than their smallest step, a minute, without a per-second churn). On
// the server it's a frozen SSR-time Date, same as vueuse's — the client re-labels
// from its own clock after hydration.
export function useNow(): Ref<Date> {
  const now = ref(new Date());
  if (import.meta.client) {
    const id = setInterval(() => (now.value = new Date()), 30_000);
    onScopeDispose(() => clearInterval(id));
  }
  return now;
}

// One live answer to a media query, shared by every caller: the editor's rows each ask
// whether the row is stacked, and one listener answering 200 of them beats 200.
const mediaAnswers = new Map<string, Readonly<Ref<boolean>>>();
export function useMediaQuery(query: string): Readonly<Ref<boolean>> {
  let answer = mediaAnswers.get(query);
  if (answer) return answer;
  const mq = import.meta.client ? window.matchMedia(query) : null;
  const on = shallowRef(mq?.matches ?? false);
  mq?.addEventListener("change", (e) => (on.value = e.matches));
  answer = readonly(on);
  mediaAnswers.set(query, answer);
  return answer;
}

/**
 * Holds a bare attribute on `el` while `settled` is true: set a tick AFTER each time it
 * settles, so whatever the settling itself renders sees it off, and dropped at once when
 * it unsettles, before the render that follows. Written on the element rather than bound
 * in a template, so the components whose CSS keys off it never re-render for it.
 */
export function useSettledAttr(
  el: Readonly<Ref<HTMLElement | null>>,
  settled: Readonly<Ref<boolean>>,
  attr: string,
): void {
  let on = false;
  const put = (v: boolean) => {
    on = v;
    el.value?.toggleAttribute(attr, v);
  };
  watch(settled, (s) => (s ? nextTick(() => put(settled.value)) : put(false)), { immediate: true });
  onMounted(() => el.value?.toggleAttribute(attr, on));
}

/**
 * Call `retry` for as long as `when` holds: something couldn't be asked of the server
 * (the session, My Gear) and is asked again until it answers.
 *
 * Three triggers, because the browser's "online" event is the least reliable of them:
 * navigator.onLine stays true through a dead trailhead connection, a captive portal or
 * a server blip, so it may never fire. Coming back to the tab or app asks too, and so
 * does a slow clock while the answer is missing. Never from a hidden tab: a phone with
 * Mahonia in the background on no signal would wake its radio every 30 s for nothing,
 * and coming back is a trigger of its own.
 */
export function useRetryWhile(when: Readonly<Ref<boolean>>, retry: () => void, everyMs = 30_000): void {
  if (!import.meta.client) return;
  const run = () => {
    if (when.value && document.visibilityState === "visible") retry();
  };
  window.addEventListener("online", run);
  // a DOCUMENT event, so it doesn't fit useWindowEvent's WindowEventMap signature
  document.addEventListener("visibilitychange", run);
  let tick: ReturnType<typeof setInterval> | undefined;
  watch(
    when,
    (on) => {
      clearInterval(tick);
      tick = on ? setInterval(run, everyMs) : undefined;
    },
    { immediate: true },
  );
  // a plugin's lives as long as the app; a component's (or a test's) goes with it.
  // `true`: outside any scope there is nothing to tie it to, and that's not an error
  onScopeDispose(() => {
    window.removeEventListener("online", run);
    document.removeEventListener("visibilitychange", run);
    clearInterval(tick);
  }, true);
}

// The three ways an open popover gets dismissed, wired in one call.
//
// Every menu in the app wants exactly the same set — an outside click, a scroll
// gesture, Escape — and each was writing all three out by hand, identically, in
// six places. The primitives above were always used correctly; it was the
// COMBINATION that had no home, so "how does a menu close" was six copies of an
// answer instead of one.
//
// THE SCROLL LISTENER is mobile's, and is the one most easily forgotten: a touch drag
// that scrolls the page under the menu dismisses it. Menus hang off triggers that are
// often STICKY (the topbar's ⋯ and account controls, the editor toolbar's), so
// scrolling neither carries them away nor takes them down: the card just sits over the
// content you were trying to read, and the only way out is to find dead space and tap
// it. On a phone a menu is a good fraction of the screen, so scrolling past it is the
// natural gesture and it should mean what it plainly looks like it means.
//
// TOUCHMOVE, not scroll. Two reasons, and the second is the one that decided it:
//   - it IS the mobile predicate, so there's no media query to keep in step with the
//     rest of the app. A hybrid laptop dismisses when scrolled by finger and not when
//     scrolled by wheel, which is the behaviour you'd want on it anyway.
//   - a `scroll` listener fires on scrolls nobody performed. iOS scrolls the page to
//     clear the on-screen keyboard whenever a field takes focus, and the lists
//     switcher focuses its filter input the moment it opens — so it would have closed
//     itself, every time, on the exact device this exists for.
//
// A drag INSIDE the surface is ignored — the switcher's list of lists is its own
// scroller, and scrolling it is the opposite of leaving. Bound only WHILE open, like
// Tooltip's own scroll dismissal and for the same reason: this fires many times per
// gesture, and a menu nobody opened shouldn't pay for it.
//
// All three bind only while open, in one effect scope started on open and stopped
// on close (ItemInput's own outside-click wiring is the model). Bound for the
// instance's whole life, with the guard on `open` inside the handler, the
// click-outside pair and Escape are fine for five toolbar menus and wrong where
// every editable row mounts an OptionMenu for its unit: a 150-row list carries ~450
// always-on window listeners, each walking composedPath() on every tap and
// keystroke to close a menu that isn't open.
// The scope attaches after the opening click has fully dispatched (the watch runs
// on the microtask), so the press that opened the menu can never be the press
// that closes it.
//
// `onDismiss` is for a menu that has more to put away than the flag — the list
// switcher also clears the search it was filtered by, so reopening it doesn't
// start half-scrolled through yesterday's query. Omit it and closing is just the
// flag, which is what most of them want. It is handed the event, for a surface that
// answers Escape differently from a press elsewhere (a panel of fields: ListHead).
type MenuTarget = { readonly value: HTMLElement | null | undefined };
// the surfaces open right now, so that one holding another can leave Escape to it
const openMenus = new Set<MenuTarget>();
export function useMenuDismiss(
  open: Ref<boolean>,
  // same structural ref shape the primitives take, so template refs fit
  target: MenuTarget,
  onDismiss?: (e: Event) => void,
): void {
  const close = onDismiss ?? (() => (open.value = false));
  // Focus that is in the menu as it closes goes back to its trigger, the first button
  // in it, rather than falling to the page when the row it was on is removed. For
  // Escape, and for a row that closes the menu itself: the dialog such a row opens
  // returns focus to whatever held it then (BaseModal).
  const trigger = () => {
    const root = target.value;
    return root?.contains(document.activeElement) ? root.querySelector<HTMLElement>("button") : null;
  };
  const focusTrigger = () => trigger()?.focus({ preventScroll: true });
  let scope: EffectScope | null = null;
  const bind = (on: boolean) => {
    if (on && !scope) {
      openMenus.add(target);
      scope = effectScope(true);
      scope.run(() => {
        onClickOutside(target, close);
        useWindowEvent(
          "touchmove",
          (e) => {
            const el = target.value;
            if (el && e.composedPath().includes(el)) return;
            close(e);
          },
          // capture, so a drag over any nested scroller is heard too
          { passive: true, capture: true },
        );
        // Escape closes the menu and nothing else: caught on the way DOWN (capture),
        // ahead of a dialog's own window listener, and marked handled so a menu inside
        // a dialog doesn't take the dialog with it (onKeyStroke skips a handled key).
        // Focus that was in the menu goes back to its trigger.
        useWindowEvent(
          "keydown",
          (e) => {
            if (e.key !== "Escape") return;
            // The innermost only: with another one open inside this one (a unit picker
            // in a panel of fields) the key is that one's, and this waits for the next.
            const el = target.value;
            for (const { value: inner } of openMenus) if (inner && inner !== el && el?.contains(inner)) return;
            e.preventDefault();
            // Closed first, focus moved second: a field fires its change as focus
            // leaves it, and onDismiss has to have heard that this was Escape by then.
            const back = trigger();
            close(e);
            back?.focus({ preventScroll: true });
          },
          { capture: true },
        );
      });
    } else if (!on && scope) {
      openMenus.delete(target);
      scope.stop();
      scope = null;
    }
  };
  // the watch runs before the closed menu's rows leave the page, so focus is still on one
  watch(open, (on) => {
    if (!on) focusTrigger();
    bind(on);
  });
  onScopeDispose(() => bind(false));
}

/**
 * The reorder grip's keyboard path (its label promises reordering, but a drag needs a
 * pointer): ArrowUp/Down step the row one slot, through the same move a drop commits.
 * Answers −1 or +1 for the arrows, swallowing the key; null for anything else. The
 * item rows and the folder headers share it, and `refocusGrip` with it.
 */
export function gripStep(e: KeyboardEvent): -1 | 1 | null {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return null;
  e.preventDefault();
  return e.key === "ArrowUp" ? -1 : 1;
}

/** The reorder re-inserts the row's DOM node, which blurs the grip — focus it again on
 *  the next tick so repeat presses work (the component is keyed by id, so the node
 *  persists across the move). */
export function refocusGrip(e: KeyboardEvent): void {
  const grip = e.currentTarget as HTMLElement;
  nextTick(() => grip.focus());
}

/** A field someone may be typing in — an input, a textarea, a select, or anything
 *  contenteditable — which a page-level key shortcut must leave alone. */
export function isFormField(el: EventTarget | null | undefined): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

// A textarea that grows with its text. Where `field-sizing: content` exists the browser
// does it natively and this is a no-op; elsewhere (Safari, as of 2026) the height is set
// from scrollHeight by hand — the list title and a row's note both need it, and each
// had its own copy of the check and the two lines.
//
// Collapse to auto FIRST, then take scrollHeight: without the reset the box can only
// ever grow, since the scrollHeight of an already-tall textarea includes its empty
// space. Never run alongside the native path — an explicit inline height overrides
// content sizing, so the JS would silently replace the free native path with a forced
// layout flush per keystroke; `needsTextareaFit` is the one gate.

/** Whether this browser needs the hand-measured path at all. */
// `typeof CSS` as well as the client flag: this module is reached from the vault's
// composable, which the plain-node suites import, and there `import.meta.client` is
// compiled true while no CSS object exists
export const needsTextareaFit =
  import.meta.client && typeof CSS !== "undefined" && !CSS.supports("field-sizing", "content");

export function fitTextarea(el: HTMLTextAreaElement | null | undefined): void {
  if (!needsTextareaFit || el?.tagName !== "TEXTAREA") return; // an <input> is one line whatever it holds
  el.style.height = "auto";
  // one that isn't on screen has nothing to measure, and keeps its rows
  if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
}
/** A name typed in a textarea, which wraps where an input cuts it off, and still one line of text:
 *  a pasted line break is a space. */
export function typeOneLine(e: Event): string {
  const el = e.target as HTMLTextAreaElement;
  if (/[\r\n]/.test(el.value)) el.value = el.value.replace(/\s*[\r\n]+\s*/g, " ");
  fitTextarea(el);
  return el.value;
}

/** `v-fit`: a field that grows to its text, fitted on mount AND on update, because the text can
 *  arrive from outside (the list loading, a collaborator's edit). */
export const vFit: Directive<HTMLTextAreaElement> = { mounted: (el) => fitTextarea(el), updated: (el) => fitTextarea(el) };

/**
 * The option an arrow key lights next in a list of suggestions, wrapping at either end.
 * `active` is the lit one's position, −1 for none: down then lights the first and up the
 * last.
 */
export function stepOption(active: number, count: number, down: boolean): number {
  if (active < 0) return down ? 0 : count - 1;
  return (active + (down ? 1 : count - 1)) % count;
}

/** Whether a mousemove over a suggestion is the pointer moving, and so pointing at it. A menu
 *  that opens or redraws under a still pointer is entered too, and lighting its row then made
 *  Enter take a thing nobody chose: "headlamp" typed came out as one maker's headlamp. */
export const pointerMoved = (e: MouseEvent) => !!(e.movementX || e.movementY);

/**
 * Arrow keys over a radiogroup whose options carry `ref="opts"` — the mode bar's and
 * the people chips', which had the same ten lines each ("ModeBar's roving arrows,
 * verbatim", the second copy said).
 *
 * The design system's segmented control is why the group's tabindex roves at all: "A
 * radiogroup is one tab stop and the arrows move inside it — that's the whole reason
 * the arrows exist. With every option tabbable, Tab walked the three views instead of
 * the page, and the arrows were a second way to do what Tab already did."
 *
 * Selection follows focus, which is right where picking is free and instant (a view, a
 * filter); the pattern only needs decoupling when activating a choice is expensive.
 * Left/Up step back, Right/Down forward, wrapping at either end; the newly selected
 * option takes focus on the next tick, once it has re-rendered as the one tab stop.
 *
 * `index` is the selected option's position in the rendered order, −1 for none (then
 * the arrows do nothing); `pick` is handed the position to select.
 */
export function useRovingRadio(
  count: () => number,
  index: () => number,
  pick: (at: number) => void,
): { opts: Ref<HTMLButtonElement[] | null>; onKey: (e: KeyboardEvent) => void } {
  const opts = useTemplateRef<HTMLButtonElement[]>("opts");
  function onKey(e: KeyboardEvent) {
    if (!/^Arrow(Left|Right|Up|Down)$/.test(e.key)) return;
    const i = index();
    if (i < 0) return;
    e.preventDefault();
    const step = /Left|Up/.test(e.key) ? -1 : 1;
    const n = count();
    const at = (i + step + n) % n;
    pick(at);
    nextTick(() => opts.value?.[at]?.focus());
  }
  return { opts, onKey };
}

/**
 * A flag that flips on the first time `src` is truthy and never back — the lazy-mount
 * guard every Lazy dialog sits behind (`v-if="xEverOpened" :open="xOpen"`): the chunk is
 * fetched by the first open rather than by loading the page, and the component STAYS
 * mounted after, so every close still gets its leave transition and re-opens reuse the
 * fetched component. The editor alone had six hand-written copies of the ref-plus-watch.
 *
 * `immediate`, so a source already on at setup mounts at once; a pre-flush watch, so the
 * mount and the open land in the same render (the import dialog relied on that).
 */
export function useLatch(src: () => unknown): Readonly<Ref<boolean>> {
  const on = ref(false);
  watch(
    src,
    (v) => {
      if (v) on.value = true;
    },
    { immediate: true },
  );
  return readonly(on);
}

/** The HTTP status a failed $fetch threw with, or undefined for anything else (a
 *  network failure, a thrown string). Five call sites had each cast the error to read
 *  it; two of them as `any`. */
export function statusOf(e: unknown): number | undefined {
  const status = (e as { statusCode?: unknown } | null | undefined)?.statusCode;
  return typeof status === "number" ? status : undefined;
}
