<script setup lang="ts">
import { IconGlobe2, IconSquareBehindSquare1 } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";
import { displayUrl, safeUrl, type TrailLink } from "~~/shared/trailLink";
import { COPY_FAILED, copyText } from "~/utils/clipboard";
import { ROW_FLASH } from "~/components/ItemRow.vue";

// A TRAIL LINK'S NAME AND THE CARD IT RAISES, with the destination and what can be done to
// it: the list's own, under its title (ListHead), and a hike's (HikeTrail). The name is the
// `trigger` slot; the card is up on hover, on focus, and while `pinned`. It hangs from the
// nearest positioned box, whose width bounds it. The default slot stands in the
// destination's place where there is no one link.
const props = defineProps<{
  link: TrailLink | null;
  /** the site's mark, or null for the globe */
  icon: string | null;
  pinned: boolean;
  /** the panel is up in the card's place */
  open: boolean;
  panelId: string;
  /** mount the card only when it is asked for: a trip's day holding a .popover gives up being
   *  skipped off screen and steps over its neighbours (TrailPlanPanel .plan__day) */
  onDemand?: boolean;
}>();
defineEmits<{ edit: [] }>();

const cardEl = useTemplateRef<HTMLElement>("cardEl");
const { above, place } = useMenuPlacement(cardEl);
// the card is always laid out (hidden, not unmounted), so it measures the moment it
// is asked for: a hover or focus on the link (the template), or a press that pins it
watch(() => props.pinned, (p) => p && place());

// …and on demand it's mounted by the pointer or the focus arriving, measured as it lands,
// and gone when they leave
const asked = ref(false);
const laidOut = computed(() => !props.open && (!props.onDemand || asked.value || props.pinned));
function ask() {
  asked.value = true;
  place();
}
function leave(e: PointerEvent | FocusEvent) {
  const el = e.currentTarget as HTMLElement;
  if (e.type === "focusout" ? el.contains(e.relatedTarget as Node | null) || el.matches(":hover") : el.contains(document.activeElement)) return;
  asked.value = false;
}
watch(laidOut, (up) => up && props.onDemand && place(), { flush: "post" });

// what the card SHOWS — the destination without the scheme or `www.`, so the
// characters that fit are the ones that say which trail it is. The href is
// untouched; this is only the label. See displayUrl in shared/trailLink.
const cardUrl = computed(() => {
  const u = safeUrl(props.link?.href);
  return u ? displayUrl(u) : "";
});

// Copy the destination: that URL, not the list's own share link (the toolbar handles
// that one). Goes through the shared copyText(), which carries the async-write +
// execCommand fallback iOS Safari needs, and reports via the editor's toast, reached by
// inject, the way a row reaches it (ROW_FLASH, ItemRow).
const flash = inject(ROW_FLASH, () => {});
async function copyLink() {
  if (props.link) flash((await copyText(props.link.href)) ? "Trail link copied" : COPY_FAILED);
}
</script>

<template>
  <span class="linkanchor" @pointerenter="ask" @focusin="ask" @pointerleave="leave" @focusout="leave">
    <slot name="trigger" />
    <!-- The link card: the destination in full, then the actions on it. Asked
         for — by hover, by a press on the name, or by keyboard focus — rather than
         sitting in the layout, because the link is the content and Edit/Remove are
         only ever wanted deliberately. The press is what carries a phone, which has
         no hover; it means one card at every pointer instead of two layouts. -->
    <span
      v-if="laidOut"
      ref="cardEl"
      class="linkcard popover"
      :class="{ 'is-pinned': pinned, 'is-above': above }"
    >
      <slot />
      <template v-if="link">
      <img
        v-if="icon"
        class="linkcard__icon"
        :src="icon"
        alt=""
        width="14"
        height="14"
      />
      <SvgIcon :icon="IconGlobe2" v-else class="linkcard__icon linkcard__icon--fallback" size="sm" aria-hidden="true" />
      <a
        class="linkcard__url t-clip foreground-quiet"
        :href="link.href"
        target="_blank"
        rel="nofollow ugc noopener noreferrer"
      >{{ cardUrl }}</a>
      <button
        type="button"
        class="btn btn--quiet linkcard__btn"
        aria-label="Copy link"
        @click="copyLink"
      >
        <!-- sm, tracking the card's own 14px type; md is for marks beside 16px text (the
             link row) and reads oversized in here. The line drops a step below sm's
             1.25px as well: among these words a fuller outline carries more
             foreground than they do and stops reading as their equal. 1px is what the
             old tuning drew (1.75 on the 24 grid at 14px); lighter still went
             spindly. -->
        <SvgIcon :icon="IconSquareBehindSquare1" size="sm" :stroke-width="1" aria-hidden="true" />
      </button>
      </template>
      <!-- no Remove here: removal lives one level in, behind Edit (the fields row
           below carries it). Keeping a destructive action out of a surface that
           appears on hover is also just safer. -->
      <!-- 6px gaps between the mark, the URL and the copy glyph, then 12px before
           "Edit" — the icon belongs to the URL it acts on, so it sits with it; the
           word is a separate control and takes the wider gap. -->
      <button
        type="button"
        class="btn btn--quiet linkcard__btn linkcard__edit"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="$emit('edit')"
      >
        Edit
      </button>
    </span>
  </span>
</template>

<style>
.linkanchor {
  display: inline-flex;
  align-items: baseline;
  flex: 0 1 auto;
  min-width: 0;
}
/* The link card: the destination in full, then the actions on it. It FLOATS
   under the link at every pointer type, and it is hidden until asked for. What asks for
   it differs by pointer, and only that: a hover where there is one, a press on the name
   where there isn't (`pinned`, in the script — a press works on a fine pointer too).
   It used to sit permanently in the flow on a coarse pointer, on the reasoning that a
   phone has no hover to reveal it — but that put a URL, a copy button and Edit under
   every title on every phone, permanently, to serve a panel you open rarely. A press
   reveals it, which is the gesture a touch device has, and the phone gets the same
   surface the desktop does rather than a second layout to keep in step. */
.linkcard {
  position: absolute;
  top: 100%;
  inset-inline-start: 0;
  /* menu layer, not --z-float: this is a popover of actions, and it should sit under
     the toast/dialog surfaces rather than competing with them */
  z-index: var(--z-menu);
  display: inline-flex;
  align-items: center;
  /* wider than the icon-to-its-own-text step: the glyph belongs to the URL it acts on,
     "Edit" is a separate control */
  gap: var(--space-2);
  /* out of flow, so it sizes to its CONTENT, bounded by `max-width: 100%` — which is
     the page column, since .head__trail is the containing block (a hike's: its figures' line). Content-sized but
     never past the screen edge. The URL inside carries the shrinking (see below). */
  width: max-content;
  max-width: 100%;
  /* --radius-3 is the small-card step; inner surfaces derive from it with calc() so a
     nested curve can never end up rounder than the box holding it. */
  padding: var(--space-2) var(--space-3);
  /* --radius-3 stays: this card is ~32px tall, and --radius-4 on that is the lozenge
     the token's own note warns about. The SHADOW no longer diverges — the local ring
     and tight drop were there because --shadow-soft had a 48px spread that read mushy
     at this size, and it hasn't since the token became one value for every surface. */
  border-radius: var(--radius-3);
  /* (no --popover-item-radius of its own: nothing in this card takes the menus' row
     corner — a mark, a link and two bare text buttons) */
  font-size: var(--text-chrome);
  /* tight leading, not the inherited 1.5 — the card's height is content + padding, and
     1.5 alone pushed it past the 32px that squares it with the row's icon buttons */
  line-height: var(--leading-tight);
  white-space: nowrap;
  opacity: 0;
  visibility: hidden;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    visibility var(--spring-fade-dur) var(--spring-fade);
}
/* A press on the name pins it open, and keyboard focus reveals it — both at every
   pointer type, so a phone and a tabbing user can reach Edit and Remove. Hover is the
   fine-pointer addition, further down. */
/* over the row instead, when only above has room for it (above, in the script) */
.linkcard.is-above {
  top: auto;
  bottom: 100%;
}
.linkanchor:focus-within .linkcard,
.linkcard.is-pinned {
  opacity: 1;
  visibility: visible;
}
/* muted, not primary foreground — the URL is what you're confirming, not what you act on,
   so the ACTION beside it takes the emphasis. (Darkening it was a guess; it wants to be the
   other way round.) */
/* block, not the browser's default inline: an inline <img> sits on the text baseline and
   reserves descender space under it, which was making the card 34px rather than the 32
   that squares it with the icon buttons in the row above (--icon-btn) */
.linkcard__icon--fallback {
  color: var(--foreground-tertiary);
}
.linkcard__icon {
  flex: none;
  display: block;
  /* type pixels, as .head__icon above */
  width: var(--icon-sm);
  height: var(--icon-sm);
  border-radius: var(--radius-icon);
}
/* The URL FLEXES between a floor and a ceiling rather than being sized by its content.
   Content-sizing gave the two bad ends: a 45-character URL made the card wider than the
   phone, and clamping the card to its parent squeezed the URL to "all…". Between 12ch
   and 32ch it takes what the row can spare — the whole line on a phone, a comfortable
   measure on a desktop — and ellipsises at either end. 12ch is the floor because below
   that the text stops identifying anything; with the card's chrome it still fits the
   narrowest phone — the card floats there too, so this is the rule that keeps it inside
   a 320px screen rather than a second, in-flow layout. */
.linkcard__url {
  flex: 1 1 auto;
  min-width: 12ch;
  max-width: 32ch;
  /* the one thing here that navigates, so it deepens under the pointer and on focus —
     quiet at rest, because the card is a place you land on the way to Edit as often as
     to the trail itself. The foregrounds are .foreground-quiet's (atoms/controls.scss),
     worn in the markup. */
}
/* the actions are the emphasis in this card: primary foreground, at .btn--quiet's regular
   weight. The explicit font-size is load-bearing — .btn hard-sets --text-base (16px), which would otherwise
   leave "Edit" at 16px beside a 12px URL and push the card to 40px tall against the
   reference's 32px. */
.linkcard__btn {
  flex: none;
  color: var(--foreground-primary);
  font-size: var(--text-chrome);
}
/* opens the row's 8px gap out to 12 before the word (see the template note) */
.linkcard__edit {
  margin-inline-start: var(--space-1);
}
@media (hover: hover) and (pointer: fine) {
  /* Hover is this pointer's EXTRA way in: the card itself, and the press that pins it,
     are the base rules above. top:100% with no gap keeps the card's box FLUSH to the
     link's, so travelling down into it never crosses dead space and dismisses the thing
     you were reaching for; the card's own padding supplies the visual offset. */
  .linkanchor:hover .linkcard {
    opacity: 1;
    visibility: visible;
  }
}
</style>
