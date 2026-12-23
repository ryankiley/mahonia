<script setup lang="ts">
import { IconDotGrid2x3, IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// What stands at the right edge of a trip day's row: its bin, then its grip (the slot). A row
// with nothing to drag, a hike or a pin or one still being typed, keeps the grip's room, so
// every bin in the day is in one column. Its place in the row is WaypointRow's .wprow__acts.
defineProps<{ label: string }>();
const emit = defineEmits<{ remove: [] }>();
</script>

<template>
  <div class="wprow__acts iconrow">
    <button type="button" class="btn btn--icon btn--ghost foreground-quiet wprow__del" :aria-label="label" @click="emit('remove')">
      <SvgIcon :icon="IconTrashCan" />
    </button>
    <slot><span class="btn btn--icon grip grip--held" aria-hidden="true"><SvgIcon :icon="IconDotGrid2x3" /></span></slot>
  </div>
</template>
