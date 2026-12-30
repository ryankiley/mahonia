<script setup lang="ts">
import { IconCheckmark1Medium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import type { SwitcherRow } from "~~/shared/switcher";
import { foldApostrophes } from "~~/shared/tidyText";

// ListMenu's card: the search, the rows and New list. Its own chunk, loaded when the
// menu first opens (ListMenu warms it on hover or focus): the "Your packs" trigger is
// on every editor's first load, and the card only ever on a click. ListMenu keeps the
// open state, the dismissal and the rows' source; this is only what an open card is.
// A div, not a list: the card holds a search field, a scroller of lists and a footer.
// One root, for ListMenu's Transition.
const { rows, currentShareCode, filterable } = defineProps<{
  /** every list, merged from this browser and the account, sorted by name */
  rows: SwitcherRow[];
  currentShareCode: string | null;
  filterable: boolean;
}>();
const emit = defineEmits<{ close: []; "new-list": [] }>();

const query = ref("");
const fieldRef = useTemplateRef<HTMLInputElement>("fieldRef");
// With a mouse or a keyboard the field takes focus as the card opens, so typing filters at
// once. Not on touch: there, focus raises the on-screen keyboard over half the screen for a
// menu you mostly open to tap a row (Ryan, 2026-11-10). The field is one tap away.
onMounted(() => {
  if (filterable && !matchMedia("(pointer: coarse)").matches) nextTick(() => fieldRef.value?.focus());
});

// Filtered in the v-for rather than by hiding rendered rows. The kit toggles an
// .is-out class because its rows are static markup and it needs one that beats the
// [hidden] UA rule; a v-for over the matches has no such problem.
const shown = computed(() => {
  // apostrophes folded on both sides — titles are stored tidied, so a list called
  // "Ryan’s Timberline" has to answer to the straight apostrophe a keyboard types
  const q = foldApostrophes(query.value.trim().toLowerCase());
  if (!q) return rows;
  return rows.filter((e) => foldApostrophes(savedListTitle(e.title).toLowerCase()).includes(q));
});

// Guarded on the prop being set, not just equal: an unsaved draft has no share code
// and neither does a legacy entry, and "" === "" would mark a row at random.
const isCurrent = (e: SwitcherRow) => !!currentShareCode && e.shareCode === currentShareCode;
</script>

<template>
  <MenuList tag="div" side="start" class="lm__panel" aria-label="Your packs">
    <div v-if="filterable" class="lm__filter">
      <input
        ref="fieldRef"
        v-model="query"
        type="text"
        class="well lm__field"
        placeholder="Search"
        aria-label="Search lists"
        autocomplete="off"
        spellcheck="false"
      />
    </div>

    <div class="lm__rows">
      <NuxtLink
        v-for="e in shown"
        :key="e.key"
        :to="e.to"
        role="menuitem"
        class="menu__item"
        :aria-current="isCurrent(e) ? 'page' : undefined"
        :title="savedListTitle(e.title)"
        @click="emit('close')"
      >
        <span class="t-clip">{{ savedListTitle(e.title) }}</span>
        <!-- on EVERY row, hidden rather than dropped — see the style -->
        <SvgIcon
          :icon="IconCheckmark1Medium"
          class="menu__check"
          :class="{ 'is-on': isCurrent(e) }"
          aria-hidden="true"
        />
      </NuxtLink>
    </div>

    <p v-if="!shown.length" class="lm__empty">No lists match “{{ query }}”.</p>

    <!-- New list is an ACTION, not one of your lists, so it sits below a
         hairline — the one place in this card a rule earns its keep, because it
         separates two kinds of thing rather than two instances of one.
         It is also the app's ONLY blank-list door now: the editor's ⋯ menu carried
         a "Create a list" twin calling the same handler, and lost it. Which is why
         this card can't wait for a second list to appear. -->
    <div class="menu__foot">
      <button type="button" class="menu__item lm__new" role="menuitem" @click="emit('new-list')">
        New list
      </button>
    </div>
  </MenuList>
</template>

<style scoped lang="scss">
/* the atom anchors menus to the RIGHT (they hang off trailing-edge icons); this one
   hangs off the bar's leading edge by preference (MenuList's side="start", which wears
   the atom's own .menu__list--start whenever the card fits there) */
.lm__panel {
  max-width: 20rem;
}

.lm__filter {
  /* over the rows, which scroll up behind it */
  position: relative;
  z-index: 1;
  margin-bottom: var(--space-1);
}
/* The GROUND, its placeholder and its focus step are the .well atom (controls.scss) —
   the app's contained input for a floating surface, which is exactly what this is. This
   had its own copy, and the copy carried the bug the atom has now been fixed for: a
   --background-secondary fill on a --surface-1 panel measured 1.108:1 in dark and 1.10:1 in
   light, and focusing it swapped in --background-tertiary, which WAS --surface-1 in dark,
   so the box vanished outright at 1.000:1 the moment you typed in it.
   Only the geometry is local. The radius agrees with the atom's by construction —
   --popover-item-radius is pinned to the same `--radius-3 - --space-2` step — but it is
   named rather than repeated, because this box is concentric with THIS popover. */
.lm__field {
  width: 100%;
  height: var(--icon-btn);
  /* the inline inset is the well's own; only the input's block padding goes */
  padding-block: 0;
  border-radius: var(--popover-item-radius);
}

.lm__rows {
  display: flex;
  flex-direction: column;
  /* A switcher shouldn't grow past the window; forty lists scroll. Measured in ROWS, so
     a long list always shows HALF of the next one: that half is what says it scrolls.
     The cap was a flat 15rem, which is exactly six 40px rows with a mouse, so the
     seventh hid perfectly behind the edge and the list read as complete; on a phone's
     44px rows it left a sliver of letter-tops instead (Ryan, 2026-11-10). A row is a
     link row's line (1.5 leading) plus its padding, or the touch floor (controls.scss). */
  --lm-row: calc(var(--text-base) * var(--leading-tight) + 2 * var(--space-2));
  @media (pointer: coarse) {
    --lm-row: max(var(--touch-target), calc(var(--text-base) * var(--leading-tight) + 2 * var(--space-2)));
  }
  max-height: calc(5.5 * var(--lm-row));
  overflow-y: auto;
  overscroll-behavior: contain;
  /* The air above the hairline lives INSIDE the scroller, where the footer's margin
     used to hold it: at rest and at the end of the scroll it looks the same, but a
     clipped row now runs right up to the rule instead of stopping short of it, which
     cropped it "too early above the hairline". */
  padding-bottom: var(--space-1);
}
/* Under a search field the scroller's box runs up behind it, so a row dissolves as it
   slides under the field instead of stopping at a line below it. The padding is what the
   box gained: at rest the first row sits where it always did, and a row the keyboard
   scrolls to stops clear of the fade. The ramp is clear by the field's middle, eased so a
   row is nearly gone before it reaches the word in it. */
.lm__filter + .lm__rows {
  --lm-under: calc(var(--icon-btn) + var(--space-1));
  --lm-clear: calc(var(--icon-btn) / 2);
  --lm-ramp: calc(var(--lm-under) + var(--lm-reach) - var(--lm-clear));
  margin-top: calc(-1 * var(--lm-under));
  padding-top: var(--lm-under);
  scroll-padding-top: calc(var(--lm-under) + var(--space-5));
  max-height: calc(5.5 * var(--lm-row) + var(--lm-under));
  mask-image: linear-gradient(
    to bottom,
    transparent var(--lm-clear),
    rgb(0 0 0 / 0.08) calc(var(--lm-clear) + 0.25 * var(--lm-ramp)),
    rgb(0 0 0 / 0.35) calc(var(--lm-clear) + 0.5 * var(--lm-ramp)),
    rgb(0 0 0 / 0.75) calc(var(--lm-clear) + 0.75 * var(--lm-ramp)),
    #000 calc(var(--lm-clear) + var(--lm-ramp))
  );
  /* how far the ramp reaches below the first row's top. It grows with the first stretch of
     scroll, so at rest that row is whole; without scroll timelines it stays 0. */
  @supports (animation-timeline: scroll()) {
    animation: lm-reach linear both;
    animation-timeline: scroll(self);
    animation-range: 0 var(--space-5);
  }
}
/* registered, so the keyframes can run the length instead of flipping it */
@property --lm-reach {
  syntax: "<length>";
  inherits: false;
  initial-value: 0px;
}
@keyframes lm-reach {
  to {
    --lm-reach: var(--space-5);
  }
}
.lm__panel .menu__foot {
  margin-top: 0;
}
.lm__empty {
  padding: var(--space-2) var(--space-3);
  color: var(--foreground-tertiary);
}
.lm__new {
  color: var(--foreground-secondary);
}
</style>
