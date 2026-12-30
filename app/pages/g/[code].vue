<script setup lang="ts">
import { IconSafeSimple } from "~/icons/central";
import { normalizeShareCode } from "~~/shared/links";
import type { Unit } from "~~/shared/types";
import type { VaultKitPart, VaultRowView } from "~~/shared/vault";
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, ogCardAlt } from "~~/shared/ogCard";
import { gearCardModel } from "~~/shared/ogGearCard";
import { counted } from "~~/shared/tidyText";
import { sharedGearSummary, sharedGearTitle, type SharedGear, type SharedPiece } from "~~/shared/vaultShare";
import { vaultSections } from "~~/shared/vaultView";

// Someone's My Gear, through the read-only link they turned on (/g/{code}). What it may
// show is decided server-side (shared/vaultShare.ts): Gear and Kits, no prices, the
// owner's name only if they set one. This page draws it with My Gear's own sections and
// rows, bare: nothing on it can be changed, and nothing about the reader is kept (the
// sections get no collapse key, so a section folded here is not remembered).
const route = useRoute();
// The code as the server reads it (the one fold, shared/links), or "" for what is no
// code. The address asked is built from that and never from the route's own text: a
// param can hold "../" and a slash, and that would be a request to some other address
// of this site, made as the visitor.
const code = computed(() => normalizeShareCode(String(route.params.code || "")));
// keyed by the code, as the list share page is, so a /g/a → /g/b navigation refetches;
// the request's own fetch on the server, so the read is made as the visitor. What is no
// code is a link that is off, said without asking.
const ask = useRequestFetch();
const { data } = await useAsyncData<SharedGear | null>(
  () => `shared-gear:${code.value}`,
  async () => (code.value ? await ask<SharedGear>(`/api/g/${code.value}`) : null),
);
// never cached anywhere: the owner was told the link stops the moment it is off
useResponseHeader("Cache-Control").value = "private, no-store";
// a link that is off (or never was) answers as missing, so the page says so to anything
// reading the status, not only to a person reading the words
if (import.meta.server && !data.value)
  setResponseStatus(useRequestEvent()!, 404);

const items = computed<SharedPiece[]>(() => data.value?.items ?? []);
const pieces = computed(() => items.value.filter((e) => e.kind !== "kit"));
const kits = computed(() => items.value.filter((e) => e.kind === "kit"));

type Tab = "gear" | "kits";
const tab = ref<Tab>("gear");
const tabs = computed(() => [
  { key: "gear", label: "Items" },
  ...(kits.value.length
    ? [{ key: "kits", label: "Kits" }]
    : []),
]);
const sections = computed(() => vaultSections(pieces.value, false));
const kitNames = computed(() => new Map(kits.value.map((k) => [k.id, k.name])));
const inKits = (e: SharedPiece) =>
  e.inKits
    ?.map((id) => kitNames.value.get(id))
    .filter(Boolean)
    .join(", ") || undefined;
// a kit's part as a row: the part carries its own name and weight (the piece may not be
// on the page at all, a bar in a snack kit), and that is all the row is given
const partEntry = (p: VaultKitPart): VaultRowView => ({
  brand: p.brand,
  name: p.name,
  variant: p.variant,
  weightMg: p.weightMg,
});
// grams, and each piece in the unit its owner picked for it; the reader's choice isn't
// kept, as on a shared list
const unit = ref<Unit>("g");

const title = computed(() => (data.value ? sharedGearTitle(data.value) : ""));
const summary = computed(() => (data.value ? sharedGearSummary(data.value) : ""));
useHead({
  title: () => (data.value ? `${title.value} — Mahonia` : "Mahonia"),
  meta: [{ name: "robots", content: "noindex" }],
});

// THE PREVIEW a pasted link unfurls into (iMessage, Slack): the page's own title, its
// counts as a sentence, and the card /og/g draws. Noindex still keeps the page out of
// search; these tags only feed previews. While the link is off, every getter is empty and
// the app's static site card stands, so a turned-off link advertises nothing. The image's
// alt is the card's own model read as a sentence (ogCardAlt, as a list's is), so it says
// what the card shows.
const origin = useSiteOrigin();
const description = computed(() => (data.value ? `${title.value} on Mahonia: ${summary.value}.` : undefined));
useSeoMeta({
  description: () => description.value,
  ogTitle: () => (data.value ? title.value : undefined),
  ogDescription: () => description.value,
  ogType: "website",
  ogImage: () => (data.value ? `${origin}/og/g/${code.value}` : undefined),
  ogImageAlt: () => (data.value ? ogCardAlt(gearCardModel(data.value)) : undefined),
  ogImageWidth: OG_IMAGE_WIDTH,
  ogImageHeight: OG_IMAGE_HEIGHT,
  ogImageType: () => (data.value ? "image/png" : undefined),
  twitterImage: () => (data.value ? `${origin}/og/g/${code.value}` : undefined),
});
</script>

<template>
  <div>
    <SiteTopbar compact>
      <NuxtLink to="/e" class="btn btn--link">Create a list</NuxtLink>
    </SiteTopbar>

    <main
      v-if="data"
      id="main-content"
      tabindex="-1"
      class="wrap page sharedgear"
    >
      <h1 class="t-title sharedgear__title">{{ title }}</h1>
      <div class="sharedgear__bar">
        <ModeBar
          v-if="tabs.length > 1"
          :modes="tabs"
          :current="tab"
          label="Shared gear view"
          @pick="(k) => (tab = k as Tab)"
        />
      </div>

      <template v-if="tab === 'gear'">
        <p class="t-faint sharedgear__count">{{ counted(pieces.length, "piece") }}</p>
        <VaultSection
          v-for="section in sections"
          :key="section.key"
          :label="section.label"
        >
          <VaultGearRow
            v-for="entry in section.entries"
            :key="entry.id"
            :entry="entry"
            :unit="unit"
            :in-kits="inKits(entry)"
            bare
          />
        </VaultSection>
        <p v-if="!pieces.length" class="t-muted sharedgear__none">
          No gear here yet.
        </p>
      </template>

      <template v-else>
        <VaultSection
          v-for="kit in kits"
          :key="kit.id"
          :label="kit.name"
        >
          <VaultGearRow
            v-for="part in kit.parts ?? []"
            :key="part.id"
            :entry="partEntry(part)"
            :unit="unit"
            :qty="part.qty"
            :marks="false"
            bare
          />
        </VaultSection>
      </template>
    </main>

    <!-- Nothing to show: the site's one-message page, in a missing list's words, with My
         Gear's own mark (the one its signed-out page wears) -->
    <MessagePage v-else :icon="IconSafeSimple">
      <p>This gear link is off, or was mistyped.</p>
    </MessagePage>
  </div>
</template>

<style scoped lang="scss">
.sharedgear__title,
.sharedgear__bar {
  margin-bottom: var(--space-5);
}
.sharedgear__count {
  margin-bottom: var(--space-2);
}
</style>
