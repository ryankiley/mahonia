<script setup lang="ts">
import { SvgIcon } from "~/utils/icon";
import { NIGHT_KIND_OPTIONS, nightKindMeta } from "~/utils/nightKinds";
import type { NightKind } from "~~/shared/types";

// What kind of night a day ends in, picked on the night's own row: its glyph (a tent, a
// hut, a bed) IS the control, in the cell the camp's fixed tent held.
//
// A MENU, not the pins' row of toggles beside it. The day's rows share one set of columns
// (TrailPlanPanel's --wprow-cols), and the kind column is two buttons wide for a pin's two
// kinds; three toggles here would push the night's row out of line with the pins above it.
// One button in that column, set once a trip and rarely again, is worth the second tap.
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
  <OptionMenu
    class="wprow__fixedkind nightkind"
    :options="NIGHT_KIND_OPTIONS"
    :current="kind ?? 'camp'"
    :label="`Kind of night at the end of day ${day}`"
    :trigger-label="`${meta.label} at the end of day ${day}, change kind`"
    trigger-class="btn btn--icon btn--ghost foreground-quiet"
    tooltip
    @pick="(k) => emit('pick', k as NightKind)"
  >
    <template #trigger>
      <SvgIcon :icon="meta.icon" aria-hidden="true" />
    </template>
  </OptionMenu>
</template>

