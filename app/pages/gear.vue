<script setup lang="ts">
import { IconBackpack, IconBlockSortAscending, IconBlockSortDescending, IconChevronDownMedium, IconClock, IconFilterAscending, IconFire2, IconForkKnife, IconLightningBolt, IconPlusMedium, IconSafeSimple, IconShareAndroid, IconShapesPlusXSquareCircle, IconStar, IconToolbox } from "~/icons/central";
import { counted, formatCount, pluralNoun } from "~~/shared/tidyText";
import { SvgIcon } from "~/utils/icon";
import type { Unit } from "~~/shared/types";
import { startingUnits } from "~~/shared/startingUnits";
import type { VaultEntry } from "~~/shared/vault";
import type { VaultOpResult } from "~/composables/useVaultList";
import { gearFamilyLabel, type GearGlyph } from "~~/shared/gearGlyph";
import { kitPartRefs, liveKit } from "~~/shared/vaultKit";
import { formatPrice, sumPrices } from "~~/shared/money";
import { itemDisplayName } from "~~/shared/weights";
import {
  vaultSections,
  searchVaultRows,
  sortVaultRows,
  vaultFamilyOf,
  matchesElsewhere,
  VAULT_TAB_LABEL,
  VAULT_TABS,
  vaultTabOf,
  type VaultTab,
  type VaultView,
} from "~~/shared/vaultView";

// "My Gear" — every piece of gear you've put in a list, in one place, so building
// the next list is picking rather than retyping. That's the name the chrome uses
// everywhere, and /gear the URL people see; "vault" survives as the internal word
// (the API is /api/vault/*, the tables vault_*, the classes .vault__*) — see the
// /vault redirect in nuxt.config for that decision.
//
// Owned by your ACCOUNT — the one part of Mahonia that asks you to sign in. Lists
// stay link-owned and always will; a vault is different because it's the durable
// record of what you own, and the thing you'd most hate to lose to a cleared
// browser. Signing in on another device is what carrying it there means now.
//
// It is also the one place the gear itself can be MAINTAINED: added by hand, and
// corrected in place. A Save from a list writes here too, and a list's figure must
// never talk over one you corrected here — so an edit PINS the field it touched (see
// captureVaultItems).
//
// noindex: it's one person's possessions and there is nothing here for a crawler.
//
// `bare`: no site footer (layouts/default.vue hides it for a body so marked). The page
// is laid out as the editor is, which has none either, and Help, About and Legal are in
// its ⋯ menu as they are in the editor's (VaultMenu).
useHead({
  title: "My Gear — Mahonia",
  meta: [{ name: "robots", content: "noindex" }],
  bodyAttrs: { class: "bare" },
});

// ---- the gear ------------------------------------------------------------
// What "Remove" puts away is a tombstone, so a list still holding the piece can't
// undo the removal; the page doesn't list them. The ways back are the undo toast and
// adding the piece again, which lifts the tombstone (addVaultItems) and brings the
// same piece back, weight and kits included. A second list of gear at the foot of the
// page, there only to reverse a removal, was more page than that is worth (Ryan:
// "feels complicated").
// Offline it is this device's copy, and the page reads but doesn't change: a change to
// My Gear needs the server, so the controls that make one stand down, and a change that
// arrives some other way (the undo bar) is refused and said, not sent to fail. The rows
// also stand down while the copy is showing online, until the server's answer replaces
// it (`readonly`; useVaultList says why).
const { hasVault, hasGear, items, loading, loadError, offline, readonly, offlineNote, load: loadVault } = useVaultList();
const vault = useVaultOps(() => offline.value);
const query = ref("");

// What the last change failed at, under the bar beside a failed load. Its own line
// rather than the load's: a failed kit save reloads to put the page right, and the
// reload clearing the load's line took the message with it. Cleared as the next
// change starts, so an old failure doesn't sit over a page that has since saved.
const opError = ref("");
const fail = (what: string) => (opError.value = `Couldn’t ${what}. Check your connection and try again.`);

// The rows a change is saving, by id: their controls wait. One set, so two quick
// removes don't clear each other's.
const busy = reactive(new Set<number>());

// A row as the vault now has it, in place: every change here answers with its row, so
// a change never re-reads the whole gear (a reload would also re-sort the page under a
// dialog that just closed). Replace-only, so an answer landing after the row was put
// away doesn't bring it back; a new row goes in first, by its caller.
function putRow(row: VaultEntry) {
  const at = items.value.findIndex((i) => i.id === row.id);
  if (at >= 0) items.value[at] = row;
}

// ---- Gear | Kits | Food --------------------------------------------------------
// Tabs at the top, the list's own Gear / Packing / Trip bar (ModeBar) in its spot
// (Ryan: "tabs at the top for kits vs all gear. similar to how pack lists have them").
// Gear is your pieces by kind; Kits is the sets; Food is your food on its own
// (2026-11-09), because almost everything this page was built around is wrong for it:
// food is judged by its calories rather than its weight, it is used up rather than
// owned, and capture saves every snack you ever packed, which buried the gear. Which
// tab a piece sits on is vaultTabOf's rule. Remembered on this device, like the list's
// mode.
const TAB_KEY = "gear.vault.tab.v1";
// the names and order are shared/vaultView's, which the list's panel and the search's
// "2 on Food" read too; the icons are this bar's. Food wears the MEAL's fork and knife,
// one of the two marks its rows carry: it wore the other, the snack's candy, which named
// the whole tab after its smallest things (Ryan: "I don't know if I like candy being the
// main food icon").
const TAB_ICON = { gear: IconBackpack, kits: IconToolbox, food: IconForkKnife };
const TABS = VAULT_TABS.map((key) => ({ key, label: VAULT_TAB_LABEL[key], icon: TAB_ICON[key] }));
// What a tab says when it has nothing to draw: what it holds, then how it fills, as ONE
// paragraph in one voice. It was a line and a quieter line under it, balanced
// separately, which set a headline over body copy for two short sentences and left
// their widths to disagree (Ryan: "let's make the text one unit vs. headline and
// body"). The kit's is Help's own sentence ("My Gear and your account"), so the two
// can't define a kit differently.
const KIT_IS = "A kit is a set you pack together, like a stove, pot, and lighter.";
const EMPTY_COPY: Record<VaultTab, string> = {
  gear: "The gear you own, ready to pick on any list. Add a piece, or save it from a list.",
  kits: `${KIT_IS} It goes onto a list as one group.`,
  food: "Meals and snacks, each with its calories. Add some, or save it from a list.",
};
// a kit is made of gear, so with none the way in is a piece of gear, and the line says so
const KIT_NEEDS_GEAR = `${KIT_IS} It’s made from your gear, so add some first.`;
const isTab = (v: unknown): v is VaultTab => VAULT_TABS.some((t) => t === v);
const [tab, pickTab] = useRememberedChoice<VaultTab>(TAB_KEY, "gear", (v) => (isTab(v) ? v : null));

// ---- how you're looking at it --------------------------------------------
// One control, the order (View); not persisted. There was a second, WHICH gear (all,
// base, worn, consumable), and it went (2026-11-08): worn and consumable are facts about
// a list, most gear in My Gear carries no class at all, and the kinds already put the
// clothing and the food apart.
//
// One order per tab. Gear opens by kind; Food opens most calorie-dense first, the
// question food is sorted by, and is one kind, so it never groups. Choosing an order
// on one tab doesn't reorder the other. Kits keep their own order and offer none.
//
// The pipeline itself is shared/vaultView.ts: pure, and unit-tested without a
// browser, which is where the rules that are invisible until they're wrong live (the
// ranker's limit, when a heading disappears).
const DEFAULT_VIEW = { gear: "kinds", food: "dense" } as const satisfies Record<"gear" | "food", VaultView>;
const views = reactive<Record<"gear" | "food", VaultView>>({ ...DEFAULT_VIEW });
const view = computed(() => (tab.value === "food" ? views.food : views.gear));
function pickView(next: string) {
  if (tab.value === "kits") return;
  views[tab.value] = next as VaultView;
}
// Every piece by id: a kit's items, their owned counts and their live weights read from it.
const gearById = computed(() => new Map(items.value.map((i) => [i.id, i])));
// The gear as the page shows it: each kit's items and total read off the pieces it
// holds (liveKit), so reweighing a stove or putting it away moves its kits at once.
// The vault works the same figures out on every read; the page used to keep copies
// of them in step by hand, and missed an edit and a removal.
const gear = computed(() => items.value.map((i) => liveKit(i, gearById.value)));
const onTab = computed(() => gear.value.filter((i) => vaultTabOf(i) === tab.value));
const found = computed(() => searchVaultRows(onTab.value, query.value));
// A query and a View both claim the order, so one has to yield. RELEVANCE wins under
// the tab's default view — you typed a question and the best answers belong at the
// top, which is what the ranker's cascade is for. An explicitly chosen View wins over
// relevance: you asked for heaviest first, and quietly re-ordering by match quality
// would be the page ignoring the control you just used. Kits keep their own order:
// the View picker isn't on that tab, and a choice made on Gear reordered them unseen.
const filtered = computed(() => {
  const t = tab.value;
  if (t === "kits") return found.value;
  const v = view.value;
  if (v === "kinds" || (query.value.trim() && v === DEFAULT_VIEW[t])) return found.value;
  return sortVaultRows(found.value, v);
});
// A chosen order flattens the Gear tab, and so does a search — see groupVaultByKind.
// Food is one kind, so a heading over it would only repeat the tab.
const flat = computed(() => tab.value === "food" || view.value !== "kinds" || !!query.value.trim());
// The Gear tab's sections: a kind each, or — for a chosen order or a search — one list
// with no heading, so the page draws its rows in one place either way.
const sections = computed(() => vaultSections(filtered.value, flat.value));
const narrowed = computed(() => filtered.value.length !== onTab.value.length);

// The count line counts what the tab holds: pieces on Gear, kits on Kits.
const countNoun = computed(() => (tab.value === "kits" ? "kit" : tab.value === "food" ? "item" : "piece"));

// ---- kits ----------------------------------------------------------------
// id → "Cook kit, Fire kit" for a piece's "In …" line, read off the kits as they now
// stand: one string per row, so it compares by value and a page render doesn't hand
// every row a fresh array
const inKitsById = computed(() => {
  const names = new Map<number, string[]>();
  for (const k of [...gear.value].sort((a, b) => a.id - b.id)) {
    if (k.kind !== "kit") continue;
    const name = itemDisplayName(k.brand, k.name, k.variant);
    for (const p of k.parts ?? []) if (!p.removed) names.set(p.id, [...(names.get(p.id) ?? []), name]);
  }
  return new Map([...names].map(([id, kits]) => [id, kits.join(", ")]));
});
// A kit's items are edited in its section (VaultKitSection); each change sends the whole
// set. Shown at once (liveKit works the counts, line weights and total out from the
// pieces the page holds), then saved and the vault's answer put in place. No re-read
// of the whole gear for a stepper press; only a save that fails reloads, to put the
// page right.
async function setKit(entry: VaultEntry, parts: { id: number; qty: number }[], ownWeightMg: number) {
  if (busy.has(entry.id)) return;
  if (entry.id === DRAFT_ID) return void saveDraftKit(entry.name, parts);
  const before = gear.value.find((i) => i.id === entry.id);
  if (!before) return;
  const held = new Map((before.parts ?? []).map((p) => [p.id, p]));
  putRow({ ...before, kind: "kit", ownWeightMg, parts: parts.map((r) => ({ name: "", weightMg: 0, ...held.get(r.id), id: r.id, qty: r.qty })) });
  busy.add(entry.id);
  opError.value = "";
  const res = await vault.op({ t: "kit", id: entry.id, parts, ownWeightMg });
  busy.delete(entry.id);
  if (!res.ok || !res.item) {
    fail("save the kit");
    // Back as it was first, then the reload. The reload alone was the way back, and
    // when it failed too (the connection gone) the page, and this device's copy with
    // it, kept a kit change that never saved.
    putRow(before);
    return void loadVault();
  }
  putRow(res.item);
  // took something out: say what, and put it back on Undo
  const kept = new Set(parts.map((r) => r.id));
  const gone = (before.parts ?? []).filter((p) => !kept.has(p.id));
  const lostOwn = !!before.ownWeightMg && !ownWeightMg;
  if (gone.length || lostOwn) {
    offerUndo({
      verb: "Took",
      label: gone.length === 1 ? itemDisplayName(gone[0]!.brand, gone[0]!.name, gone[0]!.variant) : gone.length ? counted(gone.length, "item") : "its own weight",
      tail: ` out of ${itemDisplayName(before.brand, before.name, before.variant)}`,
      restore: () => setKit(before, kitPartRefs(before.parts ?? []), before.ownWeightMg ?? 0),
    });
  }
}
// A new kit's first item: make the piece, then make it a kit of that item, then show
// the kit where the draft was.
async function saveDraftKit(name: string, parts: { id: number; qty: number }[]) {
  busy.add(DRAFT_ID);
  opError.value = "";
  const made = await vault.op({ t: "add", name, weightMg: 0 });
  const kit: VaultOpResult = made.ok && made.item ? await vault.op({ t: "kit", id: made.item.id, parts, ownWeightMg: 0 }) : { ok: false };
  if (!kit.ok || !kit.item) {
    if (made.reason === "duplicate") opError.value = "You already have something called that in My Gear.";
    else fail("make that kit");
    // The piece went in but its kit didn't: put it back away, so the draft can simply be
    // tried again (a second add would meet it as "you already have that"), and a piece
    // the add brought back from put away goes back there. One that won't go is real
    // gear now: show it.
    if (made.ok && made.item && !(await vault.remove(made.item.id))) void loadVault();
    busy.delete(DRAFT_ID);
    return;
  }
  busy.delete(DRAFT_ID);
  // THE CURSOR FOLLOWS THE KIT. The draft's section and the saved kit's are two
  // sections (the list is keyed by id, and the kit has only now been given one), so the
  // "Add an item" field you were typing in is unmounted here and focus fell to the page:
  // the second item typed went nowhere. A kit already saved puts its cursor back itself
  // (VaultKitSection, after each save); this is the one add it cannot see. Only when
  // focus was in the draft's field, or has already fallen: a click somewhere else while
  // the kit saved is left where it is.
  const draftAdd = document.querySelector(`[data-kit-add="${DRAFT_ID}"]`);
  const follow = document.activeElement === draftAdd || document.activeElement === document.body;
  draftKit.value = null;
  items.value = [kit.item, ...items.value];
  if (follow) {
    await nextTick();
    document.querySelector<HTMLInputElement>(`[data-kit-add="${kit.item.id}"]`)?.focus();
  }
}
// "New kit", at the foot of the Kits tab the way "Add folder" ends a list (AddFolder):
// the name opens a section there, on its "Add an item" line, and nothing is saved until
// the first item goes in — then the piece and the kit are made together (setKit).
// Writing the piece at once left a 0 g "Cook kit" in your gear whenever you changed
// your mind (Escape, a reload).
const draftKit = ref<VaultEntry | null>(null);
const DRAFT_ID = -1;
function startDraftKit(name: string) {
  draftKit.value = { ...BLANK_PIECE, id: DRAFT_ID, name };
}
// The empty block (the template says why it reads as it does). Shown with no gear at
// all, once that is known and not while offline, or on a tab with none of its own; never
// over a search, which has its own line, or a kit being named.
const emptyShown = computed(() => {
  if (!items.value.length) return !offline.value && !loading.value;
  return !onTab.value.length && !query.value.trim() && !(tab.value === "kits" && draftKit.value);
});
// What adding is called on the open tab: the bar's button and the empty block's say it
// alike, since they open the one dialog.
const addLabel = computed(() => (tab.value === "food" ? "Add food" : "Add gear"));
const emptyTab = computed(() => {
  const t = tab.value;
  const noGear = !items.value.length;
  const kit = t === "kits" && !noGear;
  return {
    icon: TAB_ICON[t],
    text: t === "kits" && noGear ? KIT_NEEDS_GEAR : EMPTY_COPY[t],
    kit: kit && !readonly.value,
    // gated as the bar's own add is: a change to My Gear needs the server
    add: kit || offline.value ? "" : addLabel.value,
    list: noGear,
  };
});
// the Kits tab's sections: the kits, then an unsaved new kit where "New kit" was
const kitSections = computed(() => (draftKit.value ? [...filtered.value, draftKit.value] : filtered.value));
// What the gear on screen cost. Follows `filtered` like the weight beside it — both
// figures describe what you are looking at, so a search for "jacket" answers what the
// jackets cost without a second control.
//
// Absent for a vault holding two currencies, which is sumPrices' rule and not a
// display decision: no figure at all beats a figure that adds pounds to dollars.
//
// Absent on Food too. Food is bought to be eaten, so a total of what your food cost
// adds up meals long gone: the reason the weight total went (it added up everything
// you own, which nobody carries at once). Splitting food off is also what keeps the
// Gear tab's total to what your kit is worth.
const totalPrice = computed(() => (tab.value === "food" ? undefined : sumPrices(filtered.value)));
// The money this vault keeps its prices in, when it keeps them in one — over ALL
// the gear, not the filtered view, because which currency you buy in is not a
// property of what you're currently looking at. Handed to the edit dialog so a
// price typed as a bare number joins the currency you've already stated instead of
// sitting currency-less next to a total that has one. Absent for a vault holding
// two, which is the same state that withholds the total (sumPrices).
const vaultCurrency = computed(() => sumPrices(items.value)?.currency);
// A total standing for three rows out of ninety is a true number that reads as a
// bigger claim than it is, so the figure names its own denominator — but only when
// there is one worth naming.
const priceTitle = computed(() => {
  const total = totalPrice.value;
  if (!total) return undefined;
  return total.counted === filtered.value.length
    ? "What this gear cost"
    : `What ${total.counted} of these ${filtered.value.length} pieces cost. The rest have no price.`;
});

// A search answers inside the open tab; this is where else it matched (matchesElsewhere),
// said under the results, or in place of them when the tab found nothing. The query is
// one for the whole page, so following a count keeps it typed.
const elsewhere = computed(() => matchesElsewhere(gear.value, query.value, tab.value));
// The count you pressed is gone once its tab is open, so the keyboard goes back to the
// search rather than falling to the top of the page.
const searchEl = useTemplateRef<{ focus: () => void }>("searchEl");
function followElsewhere(to: VaultTab) {
  pickTab(to);
  nextTick(() => searchEl.value?.focus());
}

// ---- adding gear by hand -------------------------------------------------
// The way in for gear no list holds: the pack you bought yesterday and haven't packed
// yet. Gear on a list comes in by its row's Save, or the list's "Add to My Gear…".
//
// "Add gear" opens the edit dialog blank (VaultItemModal's `adding`), with a catalog
// search over the form: one form for adding and correcting, so a piece goes in with
// everything it can hold. It replaced an inline name-and-weight row, which hid the
// rest and read as broken. A piece lands under its kind by itself.
const BLANK_PIECE: VaultEntry = { id: 0, normKey: "", name: "", weightMg: 0, timesSeen: 0, lastUsedAt: "", createdAt: "" };
function openAdd() {
  if (offline.value) return;
  query.value = "";
  editing.value = { ...BLANK_PIECE };
}
// in place, first in its kind (the page orders by last use), rather than a reload
// (the dialog closes itself, with `close`, only when the add was made in the opening
// still showing: a late one lands here with the dialog on something else)
function onItemAdded(item: VaultEntry) {
  items.value = [item, ...items.value];
  offerAdded(item);
}

// A piece sorts itself into its kind, often far down the page or into a collapsed
// section, so the add row reset under a piece that had silently gone somewhere else
// (the 2026-11-08 UX audit's first finding). Say where, with the way back. Undo is a
// put-away, the only removal there is (a tombstone; see remove.post.ts).
function offerAdded(item: VaultEntry) {
  const kind = vaultFamilyOf(item);
  offerUndo({
    verb: "Added",
    label: itemDisplayName(item.brand, item.name, item.variant),
    tail: ` to ${gearFamilyLabel(kind)}`,
    restore: () => putAway(item),
  });
}

// ---- editing in place ----------------------------------------------------
// The dialog is Lazy + v-if on "has it ever opened", so its chunk never loads for
// someone who only came to look — the LazyCatalogCorrectionModal idiom.
const editing = ref<VaultEntry | null>(null);
const editorEverOpened = useLatch(() => editing.value);
// Adding is the dialog open on the blank piece (openAdd): no stored piece has its id.
const adding = computed(() => editing.value?.id === BLANK_PIECE.id);
// The brands and gear types your gear already uses, most used first: the dialog suggests
// them ahead of the catalog's under Brand and Gear type.
const knownVocab = computed(() => {
  const rank = (values: (string | undefined)[]) => {
    const n = new Map<string, number>();
    for (const v of values) if (v?.trim()) n.set(v.trim(), (n.get(v.trim()) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  };
  return { brands: rank(items.value.map((i) => i.brand)), types: rank(items.value.map((i) => i.commonName)) };
});
function openEdit(entry: VaultEntry) {
  if (readonly.value) return;
  editing.value = entry;
}
// One field picked on a row — a piece's own unit, or its icon — the way a list row
// takes it: shown at once, then saved. The server's answer replaces the row; a save
// that fails puts the old value back. Only the row's latest pick does either: an
// earlier one answering late would put back a value since replaced.
const latestPatch = new Map<number, number>();
async function patchEntry(
  entry: VaultEntry,
  patch: Pick<VaultEntry, "entryUnit"> | Pick<VaultEntry, "name"> | { icon: VaultEntry["icon"] | null },
  what: string,
) {
  const before = items.value.find((i) => i.id === entry.id);
  if (!before) return;
  const mine = (latestPatch.get(entry.id) ?? 0) + 1;
  latestPatch.set(entry.id, mine);
  putRow({ ...before, ...patch, icon: "icon" in patch ? (patch.icon ?? undefined) : before.icon });
  opError.value = "";
  const res = await vault.op({ t: "edit", id: entry.id, patch });
  if (latestPatch.get(entry.id) !== mine) return;
  if (res.ok && res.item) return putRow(res.item);
  putRow(before);
  fail(`save that ${what}`);
}
// a kit's name, typed on its open row (the only thing about a kit a dialog held)
function renameKit(entry: VaultEntry, name: string) {
  if (entry.id === DRAFT_ID && draftKit.value) return void (draftKit.value = { ...draftKit.value, name });
  void patchEntry(entry, { name }, "name");
}
function setEntryUnit(entry: VaultEntry, u: Unit) {
  if (entry.entryUnit !== u) void patchEntry(entry, { entryUnit: u }, "unit");
}
// A new icon can move the piece to another kind, and so out from under your pointer:
// when it does, say where it went, with the way back.
async function setEntryIcon(entry: VaultEntry, glyph: GearGlyph | null) {
  const was = entry.icon ?? null;
  if (was === glyph) return;
  const from = vaultFamilyOf(entry);
  const to = vaultFamilyOf({ ...entry, icon: glyph ?? undefined });
  await patchEntry(entry, { icon: glyph }, "icon");
  if (from === to || (items.value.find((i) => i.id === entry.id)?.icon ?? null) !== glyph) return;
  offerUndo({
    verb: "Moved",
    label: itemDisplayName(entry.brand, entry.name, entry.variant),
    tail: ` to ${gearFamilyLabel(to)}`,
    restore: () => patchEntry({ ...entry, icon: glyph ?? undefined }, { icon: was }, "icon"),
  });
}
// Patch the one row in place rather than re-reading the vault: the endpoint returns
// the row as it now stands, and a full reload would re-sort the page under a dialog
// that just closed (a rename can move a row under A–Z).
function onItemSaved(item: VaultEntry) {
  const was = items.value.find((i) => i.id === item.id);
  putRow(item);
  // no close here: the dialog sends `close` itself, and only for a save made in the
  // opening still on screen — a late save from a piece already left must not shut the
  // dialog someone has since opened on another piece, and lose what they typed there
  // owning fewer than a kit held brings the kit down to it (the vault does that), so
  // the kits it is in read again
  if (item.inKits?.length && (item.owned ?? 1) < (was?.owned ?? 1)) void loadVault();
}

// ---- units ---------------------------------------------------------------
// The vault has no list to inherit a unit from, so it takes its default from the
// most recent list on this device (whatever you already work in), else the browser's
// region's (shared/startingUnits), and there is no page-wide picker to override it:
// each row picks its own unit. It inherits that list's UNIT, not just its system, so
// a list kept in kg opens the vault in kg.
const unit = ref<Unit>("g");
onMounted(() => {
  unit.value = startingUnits(useMyLists().newestUnit()).displayUnit;
});

// ---- remove + undo -------------------------------------------------------
// No confirm dialog: removing gear is small, reversible, and something you'd do
// several times in a row while tidying. An immediate removal with an undo beats a
// modal per row. (Deleting a whole LIST keeps its dialog — that one isn't
// reversible.)
// The undo bar: the editor's own (UndoBar, on useUndo's timer), holding what happened
// and how to take it back. Every change here that takes something away offers it: a
// piece removed, an item taken out of a kit (Ryan: "we should audit for toasts that
// don't allow undo"); and an add offers to take the piece back off.
const { pending: undoable, offer: offerUndo, hold: holdUndo, release: releaseUndo, clear: clearUndo, take: undo } = useUndo();
onBeforeUnmount(clearUndo);

// Put a piece away: Remove's, and the way back from an add. True when it went.
async function putAway(entry: VaultEntry): Promise<boolean> {
  busy.add(entry.id);
  opError.value = "";
  const ok = await vault.remove(entry.id);
  busy.delete(entry.id);
  if (!ok) fail("remove that");
  else items.value = items.value.filter((i) => i.id !== entry.id);
  return ok;
}
async function remove(entry: VaultEntry) {
  if (!(await putAway(entry))) return;
  offerUndo({ verb: "Removed", label: itemDisplayName(entry.brand, entry.name, entry.variant), restore: () => putBack(entry) });
}
// Remove's way back. A reload rather than a put: the piece comes back into every kit
// that held it.
async function putBack(entry: VaultEntry) {
  opError.value = "";
  if (await vault.remove(entry.id, true)) await loadVault();
  else fail("put that back");
}

// Sign in without losing the vault behind it — the account opens over this page.
const { open: openAccount } = useAccountModal();
// The page's own order. A–Z / Heaviest / Lightest wear sort glyphs (A–Z the ordered
// list with A over Z); By kind takes a grid mark because it is a LAYOUT, not a sort
// key, and shouldn't borrow one.
// In the order they're reached for: the layout, then weight (the reason anyone sorts
// gear in a pack-weight app: what to cut), then use, and A–Z last, since the search
// already finds a thing by its name.
const VIEW_OPTIONS = [
  { key: "kinds", label: "By kind", icon: IconShapesPlusXSquareCircle },
  { key: "heaviest", label: "Heaviest", icon: IconBlockSortDescending },
  { key: "lightest", label: "Lightest", icon: IconBlockSortAscending },
  { key: "recent", label: "Recently used", icon: IconClock },
  { key: "most", label: "Most used", icon: IconStar },
  { key: "az", label: "A–Z", icon: IconFilterAscending },
];
// Food's: calories for the weight first (what a bar and a dinner are compared by),
// then calories outright, then the Gear tab's orders without By kind, since food is
// one kind.
const FOOD_VIEW_OPTIONS = [
  { key: "dense", label: "Calorie dense", icon: IconLightningBolt },
  { key: "kcal", label: "Most calories", icon: IconFire2 },
  ...VIEW_OPTIONS.filter((o) => o.key !== "kinds"),
];
const viewOptions = computed(() => (tab.value === "food" ? FOOD_VIEW_OPTIONS : VIEW_OPTIONS));
// The trigger wears its current option's mark and name in place of a "View" word: the
// value already says which question it answers, and the mark is the one the open menu
// puts beside the same row.
const viewOption = computed(() => viewOptions.value.find((o) => o.key === view.value) ?? viewOptions.value[0]!);

// ---- taking it with you --------------------------------------------------
// My Gear is the one thing an account holds rather than a link, which makes it the
// one thing you can't already take with you by copying a URL — and until this, the
// only account-level data operation was delete.
//
// ALL of it, not what a search has narrowed to: that is how you're looking at your
// gear, and a file called my-gear that quietly held only the jackets would be a worse
// answer than no file. `items` is the live gear — what
// "Remove" put away isn't loaded at all, which is the answer you'd want from a file
// called my-gear.
//
// The exporter is imported on demand, like the list's four: someone who never
// exports shouldn't download the code that formats a CSV. Warmed when the menu
// opens and awaited when a row is pressed — a warmed import() resolves from module
// cache in a microtask, so the row doesn't sit there while a chunk is fetched.
// (useListExports warms for the same reason, with a sharper one behind it: its
// clipboard writes must stay inside iOS Safari's user-gesture window.)
const exporter = () => import("~~/shared/exporters/vault");
// The ⋯'s own rows. Import and feedback are dialogs rather than downloads, so the
// menu's one emit forks here instead of the menu knowing which of its rows is which
// kind. The feedback box is the app-wide one the editor's ⋯ opens (useFeedback).
const importOpen = ref(false);
const importEverOpened = useLatch(() => importOpen.value);
const { open: openFeedback } = useFeedback();
// the read-only link to this gear: the bar's share glyph opens the Sharing panel, as on
// a list (VaultSharePanel); the copying and stopping are useVaultShare's, and say how
// they went in the page's toast, since the panel has closed by then
const { toast, flash } = useToast();
const share = useVaultShare(flash);
const shareRef = useTemplateRef<HTMLElement>("shareRef");
const shareOpen = ref(false);
// gear to export, and (signed in, online) an account to share it from: the ⋯ menu reads
// the first, the share glyph both
const canExport = computed(() => hasGear.value && items.value.length > 0);
const canShare = computed(() => hasVault.value && !offline.value && canExport.value);
useMenuDismiss(shareOpen, shareRef);
watch(shareOpen, (open) => open && share.refresh());
// The panel's code, fetched when the pointer comes to the glyph or the keyboard does, as
// the editor's My Gear button fetches its pane: the press then finds it here instead of
// asking for it. Chrome has usually fetched it already (the page's prefetch hint), but
// Safari takes no hint, and without the service worker's copy its first open waited a
// round trip after the press (measured at a 150 ms round trip and 4x CPU: 229 ms from the
// press to the panel, 19 ms after a quarter second's hover). Same import as the Lazy
// component's, so the same chunk. A failed fetch is forgotten, so the next reach asks
// again, and the press's own import is the one that answers for it.
let sharePanelChunk: Promise<unknown> | undefined;
function warmSharePanel() {
  sharePanelChunk ??= import("~/components/VaultSharePanel.vue").catch(() => (sharePanelChunk = undefined));
}
function onMenuPick(action: string) {
  if (action === "feedback") return openFeedback();
  if (action !== "import") return void exportGear(action);
  importOpen.value = true;
}

async function exportGear(kind: string) {
  opError.value = "";
  try {
    const { vaultToCsv, vaultToJson } = await exporter();
    const all = { items: gear.value };
    // dated, like the account export beside it: the second download is otherwise
    // "my-gear (1).csv", and the date is what tells two of them apart later
    const base = `my-gear-${new Date().toISOString().slice(0, 10)}`;
    if (kind === "json") {
      downloadFile(`${base}.json`, vaultToJson(all), "application/json");
    } else {
      downloadFile(`${base}.csv`, vaultToCsv(all, unit.value), "text/csv");
    }
  } catch {
    // the chunk can fail to load (offline before the SW cached it) — the page's own
    // error line, rather than a silent no-op on a button you just pressed
    fail("build that file");
  }
}
</script>

<template>
  <div class="gearpage">
    <!-- compact: the bar's trailing group is now a glyph row behind one text action
         — the read views' exact shape, which is what the flag is for. Without it the
         looser gaps ran "Create a list" onto two lines at 375px once the ⋯ arrived,
         and the account control changed between a word and a glyph with the session. -->
    <!-- No page label: the Gear / Kits tabs under the bar say where you are, and the
         h1 below keeps the page's name for the outline. -->
    <SiteTopbar compact>
      <!-- Not the wordmark: the editor's own "Your packs" switcher, in the spot it holds
           on a list, so the two bars read alike and every list is one tap away (the
           wordmark only went home). Client-only: the lists it names live in this
           browser and the account, and the server has neither. The fallback holds its
           width so "My Gear" doesn't jump when it arrives. -->
      <template #lead>
        <ClientOnly>
          <ListMenu :current-share-code="null" @new-list="navigateTo('/e')" />
          <template #fallback><span class="gear__leadhold" aria-hidden="true">Your packs</span></template>
        </ClientOnly>
      </template>
      <!-- The bar's end-cap, where every ⋯ on the site sits — after the account
           control (see SiteTopbar's #end). It leads with "Create a list", which used to
           be a word in the bar and crowded it, then holds the import and export, which
           are actions on the whole page rather than ways of looking at it, so they don't
           belong beside the search and the order.
           Present for everyone: signed out it is only the way to a new list. Import
           needs an account, and works on an empty vault (restoring a backup onto a new
           machine is the case with nothing to export); the DOWNLOAD rows are the ones
           gated on having gear (canExport): a control worth no action is absent, not
           inert.
           ClientOnly for the reason the page body is: the server has no session, and
           a signed-in browser hydrates with one, so a v-if on it mismatches. -->
      <template #end>
        <ClientOnly>
          <!-- Sharing is a glyph in the bar, where the editor keeps its own (account,
               share, ⋯), not a row in the ⋯: one act, one place, on every page. Only
               when there is gear to share and an account to share it from. -->
          <div v-if="canShare" ref="shareRef" class="menu gear__sharemenu">
            <Tooltip text="Sharing" preferred-placement="bottom" :disabled="shareOpen">
              <button
                type="button"
                class="btn btn--icon btn--ghost"
                :class="{ 'is-on': shareOpen }"
                aria-label="Sharing"
                aria-haspopup="dialog"
                :aria-expanded="shareOpen"
                @pointerenter="warmSharePanel"
                @focus="warmSharePanel"
                @click="shareOpen = !shareOpen"
              >
                <SvgIcon :icon="IconShareAndroid" />
              </button>
            </Tooltip>
            <Transition name="menu">
              <LazyVaultSharePanel
                v-if="shareOpen"
                :sharing="share.sharing.value"
                @close="shareOpen = false"
                @copy="share.copy()"
                @stop="share.stop()"
              />
            </Transition>
          </div>
          <VaultMenu
            :signed-in="hasVault && !offline"
            :can-export="canExport"
            @open="exporter"
            @pick="onMenuPick"
          />
          <!-- the ⋯ is there for everyone, so the server holds its place (see AccountMenu's
               fallback for what an empty slot here cost) -->
          <template #fallback><span class="btn btn--icon gear__endhold" aria-hidden="true" /></template>
        </ClientOnly>
      </template>
    </SiteTopbar>

    <main id="main-content" tabindex="-1" class="wrap page vault__page">
      <!-- Exactly one h1 in every state, and only the gear's is seen: it is the page's
           title in the spot a list's name holds (below). Signed out and still loading,
           the page is one centred message, and a title over it would pull the eye to
           a corner, so there the heading is only for the outline. -->
      <ClientOnly>

        <!-- Signed out. One question, so the column centres and narrows, and the
             sentence answers only the thing this page raises — why this one thing
             wants an account — before getting out of the way. Lists are named
             because that's the promise people came for, and this page must not
             read as it being withdrawn.
             WORD FOR WORD the gear pane's own prompt (VaultPane). It is the same
             question asked in two places, and answering it twice in two voices is
             how a product starts sounding like two products. Change one, change
             both. -->
        <div v-if="!hasGear" class="vault__auth vault__mid">
          <h1 class="visually-hidden">My Gear</h1>
          <SvgIcon :icon="IconSafeSimple" size="xl" class="page__mark" aria-hidden="true" />
          <p class="vault__sentline">{{ VAULT_ASK }}</p>
          <button type="button" class="btn btn--primary" @click="openAccount">Sign in</button>
        </div>

        <!-- the gear -->
        <div v-else class="vault__body">
          <!-- The list's own order, top to bottom: the tabs, the page's name at the
               page-title step with a quiet line of facts under it, then what you do
               with the page. A list's head carries a display-size total below that; this
               page has no such figure (see the count), so the name and the count are the
               head and the tools come straight after. -->
          <div class="vault__tabbar">
            <ModeBar :modes="TABS" :current="tab" label="My Gear view" @pick="pickTab" />
          </div>
          <div class="vault__head">
            <h1 class="vault__title">My Gear</h1>
            <p v-if="onTab.length" class="t-muted vault__count">
              <template v-if="narrowed">{{ formatCount(filtered.length) }} of {{ formatCount(onTab.length) }}</template>
              <template v-else>{{ formatCount(onTab.length) }}</template>
              {{ pluralNoun(onTab.length, countNoun) }}
              <!-- No weight total: it added up everything you own, which nobody carries
                   at once, so it answered no question (it went 2026-11-08, with the unit
                   picker it doubled as; each row has its own, and the page opens in your
                   most recent list's unit). What it cost stays: that
                   one is a real question about a closet, and the reason a price is worth
                   recording at all. -->
              <template v-if="totalPrice">
                · <span class="t-num" :title="priceTitle">{{ formatPrice(totalPrice.cents, totalPrice.currency) }}</span>
              </template>
            </p>
          </div>
          <!-- Nothing to search or order until there IS gear — controls over
               "Nothing here yet" are furniture for a room with no floor. The same goes
               for one TAB with nothing on it: a search field and "0 kits" over "No kits
               yet" were two controls and a count for an empty room, and they pushed
               its centred sentence down the page. A query keeps the field up, since
               the query is the whole page's and this is where it is cleared. -->
          <!-- ONE ROW OF TOOLS, one shape: the search, the order and the add are the same
               height, corner and ground, side by side, so they read as one toolbar
               rather than a field, a caption and a link scattered over two rows. The
               search takes the slack, so the other two sit on the trailing edge over
               the rows' own trailing controls. -->
          <div v-if="items.length && (onTab.length || query.trim())" class="vault__bar">
            <!-- the field and its own clear — SearchField, the same control the gear
                 pane draws; only the sizing is this page's -->
            <!-- Just "Search": the title over it already says whose gear this is, and
                 "Search your gear…" under "My Gear" said it twice. -->
            <SearchField
              ref="searchEl"
              v-model="query"
              class="vault__searchwrap"
              label="Search"
            />

            <!-- The question a gear of two hundred rows raises, what order, as the
                 app's own picker. It rides the trailing edge, over the rows' own
                 trailing controls. -->
            <!-- Not on Kits: kits are a handful of sections, not a list to order or sort -->
            <!-- The trigger shows the current order, so its own label says it too
                 (OptionMenu's triggerLabel): a bare label replaced it for a screen reader. -->
            <OptionMenu
              v-if="tab !== 'kits'"
              class="vault__view"
              :options="viewOptions"
              :current="view"
              :label="`Sort your ${tab}`"
              :trigger-label="`${viewOption.label}, change how your ${tab} is sorted`"
              @pick="pickView"
            >
              <template #trigger="{ open }">
                <SvgIcon :icon="viewOption.icon" class="vault__viewmark" aria-hidden="true" />
                <span class="vault__viewword">{{ viewOption.label }}</span>
                <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" size="sm" aria-hidden="true" />
              </template>
            </OptionMenu>

            <!-- The way to add a piece, last in the row. The dialog it opens files the
                 piece under its own kind, so food added from Gear still lands on Food,
                 and the toast says so. Not on Kits: a kit is made at the foot of that
                 tab, as a list's folder is ("New kit", below). On a phone it is its
                 glyph alone, so the label is its name at every width. -->
            <button v-if="tab !== 'kits' && !offline" type="button" class="btn vault__add" :aria-label="addLabel" @click="openAdd">
              <SvgIcon :icon="IconPlusMedium" aria-hidden="true" />
              <span class="vault__addword">{{ addLabel }}</span>
            </button>
          </div>

          <!-- offline, how old the gear on screen is (or that there is none to show),
               quieter than an error: nothing went wrong that the reader can fix -->
          <p v-if="offline" class="t-muted">{{ offlineNote }}</p>
          <!-- a change's failure shows offline too: Undo, pressed after the signal went,
               failed in silence while this line was the note's alternative. The load's
               own failure is in the note then. -->
          <p v-if="opError || (loadError && !offline)" class="vault__error">{{ opError || loadError }}</p>

          <!-- only while there is nothing to show yet. An add reloads the gear, and
               blanking a page you are working on for the length of a round trip
               reads as the page losing your gear. -->
          <p v-if="loading && !items.length && !offline" class="t-muted vault__mid">Loading your gear…</p>

          <template v-else-if="items.length">
            <!-- KITS: each kit a section, the way a kind is on the Gear tab — its name for
                 the heading, its items as rows of gear (VaultKitSection) -->
            <template v-if="tab === 'kits'">
              <VaultKitSection
                v-for="kit in kitSections"
                :key="kit.id"
                :kit="kit"
                :gear-by-id="gearById"
                :unit="unit"
                :busy="busy.has(kit.id)"
                :readonly="readonly"
                @kit="(parts: { id: number; qty: number }[], own: number) => setKit(kit, parts, own)"
                @rename="(n: string) => renameKit(kit, n)"
                @remove="remove(kit)"
                @cancel="draftKit = null"
                @edit="openEdit"
                @icon="setEntryIcon"
                @unit="setEntryUnit"
              />
            </template>

            <!-- GEAR: by kind, in the section a kit uses (VaultSection), with a kind's
                 name for a heading: nothing to rename, delete or drag, because nobody
                 filed anything. A chosen order or a search is the same loop with one
                 section and no heading: one list, one order, since a kind owning an order
                 of its own is what would make "heaviest" mean nothing. -->
            <template v-else>
              <VaultSection
                v-for="section in sections"
                :key="section.key"
                :label="section.label"
                :collapse-key="section.key"
              >
                <VaultGearRow
                  v-for="entry in section.entries"
                  :key="entry.id"
                  :entry="entry"
                  :unit="unit"
                  :busy="busy.has(entry.id)"
                  :in-kits="inKitsById.get(entry.id)"
                  :marks="tab !== 'food'"
                  :readonly="readonly"
                  @edit="openEdit(entry)"
                  @remove="remove(entry)"
                  @unit="(u: Unit) => setEntryUnit(entry, u)"
                  @icon="(g: GearGlyph | null) => setEntryIcon(entry, g)"
                />
              </VaultSection>
            </template>

            <!-- a search that matched nothing here, said with the words searched, and the
                 other tabs it did match, each a way there -->
            <VaultElsewhere
              v-if="query.trim() && (!filtered.length || elsewhere.length)"
              class="t-muted vault__none"
              :query="query"
              :none="!filtered.length"
              :matches="elsewhere"
              @pick="followElsewhere"
            />
            <!-- a kit is this page's folder, made the way a list makes one: the quiet
                 label at the foot becomes the name field, and the kit opens where it was -->
            <AddFolder v-if="tab === 'kits' && onTab.length && !query.trim() && !draftKit && !readonly" class="vault__addkit" label="New kit" placeholder="Kit name" @add="startDraftKit" />

          </template>

          <!-- NOTHING TO DRAW: no gear at all, or the open tab has none (emptyShown).
               One block for both, centred in the page (.vault__mid): the tab's own mark,
               a paragraph saying what the tab holds and how it fills, and the one thing
               to do about it. What it IS comes first because the word alone
               doesn't say it (Ryan: "folks may not know what a kit is"), and "No kits
               yet" told a reader only what they could already see.
               Adding is the button; "save it from a list" stays in the sentence, since
               a list is where most gear is typed first.
               Not when the gear couldn't be read: "nothing here" under "couldn't load
               your gear" told a signed-in visitor who'd lost signal that their gear was
               gone. The line above says what is true then. -->
          <div v-if="emptyShown" class="vault__mid">
            <SvgIcon :icon="emptyTab.icon" size="xl" class="page__mark" aria-hidden="true" />
            <p class="vault__sentline">{{ emptyTab.text }}</p>
            <div v-if="emptyTab.kit || emptyTab.add || emptyTab.list" class="vault__emptyacts">
              <!-- New kit is the page's one action here, so it is drawn as one; pressed,
                   it is the same name field it is at the foot of a list of kits -->
              <AddFolder v-if="emptyTab.kit" trigger-class="btn btn--primary" label="New kit" placeholder="Kit name" @add="startDraftKit" />
              <!-- the bar's own word for it on this tab ("Add food" on Food), so the two
                   buttons that open the one dialog aren't named differently -->
              <button v-if="emptyTab.add" type="button" class="btn btn--primary" @click="openAdd">{{ emptyTab.add }}</button>
              <NuxtLink v-if="emptyTab.list" to="/e" class="btn btn--soft">Create a list</NuxtLink>
            </div>
          </div>

        </div>

        <!-- While the session is still being asked, a browser with the signed-in hint
             is already in the gear branch: this device's copy of the gear if it has
             one, "Loading your gear…" if not, and the same copy offline, where the ask
             never answers. Only a browser with no hint draws the sign-in prompt, and
             that answer is settled before the first render. #fallback covers SSR. -->
        <template #fallback>
          <h1 class="visually-hidden">My Gear</h1>
          <p class="t-muted vault__mid">Loading…</p>
        </template>
      </ClientOnly>
    </main>

    <!-- Lazy + "has it ever opened", so the dialog's chunk never loads for someone
         who came to look rather than to correct or add — the same idiom the editor
         uses for its own modals. -->
    <LazyVaultItemModal
      v-if="editorEverOpened"
      :entry="editing"
      :adding="adding"
      :unit="unit"
      :default-currency="vaultCurrency"
      :known="knownVocab"
      @close="editing = null"
      @saved="onItemSaved"
      @added="onItemAdded"
    >
      <!-- The add dialog's catalog search, the list editor's own name field (ItemInput)
           in its pick mode. The PAGE renders it and the dialog places it, so
           the field stays in /gear's own chunk graph, as the inline add row kept it:
           rendered inside the lazy dialog it left that graph, and the bundler split the
           editor's shared chunk three ways around it, 0.7 KB more on the editor's
           first load for the same code. -->
      <template #search="{ pick, typed, submit }">
        <ItemInput
          class="vault__catalog"
          :unit="unit"
          placeholder="Search the catalog"
          mode="pick"
          autofocus
          @draft="typed"
          @commit="pick"
          @submit="submit"
        />
      </template>
    </LazyVaultItemModal>


    <!-- Same lazy idiom: nobody who never imports downloads the parser. -->
    <LazyVaultImportModal
      v-if="importEverOpened"
      :open="importOpen"
      @close="importOpen = false"
      @imported="loadVault"
    />

    <!-- Removal lands as the editor's own undo bar: same component, same timer, same
         place on screen, inside the same always-present status region. -->
    <div role="status">
      <Transition name="toast">
        <UndoBar
          v-if="undoable"
          :undo="undoable"
          @take="undo()"
          @hold="(held: boolean) => (held ? holdUndo() : releaseUndo())"
        />
        <div v-else-if="toast" class="toast">{{ toast }}</div>
      </Transition>
    </div>
  </div>
</template>

<style scoped lang="scss">
/* the switcher's width before it hydrates: its word and chevron, unseen */
/* On a phone the Sharing panel measures from the bar, not its glyph (.menu__panel), as
   the editor's does (.editor__sharemenu). */
@media (max-width: $bp-stack) {
  .gear__sharemenu {
    position: static;
  }
}
.gear__leadhold,
.gear__endhold {
  visibility: hidden;
}
.gear__leadhold {
  padding-inline-end: calc(var(--icon-sm) + var(--space-1));
}
/* Signed out there is one thing to do, so the column centres and narrows. Signed in the page is a wide,
   left-aligned list of gear, which is why this is scoped to the signed-out block
   rather than the page. */
.vault__auth {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
  max-width: 34rem;
  margin-inline: auto;
  padding-block: var(--space-5) var(--space-6);
  text-align: center;
}
/* balance, as the gear pane's copy of this sentence takes: it's centred, so a
   ragged right edge reads as a mistake rather than as rag, and at a narrow window
   the last word would otherwise strand on its own line. */
.vault__sentline {
  color: var(--foreground-primary);
  text-wrap: balance;
}
.vault__error {
  color: var(--foreground-primary);
}

/* --- the head: the list's title block, measure for measure ---
   ListHead's column: the name at the page-title step, the line under it --space-1 below.
   The tabs' own margin (below) puts the name where a list's sits under its tabs. */
.vault__head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-bottom: var(--space-5);
}
/* the list name's type (ListHead's .head__title), on a heading rather than a textarea;
   the field's own block padding too, so the words land on the list name's line */
.vault__title {
  padding-block: var(--space-1);
  font-size: var(--text-page-title);
  font-weight: var(--font-weight-bold);
  line-height: var(--leading-tight);
  letter-spacing: var(--tracking-tight);
}

/* --- the bar: one toolbar --- */
/* No wrap: the search is the part that gives way, down to a floor where its
   placeholder still reads, and on a phone the add drops its word (below). */
.vault__bar {
  display: flex;
  align-items: stretch;
  gap: var(--space-2);
  margin-bottom: var(--space-5);
}
/* the search is SearchField (the field, its clear, the touch target); this page only
   sizes it: it takes the row's slack, so the order and the add close the row on the
   trailing edge instead of floating off on their own past a gap */
.vault__searchwrap {
  flex: 1 1 auto;
  min-width: 8rem;
}
/* THE ONE BOX the order and the add both wear, and the field beside them already
   does: the field's height, the search's --radius-2 corner (SearchField says why it is
   the tabs' corner, not the well's), and the well's ground, deepening on the pointer
   and while open the way the field deepens on focus. The order's trigger is
   OptionMenu's own button, bare by design, so its box is reached through the root. */
.vault__view :deep(.optmenu__btn),
.vault__add {
  min-height: var(--field-h);
  height: 100%;
  padding-inline: var(--space-3);
  gap: var(--space-2);
  border-radius: var(--radius-2);
  background: var(--background-field);
  font-weight: var(--font-weight-regular);
  letter-spacing: normal;
  white-space: nowrap;
  transition: background var(--spring-fade-dur) var(--spring-fade), color var(--spring-fade-dur) var(--spring-fade);
}
.vault__view :deep(.optmenu__btn[aria-expanded="true"]) {
  background: var(--background-field-focus);
}
/* mark + value + chevron; the value says which question it answers, so no "View"
   word. A step quieter than the add, which is the row's one act. */
.vault__view {
  color: var(--foreground-secondary);
}
.vault__view:focus-within {
  color: var(--foreground-primary);
}
.vault__add {
  color: var(--foreground-primary);
}
/* a step quieter than the value beside it, as the word it replaced was */
.vault__viewmark {
  flex: none;
  color: var(--foreground-tertiary);
}
/* the mark and its turn are the shared .chev (atoms/controls.scss); focus lights it,
   and so does the pointer (below) */
.vault__view:focus-within .chev {
  color: var(--foreground-primary);
}
/* Pointer-gated, like every hover on this page that paints, foreground included: on touch
   a tap leaves :hover latched on the picker after its menu has closed, a lit control
   nothing is pointing at. Focus (the rules above) is what touch and keys get. */
@media (hover: hover) and (pointer: fine) {
  .vault__view:hover,
  .vault__view:hover .chev {
    color: var(--foreground-primary);
  }
  .vault__view :deep(.optmenu__btn:hover),
  .vault__add:hover {
    background: var(--background-field-focus);
  }
}

.vault__emptyacts {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
/* A MESSAGE AND NOTHING ELSE: centred both ways in the space under the bar (and the
   tabs, when they are up), as the 404 is in its page and the pane's empty notes are in
   theirs. Worn by every state of this page that has no gear to draw: signed out, loading,
   no gear at all, and a tab with nothing on it. A sentence and a button at the top-left
   of an otherwise blank page read as a page that hadn't finished loading (Ryan: "feels
   weird all at the top, not page center"), and with only some of them centred the
   message jumped between corner and middle as you signed in or changed tab.
   The column narrows and balances, since a centred line with a ragged edge reads as a
   mistake.
   The height comes down a chain that exists only while one of these is on the page
   (the :has rules below, and the layout's column in the unscoped block): a page with
   gear on it keeps the plain block flow it had. */
.vault__mid {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  max-width: 34rem;
  margin-inline: auto;
  text-align: center;
  text-wrap: balance;
}
/* Under the tabs and the title, what stands over the message again as air below it,
   less the signed-out page's own top padding: it then sits where the signed-out prompt
   does, which has nothing over it, and doesn't step down the page when you sign in.
   Every one of these lands a little above the middle of the window, where a lone block
   reads as centred. The sum, term by term: the tabs (--control-compact and ModeBar's
   two --space-1), their margin (--space-1 + --space-5), the title (its two --space-1 and
   one line of page-title type) and its margin (--space-5), the page's --space-1 top
   padding, less the signed-out page's --space-5. */
.vault__body > .vault__mid {
  padding-bottom: calc(var(--control-compact) + 6 * var(--space-1) + var(--space-5) + var(--text-page-title) * var(--leading-tight));
}
/* the kit's name is typed where its button was, so it is centred as the button was */
.vault__mid :deep(.addfolder__input) {
  text-align: center;
}
.gearpage:has(.vault__mid),
.vault__page:has(.vault__mid),
.vault__body:has(.vault__mid) {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
}
.vault__none {
  padding-block: var(--space-4);
}

/* the add dialog's catalog search (rendered here, placed by VaultItemModal's #search),
   a step above the form it fills */
.vault__catalog {
  margin-bottom: var(--space-4);
}
/* "New kit" a section's gap below the last kit, as the kits stand from each other */
.vault__addkit {
  margin-top: var(--space-6);
}
/* The list's mode bar, in the list's exact spot: the editor's body pads its top by
   --space-1 (.editor__body) where a page pads by --space-5 (.page), so this page takes
   the editor's padding whenever the tabs are up (signed in) and its first tab lands
   where the list's does, 8px under the bar. Keyed on the tabs being there, not on a
   class, because they render client-side only. */
.vault__page:has(.vault__tabbar) {
  padding-top: var(--space-1);
}
/* The editor's two seams under its tabs, added: ModeBar's own margin there
   (.editor__modes, --space-1) and its body's column gap (--body-gap, --space-5). The
   tabs have this row to themselves, so they keep their icons as long as the list's do. */
.vault__tabbar {
  margin-bottom: calc(var(--space-1) + var(--space-5));
}

@media (max-width: $bp-stack) {
  /* Glyphs only: at 375px the field, "By kind" and "Add gear" left the search too
     narrow for its placeholder, and "Recently used" or
     "Calorie dense" narrower still. The add is a square of the row's height; the order
     keeps its mark, which is each order's own, and its chevron, which says it opens.
     Both keep their words as their names (triggerLabel, aria-label), and the open menu
     names every order. */
  .vault__add {
    width: var(--field-h);
    padding-inline: 0;
  }
  .vault__addword,
  .vault__viewword {
    display: none;
  }
  .vault__view :deep(.optmenu__btn) {
    gap: var(--space-1);
  }
  /* the row's own phone stack (name on its own line, the rest beneath) is
     VaultGearRow's */
}
</style>

<style>
/* Unscoped, because it reaches the layout's column, which this page doesn't own: a
   plain block, with no height for the page to fill. A flex column only while it holds
   one of My Gear's centred messages (error.vue does the same for the 404). */
.shell__main:has(.vault__mid) {
  display: flex;
  flex-direction: column;
}
</style>
