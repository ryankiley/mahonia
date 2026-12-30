<script setup lang="ts">
import { counted } from "~~/shared/tidyText";
import type { ListSnapshot, Totals } from "~~/shared/types";
import { carriedIsDistinct, formatKcal, formatWeight, totalsChips } from "~~/shared/weights";
import { KCAL_PER_DAY_GENEROUS, KCAL_PER_DAY_LIGHT, foodHeadcount, foodPlan } from "~~/shared/foodPlan";
import type { PersonSelection } from "~~/shared/people";

// What the pack is made of, under the page's big number: the classification chips, the
// calorie figures and the category bar. The number itself is Headline, which each page
// draws above this, so one figure can change between weight and distance without
// unmounting (GearEditor, ReadonlyListView).
const props = defineProps<{
  list: ListSnapshot;
  totals: Totals;
  /**
   * The person chip the reader picked, null for everyone. `list` and `totals` arrive
   * already narrowed to it, but food per day also needs to know whether they're the
   * whole trip's (split across everyone on it) or one person's: foodHeadcount says
   * which. Required, so a new caller can't forget it and divide one person's food by
   * the whole group.
   */
  personFilter: PersonSelection;
  /** how far the trip goes, for the food's miles a day (shared/tripLength) */
  lengthM: number;
}>();

// the classification breakdown chips — which show (and when a lone "Base" is
// noise) is a judgment about the data, shared with the social-card image via
// totalsChips so the two renderings can't drift
const chips = computed(() => totalsChips(props.totals));
// The row's order — Base · Consumable · Carried | Worn | Calories · Per day — is the
// sum it draws: what's in the pack, what in it gets eaten, what the pack weighs; then
// what's on your body; then food. The big total above is Carried + Worn. It used to be
// the partition in one run with Carried after a rule, which read as the sum of all
// three, Worn included, and didn't add up (Ryan, 2026-09-05). totalsChips keeps the
// partition order for the exports and the OG card, which print no Carried.
const packChips = computed(() => chips.value.filter((c) => c.label !== "Worn"));
const wornChip = computed(() => chips.value.find((c) => c.label === "Worn"));

// "Carried" — base + consumable, the weight actually on your back. The three chips
// above partition the total, so this is the one figure here that's a ROLL-UP of two of
// them rather than a slice, and it's the number you check against what a pack carries
// comfortably. A breakdown that shows only the slices and the skin-out total leaves
// you to add two of them in your head.
//
// carriedIsDistinct (shared/weights.ts) decides whether it's worth showing — the same
// call the Markdown export makes, so the two can't drift.
const showCarried = computed(() => carriedIsDistinct(props.totals));

// nothing to say beside the total: an all-base list (totalsChips drops a lone Base)
const bare = computed(() => !chips.value.length && !props.totals.hasKcal);

const kcalDisplay = computed(() => formatKcal(props.totals.kcalTotal));

// Calories PER DAY — the figure that answers "is there enough food in here", which
// the raw total can't: 9,000 kcal is a feast for a weekend and starvation for a week.
// Null (and silent) unless the list carries both calories and a date range; see
// shared/foodPlan.ts for why the arithmetic stops here rather than modelling burn.
const plan = computed(() => {
  const eaters = foodHeadcount(props.list.people, props.personFilter);
  return eaters == null ? null : foodPlan(props.totals, { ...props.list, lengthM: props.lengthM }, eaters);
});
const planTip = computed(() => {
  const p = plan.value;
  if (!p) return "";
  const across = `${kcalDisplay.value} kcal across ${counted(p.days, "day")}`;
  // A group's figure is an average: say so, and say it's one person's, so the band
  // after it reads as one person's too.
  const span =
    p.people > 1
      ? `${across}, shared evenly by the ${p.people} people on this list: ${formatKcal(p.kcalPerDay)} kcal a person a day.`
      : `${across}.`;
  // Named as a rule of thumb, and phrased as a range rather than a target — the band
  // is a sanity check on the arithmetic, not a recommendation for a body.
  //
  // Deliberately no colour on the chip for a "light" reading. The band is a rule of
  // thumb, not a verdict on a body — a flat five-mile day on 1,800 kcal is somebody
  // having a nice time, and painting that red would be the app inventing a certainty
  // it doesn't have. The number beside the range is the whole signal.
  const band =
    p.reading === "typical"
      ? `That’s inside the ${formatKcal(KCAL_PER_DAY_LIGHT)}–${formatKcal(KCAL_PER_DAY_GENEROUS)} kcal a day people commonly plan for walking with a pack.`
      : `People commonly plan ${formatKcal(KCAL_PER_DAY_LIGHT)}–${formatKcal(KCAL_PER_DAY_GENEROUS)} kcal a day for walking with a pack.`;
  return p.perDayDistance ? `${span} ${p.perDayDistance} a day. ${band}` : `${span} ${band}`;
});
</script>

<template>
  <div class="totals">
    <!-- always rendered: the bar holds a blank rail at zero so it never reflows in.
         the chips stay per-category — they pop in as each class first gains weight. -->
    <div class="totals__breakdown">
      <div class="totals__figures" :class="{ 'is-bare': bare }">
      <div class="totals__chips figures">
        <!-- only the categories actually present show — no "Consumable 0 g" noise -->
          <FigureChip
            v-for="c in packChips"
            :key="c.label"
            :label="c.label"
            :value="formatWeight(c.mg, list.displayUnit, { withUnit: false })"
            :unit="list.displayUnit"
          />
          <!-- the derived roll-up; the tooltip carries the definition so the label doesn't
             have to spell out the arithmetic -->
          <!-- opens DOWNWARD: the chips sit directly under the display-size total, and a
             top-anchored popup lands on top of the one number the page exists to show.
             Below it, it only crosses the category sparkline. Still flips back up near
             the viewport floor. -->
        <Tooltip
          v-if="showCarried"
          preferred-placement="bottom"
          text="Base + consumable: everything in the pack, nothing worn on your body."
        >
          <FigureChip label="Carried" :value="formatWeight(totals.carriedMg, list.displayUnit, { withUnit: false })" :unit="list.displayUnit" />
        </Tooltip>
        <!-- Worn closes the weights, apart from the run before it: the one weight that
             isn't in the pack, so it can't read as a slice of Carried. -->
        <FigureChip
          v-if="wornChip"
          class="chip--apart"
          :label="wornChip.label"
          :value="formatWeight(wornChip.mg, list.displayUnit, { withUnit: false })"
          :unit="list.displayUnit"
        />
        <!-- calories sit APART from the chips on their left: those three partition the
             weight, and this is a different quantity entirely — dropping it into the
             same row would read as a fourth slice of the total. Only appears once
             something carries a value (hasKcal), so the overwhelming majority of
             lists, which will never use it, never see it. -->
        <!-- Calories and Per day wrap as ONE. A "Per day" alone at the head of a line is a
             rate cut off from the figure it's a rate of (Ryan, 2026-09-05); as a pair
             they either fit the line or leave it together. -->
          <span v-if="totals.hasKcal || plan" class="totals__food">
            <Tooltip v-if="totals.hasKcal" preferred-placement="bottom" text="Calories in everything marked Consumable.">
              <FigureChip label="Calories" :value="kcalDisplay" unit="kcal" />
            </Tooltip>
            <!-- Per day: the same calories divided by the trip's own dates. It sits with
               the calorie chip rather than behind its own rule — it IS that figure, at
               the scale that makes it mean something. Needs both halves (kcal and a date
               range), so it stays absent on the lists that have only one. -->
          <Tooltip v-if="plan" preferred-placement="bottom" :text="planTip">
            <FigureChip label="Per day" :value="formatKcal(plan.kcalPerDay)" :unit="plan.people > 1 ? 'kcal a person' : 'kcal'" />
          </Tooltip>
          </span>
        <!-- the editor's count of what's packed, which stands where the food did in Packing
             (atoms/modeswitch.scss) -->
        <slot />
      </div>
      </div>
      <CategoryBar :list="list" />
    </div>
  </div>
</template>

<style scoped lang="scss">
.totals {
  /* nothing on TOP: the big number sits directly above this, drawn by the page (the editor
     and the share view alike), and the page's own gap is the whole distance between them. The extra 8px here made "base" and "worn"
     sit further from the figure than the elevation chart does in planning mode — the same
     number, two spacings. */
  /* with the column's own gap under it, a folder's distance above the first folder */
  padding-block: 0 var(--space-5);
}
.totals__breakdown {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
/* one cell, whose line folds where a list has no figures but the count (is-bare) */
.totals__figures {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}
/* THE GROUPS are told apart by room alone: what's in the pack and its sum, what's on your
   body, what you eat. Twice the gap inside a group stands between two. The room is a margin
   on the chip BEFORE, so a line that wraps there starts flush. */
.totals__chips > *:has(+ .chip--apart),
.totals__chips > *:has(+ .totals__food),
.totals__chips > *:has(+ .packbar) {
  @media not all and (max-width: $bp-stack) {
    margin-inline-end: var(--space-5);
  }
}
.totals__food {
  display: flex;
  gap: inherit;
  flex: none;
}
/* on a phone the figures are a table (.figures, atoms/chip.scss), and these two its last line */
@media (max-width: $bp-stack) {
  .totals__food {
    display: contents;
  }
}
</style>
