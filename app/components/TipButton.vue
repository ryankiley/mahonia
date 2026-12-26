<script setup lang="ts">
import { SvgIcon, type IconNode, type IconSize } from "~/utils/icon";

// A row's quiet icon button under the site's tooltip: the verb shown, the whole name on
// aria-label (the row it hangs off already names the thing).
defineProps<{ icon: IconNode; tip: string; label: string; size?: IconSize; disabled?: boolean }>();
defineEmits<{ click: [] }>();
</script>

<template>
  <Tooltip :text="tip">
    <button
      type="button"
      class="btn btn--icon btn--ghost foreground-quiet"
      :disabled="disabled"
      :aria-label="label"
      @click="$emit('click')"
    >
      <SvgIcon :icon="icon" :size="size" aria-hidden="true" />
    </button>
  </Tooltip>
</template>
