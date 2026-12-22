<script setup lang="ts">
import { formatHours } from "~~/shared/dayTimes";
import { heightStepFor, heightUnitFor, heightValue, resolveDistanceUnit } from "~~/shared/trailDistance";
import type { WalkerLoad } from "~~/shared/tripLoad";
import { descentIsDistinct } from "~~/shared/tripPlan";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { formatKcal, formatWeight } from "~~/shared/weights";

// THE TRIP'S FIGURES, the row under the headline on the editor's Trip tab and the share page's:
// one row, so neither says less of a trip than the other by accident. Only the figures nothing
// else on the page states: the date range names the days, and every row has its distance.
//
// The BURN is the owner's own, worked out from their body weight, so the share page gives none
// and the row leaves it out (bodyWeightPrivacy).
const props = defineProps<{
  list: Pick<ListSnapshot, "trailAscentM" | "trailDescentM" | "trailDistanceUnit" | "displayUnit">;
  /** the days the trip shows: one past its dates stays stored and isn't counted (shownDayCount) */
  days: readonly (TripDay | null)[];
  /** what one walker carries, on a group list the average (shared/tripLoad) */
  load: WalkerLoad;
  /** the days' walking and its breaks, together */
  hours: number;
  /** what the trip burns, kcal, rounded: the editor's alone */
  burnKcal?: number;
  /** whether the page has the names to pick one person's pack by */
  pickable?: boolean;
}>();
const distanceUnit = computed(() => resolveDistanceUnit(props.list.trailDistanceUnit));
const heightUnit = computed(() => heightUnitFor(distanceUnit.value));
const height = (m: number) => heightValue(m, distanceUnit.value);
/** The days' typed climbs together, on a list with no route. Beside a route's own climb it was
 *  only the climbs somebody typed, neither the route's figure nor the plan's. */
const typedClimbM = computed(() => props.days.reduce((sum, day) => sum + (day?.ascentM ?? 0), 0));
/** On a group list's Everyone view the pack is the average and the food a share of it, so each
 *  says it's one person's; a picked person's figures are their own, and plain. */
const perPerson = (unit: string) => (props.load.people > 1 ? `${unit} a person` : unit);
const carriedTip = computed(() => {
  const { people, carriedMg } = props.load;
  if (people < 2) return "";
  const all = `${formatWeight(carriedMg * people, props.list.displayUnit)} across the ${people} people on this list, shared evenly.`;
  return props.pickable ? `${all} Pick a name to plan with one person’s pack.` : all;
});
</script>

<template>
  <div class="tripfigs">
    <!-- the whole route's climb, usually more than the days' typed ones come to -->
    <FigureChip v-if="list.trailAscentM" label="Route climb" :value="height(list.trailAscentM)" :unit="heightUnit" />
    <!-- only when it's a DIFFERENT fact: on a loop it equals the climb by definition -->
    <FigureChip v-if="descentIsDistinct(list.trailAscentM, list.trailDescentM)" label="Route descent" :value="height(list.trailDescentM ?? 0)" :unit="heightUnit" />
    <FigureChip v-if="typedClimbM > 0 && !list.trailAscentM" label="Total climb" :value="heightValue(typedClimbM, distanceUnit, heightStepFor(distanceUnit))" :unit="heightUnit" />
    <Tooltip v-if="load.carriedMg > 0" :text="carriedTip" :disabled="!carriedTip" preferred-placement="bottom">
      <FigureChip label="Carried" :value="formatWeight(load.carriedMg, list.displayUnit, { withUnit: false })" :unit="perPerson(list.displayUnit)" />
    </Tooltip>
    <template v-if="hours > 0">
      <!-- WALKING TIME, not "time", which on a four-day hike reads as four days: the walk and its
           breaks, no camp and no waiting out weather. A range, so it isn't "estimated" as well -->
      <FigureChip label="Walking time" :value="formatHours(hours)" />
      <FigureChip v-if="burnKcal != null" label="Estimated burn" :value="formatKcal(burnKcal)" :unit="perPerson('kcal')" />
      <!-- the food, beside what it's eaten against: as logged, and never coloured -->
      <FigureChip v-if="load.kcal != null" label="Food packed" :value="formatKcal(load.kcal)" :unit="perPerson('kcal')" />
    </template>
  </div>
</template>

<style scoped lang="scss">
.tripfigs {
  display: flex;
  flex-wrap: wrap;
  /* per axis, as the Gear view's row of figures has it (TotalsBar): across a line the
     chips stand --space-5 apart, down the page two lines of one little table stand
     closer, or the wrapped line drifts off as a block of its own */
  gap: var(--space-3) var(--space-5);
}
/* on a phone, two columns, the two a day's figures stand in below: wrapped, each line broke
   where its own chips ended, and two lines of a table had no edge in common */
@media (max-width: $bp-stack) {
  .tripfigs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: var(--space-3);
  }
}
/* Every figure in one tone, its unit too: "Estimated" says which is worked out. Proportional
   digits, as nothing here lines up in a column. :deep, as the spans are FigureChip's. */
.tripfigs :deep(:is(.t-num, .t-muted)) {
  color: var(--foreground-tertiary);
  font-variant-numeric: normal;
}
</style>
