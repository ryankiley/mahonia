<script setup lang="ts">
import type { SyncOffline } from "~/composables/useOffline";
import { hasRealContent } from "~~/shared/localList";

// The list's live sync state + last-edit time, in one quiet text line on the
// leading edge of the editor's top bar. The words carry the state — "Saving…",
// "Edited 1 hour ago", "Not saved" — and the state word
// swaps in place on change, with no animation. "Saving…" waits until a save has taken
// SLOW_SAVE_MS: most are done in a few milliseconds, and the word flashed for one frame
// (Ryan, 2026-12-22: "a little blip in the top app bar"). Self-contained:
// reads the editor singleton, so callers just drop in <SyncStatus />.
const c = useGearList();
const status = c.status;
const snapshot = c.snapshot;

/** how long a save runs before the line says so; until then it reads as it did at rest */
const SLOW_SAVE_MS = 1000;
const slow = ref(false);
let slowTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  status,
  (s) => {
    clearTimeout(slowTimer);
    slow.value = false;
    if (s === "saving" && import.meta.client) slowTimer = setTimeout(() => (slow.value = true), SLOW_SAVE_MS);
  },
  { immediate: true },
);
onScopeDispose(() => clearTimeout(slowTimer));

// tick the relative time as it ages (30s is finer than the smallest "N minutes"
// step, so "just now" → "1 minute ago" flips promptly without a per-second churn)
const now = useNow();

// authoritative last write, from the server snapshot — so a collaborator's edit the
// poll pulls in moves it too. Absent on a never-server-saved draft.
const editedAt = computed(() => parseIsoTime(snapshot.value?.updatedAt));

// the controller's own hasRealContent gate (a bare "Add an item" row doesn't count) —
// drives the empty-new-list case below
const hasContent = computed(() => !!snapshot.value && hasRealContent(snapshot.value));

// state word (announced on change) and the time suffix (silent, updates in place)
// are kept apart so the 30s tick never re-announces the state
const stateWord = computed(() => {
  switch (status.value) {
    case "loading":
      // NOTHING. The bar stands through a load now (GearEditor's topbar), and a
      // "Loading…" here would be the bar changing after all; the page body says it,
      // and only once the wait is long enough to need saying.
      return "";
    case "saving":
      return slow.value ? "Saving…" : "";
    case "offline":
      // NOTHING TO THE EYE. The account control beside this line is a cloud with a line
      // through it while offline, and pressing it says the rest: you're offline, and the
      // list is saved on this device (AccountMenu, useOffline). The line read "Offline ·
      // saved on device", which a phone cut off at "Offline · save…", and its shorter
      // forms were cut off too: a phone's bar has about fifty pixels here. A screen
      // reader still hears it from this line (`spoken`, below).
      return "";
    case "error":
      return snapshot.value ? "Not saved" : "Couldn’t load";
    case "synced":
      // NOTHING, once it's safely on the server — the time suffix below carries on
      // alone, so the resting line reads "edited 4 minutes ago" rather than
      // "Synced · edited 4 minutes ago".
      //
      // "Synced" is a word that is almost always true, in the most valuable spot in
      // the toolbar, saying nothing you can act on. The timestamp beside it is the
      // half that's actually information. Dropping the state word at rest lets the
      // bar's leading edge hold one thing at a time — the list switcher when all is
      // well, a real state when there is one — and everything below still speaks up
      // the moment there IS news: syncing, offline, not saved, no longer online.
      //
      // A draft with content but no server time yet still says so: "saved on device"
      // is news (it's NOT on the server), which is exactly the test this applies.
      return editedAt.value != null ? "" : hasContent.value ? "Saved on device" : "";
    case "missing":
      // the server no longer knows this list (deleted or reaped) but the local
      // copy is intact — say so honestly instead of claiming a sync state
      return "Link no longer works · saved on device";
    default:
      return ""; // idle
  }
});
// Stands alone: the only state that shows a time is the resting one, whose word has
// stood down (above), so there is never a state word for it to join.
const timeSuffix = computed(() =>
  (status.value === "synced" || (status.value === "saving" && !slow.value)) && editedAt.value != null
    ? `Edited ${timeAgo(editedAt.value, now.value.getTime())}`
    : "",
);

// What this list's sync knows about being offline, said once: the account control reads
// it to draw "offline" in this bar (useOffline), and a screen reader hears it from here.
const offline = computed<SyncOffline>(() =>
  status.value !== "offline" ? null : snapshot.value ? "saved" : "unsaved",
);
const syncOffline = useSyncOffline();
watch(offline, (word) => (syncOffline.value = word), { immediate: true });
onScopeDispose(() => (syncOffline.value = null));
/** said to a screen reader, who has no glyph to go by; drawn for nobody */
const spoken = computed(() =>
  offline.value === "saved" ? "Offline. Saved on this device." : offline.value ? "Offline." : "",
);

// Either half can carry the line now that the resting state drops its word.
const shown = computed(() => stateWord.value !== "" || timeSuffix.value !== "" || spoken.value !== "");
</script>

<template>
  <p v-if="shown" class="syncstatus t-clip" :class="{ 'is-alert': status === 'error' }">
    <!-- polite live region: the state word swaps in place and re-announces on
         change, while the time suffix updates silently outside it (so the 30s tick
         never re-announces) --><span
      aria-live="polite"
    ><span v-if="spoken" class="visually-hidden">{{ spoken }}</span>{{ stateWord }}</span><span v-if="timeSuffix" class="syncstatus__time">{{ timeSuffix }}</span>
  </p>
</template>

<!-- lang="scss" is load-bearing, not decoration: the $bp-stack breakpoint below is
     injected by vite's additionalData (nuxt.config), which only reaches scss blocks.
     In a plain CSS block the literal `$bp-stack` survives to the minifier and fails
     the production build with "Invalid media query" — dev is happy either way. -->
<style scoped lang="scss">
.syncstatus {
  color: var(--foreground-tertiary);
  /* the chrome tier, not body size: this annotates the app rather than being part of
     the list, and it shares a dense toolbar with 32px icon buttons */
  font-size: var(--text-chrome);
  /* one line; a long "edited Jul 8" clips rather than wraps — .t-clip, on the element */
}
/* Below the stack point the bar is genuinely tight, so the TIME goes rather than
   ellipsising: "edited 4 min…" says less than nothing, and a state word, when there
   is one, is the part that's load-bearing. This is the same mobile-crowding concern
   that used to keep the whole line out of the bar; it's answered here instead of by
   relocating the component. */
@media (max-width: $bp-stack) {
  .syncstatus__time {
    display: none;
  }
}
/* a genuine "Not saved" is the one state worth primary foreground */
.syncstatus.is-alert {
  color: var(--foreground-primary);
}
</style>
