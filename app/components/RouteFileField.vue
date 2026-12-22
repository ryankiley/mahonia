<script setup lang="ts">
import type { RouteFileState } from "~/composables/useRouteFile";
import { counted } from "~~/shared/tidyText";
import { distanceAsTyped, type DisplayDistanceUnit } from "~~/shared/trailDistance";

// CHOOSING A MAP FILE, and what is said about it after (useRouteFile holds its state): in the
// header's trail panel, and on the Trip tab of a trip of several trails.
const props = defineProps<{
  state: RouteFileState;
  /** a file would take the place of a route already here */
  hasRoute: boolean;
  /** only what's said about a file: the way in is elsewhere (RouteLinkTip) */
  notices?: boolean;
  unit: DisplayDistanceUnit;
}>();
// a figure in the notice, as the distance field writes it
const asTyped = (m: number) => distanceAsTyped(m, props.unit);
</script>

<template>
  <div class="routefile">
    <p v-if="!notices" class="routefile__row">
      <label class="routefile__btn">
        <input type="file" :accept="ROUTE_FILE_ACCEPT" @change="state.choose" />
        {{ state.busy ? (state.snapping ? "Snapping to trails…" : "Reading…") : hasRoute ? "Replace map file" : "Import map file" }}
      </label>
      <span class="routefile__why">
        <HelpTip
          text="GPX, KML, KMZ, TCX, FIT, GeoJSON, or GeoRSS. Gives the route’s distance and climb. The file stays in your browser."
          label="Which map files can be read"
          placement="bottom"
          size="sm"
        />
      </span>
    </p>
    <p v-if="state.error" class="routefile__note" role="alert">{{ state.error }}</p>
    <!-- An OFFER, not an import. The route is already in by the time this appears —
         this is only the pins the file also carried, as many as the list still has room
         for, and they wait because a file can hold thousands and undoing them would be
         one tap each. Phrased with the count so the answer is informed: "add 11" is a
         different question from "add 98" — and 98 is what a yes will do, not a guess. -->
    <p v-if="state.pending" class="routefile__note">
      This route can add {{ counted(state.pending.pins.length, "waypoint") }}.
      <button type="button" class="routefile__yes" @click="state.confirmPins">Add them</button>
      <button type="button" class="routefile__no foreground-quiet" @click="state.pending = null">No thanks</button>
    </p>
    <!-- A NOTICE, with the way back in it. The file's distance is already the
         list's; this says it took the place of one that was typed, and holds
         that figure for as long as the line is here. The same quiet sentence and
         text buttons as the offer, which it can stand beside. -->
    <!-- What became of the file's line. Snapped, with the file's own line one tap away for
         as long as the route is the snapped one; or kept as the file drew it, and why. -->
    <p v-if="state.snapped?.kind === 'snapped'" class="routefile__note">
      Moved onto the map’s trails.
      <button type="button" class="routefile__yes" @click="state.keepFileLine">Use the file’s line</button>
      <button type="button" class="routefile__no foreground-quiet" @click="state.snapped = null">OK</button>
    </p>
    <p v-else-if="state.snapped" class="routefile__note">
      {{
        state.snapped.kind === "unreached"
          ? "Couldn’t reach the map’s trails, so the file’s line is kept."
          : state.snapped.kind === "long"
            ? "Too long to match to the map’s trails, so the file’s line is kept."
            : "Few of the map’s trails along this route, so the file’s line is kept."
      }}
      <button type="button" class="routefile__no foreground-quiet" @click="state.snapped = null">OK</button>
    </p>
    <p v-if="state.replaced" class="routefile__note">
      Distance changed from {{ asTyped(state.replaced.wasM) }} to the file’s {{ asTyped(state.replaced.nowM) }}.
      <button type="button" class="routefile__yes" @click="state.keepTyped">Keep {{ asTyped(state.replaced.wasM) }}</button>
      <button type="button" class="routefile__no foreground-quiet" @click="state.replaced = null">OK</button>
    </p>
  </div>
</template>

<style scoped>
.routefile {
  color: var(--foreground-tertiary);
}
.routefile__row {
  display: flex;
  align-items: center;
  margin: 0;
}
.routefile__note {
  margin: 0;
  color: var(--foreground-secondary);
}
/* over the (?)'s press area, which reaches past the gap between them */
.routefile__btn {
  position: relative;
  z-index: 1;
  color: var(--foreground-secondary);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* the input is the label's, so the whole phrase is the target and no bare file chrome
   lands in a panel built out of the app's own fields */
.routefile__btn input {
  display: none;
}
/* the (?) that replaced a line of caveats (HelpTip) */
.routefile__why {
  display: inline-flex;
  margin-left: var(--space-1);
}
/* The answers to an offer or a notice. Text buttons rather than real ones: this sits inside
   a sentence in a quiet place, and a pair of chrome buttons here would outweigh the
   "Import map file" that caused it. */
.routefile__yes,
.routefile__no {
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* the yes stands at primary foreground, so it has nowhere to lift to; the no rests a step
   back and lifts to meet it: .foreground-quiet (atoms/controls.scss), in the markup */
.routefile__yes {
  margin-left: var(--space-1);
  color: var(--foreground-primary);
}
.routefile__no {
  margin-left: var(--space-2);
}
</style>
