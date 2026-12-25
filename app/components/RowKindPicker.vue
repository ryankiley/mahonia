<script setup lang="ts">
import { type DayRowKind, PLACE_KIND_META, rowKindOptions } from "~/utils/placeKinds";
import type { PlaceKind } from "~~/shared/types";

// What a row of a trip day is, a stop, a ride or a place to sleep, picked on the row: its glyph IS
// the control, on the day's rail as every row's is. The row being added can turn out to be a hike.
const { kind, hike = false, bed = false } = defineProps<{
  /** the kind it shows: as picked, or as its name said */
  kind: PlaceKind;
  /** the row's name, for the control's */
  label: string;
  /** whether it can be a hike */
  hike?: boolean;
  /** …or where you sleep, which a day says once */
  bed?: boolean;
}>();
const emit = defineEmits<{ pick: [kind: DayRowKind] }>();

const options = computed(() => rowKindOptions({ hike, bed }));
</script>

<template>
  <IconPicker
    class="wprow__rail"
    :model-value="(kind as DayRowKind)"
    :options="options"
    :label="`What ${label} is`"
    :trigger-label="`${PLACE_KIND_META[kind].label}: ${label}, change kind`"
    @pick="(k) => k && emit('pick', k)"
  />
</template>
