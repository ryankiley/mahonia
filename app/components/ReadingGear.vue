<script setup lang="ts">
import type { PersonSelection } from "~~/shared/people";
import type { ListSnapshot } from "~~/shared/types";

// Your own list's gear, to read: the share page's rows over the live list, in the list's
// own unit, folding as the editor's folders and groups do. The editor shows it until Edit
// is pressed and loads it on its own (Lazy), so a new list never fetches it.
const props = defineProps<{ snapshot: ListSnapshot; person: PersonSelection }>();
const emit = defineEmits<{ edit: []; mounted: [HTMLElement] }>();

// a row nobody has named yet is a blank to fill in, and there's nothing on it to read,
// unless it holds rows of its own
const named = computed(() => {
  const { items } = props.snapshot;
  const parents = new Set(items.map((i) => i.parentId));
  return { ...props.snapshot, items: items.filter((i) => i.name.trim() || i.unitWeightMg > 0 || parents.has(i.id)) };
});
const { visibleItems, contextOnlyIds, ungrouped, shownFolders } = useReadRows(named, toRef(props, "person"));
const list = computed(() => ({ ...props.snapshot, items: visibleItems.value }));
const folds = {
  folder: usePersistedCollapse("gear.fold.").useFor,
  nest: usePersistedCollapse("gear.nest.").useFor,
};
const root = useTemplateRef<HTMLElement>("root");
onMounted(() => {
  const folders = root.value?.querySelector<HTMLElement>(".view__folders");
  if (folders) emit("mounted", folders);
});
</script>

<template>
  <div ref="root" class="reading">
    <ReadonlyGear
      v-if="visibleItems.length"
      :list="list"
      :shown-folders="shownFolders"
      :ungrouped="ungrouped"
      :context-only-ids="contextOnlyIds"
      :folds="folds"
      like-editor
    />
    <!-- (a person with nothing gets the editor's own line for it, FilterEmpty) -->
    <ReadingEmpty v-else-if="!person" action="Add gear" @act="emit('edit')">No gear on this list yet.</ReadingEmpty>
  </div>
</template>

<style scoped lang="scss">
/* A ROW STANDS AS TALL HERE AS IT DOES IN THE EDITOR, so Edit and Done change what's on a
   row and not where it is (Ryan, 2026-12-23: "I don't like that the list rows change size
   between edit on/off"). The share page's rows are set closer, so the difference is said
   here, over the same components. The numbers are the edit row's own (ItemRow), as its
   checklist face takes them. */
.reading :deep(.folder) {
  --head-pad: var(--space-1); /* the editor's heading is a field, with a field's padding */
}
/* a paragraph is wrapped to leave no word alone on its last line; a field can't be, and the
   same note broke in other places when it became one */
.reading :deep(.item__ronote) {
  text-wrap: stable;
}
/* the figures as the editor's fields set them */
.reading :deep(:is(.item__roqty, .item__roweight)) {
  letter-spacing: normal;
}
.reading :deep(.item__roqty) {
  display: flex;
  align-items: baseline;
}
.reading :deep(.item__roqtynum) {
  flex: 1 1 auto;
  text-align: center;
}
.reading :deep(.item__roqtynum--one) {
  color: var(--foreground-tertiary);
}
.reading :deep(.item__roweight--derived) {
  color: var(--foreground-secondary);
}
.reading :deep(.panel) {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3) var(--space-4) var(--space-4);
}
.reading :deep(.view__ungrouped) {
  margin-bottom: 0; /* the card's gap has it */
}
@media not all and (max-width: $bp-stack) {
  /* the edit row's columns, its last empty here: a note wraps where it does there, and the
     count, the weight and the mark don't move */
  .reading :deep(.item--ro) {
    --row-cols: var(--item-cols);
  }
  /* the count between two of the stepper's buttons, water's L where the + is */
  .reading :deep(.item__roqty) {
    padding-left: var(--qty-btn);
  }
  .reading :deep(.item__roqtyunit) {
    flex: none;
    width: var(--qty-btn);
  }
  .reading :deep(.item__roqtyunit--times) {
    visibility: hidden; /* a phone's punctuation */
  }
  .reading :deep(.item__roweight) {
    padding-right: calc(var(--icon-gap) + var(--chev-w) * var(--icon-xs)); /* the unit's chevron */
  }
  .reading :deep(.item__wunit) {
    inline-size: auto; /* the edit row's unit is as wide as its word */
  }
  .reading :deep(.item__rosub) {
    grid-column: 1;
  }
  .reading :deep(.item__roname) {
    padding-block: calc((var(--field-h) - 1lh) / 2);
  }
  .reading :deep(.item__rosub) {
    margin-top: var(--caption-tuck);
  }
}
@media (max-width: $bp-stack) {
  .reading :deep(.item__roname) {
    padding-block: var(--space-half);
    line-height: var(--leading-snug);
  }
  /* a group's padding is on its words, or the chevron's tap box makes the line taller */
  .reading :deep(.item__roname--group) {
    align-items: center;
    padding-block: 0;
  }
  .reading :deep(.item__roname--group .item__ronametext) {
    padding-block: var(--space-half);
  }
  /* the edit line's gap, and the pixel its fields carry each side */
  .reading :deep(.item--ro) {
    --row-gap: var(--space-1) clamp(var(--space-3), 2vw, var(--space-4));
  }
  .reading :deep(.item__roqty) {
    gap: var(--space-1);
  }
  .reading :deep(.item__roqtynum) {
    padding-inline: var(--px);
  }
  .reading :deep(.item__roweight) {
    padding-left: var(--px);
  }
  .reading :deep(.item__wunit) {
    margin-left: calc(var(--space-1) + var(--px));
  }
  .reading :deep(.nest-block) {
    margin-left: var(--space-3);
  }
  /* no sub-line: the figures are the second line, not the third */
  .reading :deep(.item--ro:not(:has(> .item__rosub)) > :is(.item__roqty, .item__roweight, .item__roclass)) {
    grid-row: 2;
  }
}
/* the sub-line wraps as the editor's does (.item__subfields, ItemRow, which has the why):
   the note follows the type where it fits whole and takes a line of its own where it
   doesn't, its dot then hanging off the left edge, clipped */
.reading :deep(.item__rosub) {
  display: flex;
  flex-direction: column;
  row-gap: var(--space-1);
  font-size: var(--text-input);
  line-height: var(--leading-normal);
}
.reading :deep(.item__rodot) {
  display: none;
}
@supports (field-sizing: content) {
  .reading :deep(.item__rosub) {
    --sub-sep: calc(2 * var(--space-1) + 0.35em);
    flex-flow: row wrap;
    align-items: flex-start;
    overflow-x: clip;
  }
  .reading :deep(.item__rotype) {
    max-width: 100%;
  }
  .reading :deep(.item__rotype:has(+ .item__ronote)) {
    margin-right: var(--sub-sep);
  }
  .reading :deep(.item__rotype + .item__ronote) {
    position: relative;
    max-width: calc(100% + var(--sub-sep));
    margin-left: calc(-1 * var(--sub-sep));
    padding-left: var(--sub-sep);
  }
  .reading :deep(.item__rodot) {
    display: block;
    position: absolute;
    left: 0;
    width: var(--sub-sep);
    text-align: center;
    font-style: normal;
  }
}
</style>
