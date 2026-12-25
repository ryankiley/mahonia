<script setup lang="ts">
import { namesNoPlace, PLACE_QUERY_MIN, type PickedPlace, type PlaceHit } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";
import { MAX_LABEL_LEN } from "~~/shared/ops";
import { IconMagnifyingGlass } from "~/icons/central";
import { typeOneLine, vFit } from "~/composables/dom";
import { findPlaces } from "~/utils/findPlaces";
import { SvgIcon } from "~/utils/icon";

// A place on a trip day, by name: typed into, it suggests places as the gear
// list's add row suggests gear (Ryan, 2026-12-06: "similar to how typing into a gear list
// tries to figure out your gear item with each character"). The places come from our
// /api/places, which asks OpenStreetMap's Photon (shared/places.ts says why not Google).
//
// The gear row's rules, so the two fields behave alike. Nothing is lit until an arrow or
// the pointer lights it: Enter takes the lit place, with where it is, and otherwise what
// was typed, as typed, because "Bus to Chamonix" is a place on a day and not a typo for
// the town. Not even a suggestion whose whole name was typed, as the gear row lights a
// product typed in full: a product's name is nearly its own, and a place's isn't
// ("Bouton" near Courmayeur was a village in Iowa). Leaving the field keeps what was typed,
// by name; Escape drops it.
//
// The field HOLDS one place: a new row's name, where a row is, one end of the day's hike.
// It shows that place's name, a pick replaces it and stays in the field, the name left as it
// was is no change, and a field emptied clears it.
const props = defineProps<{
  /** the day's number, for the field's spoken name; none where it's no day's (`seek`) */
  day?: number;
  /** where the search leans: the day's end, or the nearest day's that has one */
  near: LatLon | null;
  /** what the empty field says, and its spoken name */
  placeholder: string;
  label: string;
  /** the place the field holds, by name ("" for none) */
  value: string;
  /** takes the focus as it opens: a new row's name */
  autofocus?: boolean;
  /** words and nothing to find: a ride's name, "Bus to Chamonix", which no place is */
  wordsOnly?: boolean;
  /** a search, and nothing kept: the map's "Search map". Enter takes the first
   *  answer where none is lit, and leaving the field takes nothing */
  seek?: boolean;
  /** the way out to Google Maps, for a place that's somewhere on it */
  out?: string;
}>();
const emit = defineEmits<{
  add: [place: PickedPlace];
  /** Enter, once what was typed or lit is taken; nothing typed counts too */
  enter: [];
  /** Escape, what was typed dropped */
  escape: [];
  /** the place a `seek` found */
  found: [hit: PlaceHit];
}>();

const text = ref(props.value);
/** the name the field holds as it stands: typing it again asks nothing, adds nothing */
const settled = ref(props.value);
const { results, search, clear } = useDebouncedSearch<PlaceHit>((q, signal) => findPlaces(q, { near: props.near, wide: props.seek, signal }));
/** whether what's typed is worth asking for: not "Lunch", which is what the row is called and no
 *  place's name (Ryan, 2026-12-21). The map's search asks for whatever it's given. */
const asksFor = (t: string) => !props.wordsOnly && t.trim().length >= PLACE_QUERY_MIN && t !== settled.value && (props.seek || !namesNoPlace(t, !!props.near));
watch(text, (t) => (asksFor(t) ? search(t) : clear()));

const id = useId();
const focused = ref(false);
// the place it holds renamed or moved elsewhere (another tab, an undo, a new row named
// "Hotel" by the hotel picked for it) while it isn't being typed into: it shows the new name
watch(
  () => props.value,
  (v) => {
    if (focused.value && text.value !== settled.value) return;
    settled.value = v;
    text.value = v;
  },
);
const active = ref(-1);
watch(results, () => (active.value = -1));
const open = computed(() => focused.value && results.value.length > 0 && text.value.trim().length >= PLACE_QUERY_MIN);
const field = useTemplateRef<HTMLElement>("field");
const input = useTemplateRef<HTMLInputElement | HTMLTextAreaElement>("input");
const { above, room } = useSuggestPlacement(() => field.value, () => open.value);

function take(hit?: PlaceHit) {
  const label = hit?.name ?? text.value.trim();
  // its own name again is no change, and an emptied field clears it
  if (!hit && label === settled.value.trim()) return;
  settled.value = text.value = label;
  clear();
  if (!label) return emit("add", { label: "" });
  // a pick keeps what its map tags say it is (a hotel, a bus stop), in a word, and which of
  // the places to sleep it is where it's one
  emit(
    "add",
    hit
      ? { label, lat: hit.lat, lon: hit.lon, ...(hit.kind ? { kind: hit.kind } : {}), ...(hit.category ? { category: hit.category } : {}) }
      : { label },
  );
  // a stop picked for "Bus" goes under it, and the field still says Bus
  void nextTick(() => {
    if (text.value === label) settled.value = text.value = props.value;
  });
}
async function seekTo(hit?: PlaceHit) {
  const q = text.value.trim();
  if (!q) return;
  // Enter pressed before the menu came: asked for now
  const to = hit ?? results.value[0] ?? (await findPlaces(q, { wide: true }).catch(() => []))[0];
  if (!to) return;
  settled.value = text.value = to.name;
  clear();
  emit("found", to);
}
const pick = (hit?: PlaceHit) => (props.seek ? void seekTo(hit) : take(hit));
function onKey(e: KeyboardEvent) {
  if (e.key === "Enter") {
    // an input method confirming a composition, not a pick
    if (e.isComposing) return;
    e.preventDefault();
    const lit = open.value ? results.value[active.value] : undefined;
    pick(lit);
    emit("enter");
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const n = results.value.length;
    if (!open.value || !n) return;
    e.preventDefault();
    active.value = stepOption(active.value, n, e.key === "ArrowDown");
    nextTick(() => document.getElementById(`${id}-${active.value}`)?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Escape") {
    // the field's own Escape, and not the open map's under it
    if (props.seek && text.value) e.stopPropagation();
    // emptied first (or put back to the place it holds), so the blur on the way out adds
    // nothing
    text.value = settled.value;
    clear();
    emit("escape");
  }
}
function onBlur() {
  focused.value = false;
  if (!props.seek) take();
}
onMounted(() => props.autofocus && input.value?.focus());
</script>

<template>
  <div ref="field" class="placein">
    <!-- a row's place is a textarea, as a folder's name is (FolderNameField): an input cut a long
         hotel's name off beside its bin and grip on a phone. Enter never opens a line in it. -->
    <component
      :is="seek ? 'input' : 'textarea'"
      v-fit
      ref="input"
      class="field"
      :value="text"
      :rows="seek ? undefined : 1"
      :placeholder="placeholder"
      :maxlength="MAX_LABEL_LEN"
      :aria-label="label"
      :role="wordsOnly ? undefined : 'combobox'"
      :aria-autocomplete="wordsOnly ? undefined : 'list'"
      :aria-expanded="wordsOnly ? undefined : open"
      :aria-controls="wordsOnly ? undefined : `${id}-list`"
      :aria-activedescendant="open && active >= 0 ? `${id}-${active}` : undefined"
      autocomplete="off"
      spellcheck="false"
      @input="(e: Event) => (text = typeOneLine(e))"
      @keydown="onKey"
      @focus="focused = true"
      @blur="onBlur"
    />
    <!-- the arrow out, after the name's last word on whichever line that is: a field can't hold
         one, so the name is set again over it, unseen, with the arrow following -->
    <span v-if="out" class="field placein__after"><span class="placein__ghost">{{ text }}</span><MapsLink :href="out" :name="settled" /></span>
    <SvgIcon v-if="seek" class="placein__glass" :icon="IconMagnifyingGlass" aria-hidden="true" />
    <!-- mousedown.prevent on a row, as the gear list's menu has it: a press here is a
         press inside the control, and letting it take focus would close the menu under
         the pointer before the click landed -->
    <Transition name="menu">
      <div
        v-if="open"
        class="popover ac__menu placein__menu"
        :class="{ 'ac__menu--above': above }"
        :style="room != null ? { '--ac-room': `${room}px` } : undefined"
      >
        <ul :id="`${id}-list`" class="ac__list" role="listbox" :aria-label="day ? `Places for day ${day}` : 'Places'">
          <li
            v-for="(hit, i) in results"
            :id="`${id}-${i}`"
            :key="`${hit.name}|${hit.lat},${hit.lon}`"
            class="ac__opt placein__opt"
            :class="{ 'is-active': i === active }"
            role="option"
            :aria-selected="i === active"
            @mousedown.prevent="pick(hit)"
            @mousemove="pointerMoved($event) && (active = i)"
          >
            <span class="t-clip">{{ hit.name }}</span>
            <span v-if="hit.detail" class="t-clip t-muted">{{ hit.detail }}</span>
          </li>
        </ul>
        <!-- the data's licence asks for its name wherever it's shown -->
        <p class="placein__credit" @mousedown.prevent>© OpenStreetMap contributors</p>
      </div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
/* the field and the card that hangs from it, across the day's whole list, in the add
   link's place: a name's column alone left the card 190px wide on a phone, every town cut
   to its first word */
.placein {
  position: relative;
  min-width: 0;
}
.placein > .field {
  width: 100%;
}
/* the field's height as padding round its line, so its first stays put as it takes a second */
.placein > .field:not(input) {
  display: block;
  min-height: 0;
  padding-block: calc((var(--field-h) - var(--leading-normal) * 1em) / 2);
  resize: none;
  overflow: hidden;
}
/* on a phone the add link takes the gear rows' compact line (atoms/item.scss), so the
   field it becomes does too, or the words would drop 6px as the link turned into it */
@media (max-width: $bp-stack) {
  .placein > .field,
  .placein > .field:not(input) {
    min-height: 0;
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
}
/* The name's copy: a .field too, on the field's own line breaks (the reset's `stable` for a
   textarea; Safari re-broke the page's `pretty`, and the arrow stood off the name). Both leave the
   arrow's room at the end of every line, and the arrow takes none, so it can't move a word or a line. */
.placein:has(> .placein__after) {
  --arrow-room: calc(var(--icon-gap) + var(--space-2));
}
.placein:has(> .placein__after) > .field.field:not(input) {
  padding-inline-end: var(--arrow-room);
}
.placein > .placein__after.field:not(input) {
  position: absolute;
  inset: 0;
  overflow: visible;
  border-color: transparent;
  background: none;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  text-wrap: stable;
  pointer-events: none;
  container-type: size;
}
.placein__ghost {
  visibility: hidden;
}
.placein__after :deep(.mapslink) {
  margin-inline: var(--space-half) calc(-1 * (var(--after) + var(--arrow-room)));
  vertical-align: middle;
  /* from the middle of the small letters up to the middle of the line (TripPlaceAt) */
  translate: 0 -0.11em;
  pointer-events: auto;
}
/* under a line of the name, it reaches no further up than its own */
@container (min-height: 2em) {
  .placein__after :deep(.mapslink) {
    --up: var(--space-1);
  }
}
/* over the field, whose padding leaves it room (RouteMap's .routemap__search); a press on it
   is the field's */
.placein__glass {
  position: absolute;
  top: 50%;
  left: var(--space-3);
  transform: translateY(-50%);
  color: var(--map-foreground-primary);
  opacity: var(--map-control-glyph-opacity);
  pointer-events: none;
}
.placein__menu {
  width: min(32rem, 100%);
}
/* the name, and under it the line that tells two of the same name apart: a town and a
   country don't fit beside a hotel's name in a phone's width */
.placein__opt {
  flex-direction: column;
  align-items: stretch;
  gap: 0;
  color: var(--foreground-primary);
}
.placein__credit {
  margin: 0;
  padding: var(--space-1) var(--space-2) var(--space-2);
  border-top: 1px solid var(--border-primary);
  color: var(--foreground-tertiary);
}
</style>
