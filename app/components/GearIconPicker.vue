<script setup lang="ts">
import type { IconNode } from "~/utils/icon";
import type { GearGlyph } from "~~/shared/gearGlyph";
import { GEAR_ICON_CHOICES } from "~/utils/gearIcons";

// A piece of gear's icon, the row's on /gear and the edit dialog's: the app's icon picker
// over the gear glyphs, "Match the gear type" first.
/** the icon picked by hand; null when the gear type decides */
const model = defineModel<GearGlyph | null>({ required: true });
defineProps<{
  /** what "Match the gear type" would draw: the type's own icon, or null */
  auto: IconNode | null;
  /** the card's accessible name, e.g. "Icon for Zpacks Duplex" */
  label: string;
}>();
</script>

<template>
  <!-- eight a line (six on a phone), so forty-odd icons are six short rows -->
  <IconPicker
    :model-value="model"
    :options="GEAR_ICON_CHOICES"
    :columns="8"
    :phone-columns="6"
    :auto="{ label: auto ? 'Match the gear type' : 'No icon', icon: auto }"
    :label="label"
    @pick="(key) => (model = key)"
  >
    <template #trigger="t"><slot name="trigger" v-bind="t" /></template>
  </IconPicker>
</template>
