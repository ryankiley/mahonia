<script setup lang="ts">
import { NIGHT_KIND_OPTIONS, nightKindMeta } from "~/utils/nightKinds";
import type { NightKind } from "~~/shared/types";

// What kind of night a day ends in, picked on the row that says it, the night's own or the trail
// end's: its glyph (a tent, a hut, a bed) IS the control, on the day's rail as every row's is.
const props = defineProps<{
  /** the stored kind; absent is a camp */
  kind: NightKind | undefined;
  /** 1-based, for the control's name */
  day: number;
}>();
const emit = defineEmits<{ pick: [kind: NightKind] }>();

const meta = computed(() => nightKindMeta(props.kind));
</script>

<template>
  <IconPicker
    class="wprow__rail"
    :model-value="kind ?? 'camp'"
    :options="NIGHT_KIND_OPTIONS"
    :label="`Kind of night at the end of day ${day}`"
    :trigger-label="`${meta.label} at the end of day ${day}, change kind`"
    @pick="(k) => k && emit('pick', k)"
  />
</template>
