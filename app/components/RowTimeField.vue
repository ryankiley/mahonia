<script setup lang="ts">
// A trip row's time, typed: a row's, a trail end's, a new place's and a pin's (TrailPlanPanel,
// WaypointRow). Empty, it shows the day's guess at it, and it is as wide as whichever it shows.
// What it's called and what a change does come from the row, which writes back to the field.
const { value, guess = "" } = defineProps<{ value: string; guess?: string }>();
</script>

<template>
  <input class="wprow__time" :value="value" :size="Math.max(8, value.length, guess.length)" :placeholder="guess || 'Time'" />
</template>
