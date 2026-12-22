<script lang="ts">
// Tooltips began as a hover-only affordance: a touch device fires an emulated mouseenter
// on tap but no reliable mouseleave, so one raised that way stays stuck on screen. That
// guard is still right for HOVER — and it was wrong as a guard on the whole component,
// because it left the text reachable by mouse and by nothing else. So the component grew
// two more ways in: focus opened one, and a tap toggled one.
//
// TAP-TO-TOGGLE IS GONE. A tooltip is a hover affordance, and on a touch device it was
// second-guessing a tap that already did something — every one of these wraps a control
// that acts when you press it, so the tap fired the action AND raised a bubble
// describing it, over the very row you had just changed. On a phone that bubble is a
// meaningful slice of the screen, and the ones on the row controls sit exactly where the
// popover they open wants to be.
//
// What survives the change is the part that had a reason: a KEYBOARD focus still opens
// one, on any device. That was the accessibility argument for reaching past hover in the
// first place — the planning view's (?) buttons exist to explain where an estimate came
// from, for the people least likely to be holding a mouse — and it doesn't need touch to
// work. `:focus-visible` is what separates the two on a tablet, which reports `hover:
// none` whether or not a keyboard is attached to it (see showFromFocus).
//
// So: a hover that rests opens where hover exists, keyboard focus opens at once, and
// touch opens nothing.
//
// MODULE scope, not per instance. The query is a property of the DEVICE, so one
// MediaQueryList answers for the whole page — and the editor mounts a tooltip on nearly
// every row control, so a 150-item list was calling matchMedia ~900 times to learn the
// same fact. Resolved lazily on first use so importing the component never touches
// `window` (it renders on the server too). `.matches` is still read live at each call,
// so a device that gains a pointer mid-session is picked up.
let hoverlessMq: MediaQueryList | null = null;
function isHoverless(): boolean {
  if (!import.meta.client) return false;
  hoverlessMq ??= window.matchMedia("(hover: none)");
  return hoverlessMq.matches;
}

// A HOVER WAITS (Ryan, 2026-12-22: "do you think we fire the tooltip too soon?"). Raised the
// instant the pointer arrived, a name came up over every button it only passed, and in a
// grid of icons it covered the next one. So the pointer has to rest first; but once a name
// is up, the next button along says its own at once, since someone reading a row of icons
// has already asked. Module scope: the last name to go down may be another instance's.
const REST_MS = 500;
const WARM_MS = 300;
let lastDown = Number.NEGATIVE_INFINITY;
</script>

<script setup lang="ts">
import { typeScale } from "~/utils/typeScale";
// The simple hover tooltip, ported from the portfolio's <Tooltip> with its
// positioning logic intact: a fixed-position popup teleported to <body>, flipped
// top↔bottom by the viewport space actually available, and clamped horizontally to
// the page COLUMN's content edges rather than to the viewport — so a tooltip on a
// right-hand action icon lands inside the reading column instead of riding the
// window edge. Styles are in atoms/tooltip.scss; the header there says why.
//
// Wrap the trigger, don't replace it — the accessible NAME still belongs on the
// control itself (aria-label). This only adds the visible hover description, wired
// up with aria-describedby.
const { text, preferredPlacement = "top", disabled = false } = defineProps<{
  text: string;
  /** `right`, for a control in a column, whose neighbours are over and under it */
  preferredPlacement?: "top" | "bottom" | "right";
  /**
   * Suppress the tooltip while its trigger has already said the same thing another
   * way — a toggle that has opened its own popover, say. Two floating surfaces off
   * one control read as a glitch, and the hover description is the redundant one:
   * the popover states the setting in full. The accessible name is unaffected; it
   * lives on the control, not here.
   */
  disabled?: boolean;
}>();

const triggerRef = useTemplateRef<HTMLElement>("triggerRef");
const tooltipRef = useTemplateRef<HTMLElement>("tooltipRef");
const isVisible = ref(false);
const placement = ref<"top" | "bottom" | "right">(preferredPlacement);
const tooltipId = useId();
// only the two computed values — `position: fixed` and `pointer-events: none` are
// constant, so they live in the stylesheet with the rest of the popup's looks
const tooltipStyle = ref({ left: "0px", top: "0px" });

const OFFSET = 8;
const EDGE_PADDING = 12;

// Whether hover exists is a device fact, so it lives at module scope above rather than
// being re-queried by every instance — see isHoverless().

// The horizontal content-edges (post-padding) of the closest `.wrap` ancestor of
// the trigger, so the tooltip clamps to the actual rendered page column rather than
// the viewport. If there's no `.wrap` ancestor (a tooltip floating outside the page
// column), fall back to a viewport clamp with a small buffer.
function getHorizontalBounds(pad: number): { min: number; max: number } {
  // clientWidth, not innerWidth: the popup is position: fixed, so its edge is the layout
  // viewport's, and innerWidth also counts a classic scrollbar's column (Windows,
  // Linux) — 15px the popup would be clamped into and then clipped out of.
  const win = { min: pad, max: document.documentElement.clientWidth - pad };
  const t = triggerRef.value;
  const wrap = t?.closest<HTMLElement>(".wrap");
  if (!wrap) return win;
  const rect = wrap.getBoundingClientRect();
  const cs = getComputedStyle(wrap);
  return {
    min: rect.left + (parseFloat(cs.paddingInlineStart) || 0),
    max: rect.right - (parseFloat(cs.paddingInlineEnd) || 0),
  };
}

function positionTooltip() {
  if (!triggerRef.value || !tooltipRef.value) return;

  const trigger = triggerRef.value.getBoundingClientRect();
  // offsetWidth/Height, NOT getBoundingClientRect — this runs on the tick the popup
  // mounts, while the enter-from `scale(0.96) translateY(6px)` is still applied, and
  // a client rect reports the TRANSFORMED box. Measuring that made the popup read 4%
  // small, so a 280px tooltip clamped to 11px past the column's right edge. The
  // offset dimensions are the untransformed layout box, which is what we want.
  const { offsetWidth: width, offsetHeight: height } = tooltipRef.value;
  // the offset and edge room grow with the type past 1920px (utils/typeScale)
  const scale = typeScale();
  const offset = OFFSET * scale;
  const pad = EDGE_PADDING * scale;
  const bounds = getHorizontalBounds(pad);

  if (preferredPlacement === "right") {
    tooltipStyle.value = { left: `${trigger.right + offset}px`, top: `${Math.max(pad, trigger.top + (trigger.height - height) / 2)}px` };
    return;
  }

  // Flip to the other side only when the preferred one can't hold the popup.
  const needed = height + offset + pad;
  const room = preferredPlacement === "top" ? trigger.top : window.innerHeight - trigger.bottom;
  placement.value = room < needed
    ? (preferredPlacement === "top" ? "bottom" : "top")
    : preferredPlacement;

  // Centre on the trigger's FOREGROUND, then clamp to the page column's content-edges.
  //
  // Usually the foreground is the box and the shift is 0. It isn't when a control aligns its
  // glyph to one side of a larger tap target — which the editor's row actions do on
  // purpose, right-aligning every glyph so the drag grip sits flush at the row's edge
  // (see ItemRow's .item__actions). Centred on the BOX, a tooltip there points at the
  // padding beside the picture it describes: measured at 8px left of a 16px glyph in a
  // 32px button, which reads as a misaligned popup rather than as a deliberate box.
  //
  // Opt-in via a custom property, because only the caller knows its own alignment, and
  // it INHERITS — so one declaration on a cluster reaches every trigger inside it,
  // including the ones a child component renders, with no :deep() per control.
  const shift = parseFloat(getComputedStyle(triggerRef.value).getPropertyValue("--tip-shift")) || 0;
  const left = Math.min(trigger.left + trigger.width / 2 + shift - width / 2, bounds.max - width);
  tooltipStyle.value = {
    left: `${Math.max(bounds.min, left)}px`,
    top: `${placement.value === "top" ? trigger.top - height - offset : trigger.bottom + offset}px`,
  };
}

// Whether this tooltip has ever been raised. The Teleport below mounts only once
// it has: a <Teleport> costs an anchor node in <body> even while its content is
// v-if'd away, and the editor mounts three to six of these per row, so a hidden
// 150-row list was holding hundreds of empty anchors for popups nobody had asked
// for. Latched, never reset — once the Teleport exists it stays, so the leave
// transition of a tooltip going back down still has a place to play. (The enter
// of the first show needs `appear` on the Transition; see the template.)
const everShown = ref(false);

async function open() {
  waiting.value = false;
  if (disabled) return;
  everShown.value = true;
  isVisible.value = true;
  await nextTick();
  positionTooltip();
}

/** the pointer is on the trigger and hasn't rested long enough yet */
const waiting = ref(false);
watch(waiting, (on) => {
  if (!on) return;
  const timer = setTimeout(() => void open(), REST_MS);
  // when it opens, when it's called off, and when the component goes
  onWatcherCleanup(() => clearTimeout(timer));
}, { flush: "sync" });

/** Hover — refuses on a touch device, where there is no reliable way back down. */
function show() {
  if (isHoverless() || isVisible.value) return;
  if (performance.now() - lastDown < WARM_MS) void open();
  else waiting.value = true;
}

/**
 * Did this focus come from the keyboard? `:focus-visible` is the browser's own answer to
 * exactly that — a button focused by tap or click doesn't match it, a tabbed-to one does
 * — so there's no heuristic here to keep in step with the platforms.
 *
 * Engines without it throw on the selector rather than reporting false, and the safe
 * side of that guess is the quiet one.
 */
function isKeyboardFocus(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  try {
    return target.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Focus — opens for a keyboard's, at once: tabbing to a control is deliberate. The test
 * is needed because PRESSING a button focuses it, by finger or by mouse: without it, a
 * press would raise the name it has just called off (press). It asks nothing about hover,
 * since a tablet with a keyboard reports `hover: none`, and its user still has to be able
 * to read this.
 *
 * `focusin`, not `focus`, in the template: only the former bubbles from the trigger.
 */
function showFromFocus(e: FocusEvent) {
  if (isKeyboardFocus(e.target)) void open();
}

// dismiss one already on screen when the trigger opens its own surface — the hover
// that raised it is still live, so nothing else would take it down
watch(
  () => disabled,
  (off) => {
    if (off) hide();
  },
);

/** Down, or called off before it came up: the pointer or the focus left, the control was
 *  pressed (what it does says more than its name, and the name would land on the result),
 *  Escape, or a scroll. */
function hide() {
  waiting.value = false;
  if (!isVisible.value) return;
  isVisible.value = false;
  lastDown = performance.now();
}

// A scroll with the pointer parked on the trigger slides the anchor out from under a
// `position: fixed` popup, and mouseout isn't reliably dispatched without pointer
// movement. Dismiss rather than re-position: the pointer has effectively left the
// thing being described. Capture, so a scroll inside any nested scroller counts too.
//
// Bound only WHILE a tooltip is open or about to be. At most one ever is, but every <Tooltip> in the
// tree is an instance — the editor's toolbar alone has five — and a capture-phase
// scroll listener fires for every scroller on the page, including the vault pane's
// hundred-row list. Registering per-instance meant paying that whole set on every
// scroll frame to do nothing.
watch(() => isVisible.value || waiting.value, (live) => {
  if (!live) return;
  window.addEventListener("scroll", hide, { passive: true, capture: true });
  // removed when it hides, and when the watcher stops with the component
  onWatcherCleanup(() => window.removeEventListener("scroll", hide, { capture: true }));
});
</script>

<template>
  <div
    ref="triggerRef"
    class="tooltip-trigger"
    :aria-describedby="isVisible ? tooltipId : undefined"
    @mouseenter="show"
    @mouseleave="hide"
    @pointerdown="hide"
    @focusin="showFromFocus"
    @focusout="hide"
    @keydown.escape="hide"
  >
    <slot />

    <!-- mounted on first show only — see everShown. `appear`, because that first
         show is therefore the Transition's own initial render, already holding the
         popup: without it the first reveal of every tooltip snapped in, and only the
         later ones (a toggle on a Transition that exists) rose into place -->
    <Teleport v-if="everShown" to="body" defer>
      <Transition name="tooltip" appear>
        <div
          v-if="isVisible"
          :id="tooltipId"
          ref="tooltipRef"
          class="tooltip"
          :data-placement="placement"
          :style="tooltipStyle"
          role="tooltip"
        >
          <div class="tooltip__content">{{ text }}</div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
