<script setup lang="ts">
import { formatHours } from "~~/shared/dayTimes";
import { heightStepFor, heightUnitFor, heightValue, resolveDistanceUnit } from "~~/shared/trailDistance";
import type { WalkerLoad } from "~~/shared/tripLoad";
import { descentIsDistinct } from "~~/shared/tripPlan";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { formatKcal } from "~~/shared/weights";

// THE TRIP'S FIGURES, the row under the headline on the editor's Trip tab and the share page's:
// one row, so neither says less of a trip than the other by accident. Only the figures nothing
// else on the page states: the date range names the days, every row has its distance, and what
// the pack weighs is the Gear tab's.
//
// The BURN is the owner's own, worked out from their body weight, so the share page gives none
// and the row leaves it out (bodyWeightPrivacy).
const props = defineProps<{
  list: Pick<ListSnapshot, "trailAscentM" | "trailDescentM" | "trailDistanceUnit">;
  /** the days the trip shows: one past its dates stays stored and isn't counted (shownDayCount) */
  days: readonly (TripDay | null)[];
  /** what one walker carries, on a group list the average (shared/tripLoad) */
  load: WalkerLoad;
  /** the days' walking and its breaks, together */
  hours: number;
  /** what the trip burns, kcal, rounded: the editor's alone */
  burnKcal?: number;
}>();
const distanceUnit = computed(() => resolveDistanceUnit(props.list.trailDistanceUnit));
const heightUnit = computed(() => heightUnitFor(distanceUnit.value));
const height = (m: number) => heightValue(m, distanceUnit.value);
/** The days' typed climbs together, on a list with no route. Beside a route's own climb it was
 *  only the climbs somebody typed, neither the route's figure nor the plan's. */
const typedClimbM = computed(() => props.days.reduce((sum, day) => sum + (day?.ascentM ?? 0), 0));
/** On a group list's Everyone view the food is a share, so it says it's one person's; a picked
 *  person's figures are their own, and plain. */
const perPerson = (unit: string) => (props.load.people > 1 ? `${unit} a person` : unit);
</script>

<template>
  <div class="tripfigs figures">
    <!-- the whole route's climb, usually more than the days' typed ones come to -->
    <FigureChip v-if="list.trailAscentM" label="Climb" :value="height(list.trailAscentM)" :unit="heightUnit" />
    <!-- only when it's a DIFFERENT fact: on a loop it equals the climb by definition -->
    <FigureChip v-if="descentIsDistinct(list.trailAscentM, list.trailDescentM)" label="Descent" :value="height(list.trailDescentM ?? 0)" :unit="heightUnit" />
    <FigureChip
      v-if="typedClimbM > 0 && !list.trailAscentM"
      label="Climb"
      :value="heightValue(typedClimbM, distanceUnit, heightStepFor(distanceUnit))"
      :unit="heightUnit"
    />
    <template v-if="hours > 0">
      <!-- WALKING TIME, not "time", which on a four-day hike reads as four days: the walk and its
           breaks, no camp and no waiting out weather. A range, so it isn't "estimated" as well -->
      <FigureChip label="Walking time" :value="formatHours(hours)" />
      <FigureChip v-if="burnKcal != null" label="Est. burn" :value="formatKcal(burnKcal)" :unit="perPerson('kcal')" />
      <!-- the food, beside what it's eaten against: as logged, and never coloured -->
      <FigureChip v-if="load.kcal != null" label="Food packed" :value="formatKcal(load.kcal)" :unit="perPerson('kcal')" />
    </template>
  </div>
</template>
