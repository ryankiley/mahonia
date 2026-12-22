<script setup lang="ts">
// A labelled figure: a caption over a number, the unit a step back in foreground. The .chip atom
// (atoms/chip.scss) is the stacking; this is its three spans, for the totals bar and the trip's
// figures. What sets a chip apart from its neighbours (the totals bar's hairlines) stays with the
// row that arranges it, as a modifier class that falls through onto the root.
defineProps<{
  label: string;
  /** already formatted — the caller owns the unit's precision and locale */
  value: string;
  /** drawn a step back; absent for a figure that carries its own ("4 h 20") */
  unit?: string;
}>();
</script>

<template>
  <span class="chip">
    <span class="t-label">{{ label }}</span>
    <!-- the space rides inside the muted span so Vue's whitespace condensing can't
         drop it; a space has no colour, so it reads exactly as it did outside -->
    <span class="t-num">{{ value }}<span v-if="unit" class="t-muted">{{ ` ${unit}` }}</span></span>
  </span>
</template>
