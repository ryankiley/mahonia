<script lang="ts">
import { IconBackpack, IconFashion } from "~/icons/central";
import type { InjectionKey, Ref } from "vue";
import type { Item as ItemT, ListSnapshot as ListT } from "~~/shared/types";

export type Folds = Record<"folder" | "nest", (id: () => string) => { collapsed: Ref<boolean>; toggle: () => void }>;

// What ReadonlyGear works out ONCE per snapshot for every row, reached by inject
// rather than threaded down as props (the editor's rows take theirs the same way, from
// keys of their own: these pages must not import that graph). As props the four passed
// through the folder, which read none of them, and through each group row to its
// children; and a prop that is a fresh Map whenever the viewer changes unit or filter
// re-renders every row it passes through. Injected, a row subscribes to a table only where it looks something up.
//  • the list as the viewer sees it: their unit, their person filter's rows
//  • children grouped by parent id, one groupItemsByParent pass, so a row doesn't
//    re-scan the item array for its children
//  • the rows kept on screen only as a label for a matching child, under a person
//    filter (useReadonlyList computes the set). Such a row's own line is not in the
//    page's totals, so it prints no weight; the editor blanks the same cell in CSS,
//    which is the only way it can, since no row there sees the filter.
//  • the rows whose variant shows on the sub-line under the name: the same product
//    held in two variants, where the variant is what tells them apart
//    (shared/variantShown). Every other row's sub-line carries the gear type and note
//    alone; the name line is brand + product always.
export const READ_ROWS: InjectionKey<{
  list: Readonly<Ref<ListT | null>>;
  childrenByParent: Readonly<Ref<Map<string, ItemT[]>>>;
  contextOnlyIds: Readonly<Ref<ReadonlySet<string> | undefined>>;
  variantShownIds: Readonly<Ref<ReadonlySet<string>>>;
  /** Where folders and groups keep whether they're closed: the editor's own memory, on your
   *  own list. Absent on a share link, where every visit starts open and nothing is kept. */
  folds?: Folds;
  /** The row says what the editor's row says, which it turns into in place: how many, and
   *  what one weighs. A share link's says what the line comes to. */
  likeEditor?: boolean;
}> = Symbol("readRows");

/** A fold nobody remembers. */
export function localFold(): { collapsed: Ref<boolean>; toggle: () => void } {
  const collapsed = ref(false);
  return { collapsed, toggle: () => (collapsed.value = !collapsed.value) };
}

// one stable empty array for every leaf row — module scope so a large list
// doesn't mint a fresh identity per row
const NO_ITEMS: ItemT[] = [];
</script>

<script setup lang="ts">
import { SvgIcon } from "~/utils/icon";
import { personColor } from "~~/shared/people";
import type { Classification, Item } from "~~/shared/types";
import { effectiveClassificationInFolder, formatKcal, formatWeight, isBareGroup, groupLineMg, splitWornQty, rowDisplayKcal } from "~~/shared/weights";
import { isWaterName, itemQtyLabel, waterLiters } from "~~/shared/water";
import { consumableIcon } from "~/utils/itemMarks";

// The share view's row (/s): name (a web-search link via <ItemName search>),
// amount, line weight — and its nested children, rendered the SAME way one level down
// (indented), exactly mirroring the editor. Deliberately its OWN component, not ItemRow
// with a flag — the read pages must not pull the editor graph (autocomplete, drag,
// useGearList, the modals) into their bundle just to render static text.
const props = defineProps<{ item: Item; nested?: boolean }>();
const rows = inject(READ_ROWS)!;
// a row is only ever drawn under the view's own `v-if="list"`
const list = computed(() => rows.list.value!);

/** this row's variant earns its place on the sub-line (a typed one as readily as a
 *  picked one: the rule is about the list, not where the variant came from) */
const variantOnRow = computed(() => rows.variantShownIds.value.has(props.item.id));

/** this row is scaffolding around a match, not one of the filtered person's own */
const isContextOnly = computed(() => !!rows.contextOnlyIds.value?.has(props.item.id));

// Both the effective class and the exception mark need this folder. Resolve it once per
// row rather than searching the folder list for each derived value.
const folder = computed(() =>
  props.item.folderId ? list.value.folders.find((itemFolder) => itemFolder.id === props.item.folderId) : undefined,
);
const effClass = computed(() => effectiveClassificationInFolder(props.item, folder.value));
// one level of nesting: a nested row never renders its own children
const children = computed(() =>
  props.nested ? NO_ITEMS : (rows.childrenByParent.value.get(props.item.id) ?? NO_ITEMS),
);
const isParent = computed(() => children.value.length > 0);
// a group holding nothing of its own — the row's per-unit marks stand down on it
// (shared/weights, one predicate with the editor's row so the two can't drift)
const bareGroup = computed(() => isBareGroup(props.item, isParent.value));
// a group shows its total (own + children); a leaf shows its own line weight
// (`children` holds exactly this row's children, so the sum is O(children))
const isWater = computed(() => isWaterName(props.item.name));
const rowWeightMg = computed(() =>
  rows.likeEditor && !isParent.value && !isWater.value ? props.item.unitWeightMg : groupLineMg(props.item, children.value),
);
// The unit the row was TYPED in, exactly as the editor and the packing view resolve it
// (ItemRow's rowUnit). Without this the same row read "32.5 oz" to the person who wrote
// it and "920 g" to everyone they shared it with — the feature is that a row keeps the
// unit you typed, and a shared list is still that row.
// A GROUP resolves the same way, though nothing was typed on it: there its entryUnit is
// the unit the owner picked for the TOTAL (ItemRow documents the double duty), and a
// group they set to ounces has to read in ounces here too, for the same reason.
const rowUnit = computed(() => props.item.entryUnit ?? list.value.displayUnit);

// The LINE's calories, on the same terms as the line's weight beside it: kcal is stored
// per unit, so this is kcal × qty. The totals bar already shows the list's calorie
// figure to a reader; without this the rows it was added up from stayed silent, and a
// shared food list could show "2,430 kcal" with nothing saying where it came from.
// Gated on the EFFECTIVE class, the same condition computeTotals counts under, so what
// a reader can see and what the total counted never disagree.
// A GROUP shows the calories of the rows inside it (rowDisplayKcal, the rule both
// views render): a day's meals folded into one row still answer "how much food is
// this?" without opening it.
// On the NAME line, where every read row's calories go — not in the class column the
// editor seats a group's in: this row's column is cut for two 16px marks, and the
// figure spilling out of it ran into the weight (measured, 2026-09-05).
const lineKcal = computed(() => rowDisplayKcal(props.item, children.value, list.value.folders));
// A base row with a worn SPLIT counts as worn here exactly as it does in the editor
// (ItemRow's isWorn): the row has something on your body, so the column says so.
const splitWorn = computed(() => splitWornQty(props.item, effClass.value));
const isWorn = computed(() => effClass.value === "worn" || splitWorn.value > 0);

// ---- the CLASS MARK: an exception column, not a decoration ----
//
// The class the row would have said nothing to earn — its folder's default, which is
// what every row in it inherits unless it says otherwise.
const folderDefault = computed<Classification>(
  () => folder.value?.defaultClassification ?? "base",
);
// A mark is drawn only where the row DEPARTS from that. The overwhelmingly common
// list is LighterPack-shaped — a "Worn" folder and a "Consumables" folder — and there
// every row inside inherited, so the column was a run of identical glyphs under a
// heading that already said the word in full. What carries information is the
// exception: the rain jacket filed under Clothing but worn, the stove filed with the
// food. Which is also why base has a glyph of its own here (markIcon) where the
// editor's pair of toggles never needed one — inside a consumable folder, "not food"
// is precisely the departure worth drawing, and it was the one class that had no
// picture to draw it with.
// A SPLIT is always an exception — "1 of 3 worn" is not something a folder can say.
// ...and not on a bare group: its class describes its own line, which is zero, and its
// children take the folder's default rather than its own (effectiveClassification) — so
// the glyph would be a claim about a total it doesn't govern. Mirrors the editor row,
// which drops the two toggles on the same rows — with the same exception: a group
// carrying a class the owner set EXPLICITLY keeps its mark, because their editor still
// shows a control for it and every export still writes it, so a reader who can't see it
// is the only one out of the loop. (The editor's other exception, water's fixed mark,
// needs no counterpart here: this view already draws a mark only where the row DEPARTS
// from its folder, and a water row that departs does so by carrying a stored class —
// which is the clause above. A water row that doesn't shows nothing here as a leaf
// either, so a group behaves exactly as its own children do.)
const groupMarkHidden = computed(() => bareGroup.value && props.item.classification == null);
const showMark = computed(
  () => !groupMarkHidden.value && (splitWorn.value > 0 || effClass.value !== folderDefault.value),
);
// worn wins over the effective class for the picture, so a split reads as the shirt
const markClass = computed<Classification>(() => (isWorn.value ? "worn" : effClass.value));
// The glyph: the shirt, the consumable's own picture (consumableIcon — the one rule the
// editor toggle and /gear read too), or the BACKPACK. Base takes the backpack, and it is
// the app's own word for the class rather than a new one: base weight is what's in the
// pack, which is what the Carried tooltip says in as many words. This row is the one
// place that needs a picture for it — the editor's pair of toggles never did (base is
// both of them unlit) — which is why the backpack is drawn here and not in itemMarks,
// a module on the editor's first load.
const markIcon = computed(() =>
  markClass.value === "worn" ? IconFashion : markClass.value === "consumable" ? consumableIcon(props.item) : IconBackpack,
);
// the hover title, matching the editor's tooltip: a split names its count, since
// "Worn" alone would overstate a row that is mostly in the pack. The word is also the
// label a flattened reader gets (the visually-hidden text in the template).
const markTitle = computed(() =>
  splitWorn.value > 0
    ? `${splitWorn.value} of ${props.item.qty} worn`
    : markClass.value === "worn" ? "Worn" : markClass.value === "consumable" ? "Consumable" : "Base",
);
// A quantity of one is the default — see itemQtyLabel's `hideSingle`. A BARE GROUP
// carries no count in this column at all (`group`): the weight beside it is the group's
// total, which the row's own count is already inside — see itemQtyLabel. Only a bare one,
// because these views heal nothing they render: a group that arrived carrying a real
// count keeps it on screen rather than leaving a total no visible number accounts for.
const qtyLabel = computed(() =>
  itemQtyLabel(props.item, effClass.value, { hideSingle: true, group: bareGroup.value }),
);
// nested groups start OPEN in a shared list, like its folders: a reader sees the stakes
// under the tent without first having to find the chevron (Ryan, 2026-12-15; they had
// started closed, for a compact read). Local + per-view, NEVER persisted, matching
// ReadonlyFolderSection (the owner's editor collapse can't bleed into the share).
const { collapsed, toggle } = rows.folds?.nest(() => props.item.id) ?? localFold();
// The carrier, tagged only on the row that CLAIMS it (a child of a claimed group
// inherits silently — the editor's checklist face draws the same line), from the
// list's own people so the share reads exactly what the owner marked.
const rowPerson = computed(() =>
  props.item.personId ? list.value.people?.find((p) => p.id === props.item.personId) : undefined,
);
</script>

<template>
  <div :data-read-item="item.id">
    <div class="item-row item item--ro">
      <span class="item__roname t-clip" :class="{ 'item__roname--group': isParent }">
        <span class="item__ronametext" :class="{ 't-clip': isParent }"><ItemName :item="item" :group="isParent" search /><span v-if="lineKcal" class="item__class" :class="{ 'item__class--derived': isParent }"> · {{ formatKcal(lineKcal) }} kcal</span><!--
          who carries it — the dot names the person in colour, the hidden text names
          them for flattened readers of this SSR'd page (the class-mark precedent)
        --><span v-if="rowPerson" class="item__carrier"><span class="swatch item__carrier-dot" :style="{ background: personColor(rowPerson) }" aria-hidden="true" /><span class="item__carrier-name">{{ rowPerson.name }}</span><span class="visually-hidden"> carries this</span></span></span>
        <!-- collapse a group of nested items — trails the name like the folder chevron.
             The name text truncates so a long group name never shoves the chevron off. -->
        <NestChevron v-if="isParent" :collapsed="collapsed" :label="item.name || 'group'" @toggle="toggle" />
        <!-- …and how many are behind it, while it is shut. Once a reader folds a group,
             the chevron is the only thing saying anything is in there — a turned-over
             chevron trailing a name reads as punctuation, not as three rows folded
             away. The count goes with
             the chevron rather than into the weight column: it is a fact about the
             control, and it leaves with the rows the moment they're on screen. -->
        <span v-if="isParent && collapsed" class="item__rocount">{{ children.length }}</span>
      </span>
      <!-- `item__qty--split` is what tells the page column this list needs the wider
           amount track (atoms/item.scss): the label grows from "×12" to "×12 · 11 worn"
           and the tight track can't hold it. -->
      <!-- the widening class goes with the LABEL, not with the split: a bare group can carry
           one (qty is not a term in isBareGroup) and prints nothing for it, and the class
           widens the amount track for every row on the page -->
      <span v-if="rows.likeEditor" class="t-num item__roqty">
        <template v-if="isWater || !bareGroup"><span class="item__roqtynum" :class="{ 'item__roqtynum--one': !isWater && item.qty === 1 }">{{ isWater ? waterLiters(item.unitWeightMg * item.qty) : item.qty }}</span><span class="t-muted item__roqtyunit" :class="{ 'item__roqtyunit--times': !isWater }">{{ isWater ? "L" : "×" }}</span></template>
      </span>
      <span v-else class="t-num t-muted item__roqty" :class="{ 'item__qty--split': splitWorn && !bareGroup }">{{ qtyLabel }}</span>
      <!-- separate the qty and weight columns in the TEXT stream. On screen they're
           distinct grid cells, but flattened text (crawlers, LLMs, plain scrapers of
           this SSR'd share page) concatenates "×3" + "510" into "3510" — reading the
           weight an order of magnitude heavy. A visually-hidden delimiter keeps them
           apart for those readers with no visual change (position:absolute → takes no
           grid cell). It still earns its place now that a bare "×1" is blanked above:
           the cell is empty, not absent, and an empty cell abuts the weight just the
           same in a flattened stream. -->
      <span class="visually-hidden"> · </span>
      <!-- the zero placeholder keeps the unit slot, empty. Without it the dash hung off
           the cell's own right edge — 20px right of where every number in the column
           stops, since a number ends where the 2ch unit slot begins. It is standing in
           for the number, so it belongs in the number's place. -->
      <span class="t-num item__roweight" :class="{ 'item__roweight--derived': isParent || (rows.likeEditor && isWater), 'item__roweight--alone': rows.likeEditor ? bareGroup && !isWater : !qtyLabel }"><template v-if="isContextOnly" /><template v-else-if="rowWeightMg > 0">{{ formatWeight(rowWeightMg, rowUnit, { withUnit: false }) }}<span class="t-muted item__wunit">{{ rowUnit }}</span></template><template v-else>—<span class="item__wunit" /></template></span>
      <!-- CLASSIFICATION — a shirt for worn, a cookie for consumable (a droplet when
           the consumable is water), a backpack for a base row that has departed from a
           classed folder. See `showMark`: the mark is drawn only where the row differs
           from its folder's default, so this column holds the exceptions rather than a
           run of the same glyph under a heading that already said the word.
           A BARE GLYPH, not the editor's lit chip. There the ground is the ON state of
           a toggle button; here nothing is pressable, so the same filled pill was a
           button-shaped thing that did nothing when you pressed it — most obviously on
           a phone, where it floats alone at the row's right edge as a 44px disc. The
           picture is the whole mark now, and it sits on the row's baseline with the
           text it qualifies instead of centred against the row's full height.
           The word survives as the mark's hidden label, so flattened text (crawlers,
           LLMs, plain scrapers of this SSR'd share page) still reads "· worn" exactly
           where it always did. -->
      <span class="item__roclass">
        <span v-if="showMark" class="item__romark" :title="markTitle">
          <SvgIcon :icon="markIcon" aria-hidden="true" />
          <!-- a SPLIT already reads "×3 · 1 worn" in the amount cell, so a second
               "worn" here would only say it twice -->
          <span v-if="!splitWorn || rows.likeEditor" class="visually-hidden"> · {{ markTitle.toLowerCase() }}</span>
        </span>
      </span>
      <!-- the sub-line: the gear type (a quiet upright label, "Tent"/"Trail runners"), then
           the variant where the list holds the product in two variants (variantOnRow, the
           same place the editor keeps it), then the owner's note, the last two in the
           italic caption voice. Any may be absent; each dot belongs to the part after it,
           so whatever comes first opens the line without one. -->
      <p v-if="item.commonName || variantOnRow || item.description" class="item__rosub">
        <span v-if="item.commonName || variantOnRow" class="item__rotype"><span v-if="item.commonName" class="item__rogtype">{{ item.commonName }}</span
        ><span v-if="variantOnRow" class="item__rovariant">{{ item.commonName ? " · " : "" }}{{ item.variant }}</span></span
        ><span v-if="item.description" class="item__ronote"><span v-if="item.commonName || variantOnRow" class="item__rodot">{{ " · " }}</span>{{ item.description }}</span>
      </p>
    </div>
    <!-- nested items: the same read row, indented one level (their weights sum into the
         group total shown above). Open by default in the share view. -->
    <div v-if="isParent" class="nestcollapse" :data-collapsed="collapsed || null">
      <div class="ro-nest nest-block">
        <ReadonlyItemRow v-for="child in children" :key="child.id" :item="child" nested />
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.item--ro {
  /* the grid scaffold (display / columns / align / gap) is the shared .item-row base
     (atoms/item.scss); the read row only feeds it the read column token. baseline align
     is the base default, so nothing else to set here.
     vertical padding comes from the row wrapper (.folder__items > *) so the rule lines
     between top-level items sit at a consistent rhythm. NESTED rows are spaced instead
     by .nest-block's own gap (atoms/item.scss) — deliberately, so a nested group reads
     as one quiet block rather than as more ruled rows. */
  --row-cols: var(--item-cols-ro);
  /* ROW gap 0, column gap the shared --item-gap: the sub-line below the name is a grid
     row here, so the row gap IS the caption gap — and any of it puts the sub-line
     further under the name than the editor does (there the caption hangs off the name
     field, whose own dead space is what the tuck cancels). At 0 the two line boxes meet,
     so the caption sits exactly one line under the name in read + edit alike. */
  --row-gap: 0 var(--item-gap);
}
/* the name cell clips to one line (.t-clip, on the element); the mobile rule below
   lets it wrap again */
/* a GROUP (parent) row: the name + trailing collapse chevron, mirroring the editor's
   ItemRow / a folder header. The name is a link so it hugs its text naturally. */
.item__roname--group {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  overflow: visible;
}
/* the name text truncates within the group flex so a long name never pushes the
   chevron off the row edge (the chevron is flex:none, always kept). .t-clip goes on
   the text span for a GROUP only: a leaf name's clip is the cell's own, and its mobile
   rule (below) has to be free to wrap it. */
/* the collapse chevron button + its rotate + touch tap target are the shared
   .item__nestcollapse / .item__nestchev recipe in atoms/folder.scss (one recipe with
   the folder header's), so a group chevron looks the same in the editor and the share
   views. */
/* the read-only name is a web-search link (look up / buy the gear) — see ItemName.vue,
   which owns the dotted underline + search icon so the underline wraps only the product
   name, not the variant. */
/* a group's total is a sum of the rows inside, not a weight of its own: italic, the
   editor's voice for a derived figure (ItemRow's read-only weight), so the two views
   agree on what a total looks like */
.item__roweight--derived,
.item__class--derived {
  font-style: italic;
}
/* The classification cell — one mark wide, because a row is worn OR consumable OR a
   departed base and never two at once (one field), so there is never a second mark to
   reserve for. The track is still --icon-btn, so the mark lands at one x down the
   whole page; the glyph is centred in it.
   ON THE BASELINE, with the numbers beside it. The old chip had to be centred against
   the row's full height instead: at 32px its box lined its TOP up with the figures and
   left the glyph sitting high, which on a phone became a disc floating in the row's
   dead space. A bare glyph has no such box to fight, so the mark can sit on the text
   line like everything else in the row. A `block` cell (not flex) is what gives it a
   line box to sit on — a flex container has no text baseline of its own. */
.item__roclass {
  display: block;
  text-align: center;
}
/* NO .item__mark ground. In the editor that lit pill is the ON state of a toggle
   BUTTON; a read row has no toggles, so the same pill drew a button-shaped thing that
   did nothing when pressed. The picture is the whole mark, one foreground step down from the
   figures beside it: the class qualifies the row, the weight is what the row is for.
   `vertical-align` drops the glyph off the baseline until its optical centre sits on
   the figures' — an <svg>'s own baseline is its bottom edge, so left alone it perches
   ON the text line rather than straddling it. This works where the carrier tag's old
   0.04em did not (see atoms/item.scss) because the mark is an inline-level box in a
   `block` cell; vertical-align has no effect on a flex item, which is what that one
   was. The drop holds the glyph's middle 0.375em above the baseline, which lands it on
   the weight figures' to the pixel at the row's base size (measured at 16px as
   -0.125em, the same thing then); stated against --icon so it holds whatever size the
   glyph is. */
.item__romark {
  --icon-slot: 1; /* the marks stack down the list */
  display: inline-flex;
  color: var(--foreground-secondary);
  vertical-align: calc(0.375em - var(--icon) / 2);
}
/* how many rows a shut group is holding — the quietest thing on the line (it is about
   the chevron it follows, not about the gear), and gone the moment they're on screen */
.item__rocount {
  flex: none;
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
}
/* the amount and weight cells' nowrap, the weight's right-aligned figure and the unit
   suffix gap (.item__wunit) are shared with the editor's rows — atoms/item.scss */
/* classification reads from its text label, not colour (chrome stays monochrome) */
.item__class {
  color: var(--foreground-secondary);
}
/* the sub-line — a full-width caption line under the row holding the common name and,
   trailing it, the owner's note. Two voices within: the common name is an upright quiet
   LABEL (--foreground-secondary); the note keeps the quietest italic aside voice
   (--foreground-tertiary). */
.item__rosub {
  grid-column: 1 / -1;
  /* no tuck here — the row's own gap is what sets this caption's distance from the name
     (see --row-gap above), unlike the editor's note, which tucks up into its name
     field's dead space */
  color: var(--foreground-tertiary);
}
.item__rogtype {
  color: var(--foreground-secondary);
}
.item__rovariant,
.item__ronote {
  color: var(--foreground-tertiary);
  font-style: italic;
}
/* the carrier tag is the shared .item__carrier atom (atoms/item.scss) — one
   recipe for this row and the editor's faces, per that file's header rule */
/* the nested block's thread-line container is the shared .nest-block atom
   (atoms/item.scss), rendered identically by the editor's ItemRow */

@media (max-width: $bp-stack) {
  /* two-line shape (mirrors the editor's mobile rows): the name takes its own line and
     wraps (never clips), and ×qty + weight sit together on a second line, flush-left —
     instead of the weight stranded out at the far-right margin. */
  .item--ro {
    /* two-line stack via the shared .item-row grid: the name takes row 1, ×qty · weight
       row 2, with the class mark ending that line (cell placements below). Only the
       columns, centre-align + gap change here.
       The mark gets a FIXED last track, so it lands at one x on every row: the two
       tracks before it are content-sized, and a mark that followed them directly would
       start wherever "×3 · 1 worn · 1,588 g" happened to measure — the drift the
       editor's mobile row already had to design out (ItemRow). */
    --row-cols: auto 1fr var(--icon-btn);
    --row-align: center;
    --row-gap: var(--space-1) var(--space-3); /* row-gap · column-gap */
  }
  .item__roname {
    grid-column: 1 / -1;
    grid-row: 1;
    white-space: normal;
    overflow: visible;
  }
  /* a GROUP name gets its own full-width line here (like a leaf name), so let it
     wrap and be fully read — the desktop nowrap/ellipsis (to keep the chevron on a
     fixed-width grid column) isn't needed once the name owns the row */
  .item__roname--group .item__ronametext {
    white-space: normal;
    overflow: visible;
  }
  /* the sub-line (gear type · note) takes the line directly under the name — it is the
     everyday word for that name, so it belongs against it, not under the numbers;
     ×qty · weight · mark drop to the third line. Mirrors the editor's rows. */
  .item__rosub {
    grid-row: 2;
  }
  .item__roqty {
    grid-column: 1;
    grid-row: 3;
  }
  /* the qty/weight cells' compact box metrics are shared with the editor's rows —
     atoms/item.scss */
  .item__roweight {
    grid-column: 2;
    grid-row: 3;
    justify-self: start;
    text-align: left;
  }
  /* with no amount to show (a lone ×1, a bare group) the amount's track is empty but the
     column gap after it isn't, which set the weight a gap in from the name. Spanning the
     amount's track too puts it flush under the name, as the line's design says. */
  .item__roweight--alone {
    grid-column: 1 / 3;
  }
  .item__roclass {
    grid-column: 3;
    grid-row: 3;
  }
}
</style>
