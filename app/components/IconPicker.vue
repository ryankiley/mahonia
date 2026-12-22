<script setup lang="ts" generic="K extends string">
import { SvgIcon, type IconChoice, type IconNode } from "~/utils/icon";

// PICK AN ICON from a grid in a popover over the thing you pressed: a trip row's kind of
// place or night, a piece of gear's icon. One picker for all of them (Ryan, 2026-12-22: "I
// think we can make this a recycleable component"). Glyphs are looked over, not read, so
// it is a card of squares rather than a menu of words, each square's name its own label
// and its tooltip.
//
// The TRIGGER is a quiet icon button wearing the current icon, or the caller's own (a
// slot), since a caller's scoped styles can't reach a button this component renders
// (OptionMenu has the long version of why). The slot gets what the button needs: `open`,
// `toggle`, and the aria attributes, so they can't drift from the card they describe.
//
// The card is IconPickerCard, mounted the first time it opens: until then a row holds a
// trigger and a flag.
const { modelValue, options, triggerLabel = undefined } = defineProps<{
  /** the icon it has; null where `auto` decides */
  modelValue: K | null;
  options: readonly IconChoice<K>[];
  /** how many squares across; one row of them all where it isn't said */
  columns?: number;
  /** and on a phone, where that many don't fit */
  phoneColumns?: number;
  /** a first row that picks no icon by hand: what it says, and the icon it would draw */
  auto?: { label: string; icon: IconNode | null };
  /** the card's accessible name, e.g. "Icon for Zpacks Duplex" */
  label: string;
  /** the built-in trigger's accessible name, which says the icon it shows */
  triggerLabel?: string;
}>();

/** every press of a choice, the current one's too: picking the icon a row only guesses at
 *  settles it */
const emit = defineEmits<{ pick: [key: K | null] }>();

const open = ref(false);
// the card mounts closed and THEN opens, so its watchers (placement, dismissal) see
// the open happen rather than starting already open
const mounted = ref(false);
const rootRef = useTemplateRef<HTMLElement>("rootRef");
const id = useId();
const current = computed(() => options.find((o) => o.key === modelValue));

function toggle() {
  if (mounted.value) return void (open.value = !open.value);
  mounted.value = true;
  nextTick(() => (open.value = true));
}
// back to the button that opened it, so a keyboard user isn't dropped on the page
// (Escape does the same, in useMenuDismiss, and leaves a surrounding dialog open)
function pick(key: K | null) {
  open.value = false;
  rootRef.value?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  emit("pick", key);
}

const triggerAttrs = computed(() => ({
  "aria-haspopup": "dialog" as const,
  "aria-expanded": open.value,
  "aria-controls": id,
}));
</script>

<template>
  <div ref="rootRef" class="menu">
    <slot name="trigger" :open="open" :toggle="toggle" :attrs="triggerAttrs">
      <Tooltip :text="label" :disabled="open">
        <button
          type="button"
          class="btn btn--icon btn--ghost foreground-quiet"
          v-bind="triggerAttrs"
          :aria-label="triggerLabel ?? label"
          @click="toggle"
        >
          <SvgIcon v-if="current" :icon="current.icon" aria-hidden="true" />
        </button>
      </Tooltip>
    </slot>
    <IconPickerCard
      v-if="mounted"
      v-model:open="open"
      :model-value="modelValue"
      :options="options"
      :columns="columns ?? options.length"
      :phone-columns="phoneColumns"
      :auto="auto"
      :label="label"
      :id="id"
      :root="rootRef"
      @pick="pick"
    />
  </div>
</template>
