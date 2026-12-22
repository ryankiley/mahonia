<script setup lang="ts">
import type { LatLon } from "~~/shared/routeCodec";
import type { DisplayDistanceUnit } from "~~/shared/trailDistance";
import { IconPencil2 } from "~/icons/central";

// A HIKE'S LINK WITH NO ROUTE: a button that opens the ways to one (RouteLinkTip), and what's
// said about the file it takes. Each hike's own file, so the state is held here, and it stays
// mounted once the route is in, for the notices. A trip's first such hike has the card out
// already, until it's closed; it floats, so the rows never move for it (Ryan, 2026-12-22).
const props = defineProps<{
  /** there's no route yet */
  offer: boolean;
  /** the card is out without being asked for */
  tip?: boolean;
  /** the day's number, for the button's spoken name */
  day: number;
  unit: DisplayDistanceUnit;
  into: (line: LatLon[]) => Promise<void>;
}>();
const emit = defineEmits<{ draw: []; dismiss: [] }>();
const state = useRouteFile();
const asked = ref(false);
const up = computed(() => state.busy || (props.offer && (asked.value || !!props.tip)));

function close() {
  asked.value = false;
  if (props.tip) emit("dismiss");
}
function draw() {
  close();
  emit("draw");
}
// a press elsewhere puts away a card that was asked for. One that came out by itself waits for
// its own close: it can be below the fold, and a press up the page would end it unseen
const root = useTemplateRef<HTMLElement>("root");
onClickOutside(root, () => void (asked.value = false));
</script>

<template>
  <div v-if="offer || state.busy || state.said" ref="root" class="routestart" @keydown.esc="close">
    <button
      v-if="offer"
      type="button"
      class="routestart__btn foreground-quiet"
      :aria-expanded="up"
      :aria-label="`Add a route to the hike on day ${day}`"
      @click="up ? close() : (asked = true)"
    >
      <SiteName :icon="IconPencil2" name="Add a route" />
    </button>
    <RouteLinkTip v-if="up" class="routestart__tip" :state="state" :into="into" @draw="draw" @close="close" />
    <RouteFileField v-if="state.said" class="routestart__said" :state="state" notices :has-route="false" :unit="unit" />
  </div>
</template>

<style scoped>
/* no box of its own: the button is one of the hike's line of figures (TrailPlanPanel
   .plan__hikeline), what's said about a file takes a line under them, and the card hangs from
   the link's line, clear of it by its point's height, the point under the link's mark */
.routestart {
  display: contents;
}
.routestart__btn {
  display: inline-flex;
  min-width: 0;
}
.routestart__tip {
  --pointer-at: calc(var(--pointer-inset) + var(--space-1));
  position: absolute;
  top: calc(1lh + var(--pointer-rise) + var(--space-1));
  inset-inline-start: 0;
  z-index: var(--z-menu);
}
.routestart__said {
  order: 1;
  flex-basis: 100%;
}
@media print {
  .routestart__btn {
    display: none;
  }
}
</style>
