<script setup lang="ts">
import { IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { parseClockSpan } from "~~/shared/clockTime";
import { typedTime } from "~~/shared/dayTimes";
import { isLoneRouteEnd, isRouteEnd, MAX_LABEL_LEN } from "~~/shared/ops";
import { pinHref } from "~~/shared/places";
import type { LatLon } from "~~/shared/polyline";
import type { Waypoint } from "~~/shared/types";
import { formatDistance, formatDistancePadded, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { WAYPOINT_KIND_META, WAYPOINT_KIND_OPTIONS, waypointKindMeta } from "~/utils/waypointKinds";

// One pin, described.
//
// PLACING IS SPATIAL, DESCRIBING IS TEXTUAL. Where a pin sits is settled on the map by
// tapping the route; what it IS gets typed here, in a row beneath the day it falls in —
// the same inline shape an item row uses, and for the same reason: a panel floating over
// the terrain covers the thing you are trying to look at.
//
// Its own component because these rows appear once per day and once more for the ground no
// day has claimed, and a row copied across those two places is a row that drifts.
const { waypoint, distanceUnit, atM = undefined, pinAt, guess = "" } = defineProps<{
  waypoint: Waypoint;
  distanceUnit: DisplayDistanceUnit;
  /** where it reads as being, in the days' metres: the pin's own distance is the
   *  simplified line's, which measures short of the trail (shared/polyline lineToTrail) */
  atM?: number;
  /** where a spot along the line stands on the earth, for the way out to Google Maps after its
   *  name. The function and not the spot, which would be a new object, and so every row drawn
   *  again, each time the list is */
  pinAt: (alongM: number) => LatLon | null;
  /** when the day's hike might reach it ("~10:20 AM"), said in its empty time field */
  guess?: string;
}>();

const c = useGearList();

const meta = computed(() => waypointKindMeta(waypoint.kind));
/**
 * The route's own two ends, which are not the same sort of thing as a pin you dropped.
 *
 * They are properties of the ROUTE — where the track starts and where it stops — the way
 * the camp is a property of the day that ends there, and they get the camp's treatment:
 * their mark, and nothing to press. Offering a kind to pick here let you turn a
 * trailhead into a water source, which is not a thing a trailhead can become; offering
 * delete is worse, because an end comes with the route and only a new route seeds it
 * again, so a deleted one is gone for good (see `removable`).
 *
 * Still MOVABLE, on the map, by the same press-and-hold every pin answers to — which is
 * the case the plan wanted delete for anyway: you parked somewhere the track doesn't
 * start, so you drag the flag to where you actually left the car.
 */
const routeEnd = computed(() => isRouteEnd(waypoint));
/** what it can be: the kinds you place, and its own where a file's pin came as another (a camp) */
const kinds = computed(() => {
  const own = waypoint.kind;
  if (!(own in WAYPOINT_KIND_META) || WAYPOINT_KIND_OPTIONS.some((k) => k.key === own)) return WAYPOINT_KIND_OPTIONS;
  return [...WAYPOINT_KIND_OPTIONS, { key: own, ...meta.value }];
});
/** Every pin but the route's only trailhead or finish (isLoneRouteEnd). */
const removable = computed(() => !isLoneRouteEnd(waypoint, c.snapshot.value?.waypoints ?? []));
/** For the screen-reader names, where the label reads mid-sentence. */
const spoken = computed(() => meta.value.label.toLowerCase());
/** Padded, because these form a column down the day — see formatDistancePadded. */
const at = computed(() => formatDistancePadded(atM ?? waypoint.alongM, distanceUnit));
/** The unpadded reading, for the spoken names where a column means nothing. */
const spokenAt = computed(() => formatDistance(atM ?? waypoint.alongM, distanceUnit));
const spot = computed(() => pinAt(waypoint.alongM));
/** What its time and note are called: by its name, or by what it is. */
const called = computed(() => waypoint.label || `the ${spoken.value}`);
const typed = computed(() => typedTime(waypoint));

/** The row is being edited, which offers its time and its note: from focus landing in one of its
 *  fields until it leaves the row, as a place's row does (TrailPlanPanel's notingPlace). Not for
 *  the route's ends, whose time and note are the hike's Trailhead's and Trail end's. */
const editing = ref(false);
function onFocusIn(e: FocusEvent) {
  if (!routeEnd.value && (e.target as HTMLElement).matches("input, textarea")) editing.value = true;
}
function onFocusOut(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) editing.value = false;
}
/** Its time, typed: a time or a span, "" to clear it, and what isn't one goes back to what was
 *  there. It stays where it is in the day, which is how far along the route it stands. */
function timeEntry(e: Event) {
  const field = e.target as HTMLInputElement;
  const read = parseClockSpan(field.value);
  if (read !== null) c.updateWaypoint(waypoint.id, read || { time: "" });
  field.value = typedTime(read === null ? waypoint : read || {});
}
</script>

<template>
  <li class="wprow" @focusin="onFocusIn" @focusout="onFocusOut">
    <!-- ITS KIND LEADS THE ROW, as every row's of a day does, and is picked there: two
         toggles on the right said it a second time and made a pin's row the odd one out
         (Ryan, 2026-12-22: "i fear the trailing side of things is a bit inconsistent").
         The route's own ends wear their mark and offer nothing (see routeEnd). Camp isn't
         offered, though a pin from a file can be one: see PLACEABLE_WAYPOINT_KINDS. -->
    <span v-if="routeEnd" class="wprow__rail" role="img" :aria-label="meta.label">
      <SvgIcon :icon="meta.icon" aria-hidden="true" />
    </span>
    <IconPicker
      v-else
      class="wprow__rail"
      :model-value="waypoint.kind"
      :options="kinds"
      :label="`Kind of the ${spoken} at ${spokenAt}`"
      :trigger-label="`${meta.label} at ${spokenAt}, change kind`"
      @pick="(kind) => kind && kind !== waypoint.kind && c.updateWaypoint(waypoint.id, { kind })"
    />
    <!-- Unnamed is the normal case, not an omission: three water sources dropped in three
         taps are already useful, and the placeholder says what the pin is so an empty
         field never reads as a blank row. -->
    <span class="wprow__name wprow__named">
      <input
        class="field"
        :value="waypoint.label ?? ''"
        :placeholder="meta.label"
        :maxlength="MAX_LABEL_LEN"
        :aria-label="`Name for the ${spoken} at ${spokenAt}`"
        @change="(e) => c.updateWaypoint(waypoint.id, { label: (e.target as HTMLInputElement).value.trim() })"
      />
      <!-- WHERE IT IS, a way out after its name, as the hike's own ends have it: a pin is
           a spot on the line and has no address to type, so there is only the arrow -->
      <MapsLink v-if="spot" :href="pinHref({ ...spot, kind: waypoint.kind, label: waypoint.label })" :name="waypoint.label || `the ${spoken} at ${spokenAt}`" />
    </span>
    <!-- Distance from the START OF THE ROUTE, not from the start of the day. It is the
         pin's actual stored position, it is what the map's own readouts use, and it stays
         the same number when the day boundaries move around it. -->
    <!-- No coordinate (Ryan, 2026-12-06: "thought we got rid of lat/long"): the map says
         where, and the distance is what you scan the list by. -->
    <span class="wprow__dist">{{ at }}</span>
    <button
      v-if="removable"
      type="button"
      class="btn btn--icon btn--ghost foreground-quiet wprow__del"
      :aria-label="`Remove the ${spoken} at ${spokenAt}`"
      @click="c.removeWaypoint(waypoint.id)"
    >
      <SvgIcon :icon="IconTrashCan" />
    </button>
    <!-- ITS TIME AND ITS NOTE under it, as a place's (Ryan, 2026-12-22: "can we give water and
         springs location time and note details, too?"): each there when it holds something, the
         time a guess on a day whose walking time is known, and offered while the row is edited. -->
    <Transition name="reveal">
      <div v-if="typed || waypoint.note || guess || editing" class="reveal wprow__sub">
        <div class="tripday__parts">
          <span v-if="typed || guess || editing" class="tripday__part">
            <RowTimeField :value="typed" :guess="guess" :aria-label="`Time at ${called}`" @change="timeEntry" />
          </span>
          <div v-if="waypoint.note || editing" class="tripday__part wprow__note">
            <NoteField
              :value="waypoint.note"
              voice="item__note"
              :label="`Note for ${called}`"
              @change="(e) => c.updateWaypoint(waypoint.id, { note: (e.target as HTMLTextAreaElement).value.trim() })"
            />
          </div>
        </div>
      </div>
    </Transition>
  </li>
</template>

<style lang="scss">
/* NOT scoped — on purpose, and it is the only such block in the planning view.
   The camp row at the foot of each day (TrailPlanPanel) is on the SAME grid as a pin: it
   wears these classes for its name, kind and distance, so
   the two can't line up differently. A scoped rule can't reach another component's
   element, and a second copy of this recipe in the panel was exactly what let the camp
   drift out of line with the pins. The class names are the guard
   against collisions (nothing else is a .wprow); the CSS pass should lift this into an
   atom file beside folder.scss, which is what it already is in all but location. */
/* THE DAY'S COLUMNS, shared with the camp row beside it — the list sets --wprow-cols so
   every row in a day is cut the same way: its glyph, its name, its bin, and at the right
   edge what ends it, a distance or a grip (a row shows one of them, never both). */
.wprow {
  display: grid;
  grid-template-columns: var(--wprow-cols);
  grid-template-areas: "rail name del end";
  align-items: center;
  /* the list's too, for the same reason the columns are */
  gap: var(--space-1) var(--wprow-gap, var(--space-2));
}
.wprow__del {
  grid-area: del;
}
/* THE BIN RESTS UNSEEN under a pointer that can hover, and comes back for the row under
   the pointer or holding focus, as a gear row's Remove does (ItemRow, and its reason: a
   bin on every row was the loudest thing in the list). Opacity, so it keeps its column
   and its place in the tab order. Touch keeps it: nothing hovers there (Ryan,
   2026-12-06: "dont think we need to show delete all the time. we don't on gear list"). */
@media (hover: hover) and (pointer: fine) {
  .wprow .wprow__del {
    opacity: 0;
    transition: opacity var(--spring-fade-dur) var(--spring-fade);
  }
  .wprow:hover .wprow__del,
  .wprow:focus-within .wprow__del {
    opacity: 1;
  }
}
/* A DAY'S TIMELINE puts each row's glyph on a dotted line down its left side (TrailPlanPanel's
   .plan__wplist): the place's kind, the night's, the hike's boot, a pin's kind. In a button's
   box, so a glyph that can't be picked (a route end's flag) sits where one that can does. */
.wprow__rail {
  grid-area: rail;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--wprow-btn, var(--icon-btn));
  color: var(--foreground-tertiary);
}
/* A LINE UNDER THE ROW, from its name on, where a gear row's note sits: a time and a note, the
   night's height. Its own grid row, so it lands under the row on one line or two. */
.wprow__sub {
  grid-column: name-start / -1;
  margin: 0;
  color: var(--foreground-tertiary);
}
/* On one line, wide, the name is a 36px field: the dead space under its text and the row
   gap stood a caption ~10px clear of the name, where a gear row's sits flush under its
   own (--caption-tuck, ItemRow's .reveal--note). Tucked up the same way. On a phone the
   name is a text-tight box already. */
@media not all and (max-width: $bp-stack) {
  .wprow__sub {
    margin-top: calc(var(--caption-tuck) - var(--space-1));
  }
}
/* A FIGURE TYPED INTO A ROW'S CAPTION, a row's time or the hike's distance and climb: a
   figure, upright in the figures' voice, in a field as wide as what it holds (`size` says
   so where field-sizing can't), drawn as the text around it is so the caption keeps one
   line height */
.wprow .wprow__time {
  min-width: 2ch;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--text-input);
  color: var(--foreground-secondary);
  font-variant-numeric: tabular-nums;
}
@supports (field-sizing: content) {
  .wprow .wprow__time {
    field-sizing: content;
  }
}
.wprow .wprow__time::placeholder {
  color: var(--foreground-tertiary);
}
.wprow .wprow__time:focus {
  outline: none;
}
@supports (field-sizing: content) {
  .wprow .tripday__part + .wprow__note > .notefield {
    width: fit-content;
    max-width: 100%;
  }
  .wprow .tripday__part + .wprow__note textarea.item__note {
    width: auto;
    min-width: 2ch;
    max-width: 100%;
  }
}
/* its note, the rest of the line */
.wprow .wprow__note {
  flex: 1 1 auto;
}
/* The list decides where these land, so the pins and the night beneath them always line up
   the same way. */
.wprow__name {
  grid-area: name;
}
/* a pin's name, as wide as what it holds, and its way out after it */
.wprow__named {
  display: flex;
  align-items: center;
  gap: var(--space-half);
  min-width: 0;
}
.wprow__named > .field {
  min-width: 2ch;
}
@supports (field-sizing: content) {
  .wprow__named > .field {
    field-sizing: content;
    width: auto;
    max-width: 100%;
  }
}
/* nothing to delete, so the name has the bin's room too */
.wprow:not(:has(.wprow__del)) > .wprow__name {
  grid-column: name / del;
}
/* a place's bin and grip, one cluster at the right edge spaced as a gear row's and a folder
   heading's (.iconrow, and atoms/folder.scss on a phone), however wide the day's distances are */
.wprow__acts {
  grid-row: 1;
  grid-column: del / end;
  justify-self: end;
  display: flex;
  align-items: center;
}
/* …before the distance, on a hike whose row ends in one */
.wprow > .wprow__dist:not(:has(> .plan__ghost)) ~ .wprow__acts {
  grid-column: del;
}
/* the row's reading, how far along the route: a figure in a column, read down the day */
.wprow__dist {
  grid-area: end;
  justify-self: end;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-align: right;
  color: var(--foreground-tertiary);
}
/* ON A PHONE, at the gear row's line height (ItemRow's stacked block): the name
   field a text-tight box rather than a 36px one, the readings the same box, and the icon
   buttons pulled back onto the text line (--icon-pull, the touch-target pull under a
   thumb), so a button grows its hit area and not the line. The 36px field over a 24px
   line stood every pin ~10px taller than an item and read as a looser list
   (Ryan, 2026-12-06: "should feel the same as the line height on gear rows"). On one line,
   wide, both rows are the 36px field already. */
@media (max-width: $bp-stack) {
  .wprow .field.wprow__name,
  .wprow__named > .field {
    min-height: 0;
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
  .wprow__dist {
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
  .wprow__rail,
  .wprow > .wprow__del,
  .wprow__acts {
    margin-block: var(--icon-pull);
  }
}
@media (max-width: $bp-stack) and (pointer: coarse) {
  .wprow__rail,
  .wprow > .wprow__del,
  .wprow__acts {
    margin-block: var(--touch-target-pull);
  }
}
</style>

<style scoped lang="scss">
/* its time and note as the parts of a sub-line, as the rows around it have theirs */
@use "~/assets/styles/atoms/tripparts";
</style>
