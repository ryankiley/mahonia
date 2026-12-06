<script setup lang="ts">
import { IconChevronDownMedium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { DEFAULT_BODY_G, bodyWeightFieldValue, parseBodyWeightG, type BodyWeightUnit } from "~~/shared/trailDistance";

// YOUR WEIGHT, for the Trip tab's calories, set from the editor's ⋯ menu (Ryan,
// 2026-12-06: "let's set weight in either ... menu or account"). It was a field at the
// foot of the Trip tab, under every day, where it read as part of the plan; it is a fact
// about the walker, so it sits with the other things about you and this device. Not on the
// account: it lives on the device (useBodyWeight says why), and lists need no account.
//
// The field takes the same three rules it had: kg or lb, the default stated as the
// placeholder rather than pre-filled, and "assumed" while nothing is set. A change is kept
// as it's made, so Done only closes, and so does Escape.
const props = defineProps<{ open: boolean; displayUnit?: string }>();
const emit = defineEmits<{ close: [] }>();

const body = useBodyWeight(props.displayUnit);
const unit = body.unit;
const fieldValue = computed(() => (body.stored.value ? bodyWeightFieldValue(body.stored.value, unit.value) : ""));
const field = useTemplateRef<HTMLInputElement>("field");
/** what's typed, kept; nothing typed goes back to the stated assumption */
function keep() {
  const raw = field.value?.value.trim() ?? "";
  body.set(raw ? parseBodyWeightG(raw, unit.value) : null);
}
// Enter in the field is "that's it": keep it and close
function done() {
  keep();
  emit("close");
}
</script>

<template>
  <BaseModal :open="open" label="Your weight" @close="emit('close')">
    <h2 class="t-label panel__title">Your weight</h2>
    <p class="t-muted dlg__lede">For the Trip tab’s calories. It stays on this device.</p>
    <form class="bw" @submit.prevent="done">
      <input
        ref="field"
        class="field field--num well bw__num"
        inputmode="decimal"
        aria-label="Your weight"
        :value="fieldValue"
        :placeholder="bodyWeightFieldValue(DEFAULT_BODY_G, unit)"
        @change="keep"
      />
      <!-- kg or lb: a body in ounces is not a thing anyone wants to read -->
      <OptionMenu
        :options="BODY_WEIGHT_UNIT_OPTIONS"
        :current="unit"
        label="Body weight unit"
        title="Change unit"
        @pick="(u) => body.setUnit(u as BodyWeightUnit)"
      >
        <template #trigger="{ open: menuOpen }">
          <span class="bw__unit">{{ unit }}</span>
          <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': menuOpen }" size="xs" aria-hidden="true" />
        </template>
      </OptionMenu>
      <span v-if="body.isDefault.value" class="bw__unit">assumed</span>
    </form>
    <div class="dlg__actions">
      <button type="button" class="btn btn--primary" @click="emit('close')">Done</button>
    </div>
  </BaseModal>
</template>

<style scoped>
.bw {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
/* the dialog's one field, in the well every dialog's field wears (the link fallback's,
   the import's), so it reads as a box to type in and not as a figure; four digits and a
   decimal wide */
.bw__num {
  width: 6rem;
}
/* the unit and "assumed" take the lesser foreground, as every unit on the Trip tab does */
.bw__unit {
  color: var(--foreground-tertiary);
}
</style>
