<script setup lang="ts">
import { IconBug, IconCircleMinus, IconFileArrowLeftIn, IconKeyboard, IconSafeSimple, IconSquareDottedBehindSquare, IconTrashCan, IconUserAdd, IconWeight } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { SITE_LINKS } from "~/utils/siteLinks";

// The editor's ⋯ menu — the list of actions, NOT the button that opens it. The
// trigger stays in the toolbar (GearEditor), where it is one glyph on the first
// load; everything behind it lives here, in a chunk fetched when the pointer first
// reaches the button (GearEditor's `warmMenu`) or, failing that, on the first tap —
// ~5 KB brotli over five files, one round trip. The round trip comes BEFORE the
// enter transition, not under it: an async component resolves, then mounts, then
// its <Transition appear> plays, which is why the hover warm-up exists. The service
// worker precaches the chunk for every visit after — the same contract the sharing
// panel beside it and every dialog in the editor already have.
//
// The split is the bundle ratchet's own rule — nothing that only runs on one
// interaction belongs on the load before it — applied to a surface that had
// escaped it: the rows below carry their glyphs and the two rows of the foot, every
// byte of it on
// the editor's first load for a menu most visits never open. Priced the way the
// lazy checkbox in scripts/bundle-budget-ledger.md was, and it comes out the other
// way: a chunk boundary costs ~0.3 KB, this body is ten times that (measured: the
// first load 151.1 → 147.8 KB brotli with this split alone).
//
// State lives with the caller — the parent owns `open` (its dismiss contract, its
// mutual exclusion with the sharing menu, the tooltip that stands down) and every
// action is an emit, so the rows here are a table and nothing else: a row is one
// entry, not a hand-written <li> plus a case in a dispatch switch (the argument
// ReadonlyMenu already makes for the read views' twin of this menu).
const props = defineProps<{
  open: boolean;
  /** the first-run screen: nothing to duplicate yet, so that row stands down */
  firstRun: boolean;
  /** a list with a share code — the foot only ends a list that exists */
  saved: boolean;
  /** opened by a claimed code rather than an edit link: Forget is a device act, and
   *  a claimed open has no registry row to drop */
  openedByCode: boolean;
  /** the list holds gear My Gear doesn't, and there's an account to put it in */
  gearToAdd: boolean;
  /** the Trip tab is showing, whose calories your weight feeds */
  planning: boolean;
}>();

/** the rows' events — the table below names one per row, and the foot two more */
type MenuEvent = "people" | "add-gear" | "duplicate" | "import" | "weight" | "shortcuts" | "feedback";
type FootEvent = "forget" | "delete";
// call signatures rather than the object form, so that one overload takes a row's
// event as the UNION the table stores — `emit(a.event)` needs that; the object form
// types each name as its own overload and a union matches none of them
const emit = defineEmits<{
  (e: "close"): void;
  (e: MenuEvent | FootEvent): void;
}>();

// NO EXPORT HERE. It was a fold-out in this menu, a glyph away from the links, so the
// two ways of sending a list sat on two surfaces. It lives in the sharing panel now,
// on a tab beside the links, under a card that offers the link first.

// EVERY ROW LEADS WITH A GLYPH. It was words alone until the foot grew two rows that
// needed marks to tell them apart, which left the menu looking like two kinds of list
// stacked on each other.
//
// Import keeps the mirror of the sharing panel's Export mark (FileImport against
// FileExport): the same door in two directions, now on two surfaces, and the glyphs
// should say so before the words do.
// `hidden` keeps an action out of the menu while pressing it would do nothing worth
// doing: an unsaved, empty draft has nothing to duplicate, and a row that makes an
// empty copy is worse than no row (inert controls are absent, not dimmed).
interface MenuAction {
  label: string;
  icon: typeof IconUserAdd;
  event: MenuEvent;
  hidden?: () => boolean;
}
const MENU_ACTIONS: MenuAction[] = [
  // The crew's door BEFORE anyone is named — the chips row carries its own manage
  // button, but that row only exists once someone is on the list, so without an
  // entry here a fresh list has no way in. Short, and not just for the voice: this
  // row's label sets the menu's width once it passes "Duplicate this list", and
  // .menu__item's icon has nothing pinning its size, so a long one squeezed the
  // glyph to sub-pixel while the text took the room. No ellipsis either — it opens
  // a dialog like "Import a list…", but it reads as the plain act it is.
  { label: "Add people", icon: IconUserAdd, event: "people" },
  // The list's gear into My Gear, through a chooser. A list never adds to My Gear on
  // its own, so this is the whole-list way in beside each row's own Save, and it wears
  // that button's glyph: one action, one mark. It acts on the list you're looking at
  // and goes nowhere, so it sits with People, above the run that makes another list.
  // Absent while there's nothing to add (all of it is in My Gear, or no account).
  { label: "Add to My Gear…", icon: IconSafeSimple, event: "add-gear", hidden: () => !props.gearToAdd },
  // …and everything below it makes ANOTHER list: a copy of this one, or one read out
  // of a file. Duplicate/Import are one run for that reason — People leads the menu
  // instead because it acts on the list you are looking at, and doesn't navigate away
  // (with Add to My Gear, the one other row that does neither).
  //
  // A blank "Create a list" used to open that run, and it was the same newList() the
  // switcher's footer row calls. Two doors to one act, a toolbar apart. The switcher
  // keeps it: that card is where the lists you already have live, so "and one more"
  // belongs under them rather than filed with import and export. This menu is what
  // you do TO a list; the switcher is which list you're in. (That only works because
  // the switcher now appears at ONE list rather than two — see ListMenu. Below that
  // threshold it wasn't on screen at all, and dropping this row would have stranded a
  // one-pack visitor with no way to start a second.)
  // NOT a clipboard mark, however well one would fit the word "copy". The sharing
  // panel's copies are genuine clipboard writes, and so is the Copy01 pair of sheets
  // that ListHead puts on its Copy button — this row is the odd
  // one out, minting an independent list and navigating you into it. That is the
  // argument ReadonlyMenu.vue already makes for calling it "Duplicate" and not
  // "Copy"; the glyph is read first, so it has to agree or it spends the label.
  // The plus is what carries it: "another one of these", still legible at 14.
  { label: "Duplicate this list", icon: IconSquareDottedBehindSquare, event: "duplicate", hidden: () => props.firstRun },
  // Import stays a plain row. It has exactly ONE entry point — the modal, which
  // offers the file and the LighterPack link side by side — and a disclosure holding
  // a single item is a click that reveals nothing you couldn't have been shown. It
  // also forced a label long enough to set the whole menu's width.
  { label: "Import a list…", icon: IconFileArrowLeftIn, event: "import" },
];
// Help and site destinations live together, away from list operations and the
// destructive pair. The editor has no footer; the sticky toolbar keeps them in reach.
//
// The shortcuts sheet stands down on a touch device: it lists keys a phone doesn't
// have, so the row led to a page of things you can't press. `pointer: coarse`
// (coarsePointer, utils/platform) is the same test that grows the icon buttons to
// --touch-target, so "phone" means one thing here. A tablet with a keyboard attached
// loses the row and keeps the sheet — `?` still opens it.
const touch = coarsePointer();
const SITE_ACTIONS: MenuAction[] = [
  // Your weight, for the Trip tab's calories: about you and this device rather than the
  // list, so it leads the foot, and only while the Trip tab is showing, the one place it
  // changes anything (BodyWeightModal)
  { label: "Your weight…", icon: IconWeight, event: "weight", hidden: () => !props.planning },
  { label: "Keyboard shortcuts", icon: IconKeyboard, event: "shortcuts", hidden: () => touch },
  { label: "Send feedback…", icon: IconBug, event: "feedback" },
];
// Help, About and Legal sit beside them: links, not events, since they go somewhere
// rather than do something to the list. The table is utils/siteLinks, which My Gear's
// menu reads too.
// what the menu renders: the rows a state hides (Duplicate on the first-run screen)
const menuActions = computed(() => MENU_ACTIONS.filter((a) => !a.hidden?.()));
const siteActions = computed(() => SITE_ACTIONS.filter((a) => !a.hidden?.()));

// Close BEFORE the action runs, matching the dispatch order the rows have always had.
function act(event: MenuEvent | FootEvent) {
  emit("close");
  emit(event);
}
</script>

<template>
  <!-- `appear`: on a tap with no hover before it, this component is Lazy-mounted on
       the first open (already open), so without it the first reveal would snap where
       every later one eases — the same reason BaseModal carries it. -->
  <Transition name="menu" appear>
    <MenuList v-if="open" class="editor__actions" aria-label="More actions">
      <!-- Close BEFORE the action runs, matching the old dispatch order. -->
      <li v-for="a in menuActions" :key="a.label" role="none">
        <button type="button" role="menuitem" class="menu__item" @click="act(a.event)">
          <SvgIcon :icon="a.icon" aria-hidden="true" />
          {{ a.label }}
        </button>
      </li>
      <!-- The site foot: help, then the two pages the editor's footer used to carry
           before it had none (main #376). Ruled off from the list operations above
           by the shared .menu__foot, and from the destructive pair below by the next. -->
      <li role="none" class="menu__foot">
        <button
          v-for="a in siteActions"
          :key="a.label"
          type="button"
          role="menuitem"
          class="menu__item"
          @click="act(a.event)"
        >
          <SvgIcon :icon="a.icon" aria-hidden="true" />
          {{ a.label }}
        </button>
        <NuxtLink v-for="l in SITE_LINKS" :key="l.to" :to="l.to" role="menuitem" class="menu__item" @click="emit('close')">
          <SvgIcon :icon="l.icon" aria-hidden="true" />
          {{ l.label }}
        </NuxtLink>
      </li>
      <!-- Deleting this list, last and under a hairline. Not one of the rows
           above it: everything there makes, copies or moves a list, and this
           one ends it — the same reason ListMenu rules "New list" off its list
           of lists. A rule earns its keep between two KINDS of thing.
           Red, and red at rest rather than only under the pointer — the
           colour is there to be read before you reach for it. It is the
           port of the design system's .ds-menu__item--danger, down to the
           plate washing the row in its own hue (see the style). -->
      <li v-if="saved" role="none" class="menu__foot">
        <!-- Gentler first. The two escalate — off this device, then off the
             internet — and reading them in that order is what makes the
             second one land as the bigger of the pair rather than as
             another way to do the first.
             Forget is a device act — it drops this browser's registry row
             and copy — so a claimed open (which has neither) doesn't offer
             it; Delete works either way in (session or token). -->
        <button
          v-if="!openedByCode"
          type="button"
          role="menuitem"
          class="menu__item"
          @click="act('forget')"
        >
          <SvgIcon :icon="IconCircleMinus" aria-hidden="true" />
          Forget this list
        </button>
        <button
          type="button"
          role="menuitem"
          class="menu__item editor__delete"
          @click="act('delete')"
        >
          <SvgIcon :icon="IconTrashCan" aria-hidden="true" />
          Delete this list
        </button>
      </li>
    </MenuList>
  </Transition>
</template>

<style scoped lang="scss">
/* A short phone can't show the whole menu. Keep all links and actions reachable. */
.editor__actions {
  max-height: calc(100svh - var(--space-8));
  overflow-y: auto;
  overscroll-behavior: contain;
}
/* The shared .menu__foot (controls.scss) separates list, site, and destructive
   actions. Its rule spans the same width as a row's hover. */
/* THE ONE COLOURED ROW IN THE CHROME. It was --foreground-tertiary with the trash glyph
   doing the distinguishing, on the monochrome rule in tokens.scss; it now spends
   --danger, and the token's comment has been widened to say so rather than left asserting
   a rule this breaks.
   The colour is here to be read BEFORE you touch it — a row that only turns red once
   you're on it has already let you arrive. That is the design system's argument for
   .ds-menu__item--danger, and this is its port.
   Its hover and focus wash is mixed from its own red rather than the neutral foreground
   (below), so a grey fill under red text can't say "a row like the others".
   No hover deepen. The wash is the state — moving the foreground as well would say two
   things about one event, and there is nowhere darker for red to go that doesn't
   read as a different colour. */
/* ...and forgetting stays in plain foreground. It is not a lesser action — it takes the
   default row colour, not the quiet one — it just isn't the irreversible one, and
   red is what this menu reserves for that. */
.editor__delete {
  color: var(--danger);
  /* --background-hover's amounts, mixed from this row's own colour (currentColor) */
  --delete-wash: light-dark(
    color-mix(in oklab, currentColor var(--background-hover-opacity), transparent),
    color-mix(in oklab, currentColor var(--background-hover-opacity-dark), transparent)
  );
}
.editor__delete:focus-visible {
  background: var(--delete-wash);
}
@media (hover: hover) and (pointer: fine) {
  .editor__delete:hover {
    background: var(--delete-wash);
  }
}
</style>
