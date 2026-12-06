<script setup lang="ts">
import { IconBackpack, IconCloudOff, IconFootsteps, IconMap, IconMapPin, IconGlobe2, IconRacingFlag, IconSquareChecklist } from "~/icons/central";
import { datesIcon } from "~/utils/datesIcon";
import { StairsGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import { nightKindMeta } from "~/utils/nightKinds";
import { parseTrailLink } from "~~/shared/trailLink";
import { dayClimbs, parseProfile } from "~~/shared/profile";
import { dayLabel } from "~~/shared/tripDay";
import { lastOwnedDayIndex, shownHeightM } from "~~/shared/tripPlan";
import { formatDistance, heightWithUnit, resolveDistanceUnit, routeLengthM } from "~~/shared/trailDistance";
import type { PersonSelection } from "~~/shared/people";
import type { Item, ListSnapshot, Person, Totals, Unit } from "~~/shared/types";
import { variantShownIds } from "~~/shared/variantShown";
import { groupItemsByFolder, groupItemsByParent } from "~~/shared/weights";
import { READ_ROWS } from "./ReadonlyItemRow.vue";

// The body of the read-only page (/s/[code]): the heading, the totals and the
// folder/ungrouped block, over the useReadonlyList view-model (kept in the page).
// This is purely the template + .view CSS — no data shaping (beyond the per-folder
// grouping every ReadonlyFolderSection consumes; the person filter is already applied
// to `list.items` by the view-model).
const props = defineProps<{
  list: ListSnapshot | null;
  totals: Totals | null;
  shownFolders: ListSnapshot["folders"];
  ungrouped: ListSnapshot["items"];
  // the list's people + the viewer's filter (useReadonlyList) — absent on a
  // peopleless list, and the chips row simply doesn't render
  people?: readonly Person[];
  personFilter?: PersonSelection;
  showUnassigned?: boolean;
  /** each chip's carry, pre-formatted in the viewer's unit (useReadonlyList) */
  chipWeights?: Record<string, string>;
  /** Visible parent rows that exist only to contain a selected child. */
  contextOnlyIds?: ReadonlySet<string>;
  /** Set when the list is this device's copy, on screen because the server couldn't be
   *  reached: when the copy was kept, epoch ms (useSharedList). */
  keptAt?: number;
  /** With no list, why there is none (useSharedList). */
  missing?: "gone" | "offline" | "failed";
}>();

defineEmits<{ "set-unit": [Unit]; "pick-person": [PersonSelection] }>();

// the empty filter result gets a sentence (see the block below the folders) —
// name resolvable only for a real person; the view-model's widen-watcher keeps
// the Unassigned selection from ever standing empty
const filteredEmptyName = computed(() => {
  if (!props.personFilter) return null;
  if (props.shownFolders.length || props.ungrouped.length) return null;
  return props.people?.find((p) => p.id === props.personFilter)?.name ?? null;
});

// one grouping pass for all folders (ReadonlyFolderSection takes its items pre-grouped),
// each folder in the owner's drag order so a shared list reads exactly as theirs
const itemsByFolder = computed(() => groupItemsByFolder(props.list?.items ?? []));
// one children pass for all rows — a row doesn't re-scan the item array for its children
const childrenByParent = computed(() => groupItemsByParent(props.list?.items ?? []));
// the rows whose variant shows beside the name: the same product held in two
// variants (shared/variantShown), one pass per snapshot like the two above. Over
// EVERY item, not the person filter's: the list holds both variants whoever is
// carrying which, and a filtered view that dropped the size would read as a
// different row than the unfiltered one.
const variantShown = computed(() => variantShownIds(props.list?.items ?? []));
// ...and those tables, with the list itself, as the rows reach them (READ_ROWS)
provide(READ_ROWS, {
  list: toRef(props, "list"),
  childrenByParent,
  contextOnlyIds: toRef(props, "contextOnlyIds"),
  variantShownIds: variantShown,
});
const NO_ITEMS: Item[] = [];

// Quiet meta line under the title — the maker's name and the list's last-edit time,
// as one text object. The time is the read-only twin of the editor's SyncStatus suffix: no sync
// words (the viewer isn't writing), just the last server write via the shared
// timeAgo(), so a share link tells the reader how fresh the list is. Ticks silently.
const now = useNow();
const editedAt = computed(() => parseIsoTime(props.list?.updatedAt));

// The route this list was packed for.
const trail = computed(() => parseTrailLink(props.list?.trailUrl, props.list?.trailLabel));
// empty string when the list has no dates, which the v-if reads as absent.
// A trip in the coming week reads "Tomorrow" / "Friday" — but only once this is running
// in the reader's browser: /s is server-rendered, and the server's clock is in the wrong
// timezone for "Tomorrow". So the server and the hydrating render print the dates, and
// the browser re-words them on mount.
const hydrated = ref(false);
onMounted(() => (hydrated.value = true));
const dateLabel = computed(() =>
  formatDateRange(props.list?.startDate, props.list?.endDate, now.value, { relative: hydrated.value }),
);

// ---- the trip, as the owner planned it ----
//
// A planned list that shows only its gear is a list with its plan missing: the itinerary
// was being SERVED on both read paths and rendered on neither, so everyone but the owner
// saw four days of food and no days.
//
// FACTS ONLY. The days carry their distance and their climb, and deliberately not the
// moving time or the calorie figure the editor shows beside them.
//
// The reason has changed shape but not direction. It used to be that those figures were
// computed against the OWNER's body weight, which a shared list never carried. Body
// weight now lives on the reader's own device, so this view could compute them against
// whoever is looking — and still shouldn't, unprompted. A stranger opening a link came to
// see somebody's pack, not to be told what the walk would cost THEM against a number they
// may never have set. The route's shape is a fact about the route; an estimate is a fact
// about a person, and this page is about neither of the two people involved.
// Which half of the list is on screen: the gear, or the trip. The component's own, so
// it starts on the gear for every list (also what the server renders, which is all a
// link-preview bot or a reader without JavaScript ever sees). Deliberately not
// persisted, following the unit picker on these same pages: a share link is usually
// opened once, by somebody who did not make the list, and a preference remembered
// from a different list would decide what they see before they have looked.
const view = ref<"gear" | "trip">("gear");
const VIEW_MODES = [
  { key: "gear", label: "Gear", icon: IconBackpack },
  { key: "trip", label: "Trip", icon: IconMap },
] as const;

const days = computed(() => props.list?.days ?? []);
const distanceUnit = computed(() => resolveDistanceUnit(props.list?.trailDistanceUnit));
// the route's length, for the trail line up in the header — same helper the editor's
// head row formats with, so a shared list quotes the distance its owner sees
const distanceLabel = computed(() =>
  props.list?.trailDistanceM ? formatDistance(props.list.trailDistanceM, distanceUnit.value) : "",
);
const profile = computed(() => parseProfile(props.list?.trailProfile));
const dayDistancesM = computed(() => days.value.map((d) => d.distanceM ?? 0));
// the same helper the editor uses, so a shared day reads the climb its owner sees
const climbs = computed(() =>
  dayClimbs(
    profile.value,
    dayDistancesM.value,
    props.list?.trailDistanceM,
    props.list?.trailAscentM,
  ),
);
// the owner's own rule for which climb a day shows (shared/tripPlan), so a shared day
// can't quietly read a different figure from the one its owner sees
const climbFor = (i: number) =>
  shownHeightM(days.value[i]?.ascentM, days.value[i]?.distanceM, climbs.value[i]?.ascentM);
const routeM = computed(() => routeLengthM(props.list?.trailDistanceM, dayDistancesM.value));
// The day the walk ends on, by the editor's rule (useTrailPlanRoute's finishDayIndex,
// TrailPlanPanel's routelessFinish): on a route, the last day that owns ground once the
// days cover all of it, and none while some is still unassigned; with no route, the
// last day. That day's name is where you end up, so it wears the flag, not a tent.
const finishIndex = computed(() => {
  if (!profile.value.length) return days.value.length - 1;
  const covered = dayDistancesM.value.reduce((s, m) => s + m, 0);
  return (props.list?.trailDistanceM ?? 0) > covered + 1 ? -1 : lastOwnedDayIndex(dayDistancesM.value);
});
const nightOf = (i: number) =>
  i === finishIndex.value
    ? { label: "Finish", icon: IconRacingFlag }
    : nightKindMeta(days.value[i]?.night);
// Nothing to show is nothing to draw — a list with no days and no route keeps the shape
// it had before any of this existed.
const hasTrip = computed(() => days.value.length > 0 || profile.value.length > 0);
// feet rounded to the nearest 10, as the editor does: the store is integer metres, so a
// climb quoted to the foot claims a precision the measurement never had. The conversion,
// the step and the unit word are all shared/trailDistance.ts's, so a shared day reads the
// climb its owner sees.
const tripId = useId();
const asHeight = (m: number) => heightWithUnit(m, distanceUnit.value);
</script>

<template>
  <main v-if="list && totals" id="main-content" tabindex="-1" class="wrap view" :class="{ 'has-modes': hasTrip }">
    <!-- WHICH VIEW, and only when there is a choice to make. Two modes, not the editor's
         three: packing is impossible here, because a tick is the owner's list data and a
         viewer holds no edit token. A list with no trip keeps exactly the page it had
         before this existed — one mode is not a choice. -->
    <ModeBar
      v-if="hasTrip"
      class="view__modes"
      :modes="VIEW_MODES"
      :current="view"
      label="View"
      @pick="(k) => (view = k as 'gear' | 'trip')"
    />
    <div class="view__header">
      <h1 class="t-title view__title">{{ list.title }}</h1>
      <!-- Who and how fresh — one quiet line. The byline leads (shown ONLY when the
           maker set a display name: an account is anonymous by default and nothing
           derives a name from an email), then the last edit. The dot only ever
           appears BETWEEN two pieces that are present. -->
      <p v-if="list.authorName || editedAt != null" class="view__meta">
        <span v-if="list.authorName" class="view__byline">by {{ list.authorName }}</span>
        <!-- the relative time is a client concern (avoids an SSR/hydration time
             mismatch on the server-rendered page); the dot only shows once it does -->
        <ClientOnly>
          <template v-if="editedAt != null">
            <span v-if="list.authorName" class="view__dot" aria-hidden="true">•</span>
            <span>Edited {{ timeAgo(editedAt, now.getTime()) }}</span>
          </template>
        </ClientOnly>
      </p>
      <!-- With no connection the list is this device's copy, and the page says so once,
           here, under the line that dates the list itself, the way My Gear's offline
           line does ("Offline · last updated …"). Only ever drawn in the browser (a copy
           is never what the server renders), so it needs no ClientOnly of its own. -->
      <p v-if="keptAt != null" class="view__meta">Offline · saved on this device {{ timeAgo(keptAt, now.getTime()) }}</p>

      <!-- Where and when: the route the list was packed for, and the trip's dates. One
           line wherever there's room — each is icon-led, so they read as two facts side
           by side without a separator between them. A narrow phone wraps them onto two
           lines rather than squeezing the trail name down to an ellipsis. -->
      <p v-if="trail || distanceLabel || dateLabel" class="view__where">
        <!-- nofollow ugc: a viewer-submitted outbound link, on a page that is already
             noindex (pages/s/[code].vue); the rel says so to anything that reads the
             page anyway. The favicon is a data:
             URL (fetched server-side, cached per host), so no third-party request leaves
             the viewer's browser and img-src stays 'self' data:. -->
        <a
          v-if="trail"
          class="link view__trail"
          :href="trail.href"
          :title="trail.href"
          target="_blank"
          rel="nofollow ugc noopener noreferrer"
        >
          <!-- every link carries a mark: the site's own once cached, a globe otherwise
               (some hosts block the fetch outright). Same box either way: a glyph's
               slot (--where-mark, below). -->
          <img
            v-if="list.trailFaviconDataUrl"
            class="view__trailicon"
            :src="list.trailFaviconDataUrl"
            alt=""
            width="20"
            height="20"
          />
          <SvgIcon :icon="IconGlobe2" v-else class="view__trailicon view__trailicon--fallback" aria-hidden="true" />
          <span class="t-clip">{{ trail.name }}</span>
          <!-- How far it goes — the one fact about the route that isn't in its name,
               and the second thing anybody asks after it. The editor's own head row
               carries it (ListHead's .head__dist, same helper, same muted step after
               the name); the share views were dropping it, so a link that read
               "Kearsarge Pass Trail 41.4 mi" to its owner reached everyone they sent
               it to as a bare name. `flex: none` so a long trail name ellipses instead
               of squeezing out four characters that are useless truncated. -->
          <span v-if="distanceLabel" class="view__dist">{{ distanceLabel }}</span>
        </a>
        <!-- A distance with no link: the trip's length is a fact of its own (the editor
             takes it without one), so it stands where the trail would, with the pin the
             editor's row wears, and reads like the dates beside it. -->
        <span v-else-if="distanceLabel" class="view__dates">
          <SvgIcon :icon="IconMapPin" aria-hidden="true" />
          <span>{{ distanceLabel }}</span>
        </span>

        <!-- the trip's dates, when it has them. Read-only by nature — there is nothing
             to add here, so unlike the editor there is no affordance, only the fact.
             Formatted by the SAME helper the editor's label uses, so a shared list reads
             the dates identically to the list it was shared from. -->
        <span v-if="dateLabel" class="view__dates">
          <!-- A whole glyph, not the small icon tier, because this mark shares a COLUMN
               with the trail's: the row wraps on a narrow screen and the two then stack,
               so a mark that measured differently started its text at a different x. See
               --where-mark below, which is what actually holds the two to one slot. -->
          <SvgIcon :icon="datesIcon(list.startDate)" aria-hidden="true" />
          <span>{{ dateLabel }}</span>
        </span>
      </p>
    </div>

    <TotalsBar :list="list" :totals="totals" :person-filter="personFilter ?? null" @set-unit="(u) => $emit('set-unit', u)" />
    <!-- The trip, between what it weighs and what's in it: the pack's total is the
         list's headline fact, then the walk it was packed for, then the gear itself. -->
    <section v-if="hasTrip && view === 'trip'" class="view__trip" :aria-labelledby="tripId">
      <h2 :id="tripId" class="view__triph">The trip</h2>
      <TrailProfile
        v-if="profile.length && days.length"
        :profile="profile"
        :day-distances-m="dayDistancesM"
        :distance-unit="distanceUnit"
        :total-distance-m="routeM"
        :ascent-m="list.trailAscentM"
        :descent-m="list.trailDescentM"
      />
      <ol v-if="days.length" class="view__days">
        <li v-for="(d, i) in days" :key="d.id" class="view__day">
          <span class="view__dayname">{{ dayLabel(i, list.startDate) }}</span>
          <!-- a day off reads as one, in the words its owner ticked, in place of figures
               it doesn't have -->
          <span v-if="d.rest" class="view__dayfig">No walking</span>
          <span v-else-if="d.distanceM" class="view__dayfig">
            <SvgIcon :icon="IconFootsteps" size="sm" aria-hidden="true" />
            {{ formatDistance(d.distanceM, distanceUnit) }}
          </span>
          <!-- `!= null`, not truthiness: a day that genuinely climbs nothing still has a
               climb to report, and hiding it made a flat or downhill day look like a day
               whose data was missing. The editor shows the 0; so does this. -->
          <!-- the stairs, as on the editor's day row: one glyph for a day's climb on both -->
          <span v-if="!d.rest && climbFor(i) != null" class="view__dayfig">
            <SvgIcon :icon="StairsGlyph" size="sm" aria-hidden="true" />
            {{ asHeight(climbFor(i)!) }}
          </span>
          <!-- where the day ends, on its own line under the name: the owner's name for
               it in its kind's glyph, the tent, hut or bed their night row shows, or the
               flag on the day the walk finishes. The kind is spoken, since the glyph isn't. -->
          <span v-if="d.label" class="view__daynight">
            <SvgIcon :icon="nightOf(i).icon" size="sm" aria-hidden="true" />
            <span><span class="visually-hidden">{{ nightOf(i).label }}: </span>{{ d.label }}</span>
          </span>
          <!-- the owner's note on the day, on its own line under the figures, in the
               same voice an item's note takes on this page -->
          <p v-if="d.note" class="view__daynote">{{ d.note }}</p>
        </li>
      </ol>
    </section>

    <!-- whose half of the load — the editor's chips, readonly (no manage button).
         SSR'd like the rest of the page (the names are already in the rows below);
         the filter itself is client state that starts, and renders, as Everyone.
         The heading names the block for a first-time viewer — every other block on
         this page has one, and an unlabelled row of names doesn't say it filters. -->
    <section v-if="view === 'gear' && people?.length" class="view__people">
      <p class="t-label">People</p>
      <PeopleBar
        :people="people"
        :selected="personFilter ?? null"
        :show-unassigned="showUnassigned"
        :weights="chipWeights"
        @pick="(id) => $emit('pick-person', id)"
      />
    </section>

    <!-- a filter that matches nothing says so, with the same way back the editor offers -->
    <FilterEmpty v-if="view === 'gear' && filteredEmptyName" :name="filteredEmptyName" @clear="$emit('pick-person', null)" />

    <div v-if="view === 'gear'" class="view__folders">
      <ReadonlyFolderSection v-for="f in shownFolders" :key="f.id" :folder="f" :items="itemsByFolder.get(f.id) ?? NO_ITEMS" />
      <section v-if="ungrouped.length">
        <h2 class="t-label view__ungrouped">Unfiled</h2>
        <ReadonlyItemRow v-for="it in ungrouped" :key="it.id" :item="it" />
      </section>
    </div>
  </main>

  <!-- Nothing to show, and why: the site's one-message page. No connection and no copy
       on this device wears the struck cloud the account control does, and the editor's
       sentence for the same thing; the page asks again by itself (useSharedList). -->
  <MessagePage v-else-if="missing === 'offline'" :icon="IconCloudOff">
    <p>You’re offline, and this list isn’t saved on this device. It opens once you’re back online.</p>
  </MessagePage>
  <!-- ...and the list's own mark (the one "Create a list" wears in My Gear's menu) for
       the other two. "Doesn't exist" is only for a list the server says is gone; a
       server that failed gets the editor's words for a list that couldn't be loaded. -->
  <MessagePage v-else-if="missing" :icon="IconSquareChecklist">
    <p v-if="missing === 'gone'">This list doesn’t exist, or was deleted.</p>
    <p v-else>This list couldn’t be loaded. Check your connection and try again.</p>
  </MessagePage>
</template>

<style scoped>
.view {
  /* no bottom padding: the site footer's own margin-top is the single content→footer
     gap (matches the inter-folder rhythm), so this row doesn't double it up */
  padding-block: var(--space-5) 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}
/* the title/head block and the quiet lines under it (who + edited, the offline line
   when the list is a copy, then route + dates), kept tight (--space-1) so the name and
   everything about it read as one unit, one --space-6 step off TotalsBar */
.view__header {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
/* the h1's page-title step (.view__title) is global — main.scss */
/* by · edited — one quiet line, with a drawn middle-dot between the pieces, wrapping
   only once a phone runs out of room. */
.view__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  color: var(--foreground-tertiary);
}
/* One step up from the rest of the line's foreground: a name is content, where "edited 3m
   ago" is status. Still quiet enough to sit under the title without competing with it. */
.view__byline {
  color: var(--foreground-secondary);
}
/* the separator is its own flex child (aria-hidden) so it isn't announced/copied. A
   bullet (•) reads bigger than a middle-dot at the same size; a small negative inline
   margin pulls the time a touch closer than the meta's flex gap. */
.view__dot {
  line-height: var(--leading-none);
  margin-inline: -2px;
}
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
  /* ONE MARK SLOT for both facts on this row. Wide, they sit side by side and nothing
     depends on the marks measuring alike; narrow, the row WRAPS and they stack — and
     then each text starts at whatever its own glyph happened to be. A 16px favicon put
     the trail name at x=36 and a 14px calendar put the date at x=34, so the two stacked
     lines read 2px out of true against each other.
     16px because line one's mark is 16 either way, favicon or fallback globe (see the
     markup). Declared here, on the row that owns the alignment, so the two marks are
     held to one column by a rule rather than by two size props that happen to agree. */
  --where-mark: var(--icon); /* a glyph's slot (tokens.scss) */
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
  /* the mark and the name are one object — --space-2 let the icon drift off the text */
  gap: var(--space-1);
}
.view__dates {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
  /* a fact, not a target — never squeezed to make room for a long trail name */
  flex: none;
  color: var(--foreground-tertiary);
}
/* (the distance after the name, .view__dist, and the stand-in globe,
   .view__trailicon--fallback, are drawn with the editor's own — beside .link in
   atoms/controls.scss) */
/* The mark never gives way — a shrinking row eats the name, never the icon — and it
   steps OUT of the baseline group its box sits in. Both halves matter: an icon centres
   optically on the line rather than perching on the baseline (an <svg>'s own baseline
   is its bottom edge), and an item aligned any other way stops donating its baseline to
   the flex box, which is what leaves the NAME setting the line. Same pair, for the same
   two reasons, as .head__icon in the editor's head row. */
.view__trailicon,
.view__dates > svg {
  flex: none;
  align-self: center;
  /* pinned to the shared slot (--where-mark), so neither mark can drift off the other
     and pull its text out of the column when the row wraps. Square by both axes: a
     favicon can be any size, and holding the height too keeps a non-square source
     from stretching the slot it shares. */
  inline-size: var(--where-mark);
  block-size: var(--where-mark);
}
.view__trailicon {
  border-radius: var(--radius-icon);
}
/* a site's mark draws a step smaller than the slot it shares with the calendar, the
   difference given back as margin so the slot and the text's column hold (ListHead's
   img.head__icon has the why) */
img.view__trailicon {
  inline-size: calc(var(--where-mark) * 0.8);
  block-size: calc(var(--where-mark) * 0.8);
  margin: calc(var(--where-mark) * 0.1);
}
/* read views are denser than the editor (no add-item row or controls per folder),
   so the inter-folder gap is a step tighter here (space-6, vs the editor's space-7)
   — the list scans as one block instead of drifting apart. */
/* The trip block. Quiet by construction — it sits between the totals and the gear, and
   the gear is what a reader came for. */
/* Under the toolbar, above the title, scrolling with the page. Matches .editor__modes,
   including leaning on the bar's own padding and the title's leading rather than adding
   a step of its own. */
.view__modes {
  margin-bottom: var(--space-1);
}
/* ...and matches where it SITS, which takes the page's top padding too: with a mode bar
   the column starts .editor__body's one step under the toolbar, not the full step a
   title wants, so flipping between an edit link and its share link leaves the bar where
   it was (it sat 20px lower here). A list with no trip has no bar and keeps the title's. */
.view.has-modes {
  padding-block-start: var(--space-1);
}
.view__trip {
  margin-top: var(--space-6);
}
.view__triph {
  margin: 0 0 var(--space-2);
  font-size: var(--text-base);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--tracking-tight);
  color: var(--foreground-tertiary);
}
/* The days are rows, in the gear list's own rhythm (.folder__items in atoms/folder.scss):
   padding inside each, a hairline between. A day is three lines (its name and figures,
   where it ends, the note), and spacing alone ran them on into one block. The list stands
   a full step off the route's chart and figures above it, a hairline over its first day
   too, so the route and the days read as two things. */
.view__days {
  margin: var(--space-5) 0 0;
}
/* name, then its figures — wraps rather than truncating, because a day with a long
   weekday and two measurements is exactly what a narrow phone gets */
.view__day {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-4);
  padding-block: var(--space-3);
  border-top: 1px solid var(--border-primary);
}
/* the day's heading, in the weight this page gives its other labels (The trip, Route
   climb), so the night under it and the note under that step down from it */
.view__dayname {
  flex: 1 1 auto;
  font-weight: var(--font-weight-semibold);
}
/* baseline, with the icon stepping out of it — the day's figures were landing 1px
   above the day NAME they sit beside (.view__day is a baseline row, and a centred
   inline-flex whose first item is an <svg> hands the row a synthesized baseline off
   its own box instead of the number's). Same fix, same two lines, as .view__trail. */
.view__dayfig {
  flex: none;
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--foreground-tertiary);
  font-variant-numeric: tabular-nums;
}
.view__dayfig > svg {
  flex: none;
  align-self: center;
}
/* a whole line of the wrapping row, under the name and figures and above the note;
   the glyph centred on the words' line as .view__dayfig's is */
.view__daynight {
  flex: 1 0 100%;
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  color: var(--foreground-secondary);
}
.view__daynight > svg {
  flex: none;
  align-self: center;
  color: var(--foreground-tertiary);
}
/* a whole line of the wrapping row, so it always lands under the name and figures */
.view__daynote {
  flex: 1 0 100%;
  color: var(--foreground-tertiary);
  font-style: italic;
}
.view__folders {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}
.view__ungrouped {
  margin-bottom: var(--space-1);
  /* a heading like the folders' (ReadonlyFolderSection), in the paragraph's leading */
  line-height: inherit;
}
/* the people block: heading tight to its chips, the pair one unit in the column */
.view__people {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
</style>
