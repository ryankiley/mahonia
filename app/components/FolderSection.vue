<script setup lang="ts">
import { IconDotGrid2x3, IconTrashCan } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import type { Folder, Item, ListSnapshot } from "~~/shared/types";
import { MAX_FOLDER_NAME_LEN } from "~~/shared/ops";
import { tidyText } from "~~/shared/tidyText";
import { bySortOrder, rowCount } from "~~/shared/weights";
import { CHILDREN_BY_PARENT } from "~/components/ItemRow.vue";

// The editor's folder — editable by default, a checklist in packing mode. The
// share view (/s) renders ReadonlyFolderSection instead, so this component
// (and the editor graph it pulls in) never ships to a read-only page.
//
// `items` is this folder's items, pre-grouped + sorted by the parent (one
// groupItemsByFolder pass per snapshot) — so an edit anywhere in the list
// doesn't make every folder re-filter the whole item array. (The nested rows'
// equivalent — one groupItemsByParent pass — reaches each ItemRow by inject
// from GearEditor rather than through this header, so a structural edit
// doesn't re-render every folder and leaf on its way down.)
const props = withDefaults(
  defineProps<{
    list: ListSnapshot;
    folder: Folder;
    items: Item[];
    packed?: boolean;
  }>(),
  { packed: false },
);
const c = useGearList();

// while an item is being dragged, the source folder's body must let the lifted row
// translate out of its bounds — so the collapse clip (overflow:hidden) is lifted for
// the duration. A collapse animation never runs mid-drag, so dropping the clip is safe.
// (The drop-zone logic itself — the append droptail — lives with the rows, in
// FolderRows; this component only owns the clip.)
const dnd = useItemDnd();
const anyItemDrag = computed(() => dnd.dragId.value != null);

// every row the body draws, nested ones too: what its height is guessed from while it
// sits off screen and skipped (.folder__bodyinner below)
const childrenByParent = inject(CHILDREN_BY_PARENT, undefined);
const rows = computed(() => rowCount(props.items, childrenByParent?.value));

// drag-to-reorder folders via the grip handle (a drop line shows where it lands)
const fdnd = useFolderDnd();
const isFolderDragging = computed(() => fdnd.dragId.value === props.folder.id);
const isDropBefore = computed(
  () => fdnd.dragId.value != null && fdnd.drop.value?.targetId === props.folder.id && fdnd.drop.value.before === true,
);
const isDropAfter = computed(
  () => fdnd.dragId.value != null && fdnd.drop.value?.targetId === props.folder.id && fdnd.drop.value?.before === false,
);
// keyboard path for the reorder grip (its label promises reordering, but a drag
// needs a pointer): ArrowUp/Down move the folder one slot, through the same
// moveFolderBefore commit a drop uses — persistence + reindexing come for free
function onGripKey(e: KeyboardEvent) {
  const step = gripStep(e);
  if (!step) return;
  const folders = [...props.list.folders].sort(bySortOrder);
  const i = folders.findIndex((f) => f.id === props.folder.id);
  if (i < 0) return;
  const neighbor = folders[i + step];
  if (neighbor) c.moveFolderBefore(props.folder.id, neighbor.id, step < 0);
  refocusGrip(e);
}

// collapse: the chevron shows/hides the folder body, persisted per folder id so a
// collapsed folder stays collapsed across reloads (pure UI state, never sent to the
// server). The read-only views keep their own local-only collapse (see
// ReadonlyFolderSection) so the owner's state can't bleed into a shared link.
const { collapsed, toggle: toggleCollapsed } = usePersistedCollapse("gear.fold.").useFor(() => props.folder.id);
// The reducer tidies what it stores (shared/tidyText), so the field has to be told the
// answer rather than left holding what was typed. This is an uncontrolled input —
// :value + @change — and when the tidied result EQUALS the value already in state
// (retyping "Ryan's" over a stored "Ryan’s"), nothing reactive changes, Vue re-patches
// nothing, and the straight apostrophe sits there looking committed. Same resync, and
// the same reason, as the weight and qty fields in ItemRow.
//
// A name cleared, or typed again as it is, is not an edit: the reducer ignores the one
// and stores the other unchanged, and sending either would save the list for nothing.
// Compared tidied, as the reducer stores it.
function onName(e: Event) {
  const el = e.target as HTMLInputElement;
  const name = tidyText(el.value);
  if (name && name !== tidyText(props.folder.name)) c.updateFolder(props.folder.id, { name: el.value });
  el.value = props.folder.name;
}
</script>

<template>
  <section
    class="folder"
    :data-folder="folder.id"
    :data-collapsed="collapsed || null"
    :class="{ 'folder--dragging': isFolderDragging, 'folder--drop-before': isDropBefore, 'folder--drop-after': isDropAfter }"
  >
    <header class="folder__head" :class="{ 'folder__head--packed': packed }">
      <div class="folder__title">
        <input
          class="field folder__name"
          :maxlength="MAX_FOLDER_NAME_LEN"
          :value="folder.name"
          :disabled="packed"
          aria-label="Folder name"
          autocorrect="off"
          spellcheck="false"
          @change="onName"
        />
        <NestChevron folder :collapsed="collapsed" :label="folder.name || 'folder'" @toggle="toggleCollapsed" />
      </div>
      <!-- trailing actions read left→right: delete · reorder-grip (grip stays flush
           at the edge, matching the item rows) -->
      <!-- hidden in packing by the mode CSS (atoms/folder.scss), not a v-if: these
           fourteen clusters (delete, grip, their tooltips) were the last
           thing still MOUNTING on every packing→gear switch after the rows stopped —
           ~240ms of the switch was rebuilding folder chrome. -->
      <div class="folder__actions">
        <button
          class="btn btn--icon btn--ghost foreground-quiet"
          title="Remove folder"
          :aria-label="`Remove ${folder.name || 'folder'}`"
          @click="c.removeFolder(folder.id)"
        >
          <SvgIcon :icon="IconTrashCan" />
        </button>
        <!-- drag via pointerdown; arrow keys give the focused grip the reordering
             its label promises (a drag needs a pointer) -->
        <button
          class="btn btn--icon btn--ghost grip foreground-quiet"
          title="Drag to reorder folder"
          :aria-label="`Reorder ${folder.name || 'folder'}`"
          @pointerdown="fdnd.start(folder.id, $event)"
          @keydown="onGripKey"
        >
          <SvgIcon :icon="IconDotGrid2x3" />
        </button>
      </div>
    </header>

    <!-- collapsible body: a grid whose single row animates 1fr↔0fr (slide) while the
         inner clips — works on Safari, unlike height:auto/interpolate-size which is
         Chromium-only. The chevron rotates in sync. -->
    <div class="folder__body">
      <div class="folder__bodyinner" :class="{ 'is-dragpass': anyItemDrag && !collapsed }" :style="{ '--rows': rows }">
        <!-- The rows live one component down — a RENDER boundary, not a visual one
             (FolderRows is a fragment; the DOM here is unchanged). This header
             re-renders on every mode switch (`packed` is real: the name input's
             disabled state, the grid), and before the split that re-render also
             re-created every row vnode. FolderRows takes no mode-shaped props, so
             a switch leaves its whole subtree untouched. -->
        <FolderRows
          :list="list"
          :folder="folder"
          :items="items"
        />
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss">
/* de-outlined: no card box — the heading + the colored dot + whitespace separate folders */
.folder.folder--dragging {
  opacity: 0.4;
}
/* drop line marking where a dragged folder will land: it sits in the middle of the gap
   between folders, which is the editor's own --folder-gap (GearEditor's .editor__body) */
.folder--drop-before::before,
.folder--drop-after::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  height: var(--space-half);
  background: var(--foreground-primary);
  pointer-events: none;
}
.folder--drop-before::before {
  top: calc(-0.5 * var(--folder-gap));
}
.folder--drop-after::after {
  bottom: calc(-0.5 * var(--folder-gap));
}
/* same column template as ItemRow so the remove + grip line up with item controls */
/* packing mode drops the folder's trailing actions, so the header's grid narrows
   to match the packing item rows. Holds on mobile too — this scoped rule outranks
   the atom's narrow `--head-cols: 1fr auto` (folder.scss) — which keeps the folder
   total aligned with item weights there: the checklist ROW itself restacks to
   `auto auto 1fr` below $bp-stack, but the header keeps the desktop columns and
   just needs the same right-hand weight track. */
.folder__head--packed {
  --head-cols: var(--item-cols-pack);
}

/* the collapse machinery (.folder__body 1fr↔0fr, .folder__bodyinner clip + fade,
   the .folder__chev rotate) is the shared folder atom — atoms/folder.scss */
.folder__bodyinner {
  /* the collapse clip (overflow:hidden, from the atom) clips BOTH axes, but the row
     grips sit flush at the content edge and overshoot ~5px into the gutter — so they
     were getting cropped. Push the clip box's right edge out into the gutter: margin +
     padding cancel, so content alignment is unchanged, and the collapse's vertical
     clip is untouched. */
  margin-right: calc(-1 * var(--space-3));
  padding-right: var(--space-3);
}
/* the clip is lifted mid-drag so a lifted row can translate out of its source folder
   (a collapse animation never runs mid-drag, so dropping it is safe) */
.folder__bodyinner.is-dragpass {
  overflow: visible;
}

/* the overlay lift (:has(.popover)) is in atoms/folder.scss — /gear renders this
   same .folder__bodyinner and needs the identical release, and a SCOPED rule only
   ever matched the elements this component rendered */

/* ---- a folder off screen is not laid out --------------------------------------------
   Typing into a name re-lays out the folder around it, and WebKit re-lays out every row
   on the page for it: letters arriving after they were typed on an iPhone (Ryan,
   2026-09-05, a 98-item list). Skipping what is off screen stopped the cost growing with
   the list. It was each ROW that skipped, on a flat 64px guess, and a stacked row on a
   phone is ~100px, so the page came in at under half its length and grew as rows were
   drawn: the scrollbar moved on its own 46 times in one scroll down a 220-row list, and
   a row jumped to kept moving after it landed, 125-166px, enough for a tap to land on
   the wrong field (Playwright WebKit, 2026-12-10). True per-row heights still left a row
   moving 46-61px, since each row's error stands alone. A folder guesses all its rows at
   once, its row count times --row-guess (atoms/item.scss; 34px for the add-an-item
   line), and the errors even out: the page within 0.4% of its length, the scrollbar
   moving once by 3px, a jumped-to row not at all. `auto` keeps the size of a folder
   once drawn. The cost: a list that is one big folder skips nothing on screen
   (focusing a field ~25 ms slower at 220 rows in one folder, on an M-series Mac), and
   a big folder coming into view is drawn all at once. Skipped rows stay in the
   accessibility tree and come back on focus, find-in-page and scrollIntoView. Print
   draws every folder (print.scss).
   Paint containment comes with content-visibility and clips at this box's padding edge,
   which is exactly where the collapse clip above already cuts, so it must stand down
   wherever that clip does: an open overlay (atoms/folder.scss lifts the clip for it) and
   a live drag. */
.folder__bodyinner {
  content-visibility: auto;
  contain-intrinsic-size: auto calc(var(--rows, 0) * var(--row-guess) + 34 * var(--px));
}
/* A collapsed body is drawn at no height, and `auto` would remember that, so a folder
   opened while off screen would sit at nothing until it came into view. No `auto` while
   collapsed: the remembered size is dropped and the next guess is the row count's. */
.folder[data-collapsed] .folder__bodyinner {
  contain-intrinsic-size: calc(var(--rows, 0) * var(--row-guess) + 34 * var(--px));
}
.folder__bodyinner:has(.popover),
.folder__bodyinner.is-dragpass {
  content-visibility: visible;
}
/* packing/checklist mode disables the name input (it's read-only there). Browsers
   grey disabled inputs out (UA -webkit-text-fill-color), so pin it back to primary
   foreground — the folder name should read the same as it does in edit mode. */
.folder__name:disabled {
  color: var(--foreground-primary);
  -webkit-text-fill-color: var(--foreground-primary);
  opacity: 1;
}

/* THE BIN RESTS UNSEEN under a pointer that can hover, and comes back when the heading
   is under the pointer or holds focus: what the rows do with Duplicate and Remove
   (ItemRow, the 2026-09-05 pick), and for their reason. The GRIP STAYS, as the rows'
   does: it is the handle the folder is moved by, and it marks the heading's right edge.
   This rule used to argue the opposite, that a folder's controls are always visible
   because the rows' were; the rows changed and the heading was left showing a bin at
   rest beside rows that showed none (Ryan, 2026-11-27).
   Touch keeps both always: nothing hovers there. */
@media (hover: hover) and (pointer: fine) {
  .folder__actions .btn--icon:not(.grip) {
    opacity: 0;
    transition: opacity var(--spring-fade-dur) var(--spring-fade);
  }
  .folder__head:hover .folder__actions .btn--icon:not(.grip),
  .folder__head:focus-within .folder__actions .btn--icon:not(.grip) {
    opacity: 1;
  }
}

@media (max-width: $bp-stack) {
  /* the header's own collapse to name + actions (--head-cols, the title and
     actions' columns) is the shared folder atom — atoms/folder.scss */
  /* checklist/packing mode has no trailing actions, so let the title span the WHOLE
     row — otherwise the empty 1fr data column steals the width and the name
     truncates with room to spare (e.g. "Miscellaneous …") */
  .folder__head--packed .folder__title {
    grid-column: 1 / -1;
  }
  /* the 44px touch tap targets keep their size but overflow the (shorter) 36px
     title field via negative margins — otherwise they inflate the editing header
     and, with baseline alignment, push the folder name down. Packing mode has no
     actions, so without this the title jumps vertically when toggling modes.
     (mirrors the item rows' .item__actions treatment) */
  .folder__actions .btn--icon {
    min-height: 0;
    height: var(--touch-target);
    margin-block: var(--touch-target-pull);
  }
  /* the add button's compact mobile metrics ride along with the shared atom
     (atoms/item.scss), so this row and a nested group's stay in step */
}
/* the item rule-line rhythm (.folder__items > *) and the mobile name/row
   tightening are the shared folder atom — atoms/folder.scss */
/* the rows' own chrome — the droptail, the add row, the new-item fade — moved to
   FolderRows with the elements it styles: they carry that component's scope id now,
   so rules here couldn't reach them. */
</style>
