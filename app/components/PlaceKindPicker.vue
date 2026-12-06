<script setup lang="ts">
import { SvgIcon } from "~/utils/icon";
import { PLACE_KIND_META, PLACE_KIND_OPTIONS } from "~/utils/placeKinds";
import type { PlaceKind } from "~~/shared/types";

// What kind of place a day's place is, picked on its row: its glyph (a bed, a fork and
// knife, a bus, a bag, or the map's star) IS the control, in the kind column the night's
// own picker holds below it (NightKindPicker, which says why a menu and not toggles).
// A small set for most of a trip, not a planner's taxonomy (Ryan, 2026-12-06: "cant be a
// full trip planner perhaps but should be able to do main coverage").
const props = defineProps<{
  /** the kind it shows: as picked, or as its name says (placeKindOf) */
  kind: PlaceKind;
  /** the place's name, for the control's */
  label: string;
}>();
const emit = defineEmits<{ pick: [kind: PlaceKind] }>();

const meta = computed(() => PLACE_KIND_META[props.kind]);
</script>

<template>
  <OptionMenu
    class="wprow__fixedkind"
    :options="PLACE_KIND_OPTIONS"
    :current="kind"
    :label="`Kind of place for ${label}`"
    :trigger-label="`${meta.label}: ${label}, change kind`"
    trigger-class="btn btn--icon btn--ghost foreground-quiet"
    tooltip
    @pick="(k) => emit('pick', k as PlaceKind)"
  >
    <template #trigger>
      <SvgIcon :icon="meta.icon" aria-hidden="true" />
    </template>
  </OptionMenu>
</template>
