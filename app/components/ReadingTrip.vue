<script setup lang="ts">
import type { PersonSelection } from "~~/shared/people";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import type { DayHikes } from "~/composables/useTripBurn";
import { shownDayCount } from "~~/shared/tripDay";

// Your own list's trip, to read: the share page's, over the live list. Loaded when Trip is
// first opened, like the planning panel it stands in for until Edit is pressed.
const props = defineProps<{ snapshot: ListSnapshot; onScreen: boolean; person: PersonSelection }>();
defineEmits<{ edit: [] }>();
const planned = computed(
  () => !!props.snapshot.trailProfile || !!props.snapshot.routeGeometry || shownDayCount(props.snapshot, props.snapshot.days?.length ?? 0) > 0,
);

/** What the share page leaves out: the picked person's pack, and the burn, which is yours. */
function own({ days, dayHikes }: { days: ComputedRef<TripDay[]>; dayHikes: () => DayHikes }) {
  const model = useTripLoadModel({ snapshot: toRef(props, "snapshot"), selection: toRef(props, "person"), days });
  return { load: model.load, ...useTripBurn({ ...model, dayHikes }) };
}
</script>

<template>
  <div class="readingtrip">
    <ReadonlyTrip v-if="planned" :list="snapshot" :all-items="snapshot.items" :on-screen="onScreen" :own="own">
      <template #people><slot name="people" /></template>
    </ReadonlyTrip>
    <ReadingEmpty v-else action="Plan a trip" @act="$emit('edit')">No trip planned yet.</ReadingEmpty>
  </div>
</template>

<style scoped>
/* notes break where their fields do, as in the gear (atoms/item.scss) */
.readingtrip {
  text-wrap: stable;
}
</style>
