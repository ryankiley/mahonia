<script setup lang="ts">
import { IconCloud, IconCloudOff } from "~/icons/central";
import { CloudAlertGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import type { SyncOffline } from "~/composables/useOffline";
import { hasRealContent } from "~~/shared/localList";

// The list's sync state, on the leading edge of the editor's top bar, WHEN THERE IS SOMETHING TO
// SAY. A list that is on the server draws nothing: saved is how it always is, and a mark that is
// always there is read past on the day it changes (Ryan, 2026-12-29: "only if there's some kind
// of error or sync state"). Otherwise one cloud: breathing while a save takes its time, a line
// through it when this device holds the only copy, an exclamation mark in it when a save failed.
// Its tooltip has the words, and so does a press, for a thumb.
// A save shows only once it has taken SLOW_SAVE_MS: most are done in a few milliseconds, and it
// flashed for one frame (Ryan, 2026-12-22: "a little blip in the top app bar").
const emit = defineEmits<{ /** the cloud's words, for the page's toast */ say: [words: string] }>();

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

// the server's last write, absent on a draft it has never had
const editedAt = computed(() => parseIsoTime(snapshot.value?.updatedAt));

// A FAILED SAVE HOLDS until one lands. Each retry goes back through "saving", and the mark left
// and came back with every try, and its toast with it.
const failed = ref(false);
watch(
  status,
  (s) => {
    if (s === "error") failed.value = true;
    else if (s !== "saving") {
      if (failed.value && s === "synced") emit("say", "Saved.");
      failed.value = false;
    }
  },
  { immediate: true },
);

// the controller's own hasRealContent gate (a bare "Add an item" row doesn't count) —
// drives the empty-new-list case below
const hasContent = computed(() => !!snapshot.value && hasRealContent(snapshot.value));

// What this list's sync knows about being offline, for the account's card (useOffline).
const offline = computed<SyncOffline>(() =>
  status.value !== "offline" ? null : snapshot.value ? "saved" : "unsaved",
);
const syncOffline = useSyncOffline();
watch(offline, (word) => (syncOffline.value = word), { immediate: true });
onScopeDispose(() => (syncOffline.value = null));

// Either witness: the browser knows it has no network before a save has had to fail.
const isOffline = useOffline();
// Nothing with no list on screen: the page's body says how a load is going, or how it ended.
const cloud = computed(() => {
  if (!snapshot.value) return null;
  // the server no longer knows this list (deleted or reaped), but this device's copy is intact
  if (status.value === "missing")
    return { icon: CloudAlertGlyph, says: "This link no longer works. The list is saved on this device.", alert: true };
  if (isOffline.value) return { icon: IconCloudOff, says: "Offline. Saved on this device." };
  if (failed.value) return { icon: CloudAlertGlyph, says: "Not saved yet. Trying again.", alert: true };
  if (slow.value) return { icon: IconCloud, says: "Saving…" };
  // a draft the server has never had: said once it holds something
  if (["synced", "saving"].includes(status.value) && editedAt.value == null && hasContent.value)
    return { icon: IconCloudOff, says: "Saved on this device only." };
  return null;
});
// A failed save says so by itself, once: the mark alone could go unseen.
watch(
  () => cloud.value?.alert && cloud.value.says,
  (words) => words && emit("say", words),
);
</script>

<template>
  <div v-if="snapshot" class="syncstatus" :class="{ 'is-alert': cloud?.alert }">
    <Tooltip v-if="cloud" :text="cloud.says" preferred-placement="bottom">
      <button
        type="button"
        class="btn btn--icon btn--ghost syncstatus__cloud"
        :aria-label="cloud.says"
        :class="{ 'is-saving': slow }"
        @click="emit('say', cloud.says)"
      >
        <SvgIcon :icon="cloud.icon" aria-hidden="true" />
      </button>
    </Tooltip>
    <!-- there before it has anything to say, or its first words would go unread -->
    <span class="visually-hidden" aria-live="polite">{{ cloud?.says }}</span>
  </div>
</template>

<style scoped>
.syncstatus {
  display: flex;
  align-items: center;
}
.syncstatus__cloud {
  color: var(--foreground-tertiary);
}
.syncstatus__cloud.is-saving {
  animation: sync-breathe calc(4 * var(--spring-step-dur)) ease-in-out infinite alternate;
}
@keyframes sync-breathe {
  to {
    opacity: var(--opacity-disabled);
  }
}
/* the one state worth full ink */
.syncstatus.is-alert .syncstatus__cloud {
  color: var(--foreground-primary);
}
</style>
