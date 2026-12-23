<script setup lang="ts">
// What a gear row counts as: the card under its class mark (ItemRow). The choice of class,
// and under it the one detail that only makes sense for the class chosen: worn's how many of
// the count, consumable's calories and cooking. The row owns the class itself
// (useItemRowClassification), since its mark says it whether or not this is open; the card is
// made on opening, so a list of two hundred rows carries none.
//
// Placement is measured per open (useMenuPlacement, in its `center` mode). Flip ABOVE
// the trigger when there isn't room below: a list is long and its last rows sit at
// the viewport floor, where a below-anchored popover opens off-screen — the one
// place the feature is needed is the one place it would be unreachable. Sideways it
// sits UNDER THE MIDDLE OF THE RING and slides only as far as the window makes it,
// as the row's menus do (ItemRowMenu): it hung off the ring's right edge, which put
// most of the card over the weight it sits beside, and beside a catalog mark whose
// menu centres the two cards opened from different corners (2026-11-27). On a phone
// the ring is mid-row and the slide is what keeps the card on screen, which is the
// job the old `shift` mode did from the trailing edge.
//
// Tooltip.vue solves the same problem but is built around a hover-driven popup
// teleported to <body>; this popover holds a focusable field and stays in the row.
import { IconCalculator, IconMinusMedium, IconPlusMedium } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import type { Classification, Item } from "~~/shared/types";
import { formatKcal, parseKcal } from "~~/shared/weights";
import { ASSUMED_FUEL_PER_BOIL_G, isFuelRow, offersKcal } from "~~/shared/fuel";
import { motionIsInstant } from "~/plugins/inputModality.client";

const props = defineProps<{
  item: Item;
  /** the class the row counts as, a part-worn line as worn */
  rowClass: Classification;
  /** how many of the line are worn */
  wornCount: number;
  /** whether "how many?" is a question at all: a row of several, not a consumable */
  splitOffered: boolean;
  /** a group whose own line is nothing (isBareGroup) */
  bareGroup: boolean;
  /** Counts this many as worn. A function and not an emit: a swipe closes the card with its
   *  field still focused, and the field's change then fires after this has unmounted, when an
   *  emit reaches nobody. */
  setWorn: (n: number) => void;
}>();
const emit = defineEmits<{ pick: [Classification] }>();
const c = useGearList();

// What a row can count as, in the totals bar's order and its words. `name` is the
// option's accessible name: it OPENS with the visible label (WCAG 2.5.3: speech input
// matches on the name, so "click Consumable" has to hit) and then says what the word
// means. EVERY row gets all three, stove fuel included: a card that left Worn out there
// was the one card of a different shape, and the rule that reads a row as fuel also
// catches a fuel bottle and a gas stove (Ryan, 2026-11-25: "feels confused on fuel").
const CLASS_OPTIONS = [
  { key: "base", label: "Base", name: "Base: in your pack" },
  { key: "worn", label: "Worn", name: "Worn on your body" },
  { key: "consumable", label: "Consumable", name: "Consumable: food, fuel, or water" },
] as const;

const popRef = useTemplateRef<HTMLElement>("popRef");
const { above, shift, place } = useMenuPlacement(popRef, { fit: "center" });
// on mount: it has no size to measure before that
onMounted(place);
// the choice is a radio group: one tab stop, the arrows move the selection
const { onKey: onClassKey } = useRovingRadio(
  () => CLASS_OPTIONS.length,
  () => CLASS_OPTIONS.findIndex((o) => o.key === props.rowClass),
  (at) => emit("pick", CLASS_OPTIONS[at]!.key),
);

// Whether the card offers the CALORIE field is decided when it opens, and held while it
// is open. The rule reads the row as stored, and two things can change that under an
// open card: clearing the number (the field's own job) and the name committing — a name
// typed and then acted on without leaving the field commits on the focus move the card's
// own field causes. Either would unmount the field with the cursor in it. So an open
// card keeps the field it opened with; the next open reads the row afresh.
// The field is offered only once the row IS consumable, the only state in which the
// number is counted, so offering it sooner would collect a value the totals ignore — and
// not on stove fuel holding no number, whose "calories" are the wrong kind and would
// feed the food plan (offersKcal, shared/fuel, has the whole argument and the exception:
// a fuel row that already carries a value keeps the field, so the count stays clearable).
// Served here rather than given a column: kcal is a fact about food, and food is a
// minority of a minority of rows.
const kcalHeld = offersKcal(props.item);
const isConsumable = computed(() => props.rowClass === "consumable");
const kcalOffered = computed(() => isConsumable.value && kcalHeld);
// whether the cooking switch is shown: on food that is consumable, not on stove fuel,
// and on a bare group only while it already says it needs cooking, so it can be cleared
const cookingOffered = computed(() => isConsumable.value && !isFuelRow(props.item) && (!props.bareGroup || !!props.item.needsCooking));

defineExpose({
  /** The cursor in the calorie field, on a consumable: that number is what the card is
   *  opened for there, so landing anywhere else would make every use a click plus a tab.
   *  Nothing on any other row: its controls are a choice and a set of buttons, and pulling
   *  focus to the first of those would look like a selection had been made. */
  focusKcal: () => popRef.value?.querySelector<HTMLInputElement>(".item__popinput")?.focus(),
});

// The popover GROWS after it is placed: choosing Consumable adds the calorie field, its
// total and the cooking switch, and choosing Worn on a row of several adds the counts.
// `place` runs once, on the short card, so a row near the viewport floor opened its card
// below and then grew it past the bottom of the screen (measured: "Needs cooking" cut off
// at the window edge). Re-placing would flip the card to the other side of its trigger —
// the switch you just pressed jumping the card's whole height from under the pointer. So
// the card stays where it opened and the PAGE gives way, by the least that shows it:
// `nearest` moves nothing when the card already fits, and html's scroll-padding-top
// (reset.scss) keeps it clear of the sticky topbar when a card opened above grows upward.
// Hung on the card's own click and change, not a ResizeObserver: only a press inside the
// card grows it on purpose, and an observer also fired when another device's edit
// resized a card the reader had scrolled away from, pulling the page back to it.
function keepPopInView(e: Event) {
  const pop = e.currentTarget as HTMLElement;
  nextTick(() => {
    if (pop.isConnected) pop.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionIsInstant() ? "auto" : "smooth" });
  });
}

// The typed worn count. Anything that isn't a number leaves the row alone, and the field
// is put back to what the row holds either way: the row clamps to the line, so
// "99" on a row of 40 must read 40 afterwards, and a figure that changed nothing would
// otherwise sit in the box contradicting the line above it.
function onWornCount(e: Event) {
  const el = e.target as HTMLInputElement;
  const n = el.value.trim() === "" ? NaN : Number(el.value);
  if (Number.isFinite(n)) props.setWorn(n);
  el.value = String(props.wornCount);
}
function onKcal(e: Event) {
  const el = e.target as HTMLInputElement;
  // "" (and anything unparseable) clears — the reducer treats a non-number as
  // absent rather than 0, so an emptied field means "not filled in", not "zero
  // calories". Resync afterwards so a rejected entry doesn't linger in the box.
  // parseKcal reads a thousands separator, as My Gear's field does: the line below
  // this field prints "2,700 kcal", and a number typed back that way must not clear.
  c.updateItem(props.item.id, { kcal: parseKcal(el.value) });
  el.value = props.item.kcal ? String(props.item.kcal) : "";
}
</script>

<template>
  <div
    ref="popRef"
    class="popover item__pop"
    :class="{ 'is-above': above }"
    :style="shift ? { '--menu-shift': shift + 'px' } : undefined"
    role="dialog"
    aria-label="Counts as"
    @click="keepPopInView"
    @change="keepPopInView"
  >
    <!-- THE CHOICE. A row holds ONE class, so it is one control with
         three settings — a radio group, which says "one of these" without
         a line of text to explain it. The lit option is not a way off:
         pressing it writes nothing (useItemRowClassification's pickClass). -->
    <div class="item__classes" role="radiogroup" aria-label="Counts as" @keydown="onClassKey">
      <button
        v-for="o in CLASS_OPTIONS"
        :key="o.key"
        ref="opts"
        class="modebar__opt item__classopt"
        :class="{ 'is-active': o.key === rowClass }"
        type="button"
        role="radio"
        :aria-checked="o.key === rowClass"
        :aria-label="o.name"
        :tabindex="o.key === rowClass ? 0 : -1"
        @click="emit('pick', o.key)"
      >
        {{ o.label }}
      </button>
    </div>
    <!-- How many: only on a row of several, because one of one is simply
         "worn" (splitOffered), and never on a consumable.
         The line over the control is the ANSWER, not a title: "2 worn ·
         1 packed" (Ryan, 2026-11-25). It reads "0 worn · 3 packed" on a
         base row, so the card is one height whichever of the two is lit
         and the − that reaches none does not take the stepper away with it.
         A STEPPER, the row's own quantity control on the card's ground:
         − n +, with the figure typeable. It replaced count chips
         (1 2 3 4 All) whose ceiling was the card's width — "does 4 feel
         artificially limited", and it did. One control for every row
         rather than chips for short rows and a stepper for long ones.
         "All" stays beside it: the one count worth a press of its own. -->
    <!-- What is under the choice changes with it, AT ONCE: no glide on the
         lit option and no easing of the card's height. Both were built
         (a travelling plate, then the sections folding, then one box
         easing while the new content faded in) and taken out the same
         day: "let's go no animation on this, bad idea" (Ryan,
         2026-11-25). The options keep the tab chip's own colour fade. -->
    <template v-if="splitOffered">
      <p class="t-muted item__poplabel">{{ wornCount }} worn · {{ Math.max(0, item.qty - wornCount) }} packed</p>
      <div class="item__splits">
        <div class="item__wornstep">
          <button
            class="btn btn--icon btn--ghost item__wornbtn foreground-quiet"
            type="button"
            :disabled="wornCount <= 0"
            aria-label="One fewer worn"
            @click="setWorn(wornCount - 1)"
          >
            <SvgIcon :icon="IconMinusMedium" />
          </button>
          <input
            class="field field--num item__wornfield"
            type="number"
            min="0"
            :max="item.qty"
            step="1"
            :value="wornCount"
            aria-label="How many are worn"
            @change="onWornCount"
            @keydown.enter="($event.target as HTMLInputElement).blur()"
          />
          <button
            class="btn btn--icon btn--ghost item__wornbtn foreground-quiet"
            type="button"
            :disabled="wornCount >= item.qty"
            aria-label="One more worn"
            @click="setWorn(wornCount + 1)"
          >
            <SvgIcon :icon="IconPlusMedium" />
          </button>
        </div>
        <!-- A SHORTCUT, not a state: it never lights. When all are worn,
             Worn above is already lit and the figure and the line both
             say so; a second lit chip beside it was two loud "on"s for
             one fact. At the top it stands down with the + beside it,
             the same way, for the same reason. -->
        <button
          class="btn btn--quiet item__split"
          type="button"
          :disabled="wornCount >= item.qty"
          :title="`All ${item.qty} worn`"
          @click="setWorn(item.qty)"
        >
          All
        </button>
      </div>
    </template>
    <!-- calories only once the row IS consumable, and not on fuel that has
         none to show — see kcalOffered -->
    <template v-if="kcalOffered">
      <!-- "each" only where there are several: on a row of one it asked
           "each of what?" -->
      <label class="t-muted item__poplabel" :for="`${item.id}-kcal`">{{ item.qty === 1 ? "kcal" : "kcal each" }}</label>
      <input
        :id="`${item.id}-kcal`"
        class="field field--num well item__popinput"
        :value="item.kcal ?? ''"
        placeholder="0"
        inputmode="numeric"
        autocomplete="off"
        spellcheck="false"
        @change="onKcal"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <!-- the line total, so a qty>1 row doesn't make you do it in your
           head. The icon marks it as DERIVED — everything above it in this
           popover is something you typed, this is the one line the app
           worked out. -->
      <p v-if="item.kcal && item.qty > 1" class="t-muted item__popline">
        <SvgIcon :icon="IconCalculator" class="item__poplineicon" aria-hidden="true" />
        {{ formatKcal(item.kcal * item.qty) }} kcal for {{ item.qty }}
      </p>
    </template>
    <template v-if="cookingOffered">
      <div class="switch-row">
        <span>Needs cooking</span>
        <button class="switch" type="button" role="switch" :aria-checked="!!item.needsCooking"
          aria-label="Needs cooking" @click="c.updateItem(item.id, { needsCooking: !item.needsCooking })" />
      </div>
      <!-- "for N boils" is the assumption, in the line: one boil an item.
           It was a hover title only, which a phone never shows, and the
           bare "~30 g fuel" read as a figure from nowhere. Same shape as
           the calorie total above ("750 kcal for 3"), same derived mark. -->
      <p v-if="item.needsCooking && !bareGroup" class="t-muted item__popline" role="status"
        :title="`Assumes one boil per item, at ${ASSUMED_FUEL_PER_BOIL_G} g per boil.`">
        <SvgIcon :icon="IconCalculator" class="item__poplineicon" aria-hidden="true" />
        ~{{ item.qty * ASSUMED_FUEL_PER_BOIL_G }} g fuel for {{ item.qty }} {{ item.qty === 1 ? "boil" : "boils" }}
      </p>
    </template>
  </div>
</template>

<style scoped lang="scss">
/* anchored to the trigger, not the viewport: the point of the popover is that it
   opens where you were already looking. Right-aligned so it can't push the row's
   action cluster off a narrow screen. */
.item__pop {
  /* The popover's own padding, and the basis for its inner corners. --popover-item-radius
     (controls.scss) assumes --space-2 of padding; this surface uses more, so it re-derives
     the inner radius from its OWN padding rather than inheriting a value that would leave
     the field's corners rounder than the gap around them. */
  --pop-pad: var(--space-3);
  --pop-inner-radius: calc(var(--radius-4) - var(--pop-pad));
  /* The height of a control in the card. The worn stepper is as tall as the icon
     buttons at its ends, which a coarse pointer grows to --touch-target (controls.scss); the
     calorie field takes the same figure, so it is the stepper's height on every
     pointer rather than a text line's. */
  --pop-ctl-h: var(--icon-btn);
  @media (pointer: coarse) {
    --pop-ctl-h: var(--touch-target);
  }

  position: absolute;
  top: calc(100% + var(--space-1));
  /* under the middle of the ring, slid by --menu-shift (the name .menu__list--center
     reads) when that would leave the window (useMenuPlacement). `translate`, so it composes
     with the enter's transform; it grows from the middle of the edge that faces the ring. */
  left: 50%;
  translate: calc(-50% + var(--menu-shift, 0px)) 0;
  transform-origin: top center;
  z-index: var(--z-menu);
  display: grid;
  gap: var(--space-2);
  padding: var(--pop-pad);
  /* one width whatever is chosen, set by the three options on one line, so the card
     doesn't change size under the pointer as the choice moves */
  width: 15rem;
  /* air under the card when the page scrolls to keep a grown one in view (keepPopInView) — without it the card lands flush on the window's edge */
  scroll-margin-block: var(--space-2);
}
/* flipped when the row sits too close to the viewport floor (measured on open:
   useMenuPlacement) */
.item__pop.is-above {
  top: auto;
  bottom: calc(100% + var(--space-1));
  transform-origin: bottom center;
}
/* THE CHOICE: base · worn · consumable, as the app's own tabs — the mode bar's chip
   (.modebar__opt, atoms/modebar.scss), the way the share panel's two tabs wear it. No
   track and no outline: the chosen one takes --background-selected, the one tone for
   "this is the one that's on" (the row's own mark included, so the mark and the option
   that set it agree), and the others answer the pointer with the mode bar's wash. The
   chip brings its height, its foregrounds, the wash, the plate, the inward focus ring and
   the touch hit area; what's below is where an option here differs from one in the bar. A
   segmented track was built first and was the only one of its kind (Ryan, 2026-11-25: "can we
   use existing tab designs"). */
.item__classes {
  display: flex;
  gap: var(--space-half);
}
.item__classopt {
  /* the three share the card's width by their words, not equally ("Consumable" is
     twice "Base"), each growing by its share so the row ends on the card's padding
     edge; the word centres in what it is given */
  flex: 1 1 auto;
  justify-content: center;
  /* the card's concentric corner, like the well and the stepper under it, and the
     strong weight — both as the share panel's tabs take them */
  border-radius: var(--pop-inner-radius);
  font-weight: var(--font-weight-semibold);
}
/* Every line in the popover starts on the card's padding edge — the switch row, the
   labels, the field's box and the derived line all share it. An earlier version
   inset the labels to meet the field's TEXT, which was wrong twice over: the field's
   number is right-aligned so there is no left text edge to meet, and the field's BOX
   is the dominant vertical line, so indenting past it just read as two ragged edges. */
.item__poplabel {
  line-height: var(--leading-none);
  white-space: nowrap;
}
/* the worn count's row: the stepper takes what "All" leaves, so the row ends on the
   card's padding edge like the choice above it (Ryan, 2026-11-25, on the chips this
   replaced: "make all span wider to fix the internal padding") */
.item__splits {
  display: flex;
  gap: var(--space-1);
}
/* The stepper is the row's quantity control (.item__qty--step) on the card's ground:
   ONE box holding − n +, so the three read as a single control beside "All" rather than
   as three more chips. Its ground is the chip's and the kcal well's — an amount of foreground
   (see .item__split below). The figure carries no box of its own inside it, for the
   reason the row's doesn't: bare and centred, it is the stepper's value, not a third
   control between two. */
.item__wornstep {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  border-radius: var(--pop-inner-radius);
  background: var(--background-field);
}
.item__wornbtn {
  flex: none;
  border-radius: var(--pop-inner-radius);
}
.item__wornfield {
  flex: 1 1 0;
  min-width: 0;
  width: 0;
  text-align: center;
}
/* The chip's ground is AN AMOUNT OF FOREGROUND, the well's two (.well,
   atoms/controls.scss): 8% at rest, 10% under the pointer — the same pair the kcal field
   takes in the popover beside this one, so the two cards' grounds agree. It drew them in
   --background-secondary and --background-tertiary, page tones on a floating card: 1.10:1
   at rest on the light popover, and in dark --background-tertiary WAS --surface-1, so
   pointing at a count erased its chip. Not --background-selected: that is the tone for
   ON, and here on is the inverted chip below. */
.item__split {
  min-width: var(--icon-btn);
  min-height: var(--icon-btn);
  padding-inline: var(--space-2);
  border-radius: var(--pop-inner-radius);
  background: var(--background-field);
  color: var(--foreground-secondary);
}
/* pointer-gated — it paints (see the note on .btn:hover, controls.scss) */
@media (hover: hover) and (pointer: fine) {
  .item__split:hover {
    background: var(--background-field-focus);
    color: var(--foreground-primary);
  }
}
/* .field is deliberately borderless — it lives in the row grid, where a box per cell
   would be pure noise. On a floating surface that reasoning inverts: with nothing
   around it the number reads as printed text, not as something you can type into.
   So the field declares itself here, and only here.
   A FILL rather than a border does it: --surface-1 is the brightest tone on the
   page, so a well sunk into it reads as "type here" at a glance, where a hairline
   rectangle has to be looked at to be seen.
   That fill is the .well atom (atoms/controls.scss), worn in the markup: an amount of
   foreground, which composites over the card, where the --background-secondary this used
   sat at 1.10:1 on it. Focus is the atom's too, the ground deepening a step and nothing
   drawn round it — the one focus every contained field on a floating surface takes (the
   trail panel's fields, the searches, the paste boxes). This one used to swap to
   --background-tertiary and add a hairline ring; the ring was standing in for a deepening
   that couldn't show, since --background-tertiary was the card's own colour in dark. Only
   the geometry is this field's — the transparent edge included: it is part of the box's
   size, and under forced colours, where fills are stripped, it is repainted and is all
   the field has. */
.item__popinput {
  /* the worn stepper's height, so the two cards' one control each measure the same:
     --pop-ctl-h is an icon button's box, which is what sets the stepper's (.item__pop) */
  min-height: var(--pop-ctl-h);
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--pop-inner-radius);
}
.item__popline {
  display: flex;
  align-items: center;
  gap: calc(1.5 * var(--space-1));
}
/* md, the scale's glyph for 16px text, which is what these lines are set in. It was
   sm, the step for 14px text, and read as a speck beside the figure (Ryan, 2026-11-25:
   "calc icon seems small here"). */
.item__poplineicon {
  flex: none;
  color: var(--foreground-tertiary);
}
/* On a phone the figure is a text line inside the stepper, whose buttons set its height. */
@media (max-width: $bp-stack) {
  .item__wornfield {
    min-height: 0;
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
}
</style>
