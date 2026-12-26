<script setup lang="ts">
import type { FunctionalComponent } from "vue";
import Tooltip from "~/components/Tooltip.vue";
import { IconCheckmark1Medium } from "~/icons/central";
import { SvgIcon, type IconNode } from "~/utils/icon";

// Pick one of a few things — the app's answer to a native <select>.
//
// There were five of those, all built the same way: a transparent native select laid
// over some custom markup. The behaviour came free, but the list it opened was the
// operating system's, which made it the one surface in the app that didn't look like
// the app. Two sort pickers (the editor's folder headers and the vault's) and three
// unit pickers (the editor total, the vault total, and each item row).
//
// What differs between them is only the TRIGGER — a glyph, a display-size figure, a
// caption-sized unit. So the trigger is a slot and everything else lives here: the
// popover, the check on the current row, outside-tap and Escape.
// The button itself stays in this component so aria-haspopup/expanded can't drift.
//
// A menu can hold one more kind of thing after its choices: `toggles`, settings beside the
// choice rather than more of it (/trail-spin's heart rate, beside how the line appears), each
// a checkable row under the shared .menu__foot hairline. Their roles and states live here with
// the choices', so neither can drift; a press emits `toggle` and shuts the menu, as a pick does.
type Option = { key: string; label: string; icon?: IconNode };
type Toggle = Option & { on: boolean };

const props = defineProps<{
  options: readonly Option[];
  /** the active key — its row carries the check, and it's handed to the trigger slot */
  current: string;
  /** the control's accessible name, e.g. "Sort items in Shelter", "Weight unit" */
  label: string;
  /**
   * A different accessible name for the TRIGGER, when the trigger draws something a
   * reader needs to hear.
   *
   * `aria-label` on a button replaces its contents, which is right when the trigger is
   * one abbreviation ("g") and "Weight unit for this item" says more. It is wrong when
   * the trigger holds a VALUE: the planning view's distance headline announced as
   * "Distance unit" and the number itself — the largest thing on the page — was never
   * spoken at all. Callers whose trigger carries a figure pass it here; the menu keeps
   * the plain `label`, because "39.7 mi, change unit" is a poor name for a list of units.
   */
  triggerLabel?: string;
  /** styling hook for the trigger button; the caller owns how its trigger looks */
  triggerClass?: string;
  title?: string;
  /**
   * How the trigger's own contents line up. "center" suits an icon or a plain word;
   * "baseline" is for a trigger built from TYPE — the editor's total, where the unit
   * and chevron have to sit on the big figure's baseline.
   *
   * A PROP and not a class the caller passes through `triggerClass`, because a class
   * can't carry the caller's scoped styles across a component boundary: the button
   * only ever gets THIS component's data-v attribute, so `.totals__unitbtn { … }` in
   * TotalsBar's scoped block silently matched nothing and the unit fell off its
   * baseline. Anything that must actually restyle this button belongs here.
   */
  align?: "center" | "baseline";
  /**
   * Show `label` as a visible name, for a trigger that draws only a glyph or a figure: the
   * app's Tooltip round the BUTTON (hover where there is hover, and keyboard focus; never
   * touch), not round the whole menu, so it doesn't sit over the open list, and hidden
   * while the list is open. The accessible name is still triggerLabel or label.
   */
  tooltip?: boolean;
  /** settings beside the choice, each on or off, under the choices */
  toggles?: readonly Toggle[];
}>();
const emit = defineEmits<{ pick: [key: string]; toggle: [key: string] }>();

/** the trigger as it is, with nothing round it: a menu with no tooltip renders as before */
const Bare: FunctionalComponent = (_, { slots }) => slots.default?.();

const open = ref(false);
const rootRef = useTemplateRef<HTMLElement>("rootRef");
// The card places itself on open (MenuList, useMenuPlacement), `within`: an option list
// can be long (a folder picker holds every folder), and these pickers sit inside
// clipping cards (the My Gear sheet, a dialog), so it fits the card it lives in and
// scrolls when neither side has room.

// The list is position:absolute, so a clipping ancestor crops it — the unit menu on
// a folder's LAST row opened downward into the collapse clip (overflow:hidden on the
// folder body) and lost every option past the folder's bottom edge. The body lifts
// that clip itself for as long as a .popover is inside it (atoms/folder.scss).

useMenuDismiss(open, rootRef);
// The list's Transition comes into being on the first open (useFirstOpen): every editor
// row carries one of these for its unit, and few of them are ever opened.
const firstOpen = useFirstOpen(() => open.value);

const active = computed(() => props.options.find((o) => o.key === props.current) ?? props.options[0]);
const close = () => (open.value = false);
function pick(key: string) {
  close();
  emit("pick", key);
}
function toggle(key: string) {
  close();
  emit("toggle", key);
}
</script>

<template>
  <div ref="rootRef" class="menu optmenu">
    <component :is="tooltip ? Tooltip : Bare" :text="label" :disabled="open">
      <button
        type="button"
        class="optmenu__btn"
        :class="[triggerClass, { 'optmenu__btn--baseline': align === 'baseline' }]"
        :title="title"
        :aria-label="triggerLabel ?? label"
        aria-haspopup="menu"
        :aria-expanded="open"
        @click="open = !open"
      >
        <!-- the choice as a word and its chevron, unless the caller draws its own trigger;
             `active` is the option it should show and `open` lets it turn a chevron over -->
        <slot name="trigger" :active="active" :open="open">
          <span>{{ active?.label }}</span>
          <MenuChevron :open="open" />
        </slot>
      </button>
    </component>
    <Transition v-if="firstOpen.on" name="menu" :appear="firstOpen.appear">
      <MenuList v-if="open" within class="optmenu__list" :aria-label="label">
        <li v-for="o in options" :key="o.key" role="none">
          <button
            type="button"
            role="menuitem"
            class="menu__item"
            :aria-current="o.key === current ? 'true' : undefined"
            @click="pick(o.key)"
          >
            <!-- :icon, NOT <component :is>. An icon is PATH DATA rather than
                 a component, so :is would try to render an array and fail. -->
            <SvgIcon v-if="o.icon" :icon="o.icon" aria-hidden="true" />
            <span>{{ o.label }}</span>
            <!-- rendered on EVERY row and hidden rather than dropped — see the style -->
            <SvgIcon
              :icon="IconCheckmark1Medium"
              class="menu__check"
              :class="{ 'is-on': o.key === current }"
              aria-hidden="true"
            />
          </button>
        </li>
        <li v-for="(t, i) in toggles" :key="t.key" role="none" :class="{ menu__foot: i === 0 }">
          <button type="button" role="menuitemcheckbox" class="menu__item" :aria-checked="t.on" @click="toggle(t.key)">
            <SvgIcon v-if="t.icon" :icon="t.icon" aria-hidden="true" />
            <span>{{ t.label }}</span>
            <SvgIcon :icon="IconCheckmark1Medium" class="menu__check" :class="{ 'is-on': t.on }" aria-hidden="true" />
          </button>
        </li>
      </MenuList>
    </Transition>
  </div>
</template>

<style scoped>
.optmenu {
  display: inline-flex;
  align-items: center;
  /* Never the thing that yields. The reset lets every flex child shrink below its
     content (min-width: 0), and this trigger is a figure or a word — the headline's
     64px total most of all, whose digits are each a flex item and were squeezing to
     half their glyph the moment a person-filter caption sat beside them at 320px.
     What gives way is the neighbour built to (the caption's .t-clip). */
  flex: none;
}
/* The trigger is bare by default — no .btn chrome — because most of these wrap
   something that is already the affordance (a display figure, a caption, a glyph).
   Callers add .btn--icon and friends through `triggerClass` when they want the box.
   Colour inherits so a caller can light its glyph for a non-default value, which is
   how a sorted folder reads as sorted even collapsed. */
.optmenu__btn {
  display: inline-flex;
  /* CENTRE by default. Baseline is right for a trigger built from type — the total,
     where the unit has to sit on the big figure's baseline — but it is wrong for an
     icon-only one, where it lifted the glyph 8px above the trash and grip beside it.
     The type-based triggers ask for baseline through `triggerClass`. */
  align-items: center;
  gap: var(--icon-gap);
  padding: 0; /* over .btn's, for the callers that pass it through triggerClass */
  color: inherit;
  text-align: start;
}
.optmenu__btn--baseline {
  align-items: baseline;
}
/* a word and its arrow are a small thing to press, so the press reaches past the arrow, further
   under a thumb, and the layout doesn't */
.optmenu__btn:not(.btn) {
  --reach: var(--space-1);
  padding-inline-end: var(--reach);
  margin-inline-end: calc(-1 * var(--reach));
}
@media (pointer: coarse) {
  .optmenu__btn:not(.btn) {
    --reach: var(--space-2);
  }
}
/* A bare trigger's keyboard ring. The box hugs its text, so the reset's ring drew a
   hard square whose outer edge (offset + width, 4px out) landed exactly on a neighbour
   one --space-1 away: a row's unit against its weight. Half the offset leaves a pixel
   clear on both sides of the ring, and a small corner softens it. Same width and foreground,
   so it is still the app's ring. On focus only, so nothing moves at rest; :where()
   adds no weight, so a caller's own corner still wins, and a .btn trigger keeps the
   button's ring whole. */
.optmenu__btn:where(:not(.btn):focus-visible) {
  border-radius: var(--radius-1);
  outline-offset: calc(var(--focus-offset) / 2);
}
.optmenu__list {
  min-width: 7rem;
}
/* icon · label · check is .menu__item's own row (atoms/controls.scss), the check is the
   shared .menu__check, and both glyphs are pinned by the atom's `flex: none` — without
   which the leading icon is the one shrinkable thing in the row and collapses to zero
   width on the current row, the one row carrying all three.
   The label carried `flex: 1 1 auto` to push the check to the trailing edge. .menu__check
   does that itself with `margin-left: auto`, so the grow was a second mechanism aimed at
   one outcome, and `text-align: start` with it was a no-op on a box already sized to its
   text. Nothing local is left. */
</style>
