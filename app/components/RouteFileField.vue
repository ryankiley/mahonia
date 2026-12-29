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
  /** only what's said about a file: the way in is elsewhere (RouteLinkTip, the trip's map) */
  notices?: boolean;
  /** said in a card of its own over the trip's map, its answers buttons */
  card?: boolean;
  unit: DisplayDistanceUnit;
}>();
const emit = defineEmits<{ file: [File] }>();
/** handed up, as the trip's map hands one: whether it may take a route's place is asked there */
function choose(e: Event) {
  const file = pickedFile(e);
  if (file) emit("file", file);
}
// a figure in the notice, as the distance field writes it
const asTyped = (m: number) => distanceAsTyped(m, props.unit);

interface Note {
  text: string;
  alert?: boolean;
  no?: [label: string, press: () => void];
  yes?: [label: string, press: () => void];
}
/**
 * What there is to say, ONE THING AT A TIME, the next once this is answered: a file could leave
 * three sentences with an answer or two each in one small box (Ryan, 2026-12-22: "this looks
 * bad"). First what became of the route, which is already in, then the pins it could add.
 */
const note = computed<Note | null>(() => {
  const s = props.state;
  if (s.error) return { text: s.error, alert: true, no: props.card ? ["OK", () => (s.error = "")] : undefined };
  if (s.snapped) {
    const no: Note["no"] = ["OK", () => (s.snapped = null)];
    // the file's own line is one press away for as long as the route is the snapped one
    if (s.snapped.kind === "snapped") return { text: "Moved onto the map’s trails.", no, yes: ["Use the file’s line", s.keepFileLine] };
    const why = {
      unreached: "The map’s trails couldn’t be reached.",
      long: "It’s too long to match to the map’s trails.",
      sparse: "The map has few trails here.",
    }[s.snapped.kind];
    return { text: `Kept your file’s line. ${why}`, no };
  }
  // the file's distance is already the list's; this holds the typed one it took the place of
  if (s.replaced)
    return {
      text: `Distance changed from ${asTyped(s.replaced.wasM)} to the file’s ${asTyped(s.replaced.nowM)}.`,
      no: ["OK", () => (s.replaced = null)],
      yes: [`Keep ${asTyped(s.replaced.wasM)}`, s.keepTyped],
    };
  // an offer: a file can hold thousands, and undoing them would be one tap each. The count is
  // what a yes will add, as many as the list still has room for.
  if (s.pending)
    return {
      text: `Your file has ${counted(s.pending.pins.length, "waypoint")} to add.`,
      no: ["No thanks", () => (s.pending = null)],
      yes: ["Add", s.confirmPins],
    };
  return null;
});
</script>

<template>
  <div class="routefile">
    <p v-if="!notices" class="routefile__row">
      <label class="routefile__btn">
        <input type="file" :accept="ROUTE_FILE_ACCEPT" @change="choose" />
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
    <div v-if="note" :key="note.text" class="routefile__note" :class="{ 'is-card': card }">
      <p class="routefile__text" :role="note.alert ? 'alert' : undefined">{{ note.text }}</p>
      <p v-if="note.yes || note.no" class="routefile__answers">
        <button v-if="note.no" type="button" :class="card ? 'btn btn--ghost' : 'routefile__no foreground-quiet'" @click="note.no[1]">{{ note.no[0] }}</button>
        <button v-if="note.yes" type="button" :class="card ? 'btn btn--soft' : 'routefile__yes'" @click="note.yes[1]">{{ note.yes[0] }}</button>
      </p>
    </div>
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
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-2);
  color: var(--foreground-secondary);
}
.routefile__text,
.routefile__answers {
  margin: 0;
}
.routefile__answers {
  display: flex;
  gap: var(--space-2);
}
/* In the card the words are on the left and the answers at its right edge. On a phone the words
   wrap beside an "OK", and two answers drop under them. */
.routefile__note.is-card {
  align-items: center;
  gap: var(--space-2) var(--space-3);
}
.is-card > .routefile__text {
  flex: 1 1 auto;
  max-width: 100%;
  padding-block: var(--space-1);
  text-wrap: pretty;
}
/* over their answers, as much room above the words as beside them (Ryan, 2026-12-22: "top doesn't
   look right") */
@media (max-width: 480px) {
  .is-card > .routefile__text {
    flex-basis: calc(200 * var(--px));
  }
  .is-card > .routefile__text:has(+ .routefile__answers > button + button) {
    flex-basis: 100%;
    padding-block: var(--space-2) 0;
  }
}
.is-card > .routefile__answers {
  margin-left: auto;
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
/* The answers in the header's panel and under a hike. Text buttons rather than real ones: this sits inside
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
  color: var(--foreground-primary);
}
</style>
