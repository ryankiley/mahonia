<script setup lang="ts">
// Shared modal shell — the centered dialog over a fading scrim used by every
// dialog (catalog correction, the account, the feedback box). Owns the overlay, the scrim/rise
// transition, click-outside, Escape-to-close, and focus (move in on open, Tab
// trap while open, restore on close — aria-modal declares the page inert, and
// the scrim blocks the pointer but not the keyboard, so the shell must keep
// focus inside itself); each caller fills the body via the default slot and
// reacts to `close`. The visual shell lives in atoms/dialog.scss so it stays
// identical across every modal.
const props = defineProps<{ open: boolean; label: string }>();
const emit = defineEmits<{ close: [] }>();

// an Escape a menu inside the dialog already handled closes that menu only (onKeyStroke)
onKeyStroke("Escape", () => props.open && emit("close"));

const dlg = useTemplateRef<HTMLDivElement>("dlg");
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Where focus goes back to. Usually the control that was pressed. A MENU ROW is the
// exception: its menu closed on the same press, so the row is gone by the time the
// dialog closes and focus fell to <body>. Then it is the menu's trigger (the ⋯), the
// first button in the menu's root, as useMenuDismiss has it for Escape.
let restoreEl: HTMLElement | null = null;
let menuTrigger: HTMLElement | null = null;
/** where the page was when the dialog opened, and which page. It is locked while one is
 *  open, but iOS scrolls it anyway to bring a field in the card above the keyboard, and
 *  leaves it there: a gear's Product link handed the list back 346px down. */
let pageWas: { y: number; path: string } | null = null;
function restorePage() {
  const was = pageWas;
  pageWas = null;
  if (was && was.path === location.pathname && Math.abs(window.scrollY - was.y) > 1) window.scrollTo({ top: was.y, behavior: "instant" });
}
function restoreFocus() {
  const to = restoreEl?.isConnected ? restoreEl : menuTrigger?.isConnected ? menuTrigger : null;
  restoreEl = menuTrigger = null;
  // nothing was recorded: never opened, which is every server render (no document)
  if (!to) return;
  // Focus that has already gone somewhere else stays there: another dialog this one's
  // action opened, or the page it navigated to.
  const active = document.activeElement;
  if (active && active !== document.body && !dlg.value?.contains(active)) return;
  to.focus();
}
// `immediate`: dialogs are Lazy-mounted on first use already open (see `appear`
// below), so a plain watch would never fire for that first open
watch(
  () => props.open,
  (open) => {
    // Focus is the browser's. A dialog that is open as the SERVER renders has no
    // document to ask, and asking took the whole page down with a 500 (the sign-in
    // link's page, the first to mount one open). It is safe here once, so no caller
    // has to know to wait for onMounted.
    if (!import.meta.client) return;
    if (open) {
      restoreEl = document.activeElement as HTMLElement | null;
      menuTrigger =
        restoreEl?.closest('[role="menu"]')?.closest(".menu")?.querySelector<HTMLElement>("button") ?? null;
      pageWas = { y: window.scrollY, path: location.pathname };
    } else {
      restoreFocus();
      restorePage();
    }
  },
  { immediate: true },
);
// MOVING IN, when the card is in the document, which is not "a tick after it opened".
// This waited on nextTick, and on a dialog's FIRST open the card isn't there yet: the
// dialogs are Lazy, their chunk arrives inside the page's <Suspense>, and the mount
// lands after that tick. So the first open of every Lazy dialog left focus where it
// was, behind the scrim: Tab came in (the window listener below), but typing went to
// whatever had the caret, and a link typed at Import landed in a row's weight field.
// The node itself is the signal: it appears on each open, first or not, and a post
// watcher on it is held until the node is in the page.
// Yields if a caller already placed focus inside (the link-fallback preselects its
// input). reset.scss suppresses the container's non-keyboard focus ring.
watch(
  dlg,
  (el) => {
    if (el && !el.contains(document.activeElement)) el.focus();
  },
  { flush: "post" },
);
// THE FIELD YOU'RE IN STAYS IN VIEW. The keyboard takes the lower half of a phone and the
// card shrinks to what's left, but it kept its scroll, so a field low in it (a gear's
// Product link) was under the card's own edge until you typed. Moves the least that shows it.
function showField() {
  const card = dlg.value;
  const el = document.activeElement;
  if (!card || !(el instanceof HTMLElement) || !el.matches("input, textarea") || !card.contains(el)) return;
  const c = card.getBoundingClientRect();
  const f = el.getBoundingClientRect();
  const margin = 12;
  if (f.bottom > c.bottom - margin) card.scrollTop += f.bottom - (c.bottom - margin);
  else if (f.top < c.top + margin) card.scrollTop += f.top - (c.top + margin);
}
let sized: ResizeObserver | undefined;
watch(
  dlg,
  (el) => {
    sized?.disconnect();
    if (el) (sized ??= new ResizeObserver(showField)).observe(el);
  },
  { flush: "post" },
);
onBeforeUnmount(() => sized?.disconnect());
// a dialog its parent mounts with v-if (People) is never told it closed
onBeforeUnmount(() => {
  if (!props.open) return;
  restoreFocus();
  restorePage();
});

// THE TRAP HOLDS WHEN FOCUS HAS LEFT. onTab below hears a key pressed INSIDE the dialog.
// When the control that had focus is taken away (a form swapped for its result, a row
// removed, a button whose press replaced the card's contents) focus falls to <body>,
// the dialog hears nothing, and the next Tab walked out onto the page behind the scrim.
// So Tab is also heard on the window, the way Escape is above: while this dialog is
// open and focus is not in it, the key brings focus back to its first control, or its
// last on Shift. It stands down for a dialog opened over this one (focus is in that
// one, or that one is the later scrim), which is how restoreFocus reasons too.
onKeyStroke("Tab", (e) => {
  const el = dlg.value;
  if (!props.open || !el) return;
  const active = document.activeElement;
  if (el.contains(active)) return;
  if (active instanceof Element && active.closest(".dlg")) return;
  const scrims = document.querySelectorAll(".ovl");
  if (scrims[scrims.length - 1] !== el.parentElement) return;
  e.preventDefault();
  const els = el.querySelectorAll<HTMLElement>(FOCUSABLE);
  (els.length ? els[e.shiftKey ? els.length - 1 : 0]! : el).focus();
});

// cycle Tab between the dialog's first/last focusable descendants
function onTab(e: KeyboardEvent) {
  if (e.key !== "Tab" || !dlg.value) return;
  const els = dlg.value.querySelectorAll<HTMLElement>(FOCUSABLE);
  const first = els[0];
  const last = els[els.length - 1];
  if (!first || !last) return void e.preventDefault();
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === dlg.value)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
</script>

<template>
  <!-- `appear`: dialogs are Lazy-mounted on first use (already open), so the
       scrim/rise must also play on the component's initial render, not just on a
       later false→true toggle -->
  <Transition name="ovl" appear>
    <div v-if="open" class="ovl" @click.self="emit('close')">
      <div
        ref="dlg"
        class="dlg"
        role="dialog"
        aria-modal="true"
        :aria-label="label"
        tabindex="-1"
        @keydown="onTab"
      >
        <slot />
      </div>
    </div>
  </Transition>
</template>
