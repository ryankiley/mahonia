<script setup lang="ts" generic="K extends string">
import { SvgIcon, type IconChoice, type IconNode } from "~/utils/icon";

// IconPicker's card: the grid, where it hangs, and how it goes away. Its own component so
// a row pays for none of this until its icon is first pressed — /gear draws one picker per
// piece of gear, and a card's placement refs, dismissal watchers and transition, times 150
// rows, was the page's weight for a popover nobody had opened.
const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  modelValue: K | null;
  options: readonly IconChoice<K>[];
  columns: number;
  phoneColumns?: number;
  auto?: { label: string; icon: IconNode | null };
  label: string;
  id: string;
  /** the picker's root, trigger included: a press there isn't an outside one */
  root: HTMLElement | null;
}>();
const emit = defineEmits<{ pick: [key: K | null] }>();

const card = useTemplateRef<HTMLElement>("card");
// measured per open: a row near the floor opens upward, and inside a dialog the card
// fits the dialog's own scroll box and scrolls when neither side has room
const { atStart, above, maxHeight, place } = useMenuPlacement(card, { within: true });

watch(open, (o) => {
  if (!o) return;
  nextTick(() => {
    place();
    // onto the one you have, so the keyboard starts where you are
    card.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
});
useMenuDismiss(open, computed(() => props.root));
</script>

<template>
  <Transition name="menu">
    <div
      v-if="open"
      :id="id"
      ref="card"
      class="popover menu__list iconpick__card"
      :class="{ 'menu__list--start': atStart, 'menu__list--above': above }"
      :style="{ '--wide-cols': columns, '--phone-cols': phoneColumns ?? columns, ...(maxHeight != null ? { maxHeight: `${maxHeight}px` } : {}) }"
      role="dialog"
      :aria-label="label"
    >
      <button v-if="auto" type="button" class="iconpick__auto" :aria-pressed="modelValue === null" @click="emit('pick', null)">
        <SvgIcon v-if="auto.icon" :icon="auto.icon" aria-hidden="true" />
        <span>{{ auto.label }}</span>
      </button>
      <div class="iconpick__grid" role="group" aria-label="Icons">
        <Tooltip v-for="c in options" :key="c.key" :text="c.label">
          <button
            type="button"
            class="iconpick__cell"
            :aria-pressed="modelValue === c.key"
            :aria-label="c.label"
            @click="emit('pick', c.key)"
          >
            <SvgIcon :icon="c.icon" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* as wide as its columns. The 2 x --space-2 is the card's padding, which is .menu__list's
   own (atoms/controls.scss). A square and the gap make a 44px step, so neighbours sit a
   touch target apart. */
.iconpick__card {
  --iconpick-cell: 2.5rem;
  --cols: var(--wide-cols);
  width: calc(var(--cols) * var(--iconpick-cell) + (var(--cols) - 1) * var(--space-1) + 2 * var(--space-2));
  min-width: 0;
  max-width: calc(100vw - 2 * var(--space-4));
  overflow-y: auto;
  overscroll-behavior: contain;
}
@media (max-width: 30rem) {
  .iconpick__card {
    --cols: var(--phone-cols);
  }
}
.iconpick__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, var(--iconpick-cell));
  justify-content: space-between;
  gap: var(--space-1);
}
.iconpick__cell,
.iconpick__auto {
  min-height: var(--iconpick-cell);
  border-radius: var(--popover-item-radius);
  color: var(--foreground-secondary);
}
.iconpick__cell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--iconpick-cell);
}
/* its glyph in the first cell's column, so it reads as one more choice of the grid */
.iconpick__auto {
  --icon-slot: 1;
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
  padding-inline: calc((var(--iconpick-cell) - var(--icon)) / 2);
  text-align: start;
}
/* the one you have: the menus' wash under primary foreground */
.iconpick__cell[aria-pressed="true"],
.iconpick__auto[aria-pressed="true"] {
  background: var(--background-hover);
  color: var(--foreground-primary);
}
@media (hover: hover) and (pointer: fine) {
  .iconpick__cell:hover,
  .iconpick__auto:hover {
    background: var(--background-hover);
    color: var(--foreground-primary);
  }
}
</style>
