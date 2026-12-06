<script setup lang="ts">
import { PLACE_QUERY_MIN, type PlaceHit } from "~~/shared/places";
import type { PlaceKind } from "~~/shared/types";
import type { LatLon } from "~~/shared/polyline";
import { MAX_LABEL_LEN } from "~~/shared/ops";

// A trip day's "Add a place", become a field: typed into, it suggests places as the gear
// list's add row suggests gear (Ryan, 2026-12-06: "similar to how typing into a gear list
// tries to figure out your gear item with each character"). The places come from our
// /api/places, which asks OpenStreetMap's Photon (shared/places.ts says why not Google).
//
// The gear row's rules, so the two fields behave alike. Nothing is lit until an arrow or
// the pointer lights it: Enter takes the lit place, with where it is, and otherwise what
// was typed, as typed, because "Bus to Chamonix" is a place on a day and not a typo for
// the town. Not even a suggestion whose whole name was typed, as the gear row lights a
// product typed in full: a product's name is nearly its own, and a place's isn't
// ("Bouton" near Courmayeur was a village in Iowa). Enter keeps the field open for the
// next one; leaving it keeps what was typed, by name; Escape drops it.
//
// With a `value`, the field HOLDS one place rather than adding to the day: one end of the
// day's hike. It shows that place's name, a pick replaces it and stays in the field, the
// name left as it was is no change, and a field emptied clears it.
const props = withDefaults(defineProps<{
  /** the day's number, for the field's spoken name */
  day: number;
  /** where the search leans: the day's end, or the nearest day's that has one */
  near: LatLon | null;
  /** what the empty field says, and its spoken name, where it picks one place rather
   *  than adding to the day: one end of the day's hike */
  placeholder?: string;
  label?: string;
  /** the place the field holds, by name, where it holds one (see above) */
  value?: string;
  /** takes the focus when it opens; the second of a pair of fields doesn't */
  autofocus?: boolean;
}>(), { autofocus: true });
const emit = defineEmits<{
  add: [place: { label: string; lat?: number; lon?: number; kind?: PlaceKind; category?: string }];
  /** how it was left: Escape, Enter with nothing to add, or the focus going elsewhere */
  close: [how: "escape" | "enter" | "blur"];
}>();

const text = ref(props.value ?? "");
/** the name the field holds as it stands: typing it again asks nothing, adds nothing */
const settled = ref(props.value ?? "");
const { results, search, clear } = useDebouncedSearch<PlaceHit>(async (q, signal) => {
  const near = props.near;
  const { places } = await $fetch<{ places: PlaceHit[] }>("/api/places", {
    query: { q, ...(near ? { lat: near.lat.toFixed(2), lon: near.lon.toFixed(2) } : {}) },
    signal,
  });
  return places;
});
watch(text, (t) => (t.trim().length >= PLACE_QUERY_MIN && t !== settled.value ? search(t) : clear()));

const id = useId();
const focused = ref(false);
// the place it holds renamed or moved elsewhere (another tab, an undo) while it isn't
// being typed into: it shows the new name
watch(
  () => props.value,
  (v) => {
    if (v == null || focused.value) return;
    settled.value = v;
    text.value = v;
  },
);
const active = ref(-1);
watch(results, () => (active.value = -1));
const open = computed(() => focused.value && results.value.length > 0 && text.value.trim().length >= PLACE_QUERY_MIN);
const field = useTemplateRef<HTMLElement>("field");
const { above, room } = useSuggestPlacement(() => field.value, () => open.value);

function take(hit?: PlaceHit) {
  const label = hit?.name ?? text.value.trim();
  if (props.value != null) {
    // holding one place: its own name again is no change, and an emptied field clears it
    if (!hit && label === settled.value.trim()) return;
    settled.value = label;
    if (!label) return emit("add", { label: "" });
  }
  if (!label) return;
  // a pick keeps what its map tags say it is (a hotel, a bus stop), in a word and as one of
  // our kinds; a typed name is read for a kind when it's shown (placeKindOf), so it
  // carries none of its own
  emit(
    "add",
    hit
      ? { label, lat: hit.lat, lon: hit.lon, ...(hit.kind ? { kind: hit.kind } : {}), ...(hit.category ? { category: hit.category } : {}) }
      : { label },
  );
  text.value = props.value != null ? label : "";
  clear();
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Enter") {
    // an input method confirming a composition, not a pick
    if (e.isComposing) return;
    e.preventDefault();
    const lit = open.value ? results.value[active.value] : undefined;
    // nothing to add, or the place it holds left as it was: done with the field
    if (!text.value.trim() || (props.value != null && !lit && text.value.trim() === settled.value.trim()))
      return emit("close", "enter");
    take(lit);
  } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const n = results.value.length;
    if (!open.value || !n) return;
    e.preventDefault();
    active.value = e.key === "ArrowDown" ? (active.value + 1) % n : (active.value - 1 + n) % n;
    nextTick(() => document.getElementById(`${id}-${active.value}`)?.scrollIntoView({ block: "nearest" }));
  } else if (e.key === "Escape") {
    // emptied first (or put back to the place it holds), so the blur on the way out adds
    // nothing
    text.value = settled.value;
    clear();
    emit("close", "escape");
  }
}
function onBlur() {
  focused.value = false;
  take();
  emit("close", "blur");
}
onMounted(() => props.autofocus && field.value?.querySelector("input")?.focus());
</script>

<template>
  <div ref="field" class="placein">
    <input
      v-model="text"
      class="field"
      :placeholder="placeholder ?? 'Add a place'"
      :maxlength="MAX_LABEL_LEN"
      :aria-label="label ?? `A place on day ${day}`"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open"
      :aria-controls="`${id}-list`"
      :aria-activedescendant="open && active >= 0 ? `${id}-${active}` : undefined"
      autocomplete="off"
      spellcheck="false"
      @keydown="onKey"
      @focus="focused = true"
      @blur="onBlur"
    />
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
        <ul :id="`${id}-list`" class="ac__list" role="listbox" :aria-label="`Places for day ${day}`">
          <li
            v-for="(hit, i) in results"
            :id="`${id}-${i}`"
            :key="`${hit.name}|${hit.lat},${hit.lon}`"
            class="ac__opt placein__opt"
            :class="{ 'is-active': i === active }"
            role="option"
            :aria-selected="i === active"
            @mousedown.prevent="take(hit)"
            @mouseenter="active = i"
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
/* on a phone the add link takes the gear rows' compact line (atoms/item.scss), so the
   field it becomes does too, or the words would drop 6px as the link turned into it */
@media (max-width: $bp-stack) {
  .placein > .field {
    min-height: 0;
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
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
