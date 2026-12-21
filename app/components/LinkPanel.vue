<script setup lang="ts">
import { IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import type { LinkPanelState } from "~/composables/useLinkPanel";

// THE PANEL A TRAIL LINK IS SET AND NAMED IN (useLinkPanel holds its fields): the list's
// (ListHead) and a hike's (HikeTrail). "add" is the one job on the way in, a URL; `edit`
// brings the link's title and Remove. The list's own ways in, a map file and a distance,
// come through the slots. It hangs from the nearest positioned box, whose width bounds it.
const props = defineProps<{
  state: LinkPanelState;
  open: boolean;
  /** the whole set of fields, on a link that exists */
  edit: boolean;
  /** no link here to set: the slots' fields alone (ListHead, on a trip of several trails) */
  linkless?: boolean;
  /** what the link reads as with no title of its own */
  name?: string;
}>();
defineEmits<{ remove: [] }>();

const el = useTemplateRef<HTMLElement>("el");
const { above, place } = useMenuPlacement(el);
// Placed BEFORE focus moves in. Focus scrolls a target that is off screen into view, so
// placed after it, a panel opened at the foot of the window was always found to fit below.
// Measured in the flush that renders it (`post`); the field is focused once that is done.
watch(() => props.open, (o) => o && place(), { flush: "post" });

// Close when focus leaves the panel by keyboard. Tabbing between its controls keeps it
// open; tabbing past the last puts the row back to rest.
function onFocusOut(e: FocusEvent) {
  const next = e.relatedTarget as Node | null;
  // a click on non-focusable chrome gives relatedTarget null: leave that to the
  // dismissal (useLinkPanel), which can tell "clicked elsewhere" from "the window lost focus"
  if (next && !el.value?.contains(next)) props.state.close();
}
</script>

<template>
  <!-- tabindex="-1", so the panel can HOLD focus. A press on anything in here that
       can't take focus itself — the map-file label, a field's label, a strip of padding —
       makes the browser focus the nearest ancestor that can, and without this
       that was the editor's <main tabindex="-1"> (the skip link's target). Focus
       arriving there is, to onFocusOut, focus leaving the panel: it closed on the
       mousedown, the mouseup landed on whatever was underneath, and the click
       never reached the label — so "Import map file" opened nothing. Safari sends
       every BUTTON in here on the same trip, since it doesn't focus a button on
       click, which put Remove link and the unit picker one press from the same
       fate. With the panel focusable the press lands here instead, which is
       inside, and the click goes through. Not in the tab order (-1), so keyboard
       travel through the fields is unchanged; the reset gives a mouse-focused
       element no ring. -->
  <!-- The menu family's pop-in, the same as the dates panel beside it: this is a
       popover hanging off a control, and until now it was the one that simply
       appeared (Ryan, 2026-10-17). -->
  <Transition name="menu">
    <span
      v-if="open"
      :id="state.id"
      ref="el"
      class="linkpanel popover"
      :class="{ 'is-above': above }"
      tabindex="-1"
      @focusout="onFocusOut"
    >
      <!-- No lede. Two sentences sat here saying what a link does and what a file
           does, and how the file is read; Ryan: "too complex". The labels say the
           first, and the (?) beside the file row says the rest. -->
      <template v-if="!linkless">
        <!-- TWO ways in now, which is why the affordance above says "Add a trail" rather
             than naming either of them. A LINK is the common one, so it stays first and
             unadorned. A GPX is the richer one — it carries the distance and the shape of
             the climb, which no link can — but it asks you to find a file, so it sits
             second and says what it gives you rather than what it is.
             The field itself is still a URL and nothing else: type="url", https://
             placeholder. "Link", not "Page or URL", which offered a choice that isn't
             there. -->
        <label class="well-label linkpanel__label" :for="`${state.id}-url`">Link</label>
        <input
          :id="`${state.id}-url`"
          class="well well--compact linkpanel__input"
          type="url"
          inputmode="url"
          placeholder="https://"
          autocorrect="off"
          spellcheck="false"
          :value="state.url.value"
          :aria-invalid="state.url.error ? true : undefined"
          :aria-describedby="state.url.error ? `${state.id}-urlerr` : undefined"
          @input="state.onUrlInput"
          @change="state.url.change"
          @keydown.enter="state.commitAndClose"
        />
        <!-- the Link field's own line, directly under it and in the map file's error
             style: under "Import map file" it read as a word about the file -->
        <p v-if="state.url.error" :id="`${state.id}-urlerr`" class="linkpanel__note" role="alert">{{ state.url.error }}</p>
      </template>

      <slot name="file" />

      <!-- edit only. On the way IN the single job is pasting a URL; a title box there
           reads as a second thing to fill in, when most links name themselves from the
           URL anyway. It's here for the ones that can't (caltopo.com/m/ABC). -->
      <template v-if="edit">
        <label class="well-label linkpanel__label" :for="`${state.id}-title`">Link title</label>
        <input
          :id="`${state.id}-title`"
          class="well well--compact linkpanel__input"
          :placeholder="name ?? ''"
          :value="state.label.value"
          @input="state.label.input"
          @change="state.label.change"
          @keydown.enter="state.commitAndClose"
        />
      </template>
      <slot />
      <template v-if="edit">
        <hr class="linkpanel__div" />
        <button type="button" class="menu__item linkpanel__remove" @click="$emit('remove')">
          <SvgIcon :icon="IconTrashCan" aria-hidden="true" />
          Remove link
        </button>
      </template>
    </span>
  </Transition>
</template>

<style>
/* The edit panel — a floating form anchored under the link, so the link stays visible
   above it while you change where it points. */
.linkpanel {
  position: absolute;
  top: calc(100% + var(--space-1));
  inset-inline-start: 0;
  /* the menu family's pop-in scales from the trigger corner (controls.scss sets this
     on .menu__list); this panel hangs off the row's start edge */
  transform-origin: top left;
  z-index: var(--z-menu);
  display: flex;
  flex-direction: column;
  /* no flex gap, declared or otherwise — every gap here is set explicitly below, because
     the rhythm ISN'T uniform: a label belongs to the field under it, so those two sit
     tight while the gap between one field and the next label opens up to separate the
     pairs */
  /* 330px: wide enough that an ordinary URL reads without wrapping, narrow enough that
     the panel still sits over the row as a popover rather than becoming a column */
  width: min(20.625rem, 100%);
  /* Uniform, and the grounds' edge: fields, the rule and the Remove row sit on it, the
     words a step further in (.linkpanel__label). A thinned floor once left the lone URL
     field in "add" mode crammed against the bottom edge with a full step above it. */
  padding: var(--space-3);
  /* The corner and the shadow are the .popover atom's, unmodified and so not declared
     here: --shadow-soft is one value for every size of surface, and with a corner or a
     shadow of its own this panel sat visibly apart from the date picker beside it,
     which is the same kind of surface at the same size. Rows inside take the atom's
     --popover-item-radius for the same reason, so they never curve more than the box
     holding them. */
  text-align: start;
}
/* TWO EDGES, as in every card here (the My Gear pane's rows and search well): the
   GROUNDS (the fields, the Remove row, the rule) sit on the panel's 12px padding, and the
   WORDS sit a step further in, on the edge a field's own text already starts on (its 8px
   inline padding). The labels and the file row used to start on the grounds' edge, so
   the panel's text had two left edges and the URL in the field missed the label above it.
   The labels take that step from .well-label (atoms/controls.scss); the file row and its
   error line take it here. */
.linkpanel__note {
  padding-inline: var(--space-2);
  color: var(--foreground-secondary);
}
/* The label's type is .well-label's, worn in the markup. A label belongs to the field
   UNDER it, so it sits closer to that field (8) than the field above sits to it (16, set
   on the adjacent-sibling rule below). */
.linkpanel__label {
  margin-block-end: var(--space-2);
}
/* filled, unlike the borderless .field used everywhere else: inside a floating panel
   there's no surrounding structure to imply where the input begins, so the fill IS the
   boundary. Each label sits above its own field, so a placeholder never has to stand in
   for one.
   The fill is the .well atom and its box is .well--compact (atoms/controls.scss), both
   worn in the markup: its ground (an amount of foreground, so it shows on this card in
   both themes, where the --background-secondary this used sat at 1.10:1 on it), its
   foreground, its placeholder, its focus (the ground deepens a step and nothing is drawn
   round it, the one focus every contained field on a floating surface takes), its height,
   padding and 16px type. Only the width and the corner are this panel's. */
.linkpanel__input {
  width: 100%;
  /* No outline, at rest or focused (the reset already gives inputs none — the old
     `1px solid transparent` was opting back IN so a focus ring could foreground it). The
     fill IS the field here; a ring on top said the same thing twice, and the site's
     own inputs carry no border at all — the caret carries focus. */
  /* smaller than the panel's own corner — derived, so it tracks --radius-3 */
  border-radius: calc(var(--radius-3) - var(--space-1));
}
/* Every label after the first starts a new field and takes the step that separates one
   pair from the next. A rule about the panel's labels, not about what happens to sit
   before each one: written as "a label after a field" and again as "a label after the
   file row", it missed the file's error line and the marked-places offer, which render
   between that row and the title's label and left it with no space above it at all. */
.linkpanel__label ~ .linkpanel__label {
  margin-block-start: var(--space-4);
}
/* The rule stops at the panel's INNER edges (measured: x12, w306 inside a 330 panel):
   it lines up with the fields rather than running wall to wall. */
.linkpanel__div {
  width: 100%;
  /* 12 either side, the panel's own padding: the Remove row's hover ground sits 12 off
     the panel's sides and floor (the grounds' edge), so 12 off the rule too frames it
     evenly. It was 4 below, to match a pull into the floor the row no longer makes. */
  margin: var(--space-3) 0;
  border: 0;
  border-block-start: 1px solid var(--border-primary);
}
/* The .menu__item atom's row, type and all (it was 14px here, a step under every other
   menu's: Ryan, 2026-12-21), with this panel's own geometry: its ground on the grounds'
   edge with the fields and the rule above it, its icon on the words' edge (TWO EDGES). */
.linkpanel__remove {
  padding: var(--space-2);
}
/* over the row, when only above has room (useMenuPlacement) */
.linkpanel.is-above {
  top: auto;
  bottom: calc(100% + var(--space-1));
  transform-origin: bottom left;
}
</style>
