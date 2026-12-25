<script setup lang="ts">
import { IconGlobe2, IconMapPin } from "~/icons/central";
import { datesIcon } from "~/utils/datesIcon";
import { SvgIcon } from "~/utils/icon";
import { parseTrailLink, trailCount } from "~~/shared/trailLink";
import { counted } from "~~/shared/tidyText";
import type { ListSnapshot } from "~~/shared/types";

// A list's name, where it goes and when, to read: the head of the share page (/s), and of
// your own list in the editor until you press Edit (ListHead is the editing one). The slot
// is what the share page says between the two, who made it and when it was edited.
const props = withDefaults(
  defineProps<{
    list: ListSnapshot;
    /** the route's length, where nothing else on the page says it */
    distance?: string;
    /** the editor has a page heading of its own, so there the name isn't a second one */
    tag?: "h1" | "p";
  }>(),
  { distance: "", tag: "h1" },
);
const now = useNow();

// The route this list was packed for.
const trail = computed(() => parseTrailLink(props.list.trailUrl, props.list.trailLabel));
// A trip whose hikes link to two trails or more says how many, as a fact
// like the dates beside it (Ryan, 2026-12-21: "this being clickable is odd"):
// one link up here would pass for the whole trip (shared/trailLink trailCount).
const trails = computed(() => trailCount(props.list));
// empty string when the list has no dates, which the v-if reads as absent.
// A trip in the coming week reads "Tomorrow" / "Friday" — but only once this is running
// in the reader's browser: /s is server-rendered, and the server's clock is in the wrong
// timezone for "Tomorrow". So the server and the hydrating render print the dates, and
// the browser re-words them on mount.
const hydrated = ref(false);
onMounted(() => (hydrated.value = true));
const dateLabel = computed(() =>
  formatDateRange(props.list.startDate, props.list.endDate, now.value, { relative: hydrated.value }),
);
</script>

<template>
  <div class="view__header">
    <component :is="tag" class="t-title view__title">{{ list.title }}</component>
    <slot />
    <!-- Where and when: the route the list was packed for, and the trip's dates. One
         line wherever there's room — each is icon-led, so they read as two facts side
         by side without a separator between them. A narrow phone wraps them onto two
         lines rather than squeezing the trail name down to an ellipsis. -->
    <p v-if="trail || trails > 1 || distance || dateLabel" class="view__where">
      <span v-if="trails > 1" class="view__dates">
        <SvgIcon :icon="IconMapPin" aria-hidden="true" />
        <span>{{ counted(trails, "trail") }}</span>
      </span>
      <!-- nofollow ugc: a viewer-submitted outbound link, on a page that is already
           noindex (pages/s/[code].vue); the rel says so to anything that reads the
           page anyway. The favicon is a data:
           URL (fetched server-side, cached per host), so no third-party request leaves
           the viewer's browser and img-src stays 'self' data:. -->
      <a
        v-else-if="trail"
        class="link view__trail"
        :href="trail.href"
        :title="trail.href"
        target="_blank"
        rel="nofollow ugc noopener noreferrer"
      >
        <!-- every link carries a mark: the site's own once cached, a globe otherwise
             (some hosts block the fetch outright). -->
        <img
          v-if="list.trailFaviconDataUrl"
          class="sitemark"
          :src="list.trailFaviconDataUrl"
          alt=""
          width="20"
          height="20"
        />
        <SvgIcon :icon="IconGlobe2" v-else class="sitemark" aria-hidden="true" />
        <span class="t-clip">{{ trail.name }}</span>
        <!-- How far it goes — the one fact about the route that isn't in its name,
             and the second thing anybody asks after it. `flex: none` so a long trail name ellipses instead
             of squeezing out four characters that are useless truncated. -->
        <span v-if="distance" class="view__dist">{{ distance }}</span>
      </a>
      <!-- A distance with no link: the trip's length is a fact of its own (the editor
           takes it without one), so it stands where the trail would, with the pin the
           editor's row wears, and reads like the dates beside it. -->
      <span v-else-if="distance" class="view__dates">
        <SvgIcon :icon="IconMapPin" aria-hidden="true" />
        <span>{{ distance }}</span>
      </span>

      <!-- the trip's dates, when it has them. Read-only by nature — there is nothing
           to add here, so unlike the editor there is no affordance, only the fact.
           Formatted by the SAME helper the editor's label uses, so a shared list reads
           the dates identically to the list it was shared from. -->
      <span v-if="dateLabel" class="view__dates">
        <SvgIcon :icon="datesIcon(list.startDate)" aria-hidden="true" />
        <span>{{ dateLabel }}</span>
      </span>
    </p>
  </div>
</template>

<style scoped>
/* the title/head block and the quiet lines under it (who + edited, the offline line
   when the list is a copy, then route + dates), kept tight (--space-1) so the name and
   everything about it read as one unit, one --space-6 step off TotalsBar */
.view__header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
/* the h1's page-title step (.view__title) is global — main.scss */
/* route + dates on one row. The column gap is wide enough (--space-4, the gap between a
   day and its figures below) that two icon-led facts don't need a dot between them; the
   row gap is the tight one, for when a phone puts the dates on their own line. */
/* BASELINE down this whole line, and the marks step out of it (align-self: center on
   each icon below) — the two-part idiom .head__anchor uses in the editor. Centre
   happened to land these two on the same line while their icons were the same height
   and their text the same size; it was holding by coincidence, and a 16px favicon
   beside a 14px calendar is already two box heights being centred independently.
   Baseline puts the TEXT in charge, which is the thing a reader lines up on. */
.view__where {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-4);
}
/* the trail link. The mark identifies the site and the full destination rides on the
   anchor's title attribute, so the hostname isn't repeated in the text. It's the piece
   that gives way when the row is tight: shrink (and ellipsis) before the dates do. */
.view__trail {
  display: inline-flex;
  align-items: baseline;
  /* the mark and the name are one object: the trip rows' step, as the editor's head */
  gap: var(--icon-gap);
}
.view__dates {
  display: inline-flex;
  align-items: baseline;
  gap: var(--icon-gap);
  /* a fact, not a target — never squeezed to make room for a long trail name */
  flex: none;
  color: var(--foreground-tertiary);
}
/* (the mark, .sitemark, and the distance after the name, .view__dist, are drawn with the
   editor's own, beside .link in atoms/controls.scss) */
/* the calendar steps out of the line's baseline as a site's mark does */
.view__dates > svg {
  flex: none;
  align-self: center;
}
</style>
