<script setup lang="ts">
import { personColor, UNASSIGNED, type PersonSelection } from "~~/shared/people";
import type { Person } from "~~/shared/types";

// Who the list is narrowed to — a chips row above the folders, one chip per
// person plus "Everyone" and (while anything is unclaimed) "Unassigned".
//
// A RADIOGROUP like ModeBar, and for ModeBar's reason: the chips are one value
// with N settings, not N destinations — and the roving tabindex keeps the row
// one Tab stop. Dumb on purpose (props + emits, no controller): the editor and
// the read-only views both render it, and only the editor has a useGearList.
//
// The toggle lives HERE, not in each parent: clicking the active chip emits the
// everyone value, so both surfaces get click-again-to-clear by just assigning.

const props = defineProps<{
  people: readonly Person[];
  selected: PersonSelection;
  /** offer the "Unassigned" chip (some top-level row has no one yet) */
  showUnassigned?: boolean;
  /**
   * Each chip's carry, pre-formatted, keyed by person id (+ the UNASSIGNED
   * sentinel) — the "divisible by participants" figure at a glance. Absent (or
   * missing a key) = no suffix, which is a list without weights.
   */
  weights?: Record<string, string>;
  /**
   * No person's colour on the chips: on the Trip tab, where colour is the days' (the map's
   * legs, the profile, the day chips), and Me's blue beside Day 2's read as one thing
   * (2026-12-20 walkthrough). The names say who.
   */
  plain?: boolean;
}>();

const emit = defineEmits<{ pick: [selection: PersonSelection] }>();

// ONE array driving one v-for — not three sibling groups sharing a ref name: a
// template ref only collects into an array within a single v-for, so the mixed
// shape left the arrows a ref that held whichever plain chip rendered last.
// `title` is a person chip's whole name, for when the chip clips it (.pplbar__name);
// Everyone and Unassigned are the app's own short words and never clip, so they
// carry none rather than a tooltip that repeats the chip.
const chips = computed<{ key: PersonSelection; label: string; title?: string; color?: string; hollow?: boolean; weight?: string }[]>(() => [
  // Everyone carries no figure — the totals bar right above it is that figure
  { key: null, label: "Everyone" },
  ...props.people.map((p) => ({
    key: p.id as PersonSelection,
    label: p.name,
    title: p.name,
    color: props.plain ? undefined : personColor(p),
    weight: props.weights?.[p.id],
  })),
  ...(props.showUnassigned
    ? [{ key: UNASSIGNED as PersonSelection, label: "Unassigned", hollow: true, weight: props.weights?.[UNASSIGNED] }]
    : []),
]);

const pick = (key: PersonSelection) => emit("pick", key === props.selected ? null : key);

// ModeBar's roving arrows, from the one place they live (useRovingRadio): selection
// follows focus, wraps at the ends. Arrows SET rather than toggle — a radio you arrow
// onto is chosen.
const { onKey } = useRovingRadio(
  () => chips.value.length,
  () => chips.value.findIndex((c) => c.key === props.selected),
  (at) => emit("pick", chips.value[at]!.key),
);
</script>

<template>
  <div class="pplbar">
    <div class="filterchips" role="radiogroup" aria-label="Filter by person" @keydown="onKey">
      <button
        v-for="c in chips"
        :key="c.key ?? 'everyone'"
        type="button"
        ref="opts"
        class="modebar__opt filterchip"
        :class="{ 'is-active': selected === c.key }"
        role="radio"
        :aria-checked="selected === c.key"
        :tabindex="selected === c.key ? 0 : -1"
        :title="c.title"
        @click="pick(c.key)"
      >
        <span
          v-if="c.color || c.hollow"
          class="swatch"
          :class="{ 'swatch--hollow': c.hollow }"
          :style="c.color ? { background: c.color } : undefined"
          aria-hidden="true"
        />
        <!-- the name in its own box so it can clip: a person's name runs to 60
             characters, and the chip used to run out past the screen's edge with it.
             The chip's title carries the whole name for a pointer. -->
        <span class="pplbar__name t-clip">{{ c.label }}</span><!--
        the chip's carry, riding a step off the name in the chip's OWN foreground — the
        bordered chip shape is what keeps it reading as a control, not a readout chip
        --><span v-if="c.weight" class="t-num filterchip__fig">{{ c.weight }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
/* the row is its chips now — the manage button that shared it moved to the ⋯ menu.
   Kept as an element rather than folded into .filterchips: print.scss stands the
   whole row down by this class, and both parents v-show it. */
.pplbar {
  display: flex;
  /* Match the leading edge of ModeBar's first option. */
  margin-left: calc(var(--space-2) * -1);
}
/* the chips themselves are the shared .filterchip atom (atoms/modebar.scss), which the
   day key under the trip map wears too; what stays here is the name's clip, .t-clip in
   the markup, the one part of a chip that gives way to a long name */
</style>
