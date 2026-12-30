<script setup lang="ts">
// The shortcuts the editor never told you about.
//
// Every one of these already existed and was reachable only by accident. Arrowing a
// weight, arrowing a grip, Escape mid-drag — all shipped as quiet refinements on
// controls that look like they do nothing but what they say, and nobody finds a
// keystroke by hovering. Alt-drag is the one that forced the issue: a gesture whose
// whole point is saving a power user twenty repetitions is worthless if the power
// user never learns it exists.
//
// A SHEET, not a settings screen. Nothing here is configurable and nothing here is
// new — this is a reference for behaviour that is already true, which is why it
// reads as a table and closes with a button.
//
// The list is deliberately short. Everything on it is something the app really does
// and a reasonable person would never guess; standard widget behaviour (Tab, Escape
// closing a dialog, arrowing a radio group) is left off, because a reference padded
// with things you already know is one you stop trusting.
defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

// "⌥" on a Mac, "Alt" elsewhere. A sheet that exists to make an unguessable gesture
// findable cannot name a key the reader's keyboard doesn't have — see app/utils/platform.
const ALT = altKeyLabel();

// `mod` is the key HELD while `keys` are pressed, rendered with a "+" between the two
// halves and nothing between the keys themselves — because ↑ and ↓ are one control,
// not two shortcuts, and "Shift + ↑ + ↓" would be a chord nobody can play.
interface Row {
  mod?: string;
  keys: string[];
  what: string;
}
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "An item",
    rows: [
      // "drag" alone was not enough: the row is mostly text fields, so the ⋮⋮ handle is
      // the only thing that starts a drag — and the first person to try this reached
      // for the row body and concluded the feature was broken. The arrow-key entry
      // below already said "on the drag handle"; this one has to as well.
      { mod: ALT, keys: ["drag"], what: "Duplicate an item from its ⋮⋮ handle. The copy lands where you drop it, with everything on it" },
      { keys: ["↑", "↓"], what: "In a weight field, nudge the weight in that item’s own unit" },
      { mod: "Shift", keys: ["↑", "↓"], what: "Nudge the weight ten steps at a time" },
      { keys: ["↑", "↓"], what: "On the drag handle, move an item (or a folder) one place" },
    ],
  },
  {
    title: "While dragging",
    rows: [
      { keys: ["Esc"], what: "Cancel the drag. Nothing moves" },
      // the non-obvious half of the copy gesture, and the reason it earns a second
      // line: the modifier LATCHES, so you needn't still be holding it at the drop
      { keys: [ALT], what: "Drop a copy instead of moving. Let go before the drop to move after all" },
    ],
  },
  {
    title: "Naming an item",
    rows: [{ keys: ["↑", "↓"], what: "Move through the suggestions; Enter takes the highlighted one" }],
  },
];
</script>

<template>
  <BaseModal :open="open" label="Keyboard shortcuts" @close="emit('close')">
    <h2 class="t-label panel__title">Keyboard shortcuts</h2>

    <div class="keys">
      <div v-for="g in GROUPS" :key="g.title" class="keys__group">
        <p class="t-label t-muted keys__title">{{ g.title }}</p>
        <dl class="keys__list">
          <template v-for="(r, i) in g.rows" :key="i">
            <dt class="keys__keys">
              <template v-if="r.mod">
                <kbd class="keys__kbd">{{ r.mod }}</kbd>
                <span class="keys__join" aria-hidden="true">+</span>
              </template>
              <kbd v-for="k in r.keys" :key="k" class="keys__kbd">{{ k }}</kbd>
            </dt>
            <dd class="keys__what">{{ r.what }}</dd>
          </template>
        </dl>
      </div>
    </div>

    <!-- Not a keystroke, but the same kind of thing: true, useful, and invisible
         unless somebody says it out loud. One line, and only one — a shortcut sheet
         that starts collecting tips stops being a shortcut sheet. -->
    <p class="t-muted keys__note">
      A weight field also takes its unit: type <em>32.5 oz</em> on a gram list and that item keeps ounces.
    </p>

    <div class="dlg__actions">
      <button type="button" class="btn btn--primary" @click="emit('close')">Close</button>
    </div>
  </BaseModal>
</template>

<style scoped>
/* Two columns, keys then meaning, on ONE grid for the whole sheet, so every row's
   description starts at the same x in every group. Each group had a grid of its own
   with an auto key column, and the descriptions stepped left and right from one group
   to the next. The groups and their lists are SUBGRIDS of it: a <dl> whose dt/dd are
   grid items directly, which is what keeps the pairing in the markup where a screen
   reader can still hear it. The key column is auto so it takes only what the widest
   chord on the sheet needs. Without subgrid each group keeps its own two columns, as
   before. */
.keys {
  display: grid;
  grid-template-columns: auto 1fr;
  /* the dialog's own gap between its blocks, which the groups were */
  gap: var(--space-4);
}
.keys__group,
.keys__list {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: baseline;
  gap: var(--space-2) var(--space-4);
}
@supports (grid-template-columns: subgrid) {
  .keys__group,
  .keys__list {
    grid-template-columns: subgrid;
  }
}
.keys__title {
  grid-column: 1 / -1;
}
.keys__keys {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
}
.keys__join {
  color: var(--foreground-tertiary);
}
.keys__what {
  color: var(--foreground-secondary);
}
/* the key cap: the row's own quiet chrome — a hairline box on the raised surface,
   sized off the small text so a chord doesn't stand taller than the line beside it */
.keys__kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.6em;
  padding-inline: var(--space-1);
  font: inherit;
  /* …then one step down, which is what the line above this rule is about. The cap is a
     BOX, not a word: at --text-base its 1.4 leading plus 0.1em of padding and a 1px edge
     measures 27.6px, and it sits in a 24px description line — so every chord stood the
     row 3.6px taller than the text it annotates, which is the thing the comment above
     says this rule exists to prevent. At --text-chrome the box is 24.4px and the row is
     the line. (It asked for --text-sm, a token this app has never had; #289 removed the
     dead declaration on the reasoning that a <kbd> should match its surrounding line,
     which is right for one set inline in a sentence — every <kbd> here is a <dt> in the
     key column of a <dl>, and none of them is.) */
  font-size: var(--text-chrome);
  line-height: var(--leading-tight);
  color: var(--foreground-primary);
  background: var(--background-secondary);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-1);
}
.keys__note em {
  font-style: normal;
  color: var(--foreground-primary);
}
</style>
