<script setup lang="ts">
// One first-visit tip, hung off the control it explains. Which tip, and when, is the
// editor's call (utils/tips.ts); this holds the words, finds the control, and sits
// beside it until it's dismissed. Lazy: the copy and the placement stay off the
// editor's first load, and most visitors never mount it at all. The welcome that
// comes before these is a dialog (WelcomeModal): nothing is under way yet then.
//
// It never takes focus. A tip can arrive while you're typing an item name, and a
// card that pulled the cursor out of the field would be the nagging it's meant not
// to be. So it's a status, like the "Your packs" hint it's modelled on.
import type { CardTip } from "~/utils/tips";
import { placeTip, type TipBox } from "~/utils/tipPlace";
import { typeScale } from "~/utils/typeScale";

const { tip, open } = defineProps<{
  tip: CardTip;
  /** False plays the card out; `gone` follows once it has left. */
  open: boolean;
}>();
const emit = defineEmits<{
  /** Dismissed: a tap anywhere, the card included, or Escape. For good. */
  done: [];
  /** Its control isn't on screen: not now, rather than never. */
  later: [];
  /** The leave has played; the parent can unmount it. */
  gone: [];
}>();

// Both controls sit in the editor's sticky top bar: the Sign in button is
// AccountMenu's, signed out. An offer, never a warning: an account is never needed,
// and the card says what one adds (Ryan, 2026-12-08).
const TIPS: Record<CardTip, { title: string; body: string; anchor: string }> = {
  signin: {
    title: "Sign in",
    body: "Your lists open here without an account. Sign in to open them on any device, and keep your gear in My Gear.",
    anchor: ".acct__signinbtn",
  },
  sharing: {
    title: "Sharing",
    body: "The address in your browser is the edit link, the key to your list. To show someone the list, send the read-only link from here.",
    anchor: ".editor__share",
  },
};
const copy = computed(() => TIPS[tip]);

const id = useId();
const cardRef = useTemplateRef<HTMLElement>("cardRef");
const pos = ref({ top: 0, left: 0, originX: 0 });
const side = ref<"below" | "above">("below");
// Hidden until the first placement, so a card whose control turns out not to be on
// screen never paints at 0,0 on its way back out.
const placed = ref(false);

// px at the base size; they grow with the type past 1920px, as the tooltip's do. The
// point's own measures are --pointer-rise and --pointer-inset (foundations/tokens.scss),
// restated here because placement is done in px: it rises 10, leaving 4 clear of the
// control, and a corner's rounding (20) plus half the point's base (11.2) is the nearest
// it comes to a corner.
const GUTTER = 16;
const GAP = 14;
const CORNER = 32;

function anchorBox(): TipBox | null {
  const el = document.querySelector<HTMLElement>(copy.value.anchor);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  // display: none, or out of the viewport: nothing to point at
  if (!r.width || !r.height || r.bottom <= 0 || r.top >= window.innerHeight) return null;
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function place(): void {
  const card = cardRef.value;
  if (!card || !open) return;
  const anchor = anchorBox();
  if (!anchor) {
    emit("later");
    return;
  }
  const s = typeScale();
  const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
  // offsetWidth/Height, the untransformed box: this runs while the enter transition's
  // scale is still on it (see Tooltip's positionTooltip)
  const p = placeTip(anchor, { width: card.offsetWidth, height: card.offsetHeight }, viewport, {
    gutter: GUTTER * s,
    gap: GAP * s,
    corner: CORNER * s,
  });
  side.value = p.side;
  pos.value = { top: p.top, left: p.left, originX: p.originX };
  placed.value = true;
}

// Placed before the first paint, so it never shows anywhere else first. Then it
// follows its control on scroll and resize, and on its own size (the type can reflow
// it) — once a frame at most.
let frame = 0;
function schedule(): void {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    place();
  });
}
onMounted(place);
useWindowEvent("scroll", schedule, { passive: true, capture: true });
useWindowEvent("resize", schedule, { passive: true });
let observer: ResizeObserver | undefined;
watch(cardRef, (el) => {
  observer?.disconnect();
  if (el && typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(schedule);
    observer.observe(el);
  }
});
onBeforeUnmount(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
});

function dismiss(): void {
  if (open) emit("done");
}
// No button on it, Ryan's call: a tap anywhere ends it, outside (here) or on the card
// itself (the template's @click), so a card never sits there waiting to be found out.
onClickOutside(cardRef, dismiss);
// An Escape inside a field is that field's (an item name cancels its edit with it),
// not a way to close a card that isn't the thing being typed into.
onKeyStroke("Escape", (e) => {
  if (!isFormField(e.target)) dismiss();
});
</script>

<template>
  <Teleport to="body">
    <Transition name="menu" appear @after-leave="emit('gone')">
      <div
        v-if="open"
        ref="cardRef"
        class="tipcard popover pointed"
        :class="{ 'is-above': side === 'above', 'is-unplaced': !placed }"
        :data-pointer="side === 'above' ? 'bottom' : 'top'"
        :style="{ top: `${pos.top}px`, left: `${pos.left}px`, '--pointer-at': `${pos.originX}px` }"
        role="status"
        :aria-labelledby="`${id}-t`"
        :aria-describedby="`${id}-b`"
        @click="dismiss"
      >
        <p :id="`${id}-t`" class="tipcard__title">{{ copy.title }}</p>
        <p :id="`${id}-b`" class="tipcard__body">{{ copy.body }}</p>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
/* The .popover surface (atoms/controls.scss), the menus' card, so a tip reads as the
   same kind of thing as everything else that floats over the list, with the .pointed
   atom's point toward its control. Its entrance grows out of the point. */
.tipcard {
  position: fixed;
  z-index: var(--z-menu);
  width: min(20rem, calc(100vw - 2 * var(--space-4)));
  padding: var(--space-3) var(--space-4) var(--space-4);
  font-size: var(--text-chrome);
  line-height: var(--leading-normal);
  transform-origin: var(--pointer-at) top;
}
.tipcard.is-above {
  transform-origin: var(--pointer-at) bottom;
}
.tipcard.is-unplaced {
  visibility: hidden;
}
.tipcard__title {
  margin: 0;
  font-weight: var(--font-weight-semibold);
  color: var(--foreground-primary);
}
.tipcard__body {
  margin: var(--space-1) 0 0;
  color: var(--foreground-secondary);
}
</style>
