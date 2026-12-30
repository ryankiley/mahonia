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
// THE PARTS, then what they add up to. On a phone the parts (Base · Consumable · Worn)
// are a row and the sums (Carried, calories) one quiet line under it. On a wide page it is
// all one row, and there Carried goes before Worn: after the three it read as the sum of all
// of them, Worn included, and didn't add up (Ryan, 2026-09-05).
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
      <div v-if="!bare" class="totals__chips figures">
        <!-- only the categories actually present show — no "Consumable 0 g" noise -->
        <div v-if="chips.length" class="totals__parts">
          <FigureChip
            v-for="c in packChips"
            :key="c.label"
            :label="c.label"
            :value="formatWeight(c.mg, list.displayUnit, { withUnit: false })"
            :unit="list.displayUnit"
          />
          <FigureChip
            v-if="wornChip"
            class="totals__worn"
            :label="wornChip.label"
            :value="formatWeight(wornChip.mg, list.displayUnit, { withUnit: false })"
            :unit="list.displayUnit"
          />
        </div>
        <div v-if="showCarried || totals.hasKcal" class="totals__sums">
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
          <!-- ONE calorie figure. With the trip's dates it is the day's, the scale that makes
             it mean something, and its tooltip has the total it came from; without them the
             total is all there is. Only once something carries a value (hasKcal), so the
             lists that never use it never see it. -->
          <Tooltip v-if="plan" class="totals__food" preferred-placement="bottom" :text="planTip">
            <FigureChip label="Per day" :value="formatKcal(plan.kcalPerDay)" :unit="plan.people > 1 ? 'kcal a person' : 'kcal'" />
          </Tooltip>
          <Tooltip v-else-if="totals.hasKcal" class="totals__food" preferred-placement="bottom" text="Calories in everything marked Consumable.">
            <FigureChip class="totals__kcal" label="Calories" :value="kcalDisplay" unit="kcal" />
          </Tooltip>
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
/* One row on a wide page, the same gap between every two (.figures, atoms/chip.scss). */
.totals__parts,
.totals__sums {
  display: contents;
}
.totals__worn {
  order: 1;
}
.totals__food {
  order: 2;
}
/* On a phone, two lines: the parts, the same gap between every two whatever their width,
   and the sums as words, "26.38 lb carried · 2,800 kcal per day". */
@media (max-width: $bp-stack) {
  .totals__chips {
    display: flex;
    flex-direction: column;
  }
  .totals__parts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4) var(--space-5);
  }
  .totals__sums {
    display: flex;
    flex-wrap: wrap;
    color: var(--foreground-secondary);
  }
  .totals__sums :deep(.chip) {
    flex-direction: row-reverse;
    gap: 0.25em;
  }
  .totals__sums :deep(.t-label) {
    text-transform: lowercase;
  }
  .totals__sums :deep(:is(.t-num, .t-faint)) {
    color: inherit;
  }
  /* the unit already says it */
  .totals__sums :deep(.totals__kcal .t-label) {
    display: none;
  }
  .totals__sums > :not(:last-child)::after {
    content: "·";
    margin-inline: 0.25em;
    color: var(--foreground-quaternary);
  }
}
</style>
