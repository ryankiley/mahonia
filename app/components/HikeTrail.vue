<script setup lang="ts">
import { parseHikeLink } from "~~/shared/trailLink";
import type { DayEntry } from "~~/shared/types";

// A HIKE'S OWN TRAIL LINK in the editor, the first of the figures between its trailhead and
// its trail end: the page is the whole walk's, whose two ends are named apart (Ryan,
// 2026-12-21: "we already have that row between trailhead and end"). Set and named as the
// list's link is, with the same card and panel (LinkCard, LinkPanel: "renaming in the same
// component we already use to name links"). With none, a button to add one, always there: shown
// only while the hike's row was being edited, it couldn't be found (Ryan, 2026-12-22: "I'm not
// sure how to attach the alltrails link for that hike").
type HikeLink = Pick<DayEntry, "trailUrl" | "trailLabel">;
const props = defineProps<{
  hike: HikeLink;
  /** the day's number, for the button's spoken name */
  day: number;
}>();
const emit = defineEmits<{ change: [link: HikeLink] }>();

const link = computed(() => parseHikeLink(props.hike.trailUrl, props.hike.trailLabel));
const surface = ref<"card" | "add" | "edit" | null>(null);
const open = computed(() => surface.value === "add" || surface.value === "edit");
const up = computed(() => surface.value !== null);
const root = useTemplateRef<HTMLElement>("root");
const hide = () => void (surface.value = null);

const panel = useLinkPanel({
  open,
  up,
  root,
  url: () => props.hike.trailUrl ?? "",
  label: () => props.hike.trailLabel ?? "",
  setUrl: (trailUrl) => emit("change", trailUrl ? { trailUrl, trailLabel: props.hike.trailLabel } : {}),
  setLabel: (trailLabel) => emit("change", { trailUrl: props.hike.trailUrl, trailLabel: trailLabel.trim() || undefined }),
  hide,
});
function openPanel(next: "add" | "edit") {
  surface.value = next;
  void panel.focus();
}
function remove() {
  emit("change", {});
  hide();
}
const icon = useSiteIcon(() => link.value?.href);
</script>

<template>
  <span ref="root" class="hiketrail" :class="{ 'is-unset': !link }">
    <button
      v-if="!link"
      type="button"
      class="hiketrail__btn foreground-quiet"
      :aria-expanded="open"
      :aria-controls="panel.id"
      :aria-label="`Add a trail link to the hike on day ${day}`"
      @click="openPanel('add')"
    >
      Add a trail link
    </button>
    <LinkCard v-else on-demand :link="link" :icon="icon" :pinned="surface === 'card'" :open="open" :panel-id="panel.id" @edit="openPanel('edit')">
      <template #trigger>
        <button
          type="button"
          class="link hiketrail__btn"
          :aria-expanded="surface === 'card'"
          @click="surface = surface === 'card' ? null : 'card'"
        >
          <SiteName :href="link.href" :name="link.name" />
        </button>
      </template>
    </LinkCard>
    <LinkPanel :state="panel" :open="open" :edit="surface === 'edit'" :name="link?.name" @remove="remove" />
  </span>
</template>

<style scoped>
/* no box to hang from: the card and the panel take the whole figures line's width
   (TrailPlanPanel .plan__hikeline), as the list's take its head row's */
.hiketrail,
.hiketrail__btn {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;
}
/* no link yet: the offer closes the line, after what the day has, and is seen once the hike is
   pointed at or being edited, as a gear row's own offers are. It keeps its room, so nothing
   moves as it comes; on a phone it takes none until then. */
.is-unset {
  order: 1;
}
:global(.wprow:not(:hover, :focus-within) .is-unset:not(:has([aria-expanded="true"]))) {
  opacity: 0;
}
@media (hover: none), (pointer: coarse) {
  :global(.wprow:not(:focus-within) .is-unset:not(:has([aria-expanded="true"]))) {
    display: none;
  }
}
/* The figures drop under the link as one where they don't fit beside it (atoms/tripday.scss
   .tripday__hikefigsrow; Ryan, 2026-12-21: "as its own line on mobile", and of a cutoff at
   the phone layout, "this wraps too soon"). The card and the panel hang from the link's own
   line then, not from under the figures: one line of text down, either way. */
.hiketrail :deep(.linkcard:not(.is-above)) {
  top: calc(var(--text-base) * var(--leading-tight));
}
.hiketrail :deep(.linkpanel:not(.is-above)) {
  top: calc(var(--text-base) * var(--leading-tight) + var(--space-1));
}
</style>
