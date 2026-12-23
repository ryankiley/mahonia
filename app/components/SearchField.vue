<script setup lang="ts">
import { IconCircleX } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// A search box with its own clear — the one /gear and the gear pane both draw.
//
// Our own clear, not the platform's: WebKit's cancel button is a filled BLUE circle-x,
// the only colour in the chrome (suppressed in atoms/controls.scss). This is the same
// glyph in the site's foreground. Its own component because the pair — the field, the clear
// sitting ON it, the coarse-pointer tap target — existed twice, class for class, and
// two copies of one control is how the two surfaces start to drift.
//
// Sizing is the caller's: the root takes whatever class it's given (the pane stretches
// it, the page caps it at 32ch), and the field inside fills it.
//
// One string names it: `label` is the field's accessible name, and the placeholder is
// the same words trailing off ("Search your gear…").
defineProps<{ label: string }>();
const query = defineModel<string>({ required: true });
const inputEl = useTemplateRef<HTMLInputElement>("inputEl");

// clearing returns you to the field, not to nowhere — you cleared it to type again
function clear() {
  query.value = "";
  inputEl.value?.focus();
}
/** The pane focuses the field on open; the keyboard should already be where you'd type. */
defineExpose({ focus: () => inputEl.value?.focus() });
</script>

<template>
  <div class="sf">
    <input
      ref="inputEl"
      v-model="query"
      class="field well sf__input"
      type="search"
      :placeholder="`${label}…`"
      :aria-label="label"
    />
    <button
      v-if="query"
      type="button"
      class="sf__clear foreground-quiet"
      aria-label="Clear search"
      title="Clear search"
      @click="clear"
    >
      <SvgIcon :icon="IconCircleX" />
    </button>
  </div>
</template>

<style scoped lang="scss">
.sf {
  position: relative;
  display: flex;
  align-items: center;
}
/* the tint is the shared .well atom (controls.scss) — CONTAINED, not a hairline
   rule: search is the one control you reach for on either surface, and an underline
   reads as a caption with a line under it rather than a box you can type in. */
.sf__input {
  /* room for the clear button (its inset, its glyph, a gap), so a long query
     doesn't run under it */
  padding-right: calc(var(--space-3) + var(--icon) + var(--space-2));
  /* --radius-2, the corner of the TABS this field sits under on both surfaces (the mode
     bar on /gear, the pane's .vp__tab), not the well's own concentric 12px: the two
     grounds stack a few pixels apart on one edge, and the rounder one below read as a
     different kind of box (Ryan: "search should match too"). Said here, on the one
     field both surfaces draw, so the page and the pane can't differ. The well's other
     wearers keep its corner: they sit among menu rows and in dialogs, which are 12. */
  border-radius: var(--radius-2);
}
/* ON the field rather than beside it, so the input doesn't narrow whenever a query
   exists (a field that resizes as you type). Inset by the well's own --space-3, the
   text's inset on the other side: flush to the tint's edge, it sat 12px off where the
   eye expects it. */
.sf__clear {
  --icon-slot: 1;
  position: absolute;
  right: var(--space-3);
  display: inline-flex;
  align-items: center;
}
/* touch: the clear meets the --touch-target minimum (controls.scss), centred on the same
   glyph, so the bigger box only widens its hit area, not where the mark sits */
@media (pointer: coarse) {
  .sf__clear {
    justify-content: center;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    right: calc(var(--space-3) + var(--icon) / 2 - var(--touch-target) / 2);
  }
}
</style>
