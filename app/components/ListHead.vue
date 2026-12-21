<script setup lang="ts">
import type { Ref } from "vue";
import { IconChevronDownMedium, IconGlobe2, IconMapPin, IconPencil2 } from "~/icons/central";
import { datesIcon } from "~/utils/datesIcon";
import { SvgIcon } from "~/utils/icon";
import { MAX_TITLE_LEN } from "~~/shared/ops";
import {
  distanceAsTyped,
  distanceFieldValue,
  formatDistance,
  parseDistanceM,
  resolveDistanceUnit,
} from "~~/shared/trailDistance";
import { parseTrailLink, CLEARS_WITH_LINK } from "~~/shared/trailLink";
import { counted } from "~~/shared/tidyText";
import { trailCount } from "~~/shared/tripDay";
// shared/gpx is deliberately absent here AND in useGpxImport, which now owns the
// reading — it is reached through `await import()` inside onGpx, so the file reader
// isn't on the first load of a list nobody imports into. Not even MAX_GPX_BYTES: one
// named import is enough to drag the whole module back onto that path, which is the
// easy way to undo this without noticing.
import type { ListSnapshot } from "~~/shared/types";
import { textDraft } from "~/composables/useLinkPanel";

// The editor's title block: the list's name as a page title, with an optional link to
// the route it was packed for.
//
// One row sits under the title holding either "Add a trail" or the link itself, so
// the affordance occupies exactly the slot its result will — adding a link swaps the row
// in place rather than moving it. The affordance rests quiet and darkens on hover — it
// used to hide until hovered, and the note by .head__meta says why that changed. A
// resolved link raises a card with the destination and its actions: on hover where
// there's a pointer that hovers, on a press on the name everywhere (see `pinned`). ONE
// card, one layout, every device. The title lives in here rather than beside it so DOM
// order matches visual order and tab order follows the eye.
const props = withDefaults(
  defineProps<{
    snapshot: ListSnapshot;
    /**
     * Whether the page's big number is already this route's LENGTH.
     *
     * Planning's headline is the distance at display size, so repeating it here as a
     * caption on the trail link is the same fact twice, six inches apart. The other two
     * views headline the pack's WEIGHT, and there the trail's length is the only place it
     * appears at all — so this is hidden by mode rather than deleted.
     */
    distanceIsHeadline?: boolean;
  }>(),
  { distanceIsHeadline: false },
);

// A trip whose hikes link to two trails or more says how many here: one link would pass for
// the whole trip (shared/tripDay trailCount). Pressed, it opens the panel at what is still
// the whole trip's, a map file and a distance, with no card and no link to edit on the way
// (Ryan, 2026-12-21, of a card with "Show on their days" and "Edit": "this confuses me").
// A link set here before then is kept, and is back when the hikes' links are one or none.
const trails = computed(() => trailCount(props.snapshot.days));

const c = useGearList();
// Everything that hangs off this row overlaps in the same space, so which one is up is
// one value and at most one can be. null = at rest.
//
// "add" and "edit" are the trail panel. "add" is a single URL box — the one job on the
// way in. "edit" is the full set, reached only by hovering an existing link, so naming
// it stays a deliberate second step rather than a second thing to fill in.
//
// "card" is the link card held open. This is what a PRESS on the name does, and it's
// the only way in on a touch device, where there is no hover to reveal it. A fine
// pointer gets hover on top of it, not instead of it — the card is one surface with two
// ways to ask for it, rather than a floating card on the desktop and a second permanent
// in-flow layout on the phone.
//
// "dates" is the trip-dates picker, below.
const surface = ref<"add" | "edit" | "card" | "dates" | null>(null);
const mode = computed(() => (surface.value === "add" || surface.value === "edit" ? surface.value : null));
const pinned = computed(() => surface.value === "card");
const datesOpen = computed(() => surface.value === "dates");
const open = computed(() => mode.value !== null);
// the panel or a pinned card: what a press elsewhere, a drag or Escape puts away
const trailUp = computed(() => surface.value !== null && surface.value !== "dates");
const trailEl = useTemplateRef<HTMLElement>("trailEl");

// WHERE THE THREE SURFACES HANG (LinkCard, LinkPanel, the calendar): below the row unless only above has room, by the rule
// every menu is placed with (useMenuPlacement), and placed again if the window resizes
// while one is up. Each is measured as it is asked for. Sideways only the calendar has a
// choice to make: the card and the panel are capped to the row's width, so they can't
// run off it, and their start-edge anchoring is all they need. The calendar is a fixed
// grid hung off its own button, so it takes the button's trailing edge when the leading
// one would carry it past the right of the window.
const datesPanelEl = useTemplateRef<HTMLElement>("datesPanelEl");
const { atStart: datesAtStart, above: datesAbove, place: placeDates } = useMenuPlacement(datesPanelEl, {
  side: "start",
});
const link = computed(() => parseTrailLink(props.snapshot.trailUrl, props.snapshot.trailLabel));
// The title grows to fit its content. `field-sizing: content` (in the stylesheet)
// does this natively; this is the fallback for engines without it, and it runs ONLY
// there — an explicit inline height overrides content sizing, so running both would
// mean the JS silently replacing the free native path with a forced layout flush per
// keystroke. Collapse to auto first, then take scrollHeight: without the reset the
// box can only ever grow, since scrollHeight of an already-tall textarea includes
// the empty space.
const titleEl = useTemplateRef<HTMLTextAreaElement>("titleEl");

// The four text fields here each hold a DRAFT (useLinkPanel textDraft) while there is
// something typed in them, the same shape ItemInput gives a gear name and for the same reason: never clobber
// what the user is actively typing. The box shows the draft when there is one, else
// what is stored.
//
// Bound straight to the snapshot, a field is re-patched whenever the snapshot is
// REPLACED (Vue re-applies a :value on every render), and the controller replaces it
// out from under you in two places that can't be guarded the way flush() and the poll
// are (`if (!isEditing)`), because both have to install a snapshot to have an editor
// at all: load() adopts the server's copy over the local one it painted first, and
// createFromDraft() adopts the list it just created. Neither carries the characters
// you've typed, because typing isn't an op until it commits — so the box was rewritten
// mid-word and only what you typed AFTERWARDS survived to be committed on blur. A
// three-word name came back as its last word.
//
// A field with nothing typed in it still follows the list, so a name that arrives from
// elsewhere (a collaborator's rename on the poll, the local copy being overtaken by
// the server's) updates the heading you aren't touching.
//
// `send` commits a value, and answers with the reason when it refuses one: the refused
// draft stays in the box with that line, and is not offered again as it stands.
// Committing drops the draft, so the box goes back to the STORED spelling, which the
// reducer may have tidied on the way in. That covers the case nothing reactive would:
// retyping "Ryan's Timberline" over a stored "Ryan’s Timberline" tidies to exactly
// what's already in state, and the straight apostrophe would sit there looking saved.
const titleField = textDraft(
  () => props.snapshot.title,
  (title) => {
    c.setMeta({ title });
  },
);

const fit = () => fitTextarea(titleEl.value);
// Follows what the box actually shows: the initial value, a commit putting the stored
// spelling back (a collapsed run of spaces can shorten the line enough to free a row),
// and any that arrives from OUTSIDE this component — a list loading in, a collaborator's
// rename on a poll. (Typing is covered by @input.)
// Also on resize: the wrap point moves with the column, so a title that fits on one
// line in landscape may need two in portrait.
if (needsTextareaFit) {
  watch(() => titleField.value, () => nextTick(fit), { immediate: true });
  useWindowEvent("resize", fit);
}
function onTitleInput(e: Event) {
  titleField.input(e);
  fit();
}

// The site's mark. A SAVED list gets it joined into its snapshot server-side; a DRAFT has
// no row yet, so we ask for it directly — the browser can't fetch a third-party icon
// itself under the site's CSP. Kept in a local ref rather than written onto the snapshot:
// it's a cache, not list content, and it must never ride along into an op or a create.
const fetchedIcon = ref<string | null>(null);
// URLs already asked about, so a host that has no usable icon is asked ONCE per page
// life rather than again on every save.
const asked = new Map<string, string | null>();
watch(
  // an ARRAY OF GETTERS, not a getter returning an array: Vue only compares element-wise
  // for the former. A fresh array literal is never Object.is-equal to the last one, so
  // the getter form refires whenever anything it touches changes, and re-asked the
  // endpoint on every edit for any host with no icon.
  [() => props.snapshot.trailUrl, () => props.snapshot.trailFaviconDataUrl],
  async ([url, fromServer]) => {
    if (!url || fromServer) return (fetchedIcon.value = null);
    if (asked.has(url)) return (fetchedIcon.value = asked.get(url) ?? null);
    const res = await $fetch<{ dataUrl: string | null }>("/api/trail-favicon", {
      query: { url },
    }).catch(() => null);
    asked.set(url, res?.dataUrl ?? null);
    // the link may have changed while we were away — don't paint a stale site's mark
    if (props.snapshot.trailUrl === url) fetchedIcon.value = res?.dataUrl ?? null;
  },
  { immediate: true },
);
const icon = computed(() => props.snapshot.trailFaviconDataUrl ?? fetchedIcon.value);

// Everything that describes the route the link pointed AT is cleared with it: one
// object (shared/trailLink CLEARS_WITH_LINK), spread here and by the MCP edit_list
// tool, so the next field added there is cleared on both paths.
const clearLink = () => c.setMeta({ trailUrl: "", ...CLEARS_WITH_LINK });

// The panel the link is set and named in, a hike's own too (HikeTrail).
const panel = useLinkPanel({
  open,
  up: trailUp,
  root: trailEl,
  url: () => props.snapshot.trailUrl ?? "",
  label: () => props.snapshot.trailLabel ?? "",
  setUrl: (trailUrl) => (trailUrl ? c.setMeta({ trailUrl }) : clearLink()),
  setLabel: (trailLabel) => c.setMeta({ trailLabel }),
  hide: () => closeTrail(),
});

// ---- the other way in: a GPX ----
// The whole reader — file sniffing, the dialects, the pin offer — is
// useGpxImport. It only ever needed the snapshot and two of the editor's verbs,
// so it lives on its own rather than in the middle of a component that lays out
// a title and some dates. The reasoning about CSP, dedup and route ends went
// with it.
//
// And it loads on the CLICK that needs it, not with the page. The file reader
// (shared/gpx) was already behind an `await import()` inside the composable; the
// composable itself — with the polyline and profile geometry it decodes a route
// through — still rode the editor's first load, ~2.5 KB brotli for every visitor
// to a list nobody imports into. So this is a facade: the three pieces of state
// the template reads, and the two verbs, over an implementation that is fetched
// the first time a file is chosen. Nothing here names the module statically — a
// single import (even a type-only one is safe; a value is not) would drag it back
// onto the first load without a word said, the same trap the shared/gpx note above
// describes. The refs are computeds over the lazy instance so the template's
// bindings are the same as before: the notices (gpxNotice) are writable, because
// "No thanks" and "OK" are assignments.
type GpxImpl = ReturnType<typeof import("~/composables/useGpxImport")["useGpxImport"]>;
const gpxImpl = shallowRef<GpxImpl | null>(null);
const gpxLoading = ref(false);
// The implementation is built after an `await`, outside setup, where a watcher it
// creates (it drops a stale pin offer when the list changes under it) would belong to
// no component and outlive this one. A scope made HERE, in setup, nests in the
// component's own and is disposed with it; the lazy build runs inside that scope.
const gpxScope = effectScope();
// read here, in setup: the lazy build below runs after an await, where a Nuxt composable
// has lost its instance and reads an empty config
const mapOrigins = {
  trailOrigin: useRuntimeConfig().public.mapStyleOrigin,
  elevationOrigin: useRuntimeConfig().public.mapElevationOrigin,
};
const gpxError = computed(() => gpxImpl.value?.gpxError.value ?? "");
const gpxBusy = computed(() => gpxLoading.value || (gpxImpl.value?.gpxBusy.value ?? false));
// one of the reader's notices, null until the reader is loaded
const gpxNotice = <T>(of: (impl: GpxImpl) => Ref<T | null>) =>
  computed<T | null>({
    get: () => (gpxImpl.value ? of(gpxImpl.value).value : null),
    set: (v) => {
      if (gpxImpl.value) of(gpxImpl.value).value = v;
    },
  });
const pending = gpxNotice((impl) => impl.pending);
async function loadGpx(): Promise<GpxImpl> {
  if (gpxImpl.value) return gpxImpl.value;
  gpxLoading.value = true;
  try {
    const { useGpxImport } = await import("~/composables/useGpxImport");
    // a second change event during the fetch lands here too; the first build wins
    return (gpxImpl.value ??= gpxScope.run(() => useGpxImport(c, mapOrigins))!);
  } finally {
    gpxLoading.value = false;
  }
}
async function onGpx(e: Event) {
  const impl = await loadGpx();
  // the <input>'s files are still there after the await — nothing has cleared them;
  // the reader clears the input itself, once it has the file
  return impl.onGpx(e);
}
const confirmPins = () => gpxImpl.value?.confirmPins();
// the typed distance a file's own took the place of (useGpxImport says when), read in
// the unit the field beside it is in; "OK" is an assignment, like the offer's "No thanks"
const replaced = gpxNotice((impl) => impl.replaced);
const keepTyped = () => gpxImpl.value?.keepTyped();
const gpxSnapping = computed(() => gpxImpl.value?.gpxStage.value === "snapping");
// what became of the file's line: snapped, with the file's own a tap away, or kept as it was
const snapped = gpxNotice((impl) => impl.snapped);
const keepFileLine = () => gpxImpl.value?.keepFileLine();
// a figure in the notice, as the field under it writes it (shared/trailDistance distanceAsTyped)
const asTyped = (m: number) => distanceAsTyped(m, distanceUnit.value);

// ---- distance ----
// The route's length, typed. It can't be read off the linked page — see the note atop
// shared/trailDistance.ts — so this is the field that gets it in.

// The owner's pick when they've made one, else miles — see resolveDistanceUnit for why
// the fallback stopped following the weight unit. The picker is for the person whose
// trailhead sign is in kilometres.
const distanceUnit = computed(() => resolveDistanceUnit(props.snapshot.trailDistanceUnit));
// the two as OptionMenu rows: DISTANCE_UNIT_OPTIONS, from app/utils/unitOptions.ts, which
// is where every picker in the app now takes its rows from

// Re-express the SAME stored metres in the newly chosen unit — the stored value never
// moves, only how it reads. (Nothing to convert: the field is derived from metres.)
function pickDistanceUnit(unit: string) {
  c.setMeta({ trailDistanceUnit: unit });
}
// The field shows the bare number; the label beside it carries the unit.
const distanceValue = computed(() =>
  distanceFieldValue(props.snapshot.trailDistanceM, distanceUnit.value),
);
// What the link row shows at rest, beside the name.
const distanceLabel = computed(() =>
  props.snapshot.trailDistanceM && !props.distanceIsHeadline
    ? formatDistance(props.snapshot.trailDistanceM, distanceUnit.value)
    : null,
);

// A bare "12" means the list's own unit; "7.5 mi" on a metric list still means miles,
// because the parser reads a unit when one is typed. An unparseable value clears,
// which is the reducer's rule for this field too.
const distanceField = panel.field(
  () => distanceValue.value,
  (raw) => {
    c.setMeta({ trailDistanceM: parseDistanceM(raw.trim(), distanceUnit.value) ?? "" });
  },
);

function remove() {
  // what describes the ROUTE goes with the link; the trip's distance stays (see
  // CLEARS_WITH_LINK), and the row falls back to showing it
  clearLink();
  surface.value = null;
}

// ---- trip dates ----
// The second thing in the meta row: two optional calendar dates, and only those. It
// answers "when was this trip" for a list you come back to a year later, which the list
// otherwise cannot say.
// The itinerary those dates now imply is NOT here — planning mode owns the days, the
// waypoints and the estimates (see TrailPlanPanel). This row stays the two ends of the
// range, which is the one fact about a trip that belongs beside its title.
const datesEl = useTemplateRef<HTMLElement>("datesEl");
// A trip in the coming week reads "Tomorrow" / "Friday" (formatDateRange says why), and
// the editor only ever renders in the browser, so it is on the reader's clock from the
// first frame. The tick is what carries "Tomorrow" over midnight in a tab left open.
const now = useNow();
const dateLabel = computed(() =>
  formatDateRange(props.snapshot.startDate, props.snapshot.endDate, now.value, { relative: true }),
);

// Opening a surface replaces whatever was up, so no opener has anything to remember.
// Dismissing is the opposite: each one is about its own side. A panel on its way out
// still hears focus leave it, and by then the calendar may be what is up, which is not
// the panel's to close.
function closeTrail() {
  if (surface.value !== "dates") surface.value = null;
}
function closeDates() {
  cancelDatesClose();
  if (surface.value === "dates") surface.value = null;
}

function toggleCard() {
  surface.value = surface.value === "card" ? null : "card";
}

function openDates() {
  surface.value = "dates";
  // focus is the picker's own job: it lands on the grid's one tab stop from onMounted,
  // which fires on every open (it sits under a v-if) — a lookup here found nothing on
  // the very first open, the Lazy chunk still loading, and was redundant on the rest
}
// One write for both ends. The picker hands back the whole span rather than firing
// per field, so a click that begins a new range clears the old end in the SAME op —
// two separate setMeta calls would leave a moment where the end predates the start.
function commitDates(next: { start?: string; end?: string }) {
  c.setMeta({ startDate: next.start ?? "", endDate: next.end ?? "" });
  // any pick restarts the wait: a new start within the beat is a change of mind, and
  // the calendar stays for the end that goes with it
  cancelDatesClose();
  if (next.start && next.end) datesCloseTimer = setTimeout(finishDates, DATES_CLOSE_BEAT);
}
// THE CALENDAR PUTS ITSELF AWAY ONCE THE RANGE IS WHOLE. It stayed up after the second
// date until a click somewhere else, which is one press more than the job has, every
// time. A BEAT LATER, not on the press: the end's cell fills and the band between the
// two tints, and that is the confirmation that the right days were taken. With only a
// start it stays, since the second press may be coming (a one-day trip is the same day
// pressed twice, and closes like any other range). A wrong end is one press on the row
// to reopen, where the grid shows the range and Clear.
// Focus that was in the grid goes back to the dates button, which now reads the range;
// left alone it would fall to the page as the grid unmounts.
const DATES_CLOSE_BEAT = 350;
let datesCloseTimer: ReturnType<typeof setTimeout> | null = null;
function cancelDatesClose() {
  if (datesCloseTimer) clearTimeout(datesCloseTimer);
  datesCloseTimer = null;
}
function finishDates() {
  datesCloseTimer = null;
  if (surface.value !== "dates") return;
  const root = datesEl.value;
  const heldFocus = !!root?.contains(document.activeElement);
  closeDates();
  if (heldFocus) root?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
}
onBeforeUnmount(cancelDatesClose);
function clearDates() {
  c.setMeta({ startDate: "", endDate: "" });
  closeDates();
}
useMenuDismiss(datesOpen, datesEl, closeDates);

function openFields(next: "add" | "edit") {
  surface.value = next;
  void panel.focus();
}
</script>

<template>
  <div class="head">
    <!-- A TEXTAREA, not an input: a list name is a page title and long ones must wrap.
         An <input> is single-line by definition — "Sierra High Route — September 2026" scrolled
         sideways inside its box and you could only ever read the start of it. Rows is 1
         and it grows to fit (see fitTextarea); Enter commits rather than inserting a
         newline, so the value stays the single line of text it is. -->
    <!-- The pencil is a HINT, not a mode. The field stays live — you can click the
         text and type, exactly as before — but nothing on screen said so, and a
         borderless title reads as a heading. Revealed on hover in a slot that is
         always reserved, so nothing reflows when it appears. aria-hidden with no tab
         stop: a <textarea> already announces itself as editable, so the icon is
         decoration for the eye only. -->
    <div class="head__titlewrap">
      <textarea
        ref="titleEl"
        class="field head__title"
        rows="1"
        :maxlength="MAX_TITLE_LEN"
        :value="titleField.value"
        placeholder="List name"
        aria-label="List name"
        autocorrect="off"
        spellcheck="false"
        @input="onTitleInput"
        @keydown.enter.prevent="($event.target as HTMLTextAreaElement).blur()"
        @change="titleField.change"
      />
      <SvgIcon
        :icon="IconPencil2"
        class="head__pencil"
        aria-hidden="true"
      />
    </div>

    <!-- One row under the title, holding either the affordance or its result — the
         "Add a trail" button occupies exactly the slot the link will, so adding one
         swaps the contents in place instead of moving the row across the title. The
         edit panel anchors to this row, so the link stays visible above it. -->
    <p ref="trailEl" class="head__trail">
      <!-- The affordance and the link it produces share this slot, which is the whole
           point of the row. `out-in` so the two never overlap on a one-line row: the
           old leaves, the new arrives on the beat, and the row's min-height holds the
           line through the gap so nothing reflows.
           Its own name, not `menu`: this is an IN-FLOW content swap, not a surface
           hanging off a control — but it spends the same springs as everything
           else, so it reads as the same interface moving. See the motion note in
           atoms/controls.scss. -->
      <Transition name="trailswap" mode="out-in">
      <button
        v-if="!link || trails > 1"
        type="button"
        class="btn btn--quiet head__add"
        :aria-expanded="open"
        :aria-controls="panel.id"
        @click="openFields('add')"
      >
        <!-- 14 = the small icon tier, the size every other inline-with-text icon uses.
             Same glyph the link's own fallback mark uses, so the affordance and what it
             produces read as one thing. -->
        <!-- a PIN, not the globe: this affordance is about the place you're going.
             The two globes below are different — they're the fallback mark for a site
             with no favicon, standing in for "a website", which a pin would misstate. -->
        <SvgIcon :icon="IconMapPin" aria-hidden="true" />
        <!-- A distance with no link reads in the slot, as a set date does beside it: a
             fact rather than an invitation, and still the way into the panel (where the
             link can be added and the distance changed or cleared). -->
        {{ trails > 1 ? [counted(trails, "trail"), distanceLabel].filter(Boolean).join(" · ") : (distanceLabel ?? "Add a trail") }}
      </button>

      <!-- the resolved link: the site's mark + the trail's name. No hostname — the mark
           identifies the site, an opaque URL falls back to showing the hostname AS the
           name, and the card below carries the destination in full. -->
      <LinkCard v-else class="head__anchor" :link="link" :icon="icon" :pinned="pinned" :open="open" :panel-id="panel.id" @edit="openFields('edit')">
        <template #trigger>
        <!-- A BUTTON, not a link: in the editor this opens the card rather than
             navigating. Tapping the name used to leave the page, which on a phone (no
             hover) meant Edit and Remove were unreachable — you'd have to come back to
             get at them. The destination is still one tap away, on the URL inside the
             card. The read views keep a real anchor: there's nothing to edit there, so
             clicking the name should go where it says. -->
        <button
          type="button"
          class="link head__link"
          :aria-expanded="pinned"
          @click="toggleCard"
        >
          <!-- every link carries a mark. The site's own once we've cached it; a globe
               until then — some hosts block the fetch outright. Same 20px box (--icon)
               either way, so nothing shifts when the real icon arrives. -->
          <img
            v-if="icon"
            class="head__icon"
            :src="icon"
            alt=""
            width="20"
            height="20"
          />
          <SvgIcon :icon="IconGlobe2" v-else class="head__icon head__icon--fallback" aria-hidden="true" />
          <span class="t-clip">{{ link.name }}</span>
          <!-- The one fact about the route that isn't in its name. Muted and after the
               name, so it reads as a detail OF the trail rather than a second link;
               absent entirely until it's set, like every other optional field here. -->
          <span v-if="distanceLabel" class="head__dist">{{ distanceLabel }}</span>
        </button>
        </template>
      </LinkCard>
      </Transition>

      <!-- DATES. Same shape as the trail affordance beside it: the button occupies the
           slot its result will, so setting a date swaps the contents in place rather
           than growing the row. -->
      <span ref="datesEl" class="head__dates">
        <button
          type="button"
          class="btn btn--quiet head__add head__datesbtn"
          :aria-expanded="datesOpen"
          @click="datesOpen ? closeDates() : openDates()"
        >
          <SvgIcon :icon="datesIcon(snapshot.startDate)" aria-hidden="true" />
          {{ dateLabel || "Add dates" }}
        </button>
        <Transition name="menu">
          <span
            v-if="datesOpen"
            ref="datesPanelEl"
            class="popover head__datespanel"
            :class="{ 'is-end': !datesAtStart, 'is-above': datesAbove }"
            role="dialog"
            aria-label="Trip dates"
          >
            <!-- Lazy: ListHead is on the editor's first load, but a month grid is
                 only ever seen by someone who opened this popover. It's already
                 behind the v-if, so deferring the CHUNK too costs nothing — the
                 fetch starts on the same click that reveals it. -->
            <LazyDateRangePicker
              :start="snapshot.startDate"
              :end="snapshot.endDate"
              @update="commitDates"
              @vue:mounted="placeDates"
            />
            <!-- No summary line here. The range is already said twice over: the grid
                 fills its two ends and tints between them, and the affordance this
                 popover hangs off has swapped its label to the range. A third copy
                 inside the panel restated what you were looking at. -->
            <!-- THERE ONLY WHEN THERE IS SOMETHING TO CLEAR, and it unfolds. It has been both
                 other ways. Mounted on the first pick, it made the panel jump 40px taller
                 under the pointer. Always laid out and hidden until needed, it left an
                 empty band under the grid for everyone who had not picked a date yet,
                 which is most openings. The row's own reveal (controls.scss, .reveal)
                 opens it over a beat instead, so the panel grows as a motion and rests
                 at the height of what is in it. -->
            <Transition name="reveal">
              <div v-if="snapshot.startDate" class="reveal head__clearrow">
                <button type="button" class="btn btn--quiet head__dateclear" @click="clearDates">Clear</button>
              </div>
            </Transition>
          </span>
        </Transition>
      </span>

      <!-- The edit panel, anchored under the row so the link stays visible above it.
           No "Done": the inputs commit on change (blur/Enter) like every
           other field in the editor, so a confirm button would only be confirming
           something already saved. -->
      <LinkPanel :state="panel" :open="open" :linkless="trails > 1" :edit="mode === 'edit'" :name="link?.name" @remove="remove">
        <template #file>
          <p class="head__gpx">
            <label class="head__gpxbtn">
              <input type="file" :accept="ROUTE_FILE_ACCEPT" @change="onGpx" />
              {{ gpxBusy ? (gpxSnapping ? "Snapping to trails…" : "Reading…") : snapshot.trailProfile ? "Replace map file" : "Import map file" }}
            </label>
            <span class="head__gpxwhy">
              <HelpTip
                text="GPX, KML, KMZ, TCX, FIT, GeoJSON, or GeoRSS. Gives the route’s distance and climb. The file stays in your browser."
                label="Which map files can be read"
                placement="bottom"
                size="sm"
              />
            </span>
          </p>
          <p v-if="gpxError" class="linkpanel__note" role="alert">{{ gpxError }}</p>
          <!-- An OFFER, not an import. The route is already in by the time this appears —
               this is only the pins the file also carried, as many as the list still has room
               for, and they wait because a file can hold thousands and undoing them would be
               one tap each. Phrased with the count so the answer is informed: "add 11" is a
               different question from "add 98" — and 98 is what a yes will do, not a guess. -->
          <p v-if="pending" class="linkpanel__note">
            This route can add {{ counted(pending.pins.length, "waypoint") }}.
            <button type="button" class="head__gpxyes" @click="confirmPins">Add them</button>
            <button type="button" class="head__gpxno foreground-quiet" @click="pending = null">No thanks</button>
          </p>
          <!-- A NOTICE, with the way back in it. The file's distance is already in the
               field above; this says it took the place of one that was typed, and holds
               that figure for as long as the line is here. The same quiet sentence and
               text buttons as the offer, which it can stand beside. -->
          <!-- What became of the file's line. Snapped, with the file's own line one tap away for
               as long as the route is the snapped one; or kept as the file drew it, and why. -->
          <p v-if="snapped?.kind === 'snapped'" class="linkpanel__note">
            Moved onto the map’s trails.
            <button type="button" class="head__gpxyes" @click="keepFileLine">Use the file’s line</button>
            <button type="button" class="head__gpxno foreground-quiet" @click="snapped = null">OK</button>
          </p>
          <p v-else-if="snapped" class="linkpanel__note">
            {{
              snapped.kind === "unreached"
                ? "Couldn’t reach the map’s trails, so the file’s line is kept."
                : snapped.kind === "long"
                  ? "Too long to match to the map’s trails, so the file’s line is kept."
                  : "Few of the map’s trails along this route, so the file’s line is kept."
            }}
            <button type="button" class="head__gpxno foreground-quiet" @click="snapped = null">OK</button>
          </p>
          <p v-if="replaced" class="linkpanel__note">
            Distance changed from {{ asTyped(replaced.wasM) }} to the file’s {{ asTyped(replaced.nowM) }}.
            <button type="button" class="head__gpxyes" @click="keepTyped">Keep {{ asTyped(replaced.wasM) }}</button>
            <button type="button" class="head__gpxno foreground-quiet" @click="replaced = null">OK</button>
          </p>
        </template>
          <!-- The distance is in BOTH modes: it's the trip's length, and a trip has one
               whether or not it has a link (Ryan, 2026-11-10: "we shouldn't hide distance
               entry behind needing a link"). Typed, because it cannot be fetched: the
               linked page answers a server-side GET with 403 and there's no API to ask
               instead. Anyone pasting a trail link is looking at the number on that page.
               A bare number is read in the unit the picker beside it shows; typing
               "7.5 mi" into a list set to km still works, because the parser reads a
               unit off the value and prefers it to the picker's. -->
          <!-- "optional" rides in the LABEL, not the placeholder: a placeholder is gone
               the moment you type, which is exactly when you'd want to know you could
               have left it empty. The other two fields are optional too, but this is
               the one that reads as a thing the app needs — it's the only number in
               here, and a number in a form looks required. -->
          <label class="well-label linkpanel__label" :for="`${panel.id}-dist`">Distance (optional)</label>
          <!-- The unit sits INSIDE the field's row rather than in the label, because
               it's a control and the label isn't. Same chevron-beside-an-abbreviation
               the totals bar and each item row use — one vocabulary for one gesture. -->
          <span class="head__distrow">
            <input
              :id="`${panel.id}-dist`"
              class="well well--compact linkpanel__input head__distinput"
              inputmode="decimal"
              autocorrect="off"
              spellcheck="false"
              :placeholder="distanceUnit === 'mi' ? '7.5' : '12'"
              :value="distanceField.value"
              @input="distanceField.input"
              @change="distanceField.change"
              @keydown.enter="panel.commitAndClose"
            />
            <OptionMenu
              class="head__distunit"
              :options="DISTANCE_UNIT_OPTIONS"
              :current="distanceUnit"
              label="Distance unit"
              title="Change distance unit"
              @pick="pickDistanceUnit"
            >
              <template #trigger="{ open }">
                <span class="t-muted">{{ distanceUnit }}</span>
                <!-- 12/2 = an exact 1px stroke, the small-size counterpart to the
                     total's 16/2.25 — matching ItemRow's per-row unit chevron. -->
                <SvgIcon
                  :icon="IconChevronDownMedium"
                  class="chev"
                  :class="{ 'is-open': open }"
                  size="xs"
                  aria-hidden="true"
                />
              </template>
            </OptionMenu>
          </span>
      </LinkPanel>
    </p>
  </div>
</template>

<!-- lang="scss" for $bp-stack (injected into every scss block by nuxt.config's
     additionalData). This block was plain CSS, where `@media (max-width: $bp-stack)`
     is not a parse error you get told about — the browser simply drops the whole rule
     and the mobile fix below silently does nothing. Every other media query here is a
     capability query (hover/pointer), which is why it had never come up. -->
<style scoped lang="scss">
.head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
/* The title and its hint share a row; the icon sits after the text rather than over
   it, so it can never cover a character of a long name.
   CENTERED on the first line, not on the whole box: a title that wraps to two lines
   would otherwise drag the hint to the middle of the block, away from the words it
   belongs to. `align-items: baseline` can't do it either — the textarea's baseline is
   its LAST line. So the hint is centred against one line's height, set below. */
.head__titlewrap {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
/* Reserved at rest rather than appearing: the box stays in layout, so revealing the
   hint moves nothing. Opacity is what fades; visibility rides along in the same
   transition so it flips at the END of the fade-out and the START of the fade-in
   (that's how visibility interpolates), keeping the hidden hint out of the a11y tree
   without snapping it on or off. */
.head__pencil {
  flex: none;
  /* Centred on the title's CAP HEIGHT, not its line box.
     Centring on the line box put this 4.4px high, because a title's foreground sits low in
     its box: the face's ascent is 0.969em but its caps are only 0.705em, and the
     leading is split evenly above and below. So the optical centre of the word is
     well under the box's middle.
     Cap height, not the rendered glyphs — measuring actual foreground would move the hint
     the moment you typed a "y".
     From the wrapper's top:  .field's padding-top
                            + half-leading (1.2 - 0.969 - 0.219) / 2 = 0.006em
                            + ascent 0.969em
                            - half the cap height 0.352em      = 0.62em to the centre
                            - half the glyph
     em can't be used directly (it would resolve against this SVG's inherited 16px,
     not the title's 32px), so the title's own token is multiplied explicitly. */
  margin-top: calc(var(--space-1) + 0.62 * var(--text-page-title) - var(--icon) / 2);
  color: var(--foreground-tertiary);
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility var(--spring-fade-dur) var(--spring-fade),
    color var(--spring-fade-dur) var(--spring-fade);
}
/* focus reveals it at every pointer; the hover is pointer-gated like every hover (see
   .btn:hover, controls.scss) — the rule below takes the hint off touch anyway, so the gate
   is the house rule here rather than a fix */
.head__titlewrap:focus-within .head__pencil {
  opacity: 1;
  visibility: visible;
  color: var(--foreground-secondary);
}
@media (hover: hover) and (pointer: fine) {
  .head__titlewrap:hover .head__pencil {
    opacity: 1;
    visibility: visible;
  }
}
/* a coarse pointer has no hover to reveal it with, and a permanently-visible hint
   next to every title is clutter — so on touch the field simply stays as it was */
@media (hover: none) {
  .head__pencil {
    display: none;
  }
}
/* The full width (.field's own width: 100%, atoms/controls.scss) is the FALLBACK. Where
   field-sizing works the box shrinks to its text (see the rule at the end of this
   block), which is what puts the hover pencil beside the title instead of stranded at
   the far edge of the column. */
.head__title {
  /* the page-title step — a document title, not a section heading. Well above the 16px
     threshold that triggers iOS Safari's focus-zoom, so .field's literal-1rem
     workaround (controls.scss) doesn't apply here. */
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-bold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-tight);
  /* textarea defaults that have to go for it to read as a title rather than a control:
     no drag handle, no scrollbar (it's sized to its content, so there's nothing to
     scroll), and no min-height from .field — one line at this size is already taller
     than --field-h, and the floor would add dead space under a single-line name. */
  resize: none;
  overflow: hidden;
  min-height: 0;
  /* the primary mechanism: the box sizes to its content, wrapped lines and all. fit()
     in the script is the fallback for engines without it, and is inert where this
     works — see the note there for why only one of the two may ever be live. */
  field-sizing: content;
}
/* Only where the engine actually sizes to content — otherwise width:auto on a plain
   textarea collapses it to its `cols` default (~20 characters). Guarded by @supports
   for the same reason the script's fit() is guarded by CSS.supports. */
@supports (field-sizing: content) {
  .head__title {
    width: auto;
    max-width: 100%;
  }
}
/* much lighter than .field's --foreground-tertiary default: at 32px bold,
   --foreground-tertiary reads as a real title someone typed rather than as an empty
   field. See --foreground-quaternary in tokens.scss for why going under the AA floor is
   sound here specifically. */
.head__title::placeholder {
  color: var(--foreground-quaternary);
}
/* The trail link row. Holds the "Add a trail" button OR the resolved link, in the same
   place, and keeps its height either way so nothing below shifts as the affordance
   fades in or a link is added.
   CENTRED, not baseline-aligned. A .btn is a centred flex box that leads with its icon,
   so the baseline it offers is that icon's foot; the link offers its text's. On one
   line the two were set level with each other, which dropped the link 4px under the
   dates beside it and grew the row from 24px to 28. Every item here is one line of the
   same type size and leading, so centring the boxes puts their text on one baseline,
   which is what baseline alignment was reaching for. */
.head__trail {
  position: relative; /* anchors the edit panel */
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  /* Two gaps, because the two axes are answering different questions.
     ACROSS: --space-4, not --space-2. This row used to hold ONE affordance, where a
     tight gap only had to separate an icon from its label. It now holds two
     independent ones (trail, dates) and at 8px they read as a single run-on phrase.
     DOWN: --space-1, the step the title already sits above this row by. The row wraps,
     so on a phone the dates take a line of their own — and a single `gap` spent the
     across-value there too, dropping the dates 16px under a link that is itself 4px
     under the title. Same two facts about the trip, one stacked four times further
     from it than the other. A wrap is a line break in one stack of meta, not a gap
     between two things standing side by side. */
  gap: var(--space-1) var(--space-4);
  min-height: 1.5em;
}
.head__link {
  display: inline-flex;
  align-items: baseline;
  gap: var(--space-2);
  /* it's a <button> (see the template note) — the reset already strips the UA's chrome
     so it reads as the line of text it looks like; only the tracking needs saying */
  letter-spacing: inherit;
  text-align: start;
}
/* the icon is the one thing that ISN'T type: baseline-aligning a replaced element sits
   its bottom edge on the baseline, which rides visibly high next to the text */
.head__icon {
  flex: none;
  align-self: center;
  /* In type pixels like the globe that stands in for it (main.scss sizes glyphs, not
     images), so past 1920px the site's mark grows with the name beside it. The server
     takes a site's apple-touch-icon first, 180-192px, so there is resolution to grow
     into; a site with only a 16px .ico softens there, on a 3000px window. */
  width: var(--icon);
  height: var(--icon);
  border-radius: var(--radius-icon);
}
/* A SITE'S MARK DRAWS A STEP SMALLER THAN ITS SLOT. A glyph's art lives inside 2–22 of
   its 24 grid, so at --icon it is about 17px of line; a favicon is a filled square that
   used the whole 20 and stood a size up from the calendar under it (Ryan, 2026-11-27:
   "a hair too big"). Four fifths of the slot, the difference given back as margin, so
   the slot is still --icon wide and the name beside it doesn't move, and the fallback
   globe (a glyph, already inset) is untouched. */
img.head__icon {
  width: calc(var(--icon) * 0.8);
  height: calc(var(--icon) * 0.8);
  margin: calc(var(--icon) * 0.1);
}
/* The globe that stands in for a real mark (.head__icon--fallback) and the distance that
   rides after the name (.head__dist) are drawn with the read view's own, beside .link
   in atoms/controls.scss: the trail link reads the same on both. */
.head__anchor {
  /* deliberately NOT a positioning context: the floating card below is absolute, and
     anchoring it here made .head__anchor its containing block — so `max-width: 100%`
     resolved to the width of the NAME. It anchors to .head__trail instead (already
     relative, for the edit panel), whose box is the page column, which is the bound
     the card actually wants. Same left edge either way: the anchor is the row's first
     item, so inset-inline-start: 0 lands in the same place. */
  display: inline-flex;
  align-items: baseline;
  /* content-sized: the card floats out of flow at every pointer, so the anchor is only
     ever as wide as the name it holds and never claims the whole row */
  flex: 0 1 auto;
}
/* .btn's own --space-2 reads loose once the glyph is only 14px. No padding or background:
   the affordance is a line of text in the page's own flow, not a control on a surface, so
   colour alone carries the hover — and with no box, its glyph sits flush at the same x as
   the resolved link's mark with nothing to compensate for. */
/* the foregrounds are .btn--quiet's own (controls.scss) — rest at --foreground-tertiary,
   lift to --foreground-primary under the pointer or keyboard focus; the icon inherits
   currentColor, so it lifts with the text. Restating the resting colour here used to TIE
   the atom's hover on specificity (scoping adds a [data-v-] attribute) and win on order,
   so the button never answered the pointer; the scoped block now says only what is this
   button's. */
.head__add {
  gap: var(--space-1);
  /* BOTH properties in one declaration, including the opacity the media query below
     animates. `transition` is a shorthand: a second declaration replaces the whole list
     rather than adding to it, so a `transition: opacity …` down there would silently drop
     the colour ease and the hover would snap. */
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    color var(--spring-fade-dur) var(--spring-fade);
}
/* Hover-capable pointers only. On touch there IS no hover, so these stay painted —
   hiding them would leave phone users with no way to reach the field at all. Opacity,
   not display, so nothing reflows as the affordance comes and goes. */
/* The meta affordances used to hide until the title block was hovered.
   That was defensible when there was ONE of them and the row was
   otherwise empty; with trail and dates side by side, the row is a real part of the
   header, and a header that appears only when pointed at is a header you don't know
   you have. They rest at --foreground-tertiary and darken on hover instead, so the block
   is still quiet without being blank. (This also retires the touch/keyboard carve-outs the
   reveal needed: nothing to reveal, nothing to except.) */
/* Number and unit on one line, the unit taking only what it needs. NOT absolutely
   positioned inside the field: OptionMenu's button is behind a component boundary, so
   a scoped rule here can't reach it (its own comment says why) — and it already
   carries the button reset this needs. Only the ROOT takes this file's scoped
   attribute, which is why .head__distunit is the only hook, and the chevron is styled
   freely because it's slot content and therefore mine. */
.head__distrow {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.head__distinput {
  flex: 1;
}
.head__distunit {
  flex: none;
}
.head__gpx {
  padding-inline: var(--space-2);
  display: flex;
  align-items: center;
  color: var(--foreground-tertiary);
}
/* The file row is the URL field's second way in, so it hangs off that field at the
   label's own tight step (8) rather than the 16 that separates one pair from the next —
   but it does need SOME air: with none it sat flush on the field's bottom edge and read
   as part of the input. */
.linkpanel__input + .head__gpx {
  margin-block-start: var(--space-2);
}
/* with no link field over it (trails > 1) the file row leads, and the distance under it is
   still a field of its own */
.head__gpx ~ .linkpanel__label {
  margin-block-start: var(--space-4);
}
/* over the (?)'s press area, which reaches past the gap between them */
.head__gpxbtn {
  position: relative;
  z-index: 1;
  color: var(--foreground-secondary);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* the input is the label's, so the whole phrase is the target and no bare file chrome
   lands in a panel built out of the app's own fields */
.head__gpxbtn input {
  display: none;
}
/* the (?) that replaced a line of caveats (HelpTip) */
.head__gpxwhy {
  display: inline-flex;
  margin-left: var(--space-1);
}
/* The two answers to the pins offer. Text buttons rather than real ones: this sits inside
   a sentence in a quiet panel, and a pair of chrome buttons here would outweigh the
   "Import map file" affordance that caused it. Same treatment as head__gpxbtn, which is
   the other thing in this panel you click to make something happen. */
.head__gpxyes,
.head__gpxno {
  text-decoration: underline;
  text-underline-offset: var(--underline-offset);
}
/* the yes stands at primary foreground, so it has nowhere to lift to; the no rests a step
   back and lifts to meet it — .foreground-quiet (atoms/controls.scss), in the markup */
.head__gpxyes {
  margin-left: var(--space-1);
  color: var(--foreground-primary);
}
.head__gpxno {
  margin-left: var(--space-2);
}
/* dates — a sibling of the trail affordance in the same meta row, so it needs its
   own positioning context for the panel below (the row's belongs to the trail one) */
.head__dates {
  position: relative;
  display: inline-flex;
}
/* the dates affordance borrows .head__add wholesale (gap, colour, ease); its own
   .head__datesbtn class carries no rule and is only a hook for the tests */
.head__datespanel {
  position: absolute;
  top: calc(100% + var(--space-1));
  left: 0;
  /* grows out of the Dates button's corner like the trail panel beside it, not from
     its own middle */
  transform-origin: top left;
  z-index: var(--z-menu);
  display: grid;
  padding: var(--space-3);
  width: max-content;
}
/* The calendar flipped over the row, and hung from its button's trailing edge, when its
   usual side would run it off the window (useMenuPlacement, in the script). It grows from
   the corner that faces the control, as before. */
.head__datespanel.is-above {
  top: auto;
  bottom: calc(100% + var(--space-1));
  transform-origin: bottom left;
}
.head__datespanel.is-end {
  left: auto;
  right: 0;
  transform-origin: top right;
}
.head__datespanel.is-above.is-end {
  transform-origin: bottom right;
}
/* the gap above Clear is the row's own, so it folds away with the row (.reveal's
   --reveal-offset): a grid gap would stay behind, 8px under the calendar */
.head__clearrow {
  --reveal-offset: var(--space-2);
}
/* The month grid is a fixed 260px panel, and "Add dates" is the SECOND affordance in
   this row — so on a phone it opens around x=139 and runs 24px past the right edge,
   taking Sunday's whole column off-screen with it. A date you cannot tap is not a
   picker.
   Below 720px the panel resolves against .head__trail instead (already positioned,
   since it anchors the trail edit panel) so it starts at the row's left edge and has
   the full content width to sit in. `top` then measures from the row rather than the
   button, which on a wrapped two-line row is the more predictable of the two anyway.
   The desktop anchoring is untouched. */
@media (max-width: $bp-stack) {
  .head__dates {
    position: static;
  }
}
/* Centred across the grid, not flush to the panel's edge. `justify-self: start` put
   this label's first letter on the panel's content edge — but nothing in the calendar
   above it starts there: every glyph in the grid is CENTRED in a 32px column, so the
   word sat about half a cell left of the column of numbers and read as overhanging.
   Stretching it and letting .btn's own flexbox centre the label lines it up with the
   month name at the other end of the panel, which is the only other full-width row
   here. Given the day cells' height + corner so a hover reads as one of the panel's
   controls rather than as bare text. */
.head__dateclear {
  justify-self: stretch;
  block-size: var(--icon-btn);
  border-radius: var(--radius-2);
  color: var(--foreground-tertiary);
}
/* pointer-gated — it paints (see the note on .btn:hover, controls.scss). The wash
   and the foreground used to sit in two consecutive rules on the identical selector; they
   are one affordance, so they travel as one block now. */
@media (hover: hover) and (pointer: fine) {
  .head__dateclear:hover {
    background: var(--background-hover);
    color: var(--foreground-primary);
  }
}

/* The trail affordance → link swap. Short and small: this is one line inside a page
   header, and anything longer reads as the header being unstable. Same tokens as
   every other family (see the motion note in atoms/controls.scss); reduced-motion is
   handled globally by the duration kill-switch. */
.trailswap-enter-active,
.trailswap-leave-active {
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    translate var(--spring-step-dur) var(--spring-step);
}
/* the link RISES into place — it is the result of an action, so it comes up from
   under the line rather than dropping onto it */
.trailswap-enter-from {
  opacity: 0;
  translate: 0 var(--space-1);
}
.trailswap-leave-to {
  opacity: 0;
  translate: 0 calc(-1 * var(--space-half));
}
</style>
