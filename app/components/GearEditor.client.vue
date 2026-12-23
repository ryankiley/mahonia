<script lang="ts">
/**
 * Hold `cls` on `el` for one run of its children's entrance, then take it off for good,
 * so the animation it switches on can't play again. Off when the LAST child's animation
 * ends (it starts last, so it lands last), or after `ms` whatever happened: a hidden
 * tab, a last child hidden by a person filter, a view not on screen (a list opened in
 * Trip) — none of those fire an animationend. Returns the cleanup, for an unmount
 * mid-run.
 */
export function playOnce(el: HTMLElement, cls: string, ms: number): () => void {
  el.classList.add(cls);
  const end = () => {
    clearTimeout(timer);
    el.removeEventListener("animationend", onEnd);
    el.classList.remove(cls);
  };
  const onEnd = (e: Event) => {
    if (e.target === el.lastElementChild) end();
  };
  const timer = setTimeout(end, ms);
  el.addEventListener("animationend", onEnd);
  return end;
}
</script>

<script setup lang="ts">
import { IconBackpack, IconDotGrid1x3Horizontal, IconMap, IconShareAndroid, IconSquareCheck, IconSafeSimple } from "~/icons/central";
import { SvgIcon, type IconNode } from "~/utils/icon";
import type { Spring } from "~/utils/spring";
import { motionIsInstant } from "~/plugins/inputModality.client";
// The ⋯ menu's own glyphs are NOT here — they ride its lazy chunk (EditorMenu);
// the toolbar keeps only the one that opens it.
import { editLinkPath, normalizeShareCode } from "~~/shared/links";
import { forgetClaimedOpen } from "~/composables/useClaimedLists";
import { resumeHere } from "~/composables/useResumed";
import type { Item } from "~~/shared/types";
import { UNASSIGNED } from "~~/shared/people";
import { rowCount } from "~~/shared/weights";
import type { EditorMode } from "~/composables/useEditorMode";
import { CHILDREN_BY_PARENT, PEOPLE_CTX } from "~/components/ItemRow.vue";
import { ROW_FLASH } from "~/utils/rowFlash";
import { useGearEditorView } from "~/composables/useGearEditorView";
import { editorCapability } from "~/utils/editorRoute";
import { hasRealContent } from "~~/shared/localList";
import {
  foundTips,
  isNewVisitor,
  isTipState,
  NO_TIPS,
  pickTip,
  TIP_KEYS,
  TIPS_KEY,
  tipsOver,
  type TipFacts,
  type TipKey,
  type TipState,
} from "~/utils/tips";

// The whole editor surface (its own sticky topbar + flex shell). Rendered by
// the page routes: /e (bare, prerendered) and /e/[code]
// (client-only under a server-rendered <head>). It is CLIENT-ONLY — it holds a
// singleton controller with IndexedDB + window listeners, so it never runs on the
// server (the .client.vue suffix keeps it out of both pages' SSR/prerender pass).

const c = useGearList();
const router = useRouter();
const my = useMyLists();
const session = useSession();
const accountModal = useAccountModal();
const { names: gearTypes, load: loadGearTypes } = useGearTypes();
// app-wide dialogs (replace native confirm()/the copy dead-end) — see useDialogs
const { confirm: askConfirm, copyLink } = useDialogs();
const { toast, flash } = useToast();

const snapshot = c.snapshot;
const totals = c.totals;
const status = c.status;
const pendingUndo = c.pendingUndo;
// The undo bar only ever answers a remove, a paste or a kit added, so it is Lazy, off
// the first load. Nothing can be removed before a pointer or focus has been in the
// editor, so that moment fetches its chunk, and the first remove finds it in hand.
const warmUndo = () => void import("./UndoBar.vue");
const vaultPicker = c.vaultPicker;
// The chooser is a Lazy component, but rendering it unconditionally (it opens itself
// off `caps`) fetched its chunk and stylesheet on every editor mount all the same —
// two requests for a dialog most lists never show. Mounted the first time the ⋯ menu
// opens it, and kept after, like the other lazy dialogs below.
const vaultPickerEverOpened = useLatch(() => vaultPicker.value);
// whether the open list is a CLAIMED one (session + share code, no edit token on
// this device) — the flag the chrome gates on
const openedByCode = c.openedByCode;
const keylessCode = c.keylessCode;

// First-run / returning-user helper: an untouched draft (not yet saved to the
// server, no named item — the starter draft ships one blank row) shows a one-line
// intro so the bare-domain landing isn't a nameless editor, plus a pointer back to
// saved lists for anyone who has them (the editor otherwise only reaches "Your
// lists" via the footer). shareCode/items are reactive, so it recedes the moment
// the first real item lands, or the draft is saved and gets its shareCode.
const savedCount = computed(() => my.entries.value.length);
const isFirstRun = computed(() => {
  const s = snapshot.value;
  if (!s || s.shareCode) return false;
  return !s.items.some((i) => i.name.trim());
});
// Dismissal STICKS across drafts: this is a signpost for someone who already knows
// where their lists are, so re-offering it on every new list is the nagging that ending
// it (a tap anywhere, or Escape) is there to stop. The editor is client-only, so storage is safe to
// read at setup without an SSR mismatch (recall swallows a blocked read as null).
const INTRO_DISMISSED_KEY = "gear.intro.dismissed.v1";
const introDismissed = ref(recall(INTRO_DISMISSED_KEY) === "1");
function dismissIntro() {
  introDismissed.value = true;
  resumed.value = null;
  remember(INTRO_DISMISSED_KEY, "1");
}
// The bare address resumes the list you opened last (app/pages/index.vue); the first
// time it does, the same signpost points at the switcher with the other reading —
// you are ON a list now, and the rest are behind the chip. Same sticky dismissal.
const resumed = useResumed();
const resumedHere = computed(() => !!resumed.value && snapshot.value?.shareCode === resumed.value);
const showIntro = computed(
  () =>
    (resumedHere.value || (isFirstRun.value && savedCount.value > 0)) &&
    !introDismissed.value &&
    !vaultOpen.value,
);

// Reflect the list's given name in the tab title AND the page's social/preview
// metadata, matching the read view (/s): a named list carries its name; an
// unnamed draft (the bare-domain landing) keeps the generic site card, so the
// static nuxt.config card that unfurls the bare domain is unchanged.
//
// This runs client-side, so it drives the browser tab + in-app share targets. The
// SERVER-rendered name that JS-less unfurl bots (Apple Notes/iMessage/Slack) read
// comes from the /e/[code] route's <head> — that's why the shareable edit link
// embeds the share code in its path.
// naming rule + description builder shared with the /e/[code] SSR head via
// editorSeo (app/utils/editorSeo.ts), so the two surfaces can't drift
const seo = computed(() =>
  editorSeo(snapshot.value?.title, totals.value, snapshot.value?.displayUnit),
);
useHead({
  title: () =>
    !snapshot.value
      ? "Mahonia"
      : seo.value.name
        ? `${seo.value.name} — Mahonia`
        : "Untitled list — Mahonia",
});
useEditorSeoMeta(seo);
const {
  anyPacked,
  childrenByParent,
  chipWeights,
  clearChecks,
  emptyFilterName,
  face,
  filterCaption,
  hasUnassigned,
  headline,
  itemsByFolder,
  mode,
  modeSwitching,
  locked,
  packProgress,
  people,
  peopleOpen,
  personFilter: pf,
  personFilterAttr,
  personSlotById,
  rowFace,
  shown,
  sortedFolders,
  tripLengthM,
  ungrouped,
  view,
} = useGearEditorView({ flash, askConfirm });
// the Unfiled section is skipped off screen as a folder's body is (CSS below): its rows
// for the height guess, and a live drag to stand the skipping down
const ungroupedRows = computed(() => rowCount(ungrouped.value, childrenByParent.value));
const itemDnd = useItemDnd();
const anyItemDrag = computed(() => itemDnd.dragId.value != null);

// THE TRIP SWITCH IS A CROSSFADE, both ways, and nothing here runs it. The view on screen
// is state (useEditorMode's `shown`, the mode's own view half a fade late) and the fade
// is a cover's, in CSS (atoms/modeswitch.scss): it comes down over the view that leaves,
// the views change places under it, and it lifts off the one that arrives, already on
// its final pixels. A script here used to lift the leaving view out of the flow at its
// own box while each view faded on its own opacity. An opacity on a view has the
// browser paint the whole view into a layer of its own to blend it, and in WebKit that
// is the entire list, top to bottom: 100ms or more to start a fade and again to end
// one on a 190-row list, where a cover the colour of the page costs nothing.

// READING ↔ EDITING ↔ PACKING: THE ROWS' HEIGHT. Each row swaps faces in one frame
// (atoms/item.scss). The two faces are one design and mostly one height, but not always:
// a name too long for its field wraps when it's read, and a long note can wrap a line
// sooner beside the checkbox. A row that changed height in one frame shoved every row below
// it (the checklist face once carried no note at all, and every noted row did). Here
// the row's height is one of the switch's slots: read each on-screen row's
// height before the render that flips data-rowface, read it again after, and ease every
// one that changed from the old to the new on the move spring, with the pack bar and the
// add rows (--t-slot, atoms/modeswitch.scss). The list's head, whose two sides turn with
// the lock, folds the same way. The faces swap when the slots start to
// move, half a fade after the press (useEditorMode's rowFace), so the fold starts with
// the swap: swapped at the press, the face that arrived stood in the old row's box for
// that half fade, a checklist row over the gap its note had left, or a note cut through
// and pressed onto the rule under it (Ryan, 2026-12-15). The row clips its own overflow
// already (its content-visibility brings paint containment), so the face that is
// taller than the row for now is cut at the row's edge, not drawn over the next. Rows
// off screen keep a remembered size and are skipped. A switch caught mid-fold starts
// from the height the row is drawn at.
// Layout, not transform — the one height animation in the switch that isn't a grid
// track — because the thing that changes is how much room the row takes, and only a
// height says that to the rows under it; it rides frames the slots above are already
// laying out.
// WHAT ARRIVES FADES IN AND THE NAME SLIDES, on the rows that are on screen and no
// others: the checkbox or the edit row's marks, and the name the checkbox's width. Both
// are CSS (atoms/item.scss) and the rows they play on are marked here, data-entering (the
// face they leave), for as long as they run. It used to be gated on the switch's beat alone, which started an
// animation on every row of the list, and again on a return from Trip, where the rows
// arrive under the crossfade's cover and need no fade of their own. A browser pays for
// an animation on a row it will never draw: in WebKit about half a millisecond each to
// style and a layer each to start, 190ms on a 190-row list, for the dozen on screen.
let rowFolds: Animation[] = [];
let entering: HTMLElement[] = [];
let enteringTimer: ReturnType<typeof setTimeout> | undefined;
function clearEntering() {
  clearTimeout(enteringTimer);
  for (const el of entering) el.removeAttribute("data-entering");
  entering = [];
}
// the map behind Trip, started on the press or the hover that says it's coming, or on the
// switch itself when a key made it (useMapWarm)
const warmMap = useMapWarm(() => !!snapshot.value?.routeGeometry);
watch(mode, (m) => {
  if (m === "plan") warmMap();
});
// on the rows' face, which changes half a fade after the press; across Trip it changes
// with the view, under the crossfade's cover, and there is nothing to fold
watch([rowFace, shown], ([f, s], [prevF, prevS]) => {
  if (f === prevF) return;
  const body = editorRef.value?.querySelector<HTMLElement>(".editor__body");
  const swap = s === "gear" && prevS === "gear";
  // in-flight heights are read BEFORE the cancel, so a reversal starts where it's drawn.
  // rowsOnScreen leaves the rows inside an off-screen group unasked (utils/rowsOnScreen.ts),
  // and the sections go in ahead of their rows for the same reason: the rows of a folder
  // skipped off screen (FolderSection) would each lay the whole folder out to answer.
  const rows =
    body && swap && !motionIsInstant()
      ? rowsOnScreen([...body.querySelectorAll<HTMLElement>(".folder__bodyinner, .editor__ungrouped, .item-wrap")], window.innerHeight).filter(({ el }) =>
          el.classList.contains("item-wrap"),
        )
      : [];
  const heads = () => rowsOnScreen([...(body?.querySelectorAll<HTMLElement>(".editor__head") ?? [])], window.innerHeight);
  const [head] = body && swap && !motionIsInstant() ? heads() : [];
  for (const a of rowFolds) a.cancel();
  rowFolds = [];
  clearEntering();
  if (!body || !(rows.length || head)) return;
  // marked before the render that swaps the faces, so the face is styled with its
  // animations the moment it is displayed, which is what starts them
  entering = rows.map(({ el }) => el);
  for (const el of entering) el.setAttribute("data-entering", prevF);
  const { duration, easing } = springCss("move");
  // the slide runs a move; the marks' fade waits half a move and runs a step
  enteringTimer = setTimeout(clearEntering, Math.max(duration, duration / 2 + springCss("step").duration) + 50);
  nextTick(() => {
    const now = head && heads()[0];
    if (now && now.el !== head.el) {
      now.el.setAttribute("data-entering", prevF);
      entering.push(now.el);
      rows.push({ el: now.el, from: head.from });
    }
    const to = rows.map(({ el }) => el.getBoundingClientRect().height); // every read, then every write
    rows.forEach(({ el, from }, i) => {
      if (!duration || Math.abs(to[i]! - from) < 1) return;
      rowFolds.push(el.animate([{ height: `${from}px` }, { height: `${to[i]}px` }], { duration, easing }));
    });
  });
});
onBeforeUnmount(() => {
  rowFolds.forEach((a) => a.cancel());
  clearEntering();
});

// THE FOLDERS' ENTRANCE, once per list opened. The container mounts fresh for every list
// (keyed on listKey, and the body is v-if'd on the snapshot), so its mount IS the list
// opening: .is-opening goes on before the first paint and comes off when the cascade
// has landed (playOnce, above; the motion itself is in the styles below). Nothing
// re-adds it — a reorder, a filter, a return from Trip and a new folder all show their
// folders as they are. Not at all from the keyboard or with reduced motion.
const FOLDERS_OPEN_MS = 1000; // the backstop only; the cascade itself lands by ~725ms
const foldersRef = useTemplateRef<HTMLElement>("foldersRef");
let foldersOpened: (() => void) | undefined;
watch(
  foldersRef,
  (el) => {
    foldersOpened?.();
    foldersOpened = el && !motionIsInstant() ? playOnce(el, "is-opening", FOLDERS_OPEN_MS) : undefined;
  },
  { flush: "post" },
);
onBeforeUnmount(() => foldersOpened?.());
provide(CHILDREN_BY_PARENT, childrenByParent);
provide(PEOPLE_CTX, { sorted: people, slotById: personSlotById });
provide(ROW_FLASH, flash);
const NO_ITEMS: Item[] = [];

/**
 * The three views, named the way a person would say them.
 *
 * WORDS, where these used to be three icons with tooltips. A tooltip is not an answer on
 * a phone — <Tooltip> declines to open where there is no hover — so the marks had to be
 * learned by pressing them. The icons stay as the leading glyph, which is what makes the
 * pair recognisable at a glance once the word has been read once.
 *
 * MODE_ORDER stays the source of truth for what a stored value may be; this array is what
 * the control renders, in the same order, so the sliding indicator's index matches.
 */
// "GEAR", not "Editing". Editing names the mechanic — what the controls let you do —
// where the other two name the job: packing the bag, planning the walk. This mode's job is
// deciding what to bring, and the thing you are looking at while you do it is the gear.
//
// It also settles the vocabulary across surfaces: the read-only view's own switcher
// already says Gear / Trip, so one word now means one thing wherever it appears. The cost
// is that it is a noun beside two gerunds, which was the trade taken deliberately —
// matching the read view beats matching the suffix.
const MODES = [
  { key: "edit", label: "Gear", icon: IconBackpack },
  { key: "pack", label: "Packing", icon: IconSquareCheck },
  { key: "plan", label: "Trip", icon: IconMap },
] as const satisfies readonly { key: EditorMode; label: string; icon: IconNode }[];

// The vault palette. Closed by default and only ever opened deliberately, so the
// pane's chunk (and the vault read behind it) costs nothing until it's wanted.
const vaultOpen = ref(false);
// Split-pane width, remembered: how much of the screen you're willing to give the
// vault is a working preference, not a per-session one. The pane clamps the value
// it writes back, so a hand-edited or stale figure can't wedge the panel off-screen.
const VAULT_W_KEY = "gear.vault.width.v1";
const vaultWidth = ref(clampVaultWidth(Number(recall(VAULT_W_KEY))));
watch(vaultWidth, (w) => remember(VAULT_W_KEY, String(w)));
// The width lands on the editor root as an inherited custom property — but written
// imperatively, NOT as a template :style binding: only CSS consumes this value, and a
// binding made every change re-render this whole component for a style write. During a
// divider drag VaultPane writes the SAME property on the same element per frame (see
// startResize there) and commits the ref once on release, so a resize renders nothing.
// It goes in as a bare number, not px: CSS turns it into the pane's width against the
// type (--vault-w, in the styles below).
const editorRef = useTemplateRef<HTMLElement>("editorRef");
watchPostEffect(() => {
  editorRef.value?.style.setProperty("--vault-span", String(vaultWidth.value));
});
// WHETHER THE VAULT BUTTON'S REVEAL MAY PLAY, for every row at once. The `vaultin`
// Transition in ItemRow carries no `appear`: a fresh row (or page) animates nothing, and
// the shine plays only when an EXISTING row's button comes back. Coverage put that at
// risk: for a signed-in visitor the vault answer lands a few hundred ms after first
// paint, and every worthy row's button arriving then IS an enter. So the reveal's rules
// only match under data-vault-armed, set here a tick after the answer settles.
//
// Disarmed on the way DOWN as well: the answer returns to unsettled on every session
// change (the controller re-asks), and an arm-only latch let an in-page sign-in take
// every worthy row through covered and back, the whole list shining at once.
//
// One attribute on the root, written directly (useSettledAttr), rather than a ref each
// row reads: that re-rendered every row a second time inside the list's opening task.
useSettledAttr(editorRef, c.vaultGearSettled, "data-vault-armed");
// THE COLUMN MOVES ON A WEB ANIMATION, not a CSS transition, for one reason: a click
// that catches it mid-move. A transition retargets from the frame it is drawn at but
// sets off again from rest, and handing it a curve that starts at speed meant
// out-guessing the browser's reversal shortening. An animation we start ourselves has
// no such rule: read where the column is and how fast from the spring we gave it,
// cancel it, start the next from that state. The topbar's break-out margin and its
// leading half's inset (--split-p) ride the same keyframes, so all three stay on one clock. The CSS states (.editor--split, below)
// are the rest positions; with no fill they take over when the animation ends, and
// a phone, where the inset never changes, animates nothing. Nor does the keyboard: the
// toolbar button pressed with Enter, or Escape in the pane, moves it in one frame.
let column: { anims: Animation[]; sp: Spring; v0: number; from: number; to: number } | undefined;
// THE PANE AND THE COLUMN SET OFF IN ONE FRAME. The pane is a chunk of its own, and
// while it was fetched on the press the column had already left: the pane then mounted,
// every row of your gear with it, a third of the way into the move, and the move is a
// layout animation, so that mount is a frame it stands still for (measured: one 33-50ms
// frame in four opens of five at half this machine's speed, the column at full pace).
// So the chunk is asked for a beat early, on the pointer reaching the button or focus
// landing on it (the ⋯ menu's warmMenu, for a component that can't mount closed), and a
// press that still beats it waits for it, briefly: past PANE_WAIT_MS a slow connection
// opens the old way, column first, rather than leaving the button dead.
const PANE_WAIT_MS = 150;
let paneChunk: Promise<unknown> | undefined;
function warmVault() {
  // a failed fetch is forgotten, so the next reach asks again
  return (paneChunk ??= import("~/components/VaultPane.vue").catch(() => (paneChunk = undefined)));
}
// what the last press asked for, which the wait above can trail by a moment
let vaultWanted = false;
async function setVault(open: boolean) {
  // nothing to add gear to until the list is here (the button stays up through a load
  // so the bar doesn't change under you — see the topbar's v-if)
  if (open && !snapshot.value) return;
  vaultWanted = open;
  if (open && !vaultOpen.value) {
    await Promise.race([warmVault(), new Promise((r) => setTimeout(r, PANE_WAIT_MS))]);
    // closed again, or opened by an earlier press, while this one waited; or a load
    // began in the wait and there's no list to open onto any more (the guard above ran
    // before it)
    if (!vaultWanted || vaultOpen.value || !snapshot.value) return;
  }
  if (open) unlock();
  const el = editorRef.value;
  vaultOpen.value = open;
  if (!el) return;
  // nothing to move from the keyboard or with reduced motion: the inset lands at its new
  // rest at once, and a move already under way (the pointer opened it, Escape closes
  // it) stops where it is rather than finishing the trip it no longer means
  if (motionIsInstant()) {
    for (const a of column?.anims ?? []) a.cancel();
    column = undefined;
    return;
  }
  const from = parseFloat(getComputedStyle(el).paddingRight) || 0;
  let velocity = 0; // px per ms, signed along the inset
  if (column) {
    const { anims, sp, v0, to: was, from: began } = column;
    const t = Number(anims[0]?.currentTime ?? 0) / 1000;
    const at = (s: number) => 1 + springAt(s, sp, -1, v0);
    velocity = ((at(t + 0.001) - at(t)) / 0.001) * ((was - began) / 1000);
    for (const a of anims) a.cancel();
    column = undefined;
  }
  // after the flush the inset is at its new rest; the animation starts before the paint
  nextTick(() => {
    const to = parseFloat(getComputedStyle(el).paddingRight) || 0;
    if (Math.abs(to - from) < 1) return;
    const sp = spring("move");
    const { duration, easing, v0 } = springTiming(sp, velocity / (to - from), Math.abs(to - from));
    const bar = el.querySelector<HTMLElement>(":scope > .topbar");
    const inner = bar?.querySelector<HTMLElement>(":scope > .topbar__inner");
    const opts: KeyframeAnimationOptions = { duration, easing };
    const lead = el.animate([{ paddingRight: `${from}px` }, { paddingRight: `${to}px` }], opts);
    const anims = [lead];
    if (bar) anims.push(bar.animate([{ marginRight: `${-from}px` }, { marginRight: `${-to}px` }], opts));
    // the bar's leading half rides the same inset, so "Your packs" moves with the list
    if (inner) anims.push(inner.animate([{ "--split-p": `${from}px` }, { "--split-p": `${to}px` }], opts));
    const mine = (column = { anims, sp, v0, from, to });
    // An opening from rest waits out the pane's first paint. The frame that first draws
    // the pane lays out and paints every row of your gear, and with the move's clock
    // already running the column stood at its start for that frame and then jumped
    // ahead. Held at its first keyframe for the two frames Vue's own Transition takes
    // before it lets the pane's entrance go, the column leaves on the same frame the
    // pane does, with that paint behind both. A move caught in flight is never held.
    if (open && !velocity) {
      for (const a of anims) a.pause();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (column === mine) for (const a of anims) a.play();
        }),
      );
    }
    lead.finished.then(() => {
      if (column === mine) column = undefined;
    }, () => {});
  });
}
// the toolbar button: the opposite of what was last asked, not of what is on screen, so a
// second press inside the wait takes the first one back
const toggleVault = () => setVault(!vaultWanted);
const importOpen = ref(false);
const menuOpen = ref(false);
// The menu's body is a Lazy component (EditorMenu) behind the same everOpened guard
// the dialogs use: its rows, glyphs and export section are fetched and mounted on
// the first open, so a visit that never opens ⋯ downloads none of it. The trigger,
// the dismiss contract and `menuOpen` stay here.
//
// `warmMenu` flips the guard a beat EARLY — on the pointer reaching the button, or
// focus landing on it — so the chunk is fetched and the component mounted (closed)
// before the click, and the click only has to open it. An async component resolves
// its chunk first and mounts after, so on a cold visit the first open would
// otherwise paint nothing for one round trip and ease in only then; the hover is
// where that round trip hides. Touch has no hover, and gets what it always got.
const menuEverOpened = ref(false);
function warmMenu() {
  menuEverOpened.value = true;
}
const menuRef = useTemplateRef<HTMLElement>("menuRef");
// the import's one-line note ("18 of 25 rows matched the catalog."), shown once the list
// it made is on screen — keyed on the share code, because the page may or may not
// remount on the way here (/e → /e/{code} does; /e/{a} → /e/{b} doesn't)
const importNote = useImportNote();
watch(
  () => snapshot.value?.shareCode,
  (code) => {
    if (!code || !importNote.value) return;
    flash(importNote.value);
    importNote.value = null;
  },
  { immediate: true },
);

const route = useRoute();
// A resume that lands on a DEAD list is not an error page's business. The bare address
// picks this browser's most recently opened list without asking the server whether
// its token still works (shared/switcher resumeTarget), so a list deleted or rotated
// on another device would have greeted you with "can't be opened anymore" instead of
// your list. Drop the dead entry and go where the bare address would have gone
// without it: the next list this browser holds, or a fresh draft. Only for a resume:
// a dead link you opened yourself still gets the message, which is the honest answer
// to that link.
//
// Either shape of entry can go dead, and each is dropped where it lives: a token in
// the registry, a claimed open in the opens ledger. Two things "missing" can ALSO
// mean are not that, and neither may forget anything. A keyless start — the route
// watcher never asked, because the session hint was gone — says nothing about the
// list: openedByCode tells it apart, since a claimed load() leaves it set through
// its own failure and startKeyless clears it. And a 404 that arrives after edits
// have been made here is a flush's, minutes into the session, not the resume's:
// forgetting the token then deleted the on-device record holding the very ops that
// had just failed to land. The next hop leaves this code out of the ranking outright
// (resumeHere's `except`), so it can never be the address just found dead — the
// storage write behind forgetClaimedOpen can be refused, and a bounce to the route
// already on screen is no bounce at all.
let editedHere = false;
watch(status, (s) => {
  if (s === "loading") editedHere = false; // a new session starts clean
  if (s === "saving") editedHere = true;
  if (s !== "missing" || !resumed.value || editedHere) return;
  const code = normalizeShareCode(typeof route.params.code === "string" ? route.params.code : "");
  if (!code || code !== resumed.value) return;
  // the token load() just tried is the controller's (missingEntry reads it the same
  // way); a claimed open holds none
  if (c.editToken) my.forget(c.editToken);
  else if (openedByCode.value) forgetClaimedOpen(code);
  const next = resumeHere(code);
  resumed.value = next?.shareCode ?? null;
  navigateTo(next?.to ?? "/e", { replace: true });
});
// The epoch of the session THIS instance started. On an /e ↔ /e/[code] route
// swap, Nuxt runs the incoming page's setup (whose watcher below starts a new
// session) BEFORE this instance unmounts — passing our own epoch lets dispose()
// no-op when the session is no longer ours, instead of tearing down the newer
// instance's in-flight load (which stranded the editor on "Loading…").
let ownedEpoch: number | undefined;
// Tear down whatever session this instance owns and start the one `cap` names (or a
// fresh draft when it names none), re-capturing the epoch. The ordering is the whole
// point — see the note above — so it lives in ONE place, called by the route watcher
// and by newList's in-place reset alike.
// listKey names the session on screen, for the template: the page now outlives a
// switch from one list to the next (/e/[code]'s key), so everything that holds one
// list's state is keyed on it and remounts per list, while the bar, the view switcher
// and the weight figure stay. An epoch, not the share code: a draft that gains a code
// as it saves is still the same list on screen.
const listKey = ref(0);
function startSession(cap?: { token?: string; code?: string; keyless?: string }) {
  c.dispose(ownedEpoch);
  if (cap?.keyless) c.startKeyless(cap.keyless);
  else if (cap?.token || cap?.code) c.load(cap);
  else c.startDraft();
  ownedEpoch = c.epochRef.value; // load()/startKeyless()/startDraft() mint their epoch synchronously
  listKey.value = ownedEpoch;
}
// What belonged to the list you left doesn't follow you to the next one.
watch(listKey, () => {
  menuOpen.value = false;
  shareOpen.value = false;
  peopleOpen.value = false;
  pf.clear();
  editedHere = false;
});
// Drive load off the reactive hash so back/forward + same-route nav between two
// of your lists dispose+reload correctly (the editor singleton holds one list).
// The route's CODE param joins the source: a claimed list opened from the switcher
// is /e/{code} with no fragment at all, so switching between two claimed lists
// moves only the param.
// A run after the first is a switch inside this same instance (A → B on /e/[code]):
// it reads B's on-device copy ahead first, as the page's setup does for a list reached
// from elsewhere in the app (not on a reload: there's nothing on screen to keep), so A
// stays on screen until B can paint in the same tick — and the weight
// figure counts from one to the other instead of blanking. A newer route change
// during that wait wins (routeRun).
let routeRun = 0;
/** Open what the address names. `readFirst` waits for its on-device copy before letting
 *  go of the list on screen. */
async function openAddress(readFirst: boolean) {
  // Read HERE, not inside startSession: a malformed hash ("#%") throws, and that throw
  // must land before the dispose, exactly as it always has. What each kind means, and
  // why, is editorCapability's (app/utils/editorRoute.ts), shared with readAhead.
  const cap = editorCapability(route, {
    hasSessionHint: () => session.hasSessionHint(),
    heldToken: my.tokenFor,
  });
  // every run supersedes one still waiting on its read, the key's restore included:
  // a list picked during that wait must not be overtaken by the one picked before it
  const run = ++routeRun;
  // the restore reads nothing ahead itself: the run it triggers does
  if (cap.kind === "held") return navigateTo({ path: route.path, hash: `#${cap.token}` }, { replace: true });
  if (readFirst) {
    await readAhead(route);
    if (run !== routeRun) return;
  }
  // a list opens to be read, so what reads it is fetched alongside it, not after it
  if (cap.kind === "token" || cap.kind === "claimed") void loadReadHead();
  // a fresh, unsaved draft when there's nothing to open (persists on first real content)
  startSession(
    cap.kind === "token" ? { token: cap.token }
      : cap.kind === "claimed" ? { code: cap.code }
        : cap.kind === "keyless" ? { keyless: cap.code }
          : undefined,
  );
}
// first run: ownedEpoch is undefined → dispose is unconditional, clearing (and
// flushing) whatever session a previous page instance left behind
watch(
  () => [route.hash, route.params.code] as const,
  (_, prev) => openAddress(!!prev),
  { immediate: true },
);
// ---- READING AND EDITING ----
//
// A list you've built opens to be read, and the Edit button unlocks it (EditPill; the
// opening rule and the turn are useEditorMode's). The gear is ONE set of rows that shows its
// text or its fields (atoms/item.scss). The trip and the list's head are drawn twice, once
// to read (the share page's own) and once to edit: `sides` has which are built. Each is
// built when it's first needed and then kept, hidden in CSS (atoms/modeswitch.scss,
// data-side), so going back and forth builds nothing.
const { editing, unlocked, reading, opened, everEdit } = useEditorMode();
const sides = reactive({ rows: false, head: false, readHead: false, plan: false, trip: false });
watch(
  [listKey, () => !!snapshot.value, mode, editing, unlocked],
  ([key, here, m], [was]) => {
    if (key !== was) Object.assign(sides, { rows: false, head: false, readHead: false, plan: false, trip: false });
    if (!here) return;
    opened(key, snapshot.value!);
    // the head to read is Lazy and takes a frame to be there, so it's built at the press;
    // the one to edit as it's shown, since a title measured by hand needs its box on screen
    if (!editing.value) sides.readHead = true;
    if (unlocked.value) sides.head = true;
    sides[m !== "plan" ? "rows" : editing.value ? "plan" : "trip"] = true;
  },
  { immediate: true },
);
// Nothing to press on a list with nothing in it, nor in Packing. Reading one that has just
// been emptied elsewhere keeps the way back.
const pillUp = computed(() => mode.value !== "pack" && !!snapshot.value && (!editing.value || hasRealContent(snapshot.value)));
// The other side's code, on the way to it: with the list for the head it opens with, on
// reaching the button for the rest. A failed fetch is the component's own to answer for
// when it mounts.
function loadReadHead() {
  return import("./ReadonlyHead.vue").catch(() => {});
}
function warmOther() {
  const trip = mode.value === "plan" && (editing.value ? import("./ReadingTrip.vue") : import("./TrailPlanPanel.vue"));
  return Promise.all([loadKeeper(), editing.value && loadReadHead(), trip]).catch(() => null);
}
// YOUR PLACE ON THE PAGE, across every turn of the gear: to read, to edit, to pack. What
// opens and folds above it (the head's lines, the pack bar, the totals, the add rows) moves
// the page under it, and the browser's own scroll anchoring lets go as the rows restyle.
let keeper: typeof import("~/utils/keepPlace") | undefined;
async function loadKeeper() {
  keeper ??= await import("~/utils/keepPlace");
}
onMounted(() => void loadKeeper().catch(() => {}));
function place() {
  const body = editorRef.value?.querySelector<HTMLElement>(".editor__body");
  return body && keeper?.keepPlace(body, editorRef.value!.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0);
}
// before the render, so what's noted is where things stood
watch(face, () => {
  if (shown.value !== "gear" || mode.value === "plan") return;
  const back = place();
  if (back) void nextTick(() => keeper!.holdPlace(back, () => modeSwitching.value));
});
/** Turn to the other side, with your place on the page kept. */
async function setEditing(on: boolean) {
  if (on === editing.value) return;
  // what's half typed is saved the way leaving its field saves it
  const field = document.activeElement;
  if (!on && field instanceof HTMLElement && isFormField(field)) field.blur();
  await warmOther();
  if (on === editing.value) return; // pressed twice while that loaded
  if (mode.value === "plan") return turnTrip(on);
  // The rows' fields are built before the turn, or its first frames wait on them. A note
  // measured by hand needs its box on screen, so there they're built in it (useEditorMode).
  if (on && !everEdit.value && !needsTextareaFit) {
    everEdit.value = true;
    await nextTick();
    await new Promise(requestAnimationFrame);
  }
  editing.value = on;
}
/** The trip's two sides change too much inside to move between, so they turn at once. */
async function turnTrip(on: boolean) {
  const views = editorRef.value?.querySelector<HTMLElement>(".editor__views");
  // The side that arrives is built before the one on screen goes: a Lazy component takes
  // a few frames to be there, and turned to first, the page stood empty for them.
  sides[on ? "plan" : "trip"] = true;
  const built = `[data-side="${on ? "edit" : "read"}"][data-view="plan"] > *`;
  let wait = views?.querySelector(built) ? 0 : 30;
  for (; wait > 0; wait--) {
    await new Promise(requestAnimationFrame);
    // and a few more for what loads inside it (the trip's map)
    if (views?.querySelector(built)) wait = Math.min(wait, 4);
  }
  if (on === editing.value) return;
  const back = place();
  editing.value = on;
  await nextTick();
  if (!back) return;
  // A few frames running: a trip's days are too few to guess at and too tall to guess
  // well, so they're all drawn for it. And whenever the height changes in between (a part
  // still loading), before that's painted.
  views?.toggleAttribute("data-turning", true);
  const grown = new ResizeObserver(back);
  if (views) grown.observe(views);
  for (let frame = 0; frame < 4; frame++) {
    back();
    await new Promise(requestAnimationFrame);
  }
  grown.disconnect();
  views?.removeAttribute("data-turning");
}
/** For what changes the list from outside its rows: My Gear, an import, naming people. */
function unlock() {
  if (reading.value) void setEditing(true);
}

/** The person chips on Trip, planning it or reading it: whose walk its figures are. */
const walkerChips = computed(() => ({
  plain: true,
  people: people.value,
  selected: pf.selected.value === UNASSIGNED ? null : pf.selected.value,
  weights: chipWeights.value,
}));

// THE ACCOUNT CHANGED UNDER A LIST OPENED THROUGH IT. Signing in or out changes no
// address (a passkey finishes in the account dialog; another tab changes the cookie
// under this one), so nothing above runs, and the list on screen is the last account's
// view of it. It is closed, which keeps what that account had yet to send on the
// device for it, and the address is opened again for whoever is here now: their own
// copy of the list if they hold it, the dead end that offers a sign-in if nobody is.
// The same person signing back in lands on that dead end's watcher below, which
// reopens the list with those edits in it. Not while the session is unanswered
// (offline): that says nothing about who is here.
watch(
  () => (session.presence.value === "presumed" ? undefined : (session.user.value?.account ?? null)),
  (who) => (who !== undefined && !c.opensFor(who) ? openAddress(false) : undefined),
);
// the toast clears its own timer (useToast)
onBeforeUnmount(() => c.dispose(ownedEpoch));

// On touch, the browser's own "scroll the focused field into view" is flaky — it
// sometimes no-ops, leaving the field sitting under the keyboard. Force it: once
// the keyboard has had time to animate up, bring the field into the space that's
// left. Skips the sticky-header fields, which are always visible anyway.
//
// It runs on EVERY pointer type now, and it has to: ItemInput focuses a new row with
// preventScroll, so the browser no longer reveals a focused field on any device and
// this is the only thing left that can. The old coarse gate was written when this
// centred the field — a big unasked-for jump, correctly kept off desktop — but it
// moves the minimum now, which is precisely what the browser used to do here anyway.
// Without the gate, holding Enter to add a run of rows keeps each new field on screen
// on a laptop, which is the case the gate would now break.
//
// The DELAY is what stays keyboard-specific: 300ms buys the keyboard time to finish
// rising so `visualViewport.height` is the real remaining space. There is no keyboard
// on a fine pointer and nothing to wait for, so it acts on the next tick instead —
// a 300ms lag on a desktop Enter would read as the page drifting on its own.
/** Breathing room between a rescued field and the edge it was hiding behind — enough
 *  that the field reads as "on screen" rather than "just barely on screen". */
const FOCUS_MARGIN = 12;
let focusScrollTimer: ReturnType<typeof setTimeout> | undefined;
function onFocusIn(ev: FocusEvent) {
  const el = ev.target as HTMLElement | null;
  if (!el?.matches?.("input, textarea")) return;
  if (el.getAttribute("list") === "gear-types") void loadGearTypes();
  if (el.closest(".topbar")) return;
  // Nor the My Gear pane's fields (its search): the pane is FIXED, so scrolling the page
  // can't move them — it only dragged the list behind the sheet for nothing — and on a
  // phone the sheet rides above the keyboard by itself (VaultPane's viewport watch).
  if (el.closest("[data-vault-pane]")) return;
  const coarse = coarsePointer();
  const wait = coarse ? 300 : 0;
  clearTimeout(focusScrollTimer);
  focusScrollTimer = setTimeout(() => {
    // Only intervene if the field is ACTUALLY obscured (hidden under the keyboard or
    // scrolled off the top). When iOS's own focus-scroll already made it visible, a
    // second scroll is a visible double-reposition. The one exception is a field that
    // opens suggestions, on touch — see `lift` below.
    //
    // Everything here is measured in the VISUAL viewport — the area left above the
    // keyboard — because that is the space the field has to end up inside. The two
    // viewports differ by exactly the amount that matters: iOS keeps the LAYOUT
    // viewport full height when the keyboard is up, and offsets the visual one.
    // getBoundingClientRect() answers in layout coordinates, so it needs offsetTop
    // taken off it to say where the field sits on the part of the screen you can see.
    const vv = window.visualViewport;
    const margin = FOCUS_MARGIN * typeScale(); // grows with the type past 1920px
    const vvH = vv?.height ?? window.innerHeight;
    const vvTop = vv?.offsetTop ?? 0;
    const r = el.getBoundingClientRect();
    const top = r.top - vvTop;
    const bottom = r.bottom - vvTop;

    // A field that OPENS SUGGESTIONS (aria-autocomplete="list": the add-item and rename
    // boxes) goes further, on touch. Its menu hangs below it, and with the keyboard up a
    // field in the lower half of the screen has no room under it: the minimum move below
    // parked it 12px above the keyboard and the suggestions, the whole point of typing
    // there, opened behind the keyboard. So a field in the lower half goes to the top
    // instead, FOCUS_MARGIN under the sticky topbar, and the menu gets the screen; in the
    // upper half it already has the room and stays where you tapped it. The menu sizes
    // itself to whatever this leaves, and flips above only when the page had no more
    // scroll to give (useSuggestPlacement; the arithmetic is app/utils/viewportRoom).
    // A fine pointer has no keyboard eating the screen, so it keeps the minimum move.
    if (coarse && el.getAttribute("aria-autocomplete") === "list") {
      const lift = liftForSuggestions(r, { top: vvTop, bottom: vvTop + vvH }, visibleBand().top, margin);
      if (lift) return void window.scrollBy({ top: lift, behavior: motionIsInstant() ? "auto" : "smooth" });
    }

    // Move the LEAST that makes the field visible, not scrollIntoView({block:"center"}).
    // Centring was measured moving the page 448px to fix an overlap of about 110 — and
    // it centred in the LAYOUT viewport, the one this function had already decided not
    // to trust, so with a keyboard up it aimed at the middle of a screen half of which
    // was keyboard. A minimum move also keeps the row you tapped near where you tapped
    // it, which is the thing a big jump costs you: after centring, the row you were
    // working on is somewhere you have to find again.
    const delta =
      bottom > vvH - margin
        ? bottom - (vvH - margin)
        : top < margin
          ? top - margin
          : 0;
    if (delta) window.scrollBy({ top: delta, behavior: motionIsInstant() ? "auto" : "smooth" });
  }, wait);
}
useWindowEvent("focusin", onFocusIn); // auto-removes on unmount
onBeforeUnmount(() => clearTimeout(focusScrollTimer));

// The four export actions and the rows that draw them are the sharing panel's
// (SharePanel's Export tab, through useListExports). What the editor hands it is the
// link the plain-text copy appends: the READ-ONLY link — explicitly, not location.href, which here is
// /e/{code}#{token}. That token is edit access, and this action's whole purpose is
// pasting the result somewhere public.
// A draft has no share code yet — no link rather than a broken one.
// The two links a list is handed out by, each spelled once.
const readUrl = computed(() => (snapshot.value?.shareCode ? `${location.origin}/s/${snapshot.value.shareCode}` : ""));
// the token stays in the fragment (see shared/links.editLinkPath)
const editUrl = computed(() => (c.editToken ? `${location.origin}${editLinkPath(snapshot.value?.shareCode, c.editToken)}` : ""));

// the ⋯ actions menu is a custom popover of real <button>s (was a native <select>).
// Each item dispatches from a CLICK — the clipboard actions (markdown, edit link)
// need a direct user gesture, and a <select> change isn't one on iOS Safari, so the
// copy silently failed there. Close on the action itself, an outside tap, a scroll
// gesture on mobile (the toolbar is sticky, so nothing else would), or Escape.
useMenuDismiss(menuOpen, menuRef);

// the sharing panel — same dismiss contract as the ⋯ menu beside it (outside click,
// Escape), and the two are mutually exclusive: they sit adjacent in the topbar, and
// two open popovers over one toolbar read as a glitch
const shareRef = useTemplateRef<HTMLElement>("shareRef");
const shareOpen = ref(false);
useMenuDismiss(shareOpen, shareRef);
watch(shareOpen, (open) => open && (menuOpen.value = false));
watch(menuOpen, (open) => open && (shareOpen.value = false));
// Both open only onto a list; closing is never refused (see the topbar's v-if for why
// the buttons are there before one is).
function toggleMenu() {
  if (!menuOpen.value && !snapshot.value) return;
  menuEverOpened.value = true;
  menuOpen.value = !menuOpen.value;
}
function toggleShare() {
  if (!shareOpen.value && !snapshot.value) return;
  shareOpen.value = !shareOpen.value;
}
// The panel's code, asked for when the pointer reaches the Sharing button or focus lands
// on it, as warmVault does for My Gear: the press then finds it here. Chrome has usually
// fetched it already from the page's prefetch hint, but Safari takes no hint, and without
// the service worker's copy its first open waited a round trip after the press. The same
// import the Lazy component makes, so the same chunk; a failed fetch is forgotten, and the
// press's own import answers for it.
let shareChunk: Promise<unknown> | undefined;
function warmShare() {
  shareChunk ??= import("~/components/SharePanel.vue").catch(() => (shareChunk = undefined));
}

// Copy one of the list's two links. A saved list has it already. A list that isn't
// saved yet (nothing in it, or its first save hasn't landed) is saved by this click,
// since asking for its link is asking for it to exist (useGearList.saveDraft), and
// the link is copied when the save answers: the write starts inside the click and is
// handed the link as a promise (useDialogs.copyLink, which also shows the link to copy
// by hand when the clipboard refuses it). `url` is read late for that reason; both
// links are built from what the save returns.
//
// Clipboard writes fire from real button clicks (the sharing panel's rows), so the
// async Clipboard API has the user gesture iOS Safari demands.
async function copyListLink(url: () => string, done: string, title: string) {
  const link =
    c.editToken || c.claimCode
      ? url()
      : c.saveDraft().then((saved) => {
          if (!saved) throw new Error("not saved");
          return url();
        });
  // counted once there is a link: a link that was never made is not a copy
  if (await copyLink(link, { flash, done, title })) tally("share_link_copied");
}
function copyShare() {
  void copyListLink(() => readUrl.value, "Read-only link copied", "Read-only link");
}
async function copyEditLink() {
  // a claimed open holds no edit link to copy — the server only ever stored its
  // hash, so this device can't produce one without rotating (which mints a new one)
  if (!c.editToken && c.claimCode)
    return flash("The edit link isn’t saved on this device. Use “Get a new edit link” in Sharing.");
  if (!(await askConfirm({
    title: "Copy the edit link?",
    message: "Anyone with it can edit this list. Only send it to people you trust.",
    confirmLabel: "Copy link",
  }))) return;
  // after the confirm: a cancelled copy is not a copy, and saves nothing
  // /e/{shareCode}#{token} so link previews (Apple Notes/iMessage) show the name;
  void copyListLink(() => editUrl.value, "Edit link copied", "Edit link");
}
async function rotate() {
  if (!(await askConfirm({
    title: "Replace the edit link?",
    message: "The old link stops working, so anyone you sent it to can no longer edit. You get a new one.",
    confirmLabel: "Replace link",
  }))) return;
  const next = await c.rotate();
  if (next) {
    // keep the pretty path (rotate only swaps the token, not the share code)
    history.replaceState(null, "", editLinkPath(snapshot.value?.shareCode, next));
    flash("Edit link replaced");
  }
}
const { copyList } = useCopyList();
async function cloneList() {
  if (!snapshot.value) return;
  const ok = await copyList(snapshot.value);
  flash(ok ? "List duplicated" : "Couldn’t duplicate. Try again.");
}

// "Add to My Gear…": the chooser's ticked rows go to My Gear, and the toast says how
// many did. A list never adds to My Gear on its own (useVault's header), so this and a
// row's own Save are the two ways in from a list.
async function addListGear(keep: string[]) {
  const res = await c.confirmVaultPicker(keep);
  if (!res) return;
  const added = res.landed.length;
  if (!added && res.failed) return flash("Couldn’t reach My Gear. Check your connection and try again.");
  const said = `Added ${added} to My Gear`;
  if (!res.missed) return flash(said);
  // what didn't land: a request that broke off, no room, or gear you'd removed there
  // (capture never brings a removed piece back; adding it again on /gear does)
  if (res.failed) return flash(`${said}. Couldn’t reach it for the rest, so try again.`);
  if (res.full) return flash(`${said}. It’s full, so remove something there to make room.`);
  flash(`${said}. ${res.missed} you’d removed there stayed out.`);
}

// THE TWO WAYS TO STOP HAVING THIS LIST.
//
// A separate page owned both, which made getting rid of a list a trip you took while staring
// straight at the thing you wanted gone: leave the editor, find its row on another
// page, act there. Both now live here, one above the other, because they are the
// same question asked at two strengths — does this leave MY device, or does it leave
// the WORLD — and the answer reads better as a pair than as two pages.
//
// A menu row was said to be too small to hold that distinction; what actually holds
// it is the dialog, which has always been where the difference was explained. The
// rows only have to be told apart at a glance, and they are: one is red and throws
// the list away, the other is plain and takes it off a shelf.
//
// Off on an unsaved draft. shareCode is the stand-in for "has a server row": it and
// the edit token are set in the same breath (createFromDraft), and a claimed open has
// the code with no token at all. A draft is not yet a list — "Create a list" above is
// what replaces one.
const isSaved = computed(() => !!snapshot.value?.shareCode);

// FORGET: drop this device's claim, leave the list standing. The gentler of the two
// and the one with no server call at all — useMyLists.forget() clears the registry
// entry and this list's on-device copy, and that is the whole of it.
//
// "Leave the list standing" is only true while its token is alive. This menu also
// renders in the "No longer online · saved on device" state — the server 404'd the
// token but a local copy kept the editor standing — and there the on-device copy IS
// the list as far as this browser can reach: forgetting discards it, unsynced edits
// and all, and what's discarded may be all that's left. Same act, two different
// losses; the dialog has always been where the difference between these rows is
// explained, so the dialog (not the row) is what changes.
//
// It MUST navigate away, which is not cosmetic. load() re-registers a list it opens
// (registerOpened, so a link someone sent you is remembered), so a reload while still
// sitting on /e/{code}#{token} would put the entry straight back and the forget would
// silently undo itself.
async function forgetThisList() {
  const token = c.editToken;
  if (!token) return;
  // Captured before the await: the poll could 404 mid-dialog, and the act should
  // match the message the user actually read, not a state that moved under it.
  // "missing" with the editor rendered is exactly the dead-token-with-copy state, and
  // reading it keeps the dialog agreeing with the chrome: it turns frank on the same
  // beat SyncStatus says "No longer online".
  const dead = status.value === "missing";
  const title = savedListTitle(snapshot.value?.title ?? "");
  if (!(await askConfirm({
    title: "Forget this list?",
    // Honest about the cost in both states: alive, the list survives and only this
    // browser's way back into it is what's being dropped; dead, the copy being
    // dropped is the thing itself.
    message: dead
      ? `“${title}” no longer works online, so the copy on this device may be the last one. Forgetting it deletes that copy.`
      : `“${title}” stays online for anyone with its link. You’ll need the edit link to open it here again.`,
    confirmLabel: "Forget",
  }))) return;
  // Same ordering rule the delete below turns on, for the same reason: teardown
  // writes this list's on-device copy, so forgetting first would leave that copy
  // behind under a token the registry no longer holds.
  c.dispose(ownedEpoch);
  my.forget(token);
  newList({ replace: true });
}

async function deleteThisList() {
  // one capability or the other — a claimed open deletes through the session
  // (see useClaimedLists.deleteClaimed), a held link through the token path
  const token = c.editToken;
  const code = token ? "" : c.claimCode;
  if (!token && !code) return;
  if (!(await askConfirm({
    title: "Delete this list?",
    message: `“${savedListTitle(snapshot.value?.title ?? "")}” is deleted for everyone with its link. This can’t be undone.`,
    confirmLabel: "Delete",
  }))) return;
  // CLOSE THE SESSION FIRST, then delete — the order is the whole of it. Teardown
  // flushes the queue and writes this list's on-device copy; run the other way round,
  // that write lands after useMyLists.forget() has cleared the record and leaves a
  // copy of a deleted list in IndexedDB under a token the registry no longer holds.
  // This way the last edits still reach the server while there's a row to take them.
  c.dispose(ownedEpoch);
  // Straight into a fresh draft: you came here to work on a list, and the one you
  // were on is gone. `replace`, so Back doesn't return to it.
  const deleted = token
    ? await my.deleteList(token)
    : await useClaimedLists().deleteClaimed(code);
  if (deleted) return newList({ replace: true });
  // Offline, or the server refused: nothing was deleted, so put the editor back where
  // it was. The teardown above wrote the list to this device, so reopening the
  // capability restores both the snapshot and whatever hadn't drained out of the queue.
  startSession(token ? { token } : { code });
  flash("Couldn’t delete that list. Check your connection and try again.");
}

// FORGET, FROM THE DEAD END. The pair above needs a loaded list — the ⋯ menu only
// renders with a snapshot. But the switcher can hold a row whose token the server has
// stopped answering (the list deleted, or its link rotated, from another device)
// while this browser kept no local copy. Opening that row lands on the missing state
// below, which offered nothing but "Create a list" — so the dead row survived every
// visit and went on leading back here, unremovable from the one page that knows it's
// dead. The dead end now names the list it couldn't open and offers to forget it:
// the only act left that means anything for a row like that.
//
// Registry lookup by the token load() just tried. forgetSuperseded runs in the same
// breath the 404 sets the status — a rotate leftover with a live sibling row is gone
// before this state ever renders — so a row found here is the list's ONLY row, and
// forgetting it is not covered by any self-heal.
const missingEntry = computed(() =>
  status.value === "missing"
    ? my.entries.value.find((x) => !!c.editToken && x.editToken === c.editToken)
    : undefined,
);
// With a row in hand the page can say WHICH list refused to open, instead of the
// generic line — which read as a shrug when the list was sitting right there in the
// switcher, plainly "in this browser" in every sense the visitor cares about.
const missingMessage = computed(() =>
  missingEntry.value
    ? `“${savedListTitle(missingEntry.value.title)}” can’t be opened anymore. It may have been deleted, or its edit link changed.`
    : openedByCode.value
      // a claimed open that 404'd/401'd: the list left the account's reach, or the
      // session did — the two things a person can actually check from here
      ? "This list couldn’t be opened from your account. It may have been deleted, or you may need to sign in again on this device."
      : keylessCode.value
        // a fragment-less /e/{code}: the key that opens it for editing is gone from
        // the link, not the list — the read-only view still opens with the same code
        // …or the list is one of an account's and nobody is signed in on this device:
        // its address in the switcher is exactly this shape, and a session that has
        // lapsed leaves you here. So signing in is one of the ways on, and said first,
        // since it is the one the owner needs.
        ? "This edit link is incomplete, so it can’t open the list for editing. If the list is on your account, sign in. Otherwise ask for the whole link again, or open the read-only view."
        : "This link doesn’t open a list. Check you have the whole link, or ask for it again.",
);
// SIGNED IN FROM THE DEAD END: try the same address as one of the account's lists. The
// route watcher decides keyless-or-claimed when the address changes, and signing in
// through the dialog changes no address (a passkey signs in on the spot; an emailed
// link comes back here by a reload, which runs the watcher anyway).
watch(
  () => session.signedIn.value,
  (signedIn) => {
    if (signedIn && status.value === "missing" && keylessCode.value) startSession({ code: keylessCode.value });
  },
);
// A load that ended with nothing to show and no verdict: no copy on the device and
// either no network — it loads itself when the network returns (the controller's
// online watcher) — or a server that didn't answer, which the page offers to retry.
// Before this the page sat on "Loading…" for good, with "Not saved" in the bar.
const unloaded = computed(
  () => !snapshot.value && (status.value === "offline" || status.value === "error"),
);
// "Loading…" keeps quiet for its first LOADING_QUIET_MS, so a list that answers in that
// time — most of them — opens under a bar that never changed and a page that never said
// anything. A TIMER, not a CSS animation-delay: the keyboard and reduced-motion
// kill-switches zero every animation-delay, and there it should still wait, losing only
// the fade (the styles).
const LOADING_QUIET_MS = 300;
const loadingSaid = ref(false);
watch(
  () => !snapshot.value && status.value !== "missing" && !unloaded.value,
  (waiting) => {
    loadingSaid.value = false;
    if (!waiting) return;
    const timer = setTimeout(() => (loadingSaid.value = true), LOADING_QUIET_MS);
    // cleared by the next change, and by the watcher stopping on unmount
    onWatcherCleanup(() => clearTimeout(timer));
  },
  { immediate: true },
);
async function forgetMissingList() {
  // capture before dispose() blanks c.editToken (which empties missingEntry too)
  const entry = missingEntry.value;
  if (!entry) return;
  if (!(await askConfirm({
    title: "Forget this list?",
    message: `“${savedListTitle(entry.title)}” no longer works. This takes it off your lists on this device.`,
    confirmLabel: "Forget",
  }))) return;
  // Same teardown-first order as the pair above. Nothing here can write it back
  // (no snapshot, so writeLocal no-ops) — kept for the pattern, not a live hazard.
  c.dispose(ownedEpoch);
  my.forget(entry.editToken);
  newList({ replace: true });
}

// ---- the shortcuts sheet ----
// Lazy + mounted on first use, like the other dialogs: a reference nobody has opened
// should cost nobody anything.
const shortcutsOpen = ref(false);
const shortcutsEverOpened = useLatch(() => shortcutsOpen.value);
function openShortcuts() {
  shortcutsOpen.value = true;
}
// ---- your weight, from the ⋯ menu while the Trip tab shows (BodyWeightModal) ----
const weightOpen = ref(false);
const weightEverOpened = useLatch(() => weightOpen.value);

// `?` opens it — the convention nearly every keyboard-driven app shares, and the only
// route to a sheet about hidden keys for someone who never opens the ⋯ menu.
//
// Guarded hard, because this editor is very nearly ALL text fields: a "?" typed into
// a name, a note or the feedback box has to stay a "?" — hence the target test — and
// a browser or OS chord that happens to produce one (⌘? is Help on macOS) is not this
// shortcut, hence the modifier test. Alt is deliberately not excluded: it is the copy
// modifier, and holding it while typing produces other characters, not "?".
onKeyStroke("?", (e) => {
  if (e.metaKey || e.ctrlKey) return;
  if (isFormField(e.target)) return;
  // never on top of another dialog — the sheet would trap focus over the one actually
  // in use, and Escape would then close the wrong thing
  if (document.querySelector(".ovl")) return;
  e.preventDefault();
  openShortcuts();
});

// The rows themselves — the table, its glyphs and its wording — are EditorMenu's;
// the editor only answers what each row asks for. Feedback's box is the app-wide
// mount useFeedback drives (Lazy, like the dialogs below), shared with the read views.
const { open: openFeedback } = useFeedback();

// ---- first-visit tips ----
// A welcome on a new visitor's blank list, then a card on signing in and one on
// sharing: one a day, on the first list only, for a fortnight (utils/tips.ts has the
// rules and the why). What's here
// is the state, the moment, and the endings; which card comes next is pickTip's, and
// the words and the placement are TipCard's lazy chunk.
const tips = ref<TipState>(recallJson(TIPS_KEY, isTipState, NO_TIPS));
const currentTip = ref<TipKey | null>(null);
// false plays the card out; it clears currentTip itself once it has gone (@gone)
const tipOpen = ref(false);
// The welcome is a dialog, the cards are TipCard: one slot, two shapes. The dialog is
// Lazy and stays mounted after its first open, like the editor's other dialogs, so
// its leave plays; the card mounts per tip and says when it has gone.
const welcomeEverShown = useLatch(() => currentTip.value === "welcome");
const cardTip = computed(() => (currentTip.value === "welcome" ? null : currentTip.value));
function saveTips(next: TipState) {
  tips.value = next;
  remember(TIPS_KEY, JSON.stringify(next));
}
function markTipsDone(keys: readonly TipKey[]) {
  const add = keys.filter((k) => !tips.value.done.includes(k));
  if (add.length) saveTips({ ...tips.value, done: [...tips.value.done, ...add] });
}
// Counted only once the tips have started: the rows' names are read on every
// keystroke, and nobody else needs the number.
const namedCount = computed(() =>
  tips.value.started ? (snapshot.value?.items.filter((i) => i.name.trim()).length ?? 0) : 0,
);
const tipFacts = computed<TipFacts>(() => ({
  firstRun: isFirstRun.value,
  listsOnDevice: savedCount.value,
  presence: session.presence.value,
  named: namedCount.value,
  busy:
    !snapshot.value ||
    vaultOpen.value ||
    shareOpen.value ||
    menuOpen.value ||
    importOpen.value ||
    peopleOpen.value ||
    weightOpen.value ||
    shortcutsOpen.value ||
    showIntro.value,
}));
// Live while a card could still come: started with one left, or a new visitor yet to
// start. Everyone else's keystrokes skip the timer below entirely.
const tipsLive = computed(() =>
  tips.value.started ? tips.value.done.length < TIP_KEYS.length : isNewVisitor(tipFacts.value),
);
watch(
  () => !tips.value.started && isNewVisitor(tipFacts.value),
  (start) => {
    if (!start) return;
    saveTips({ started: Date.now(), last: 0, done: [] });
  },
  { immediate: true },
);
// Over for good (a second list, or a fortnight on): every tip marked done, so the
// timer below stops listening too. A card still up plays out.
watch(
  () => tipsOver(tips.value, tipFacts.value, Date.now()) && tips.value.done.length < TIP_KEYS.length,
  (over) => {
    if (!over) return;
    tipOpen.value = false;
    saveTips({ ...tips.value, done: [...TIP_KEYS] });
  },
  { immediate: true },
);
// The "Your packs" hint is something to read too: the day it comes, no card follows.
watch(
  showIntro,
  (up) => {
    if (up && tips.value.started && tipsLive.value) saveTips({ ...tips.value, last: Date.now() });
  },
  { immediate: true },
);

// THE MOMENT. Half a second after the editor arrives, then two seconds after the last
// keystroke, press or scroll: a card never lands under a hand that's busy.
const quiet = ref(false);
let quietTimer: ReturnType<typeof setTimeout> | undefined;
function stir(ms = 2000) {
  if (!tipsLive.value) return;
  quiet.value = false;
  clearTimeout(quietTimer);
  quietTimer = setTimeout(() => (quiet.value = true), ms);
}
onMounted(() => stir(500));
onBeforeUnmount(() => clearTimeout(quietTimer));
useWindowEvent("keydown", () => stir(), { passive: true });
useWindowEvent("pointerdown", () => stir(), { passive: true });
useWindowEvent("scroll", () => stir(), { passive: true, capture: true });
watch([quiet, tipFacts, tips], () => {
  if (!quiet.value || currentTip.value) return;
  const next = pickTip(tips.value, tipFacts.value, Date.now());
  if (!next) return;
  currentTip.value = next;
  tipOpen.value = true;
});

// THE ENDINGS. A tip dismissed is done for good, and is the day's one; a card whose
// control is off screen only steps aside, and comes back at the next quiet moment.
function endTip() {
  const k = currentTip.value;
  if (!k) return;
  tipOpen.value = false;
  const done = tips.value.done.includes(k) ? tips.value.done : [...tips.value.done, k];
  saveTips({ ...tips.value, last: Date.now(), done });
  // the dialog plays its own leave while it stays mounted; nothing to wait for
  if (k === "welcome") currentTip.value = null;
}
function laterTip() {
  tipOpen.value = false;
}
// Finding a feature yourself retires its card, shown or not.
watch(
  () =>
    foundTips({ shareOpen: shareOpen.value, signedIn: session.signedIn.value }),
  (found) => {
    if (!tips.value.started) return;
    if (currentTip.value && found.includes(currentTip.value)) endTip();
    markTipsDone(found);
  },
);
// The welcome has done its job once the list has begun: the first named item (or any
// list that isn't blank) ends it, shown or not.
watch(
  () => !!snapshot.value && !isFirstRun.value,
  (begun) => {
    if (!begun || !tips.value.started) return;
    if (currentTip.value === "welcome") endTip();
    else markTipsDone(["welcome"]);
  },
);

// Start a fresh, empty draft — no server row until something is added. The current
// list isn't lost: it's auto-saved and lives in "Your lists" behind its own link.
// Two paths, by how this list was reached:
//  - opened via an edit link (/e/{code}#{token}) → route to /e; clearing the hash
//    fires the route watcher, which disposes this session and starts the draft.
//  - a draft minted THIS session at /e — its URL was rewritten to /e/{code}#{token}
//    via replaceState WITHOUT routing, so Vue Router still thinks we're at the bare
//    /e. A nav to /e is then a no-op that never fires the watcher, so reset the
//    session in place (same steps the watcher runs) and clean the URL back to /e.
// `replace` for the dead-token missing state (don't keep it in history); push from a
// live list so Back returns to it — including on the in-place path, which is a live
// list too: PUSH the clean /e so the entry still holding /e/{code}#{token} survives
// underneath it. (replaceState would overwrite the only record of the list the user
// was just on, and Back would leave the editor entirely.)
function newList({ replace = false } = {}) {
  if (route.path === "/e" && !route.hash) {
    startSession(); // the same steps the route watcher runs
    history.pushState(history.state, "", "/e");
    return;
  }
  if (replace) router.replace("/e");
  else router.push("/e");
}

// Both dialogs are Lazy + mounted on first use, so their code (incl. the CSV
// parser + LighterPack link handling behind the import) stays out of the editor's
// boot chunk. Once opened they STAY mounted — an unmount-on-close would cut the
// leave transition short, and re-opens then reuse the fetched component.
const importEverOpened = useLatch(() => importOpen.value);
const { target: correctionTarget } = useCatalogCorrection();
const correctionEverOpened = useLatch(() => correctionTarget.value);

function onCorrected(res: { status: string; itemName?: string }) {
  flash(
    res.status === "applied"
      ? "Catalog updated for everyone. Thank you."
      : res.status === "proposed"
        ? "Suggested. It applies once there’s a source link."
        : res.status === "noop"
          ? "That already matches the catalog"
          : "Couldn’t send that fix. Try again.",
  );
}

</script>

<template>
  <div
    ref="editorRef"
    class="editor"
    :class="{ 'editor--split': vaultOpen }"
    @pointerover.once="warmUndo"
    @focusin.once="warmUndo"
  >
    <!-- the editor's page heading — visually the title input carries it, but a
         real (hidden) h1 gives AT users a page title on this client-only view -->
    <h1 class="visually-hidden">{{ seo.name ? `${seo.name} — pack list` : "New pack list — Mahonia" }}</h1>
    <header class="topbar">
      <div class="wrap topbar__inner">
        <!-- The list switcher, holding the bar's LEADING edge. A word rather than a
             glyph, so it doesn't join the icon cluster at the other end and so it's
             discoverable without hovering; the count answers "do I have others?"
             before you open it. Outside the v-if, because it's a way OUT of a list
             that failed to load. Hides itself below two lists (see ListMenu). -->
        <ListMenu
          :current-share-code="snapshot?.shareCode ?? null"
          :hint="showIntro"
          :resumed="resumedHere"
          @new-list="newList()"
          @dismiss-hint="dismissIntro"
        />
        <!-- Up while a list LOADS, too, not only once it's here: the bar used to drop to
             the switcher alone for the length of the load and pop back when the list
             landed — on a phone, a flash on every list opened from the network. So the
             controls stand through it, unchanged to look at, and the three that act on
             a list wait for one (their handlers, plus aria-disabled for a screen
             reader; `disabled` would dim them, and the dimming is the same flash).
             A load that ENDS with no list — missing, error, offline with nothing on
             the device — is a real state, and the bar still stands down for it.
             "idle" is no verdict either: it's the beat between one session and the
             next, as when a truncated link to your own list has its key put back
             before the load starts (editorCapability's "held"). -->
        <template v-if="snapshot || status === 'loading' || status === 'idle'">
          <!-- sync state + last-edit time, on the bar's leading edge — the space the
               title vacated when it became a page title. It takes the free width, which
               is what pins the icon cluster to the trailing edge. -->
          <!-- The class is on a WRAPPER, not on SyncStatus. This element is what
               splits the bar, so it has to exist even when the component inside it
               decides it has nothing to say (an untouched draft) — see the style. -->
          <div class="topbar__status"><SyncStatus /></div>
          <!-- The view switcher used to sit here. It moved into the page body (see
               ModeBar): the bar had no room for words, and no seat for it at all on the
               read views. What is left in the bar is what acts ON a list rather than
               what shows one. -->
          <!-- the vault palette: pick from gear you already own instead of typing
               each name. Lazy — the pane and the shared vault module it pulls in
               are their own chunk, downloaded the first time it's opened. -->
          <!-- the site's own tooltip, not the native `title`: the browser's takes a
               second to appear, can't be styled, and doesn't respect the column the
               way this one does. It keeps the aria-label on the button (the
               accessible NAME) and adds the visible description. Nothing changes on
               touch — <Tooltip> declines to open where there's no hover. -->
          <!-- …and it stands down while the pane is up, like the sharing menu and the
               account menu beside it. The pane is a .popover in its own right and it
               opens directly under this button, so the description landed on its top
               corner — and the pane says what it is far better than a word does. -->
          <Tooltip text="My Gear" preferred-placement="bottom" :disabled="vaultOpen">
            <button
              class="btn btn--icon btn--ghost editor__vault"
              :class="{ 'is-on': vaultOpen }"
              aria-label="My Gear"
              :aria-expanded="vaultOpen"
              :aria-disabled="!snapshot || undefined"
              @pointerenter="warmVault"
              @focus="warmVault"
              @click="toggleVault"
            >
              <SvgIcon :icon="IconSafeSimple" />
            </button>
          </Tooltip>
          <!-- The account affordance. The editor has its own topbar and never renders
               SiteTopbar, so until now edit AND checklist mode offered no way to sign
               in, reach your account, or sign out — on the one screen people spend
               their time. `compact` gives it the icon shape this glyph row needs. -->
          <AccountMenu compact has-gear-button />
          <!-- Sharing is one panel: the links on one tab, the exports on the other.
               The trigger keeps the same glyph and slot it had as a bare copy button. -->
          <div ref="shareRef" class="menu menu--bar editor__sharemenu">
            <Tooltip text="Sharing" preferred-placement="bottom" :disabled="shareOpen">
              <button
                type="button"
                class="btn btn--icon btn--ghost editor__share"
                :class="{ 'is-on': shareOpen }"
                aria-label="Sharing"
                aria-haspopup="dialog"
                :aria-expanded="shareOpen"
                :aria-disabled="!snapshot || undefined"
                @pointerenter="warmShare"
                @focus="warmShare"
                @click="toggleShare"
              >
                <SvgIcon :icon="IconShareAndroid" />
              </button>
            </Tooltip>
            <Transition name="menu">
              <LazySharePanel
                v-if="shareOpen && snapshot"
                :snapshot="snapshot"
                :edit-token="c.editToken"
                :auth-headers="c.authHeaders()"
                :share-url="readUrl"
                :restore="c.restore"
                @close="shareOpen = false"
                @copy-read="copyShare"
                @copy-edit="copyEditLink"
                @rotate="rotate"
              />
            </Transition>
          </div>
          <div ref="menuRef" class="menu">
            <!-- a custom popover of real <button>s (was a native <select>): the
                 clipboard items need a direct click gesture, which a <select> change
                 isn't on iOS Safari. The kebab toggles it; each item runs on click. -->
            <!-- …and the description stands down once the menu it describes is open,
                 like the two controls beside it. The tooltip drops BELOW the trigger
                 and the menu drops out of the same edge, so an undismissed one landed
                 squarely on the menu's first row — the pointer is still on the button
                 that opened it, so nothing else would take it down. -->
            <Tooltip text="More actions" preferred-placement="bottom" :disabled="menuOpen">
              <button
                type="button"
                class="btn btn--icon btn--ghost menu__btn"
                aria-label="More actions"
                aria-haspopup="true"
                :aria-expanded="menuOpen"
                :aria-disabled="!snapshot || undefined"
                @pointerenter="warmMenu"
                @focus="warmMenu"
                @click="toggleMenu"
              >
                <SvgIcon :icon="IconDotGrid1x3Horizontal" />
              </button>
            </Tooltip>
            <!-- The menu itself — rows and feet — is EditorMenu, Lazy
                 behind everOpened like the dialogs: fetched and mounted on the first
                 open, off the first load until then. Its transition lives inside it
                 (with `appear`, for that first mount). What comes back up is one
                 emit per row; the editor keeps the verbs. -->
            <LazyEditorMenu
              v-if="menuEverOpened"
              :open="menuOpen"
              :first-run="isFirstRun"
              :saved="isSaved"
              :opened-by-code="openedByCode"
              :gear-to-add="menuOpen && c.hasGearToAdd.value"
              :planning="mode === 'plan'"
              @close="menuOpen = false"
              @people="unlock(); peopleOpen = true"
              @add-gear="c.openVaultPicker()"
              @duplicate="cloneList"
              @import="unlock(); importOpen = true"
              @weight="weightOpen = true"
              @shortcuts="openShortcuts"
              @feedback="openFeedback"
              @forget="forgetThisList"
              @delete="deleteThisList"
            />
          </div>
        </template>
      </div>
    </header>

    <!-- data-rowface drives the gear↔packing row swap in CSS (atoms/item.scss) — the rows
         themselves never learn the mode, which is what keeps a switch from re-rendering
         all of them. data-face is the mode, held through Trip (useEditorMode): data-mode
         says which view shows, data-face how the gear looks when it does, and
         data-rowface is data-face half a fade late, when the rows' heights move. is-rowswitching
         gates the entering face's fade to actual switches, so a row appearing for any
         other reason (a new item, the first mount) doesn't flash the animation. -->
    <!-- data-filter-person narrows the rows to one person the same way data-face
         swaps their faces: one body attribute, matched in CSS against each row's
         own data-person (atoms/item.scss). Absent = everyone. -->
    <!-- has-people widens the actions track to its six-icon worst case (the person
         trigger joined the cluster) — a body class, so peopleless lists keep the
         narrower track and no row subscribes to anything; see atoms/item.scss -->
    <main
      v-if="snapshot && totals"
      id="main-content"
      tabindex="-1"
      class="wrap editor__body"
      :class="{ 'is-rowswitching': modeSwitching, 'has-people': people.length > 0 }"
      :data-mode="mode"
      :data-face="face"
      :data-rowface="rowFace"
      :data-shown="shown"
      :data-editing="unlocked ? (editing ? '' : 'ending') : null"
      :data-filter-person="personFilterAttr"
    >
      <!-- One list for all rows; its vocabulary loads only on field focus. Memoized on
           the array (useGearTypes replaces it, never mutates it), so the editor's other
           renders don't rebuild its few hundred options. -->
      <datalist id="gear-types" v-memo="[gearTypes]">
        <option v-for="name in gearTypes" :key="name" :value="name" />
      </datalist>
      <!-- WHICH VIEW OF THIS LIST. First thing under the toolbar, and part of the PAGE
           rather than the chrome: it scrolls away with everything else. A row of its own
           rather than a seat in the bar above, because that row has no width left — it
           measures 338px of its 343px budget on a 375px phone, and words need ~207px
           against the 116px three icons took. -->
      <ModeBar
        class="editor__modes"
        :modes="MODES"
        :current="mode"
        label="View mode"
        @pick="(k) => (mode = k as EditorMode)"
        @intent="(k) => k === 'plan' && warmMap()"
      />
      <!-- The list name is a page title, not a toolbar field: large, borderless, with a
           ghosted placeholder, at the top of the content — matching what the two read
           views have always done (ReadonlyListView's h1). -->
      <!-- to read until Edit is pressed (data-side: the reading and editing notes above) -->
      <ListHead v-if="sides.head" :key="listKey" class="editor__head" data-spot="head" data-side="edit" :snapshot="snapshot" />
      <LazyReadonlyHead v-if="sides.readHead" :key="listKey" class="editor__head editor__readhead" data-spot="head" data-side="read" tag="p" :list="snapshot" />
      <!-- The totals bar stands down while planning: that view has its own headline (the
           route's distance), and two display-size figures on one screen would make you
           choose which one the page is about. The pack's weight isn't lost — it rides in
           the plan's chips, and per day in the burn-down column. -->
      <!-- THE PAGE'S ONE BIG NUMBER, and one ELEMENT for all three views. It used to be
           two — the weight inside TotalsBar, the distance inside TrailPlanPanel — so
           switching to planning unmounted one and mounted the other, and the figure
           jumped and re-counted every time. Here it stays put and only the value under it
           changes, which is also what lets the count tween between modes. -->
      <Headline
        data-spot="headline"
        :value="headline.value"
        :unit="headline.unit"
        :options="headline.options"
        :label="headline.label"
        :trigger-label="headline.triggerLabel"
        :caption="filterCaption"
        @pick="headline.pick"
      />
      <!-- THE VIEWS, in a box of their own: the gear's blocks and the plan, one view on
           screen at a time. Which one is the body's data-shown (useEditorMode); the one
           that isn't stays mounted and is display: none (atoms/modeswitch.scss). The box
           is what the Trip crossfade's cover covers, so the headline above it stays put
           through a switch. -->
      <div class="editor__views" data-spot="views">
        <!-- view.*: while narrowed to one person the chips, the bar and the category
             legend all describe that person's pack. The `??` never runs — see the
             `view` computed — it only narrows the type for the template. -->
        <TotalsBar
          :key="listKey"
          data-view="gear"
          :list="view.list ?? snapshot"
          :totals="view.totals ?? totals"
          :person-filter="pf.selected.value"
          :length-m="tripLengthM"
        />
        <!-- The ⋯ menu's "Add to My Gear…": this list's gear that My Gear doesn't hold,
             ticked, to take out what isn't yours. Lazy AND gated: its chunk waits for the
             first open (see vaultPickerEverOpened). -->
        <LazyVaultPickerModal
          v-if="vaultPickerEverOpened"
          :caps="vaultPicker"
          :unit="snapshot.displayUnit"
          @confirm="addListGear"
          @cancel="c.cancelVaultPicker()"
        />

        <!-- WHO. The chips narrow the list to one person's load — in the gear view
             and the packing view alike, so it sits above the packbar. Planning has its
             own, under the plan's figures, sharing this selection (the panel's people
             slot below). Rendered only once the list names anyone (the ⋯ menu's
             "Add people", EditorMenu, is the way in before that). -->
        <PeopleBar
          v-if="people.length"
          :key="listKey"
          data-view="gear"
          :people="people"
          :selected="pf.selected.value"
          :show-unassigned="hasUnassigned"
          :weights="chipWeights"
          @pick="(id) => (pf.selected.value = id)"
        />
        <!-- a filter that matches nothing says so, instead of standing every folder
             down into a silent blank page — the ListMenu empty-state voice -->
        <FilterEmpty v-if="emptyFilterName" :key="listKey" data-view="gear" :name="emptyFilterName" @clear="pf.clear()" />
        <!-- Lazy like the vault picker: most lists never name anyone, and the manager
             has no business in their first paint. v-if — state resets per open. -->
        <LazyPeopleModal v-if="peopleOpen" @close="peopleOpen = false" />

        <!-- packing progress: slides+fades in on entering packing (grid-rows 1fr↔0fr,
             the shared reveal recipe) so the folders below ease down instead of jumping.
             The slide is keyed on data-face in CSS (same shape as the folder collapse),
             NOT a <Transition> — a Vue Transition's LEAVE forces a synchronous reflow
             mid-patch, and on a mode switch that reflow lands on a tree the data-face
             flip just dirtied wholesale: it was the entire remaining packing→gear stall
             (~45ms on a 150-row list) after the rows and folder chrome stopped
             re-rendering. The browser now runs the same slide at frame time for free.
             v-if only on the DATA condition (an empty list has no bar in any mode).
             To and from Trip it is one more block of the gear view (data-view): under
             the cover with the rest, and back open on its final pixels. It used to
             stay in the flow above the plan and close its slot there, so from Packing the
             plan arrived a bar's height low and rode the slot up while it faded in, all
             4,600 elements of it laid out and painted every frame of the ride. -->
        <div v-if="packProgress.total" :key="listKey" data-view="gear" class="packbar-reveal">
          <div class="packbar">
            <span class="t-num" aria-live="polite">{{ packProgress.done }} of {{ packProgress.total }} packed</span>
            <button
              v-if="anyPacked"
              type="button"
              class="btn btn--quiet packbar__clear"
              @click="clearChecks"
            >Clear checks</button>
          </div>
        </div>

        <!-- The plan. Lazy on purpose: the panel pulls in the trip model, and planning is a
             mode most visits never enter — it has no business on the editor's first load.
             The latch (sides) keeps that laziness while ending the rebuild: the panel
             mounts on the FIRST entry into planning and then stays, and every switch after
             that only changes which view the body shows (a Vue Transition's leave forces a
             synchronous reflow mid-patch, and unmounting rebuilt the whole panel per
             visit). Staying mounted is also what lets the route map keep its pan and zoom
             across switches. -->
        <div v-if="sides.plan" :key="listKey" class="planreveal" data-view="plan" data-side="edit">
          <!-- Whose walk it plans: the same chips as the gear view, sharing its selection.
               No Unassigned here (nobody walks with only the unclaimed rows; it plans as
               Everyone, shared/tripLoad.ts), so that selection lights Everyone.
               The v-if is INSIDE the slot, never on it: a slot passed only sometimes makes
               the slots dynamic, and Vue then re-renders the panel on every render of this
               editor, twice a tab switch (the mode, then the beat ending), while it sits
               hidden behind Gear or Packing. Each of those had its days' TransitionGroup
               measure every day and force a restyle of the page: 30-40ms of a switch
               (2026-12-07). Stable, the panel renders when what it reads changes. -->
          <LazyTrailPlanPanel :snapshot="snapshot" :person-filter="pf.selected.value">
            <template #people>
              <PeopleBar v-if="people.length" v-bind="walkerChips" @pick="(id) => (pf.selected.value = id)" />
            </template>
          </LazyTrailPlanPanel>
        </div>

        <!-- the trip to read, the share page's own -->
        <LazyReadingTrip
          v-if="sides.trip"
          :key="listKey"
          data-view="plan"
          data-side="read"
          :snapshot="snapshot"
          :on-screen="reading && shown === 'plan'"
          :person="pf.selected.value"
          @edit="setEditing(true)"
        >
          <template #people>
            <PeopleBar v-if="people.length" v-bind="walkerChips" @pick="(id) => (pf.selected.value = id)" />
          </template>
        </LazyReadingTrip>

        <!-- The gear stands down while you plan. Planning asks a different question of the
             same list — how the trip breaks into days and what the pack weighs on each — and
             the answer is above; the rows underneath would just be a long scroll between you
             and it. Same move packing mode makes, which swaps the rows rather than adding to
             them.
             Hidden, not unmounted: hiding is what the design wants, and unmounting was
             what it quietly cost — coming back from planning rebuilt every row (the same
             half-second stall the row swap had, for the same reason; see ItemRow's
             two-Transition comment). How it is hidden is the views' box's, above. -->
        <!-- nothing to read yet, and the way to start on it -->
        <LazyReadingEmpty v-if="face === 'read' && !snapshot.items.some((i) => i.name.trim() || i.unitWeightMg > 0)" :key="listKey" data-view="gear" action="Add gear" @act="setEditing(true)">No gear on this list yet.</LazyReadingEmpty>
        <!-- foldersRef: the folders' entrance plays once, when this mounts — a list opened
             (the cascade, script + styles below) -->
        <div v-if="sides.rows" :key="listKey" ref="foldersRef" data-view="gear" class="editor__folders">
          <FolderSection
            v-for="f in sortedFolders"
            :key="f.id"
            :list="snapshot"
            :folder="f"
            :items="itemsByFolder.get(f.id) ?? NO_ITEMS"
            :locked="locked"
          />
        </div>
        <!-- same split as the folders above: presence follows the DATA (v-if — most lists
             have no ungrouped rows and shouldn't carry the section), visibility follows
             the MODE (data-view — so leaving planning doesn't rebuild these rows either) -->
        <section
          v-if="sides.rows && ungrouped.length"
          :key="listKey"
          data-view="gear"
          data-spot="unfiled"
          class="panel editor__ungrouped"
          :class="{ 'is-dragpass': anyItemDrag }"
          :style="{ '--rows': ungroupedRows }"
        >
          <p class="t-label">Unfiled</p>
          <!-- prev-id follows this section's render order, so the indent affordance
               points at the row actually shown above -->
          <ItemRow
            v-for="(it, i) in ungrouped"
            :key="it.id"
            :list="snapshot"
            :item="it"
            :prev-id="ungrouped[i - 1]?.id ?? null"
          />
        </section>

        <!-- "Add folder" becomes an inline text field on tap and creates the folder once
             you commit — the AddFolder control My Gear shares.
             v-show on the FACE: presence is constant, a switch mounts nothing, and it
             is edit-face furniture, so it keeps its place through Trip with the rest of
             the gear view rather than dropping out the frame Trip is pressed. (A
             half-typed folder name can't leak
             across modes — any pointer or Tab out of the input commits it via blur
             before the mode can change.) -->
        <AddFolder v-if="sides.rows" :key="listKey" v-show="face === 'edit'" data-view="gear" data-spot="addfolder" class="editor__addfolder" @add="(name) => c.addFolder(name)" />
      </div>
    </main>

    <main v-else-if="status === 'missing'" id="main-content" tabindex="-1" class="wrap editor__missing">
      <p class="t-muted">{{ missingMessage }}</p>
      <!-- a truncated edit link: the read-only view is the way back to THIS list, so
           it takes the primary and starting over steps down beside it -->
      <NuxtLink v-if="keylessCode" :to="`/s/${keylessCode}`" class="btn btn--primary">Open the read-only view</NuxtLink>
      <!-- A keyless address is only ever reached signed out (signed in, the same address
           is a claimed open), so the offer needs no check of its own. Once someone is
           signed in the list is tried again from their account: see the watch on the
           session below the message. -->
      <button v-if="keylessCode" class="btn btn--soft" @click="accountModal.open()">Sign in</button>
      <button :class="['btn', keylessCode ? 'btn--soft' : 'btn--primary']" @click="newList({ replace: true })">Create a list</button>
      <!-- quiet, under the primary: the way forward stays the page's loudest offer,
           and retiring the row that led here is the calm cleanup beside it -->
      <button v-if="missingEntry" class="btn btn--soft" @click="forgetMissingList">Forget this list</button>
    </main>

    <main v-else-if="unloaded" id="main-content" tabindex="-1" class="wrap editor__missing">
      <p class="t-muted">
        {{ status === "offline"
          ? "You’re offline, and this list isn’t saved on this device. It opens once you’re back online."
          : "This list couldn’t be loaded. Check your connection and try again." }}
      </p>
      <button v-if="status === 'error'" class="btn btn--primary" @click="c.retryLoad()">Try again</button>
      <button :class="['btn', status === 'error' ? 'btn--soft' : 'btn--primary']" @click="newList({ replace: true })">Create a list</button>
    </main>

    <main v-else id="main-content" tabindex="-1" class="wrap editor__missing">
      <p class="t-muted editor__loading" :class="{ 'is-said': loadingSaid }">Loading…</p>
    </main>

    <EditPill v-if="pillUp" :editing="editing" @press="setEditing(!editing)" @pointerenter="warmOther" @focusin="warmOther" />

    <ToastRegion :toast="toast">
      <LazyUndoBar
        v-if="pendingUndo"
        :undo="pendingUndo"
        @take="c.undoRemove()"
        @hold="(held: boolean) => (held ? c.holdUndo() : c.releaseUndo())"
      />
      <div v-else-if="toast" class="toast">{{ toast }}</div>
    </ToastRegion>

    <!-- the pane arrives from the edge it lives on; motion is in VaultPane's own
         styles, next to the geometry that decides which edge that is -->
    <Transition name="vaultpane">
      <!-- a kit added from the pane says so in the undo bar (the pane calls the
           controller's offerUndoAdd); a single item's row answers for itself in place -->
      <LazyVaultPane v-if="vaultOpen" v-model:width="vaultWidth" @close="setVault(false)" />
    </Transition>

    <LazyCatalogCorrectionModal v-if="correctionEverOpened" @done="onCorrected" />
    <LazyImportModal v-if="importEverOpened" :open="importOpen" @close="importOpen = false" />
    <LazyShortcutsModal v-if="shortcutsEverOpened" :open="shortcutsOpen" @close="shortcutsOpen = false" />
    <LazyBodyWeightModal v-if="weightEverOpened" :open="weightOpen" :display-unit="snapshot?.displayUnit" @close="weightOpen = false" />
    <!-- the first-visit tips: the welcome as a dialog, then one card at a time,
         teleported beside the control it explains. Lazy, so only a visitor who gets
         one fetches it. -->
    <LazyWelcomeModal v-if="welcomeEverShown" :open="currentTip === 'welcome' && tipOpen" @close="endTip" />
    <LazyTipCard
      v-if="cardTip"
      :key="cardTip"
      :tip="cardTip"
      :open="tipOpen"
      @done="endTip"
      @later="laterTip"
      @gone="currentTip = null"
    />
  </div>
</template>

<style scoped lang="scss">
/* The editor fills the viewport on short lists and grows with long ones. */
.editor {
  display: flex;
  flex-direction: column;
  min-height: 100svh;
  /* The My Gear pane's width, in type pixels (--px) rather than pixels. The remembered
     figure (--vault-span, 368 to start) is px at 16px type, so nothing moves up to a
     1920px window; past it the type keeps growing and so does the list column
     (--container-page), and a pane frozen in px got proportionally narrower until its rows
     were a dozen characters of 25px type, every name cut off. This way a row holds the
     same words at 3000px that it does at 1920. */
  --vault-w: calc(var(--vault-span) * var(--px));
}
/* Split view: the vault occupies the right of the screen, so the editor's CONTENT
   gives up that width rather than sitting underneath it. Padding on the content
   blocks (not a margin on .wrap) keeps .wrap's centring intact — it re-centres
   inside the narrower space, which is what makes this read as two panes and not as
   a page shoved sideways.
   Applied to the editor shell, while the sticky topbar breaks back out to keep
   spanning the full viewport: it's the site's bar, not the list column's, and
   stopping it short of the vault made it look like a second panel had been cut out
   of the page. Desktop only — below $bp-full the pane is a bottom sheet that
   overlays by design, and the list needs its full width. */
@media (min-width: $bp-full + 1px) {
  .editor {
    --split-pad: calc(var(--vault-w) + 2 * var(--space-4));
  }
  .editor--split {
    padding-right: var(--split-pad);
    --split-inset: var(--split-pad); /* the Edit button moves in with the column */
  }
  /* ...then the topbar breaks back out to the full viewport. It can't simply be left
     unpadded: main IS the .wrap (centred, max-width --container-page), so padding it would
     only eat its own content box and never move the column. The inset has to be on
     the shell, and the bar opts out of it. */
  .editor--split > .topbar {
    margin-right: calc(-1 * var(--split-pad));
  }
  /* ...but the row inside it is the list's at its LEADING edge. The bar's own .wrap
     stayed centred on the whole window while the column re-centred beside the pane, so
     "Your packs" and the edited line sat right of the list's left edge (200px at 1920,
     300 at 3008; Ryan: "does this fixed span feel odd now"). Its left edge now tracks
     the column's and its right edge stays where it always was, so the icon cluster
     doesn't move: the My Gear toggle is pressed again and again, and must not slide out
     from under the pointer that just pressed it.
     All in terms of --split-p, the column's inset (registered, main.scss): at 0 these
     reduce to the plain centred .wrap, so outside the split nothing moves. 100% is the
     bar's width, the window's, since it breaks back out above.
       left  = where the column's .wrap starts: centred in what the pane leaves
       width = from there to where the centred bar's .wrap always ended */
  .topbar__inner {
    max-width: none;
    margin-left: calc((100% - var(--split-p) - min(100% - var(--split-p), var(--container-page))) / 2);
    margin-right: 0;
    width: calc((var(--split-p) + min(100% - var(--split-p), var(--container-page)) + min(100%, var(--container-page))) / 2);
  }
  .editor--split > .topbar > .topbar__inner {
    --split-p: var(--split-pad);
  }
  /* the inset's MOTION between the two is setVault's Web Animation (script above);
     these are its two rest states */
}
.editor > main {
  flex: 1 0 auto;
}
/* THE EDIT BUTTON'S ROOM. The page ends a button's height lower, so its last row and "Add
   folder" scroll clear of it; on a phone a message sits above it rather than across it. */
.editor:has(> .editpill) > .editor__body {
  padding-bottom: calc(var(--space-7) + var(--touch-target));
}
@media (max-width: $bp-stack) {
  .editor:has(> .editpill) :deep(.toast) {
    bottom: calc(max(var(--space-4), env(safe-area-inset-bottom)) + var(--touch-target) + var(--space-3));
  }
}
/* Away while My Gear's sheet is up on a phone, and while you type on one: the keyboard
   would carry it up over the field and its suggestions. */
@media (max-width: $bp-full) {
  .editor--split > .editpill {
    display: none;
  }
}
@media (pointer: coarse) {
  .editor:has(:is(input, textarea):focus) > .editpill {
    display: none;
  }
}
/* .topbar itself (sticky, background, rule) and its row's height and padding are
   global — main.scss, shared with SiteTopbar so the two bars stand the same height */
.topbar__inner {
  display: flex;
  align-items: center;
  /* the icons' spacing is both bars' (main.scss) */
  gap: var(--cluster-gap);
  /* Leading edge, and the TOOL CLUSTER pushes itself right (see .topbar__status below).
     This used to be justify-content: flex-end, holding the icons trailing by
     shoving everything — a workaround for the bar's only flexible item being
     CONDITIONAL: SyncStatus says nothing on an untouched draft, so with no
     flex:1 anywhere the cluster fell back to the leading edge.
     That workaround broke the moment something needed to STAY at the leading edge:
     with nothing to take up the slack, the list switcher was carried right along
     with the icons and landed in the middle of the bar. An auto margin on the
     cluster does the same job without depending on a sibling existing. */
}
/* Sizes to its own words and shrinks if it must (min-width:0 lets its ellipsis
   fire) — but does NOT grow. Its own auto margin eats the free space first, and a
   `flex: 1` here would then resolve its 0% basis against nothing left and collapse the
   line to a sliver. */
.topbar__status {
  /* WHERE THE BAR SPLITS. Everything after this acts ON the list; everything before it
     says which list you are looking at.
     The auto margin used to live on the mode toggle, which held this seat until it moved
     into the page. It could not simply move to the next element: the vault and share
     buttons are wrapped by <Tooltip>, so a class on the BUTTON lands on the wrapper's
     child and the flex item it needed to be on is the wrapper. Putting it here works
     whatever the cluster is made of.
     A PLAIN <div>, and that is the fix rather than a tidiness. The class used to ride
     SyncStatus itself, on the reasoning that "an auto margin on a zero-width item still
     eats the free space before it" — true of a zero-width item, and SyncStatus is not
     one: it is `v-if="shown"`, so with nothing to report it renders NO ELEMENT, taking
     this margin with it. On an untouched draft the whole tool cluster then collapsed
     back against the switcher. The bar's own layout can't be a child's to opt out of. */
  margin-right: auto;
  flex: 0 1 auto;
  /* its distance from the switcher is its own, --space-2 whatever the icons' gap is */
  margin-left: calc(var(--space-2) - var(--cluster-gap));
}
/* Directly under the toolbar and above the list's title. Not sticky: it belongs to the
   page, not the chrome.
   Only the one step below it — the bar already carries 4px of its own padding, and the
   title below brings its own leading. A full step on top of those two read as a gap
   somebody forgot to close. */
.editor__modes {
  margin-bottom: var(--space-1);
}
/* The big figure sits between the switcher and whatever that switcher chose. Its own
   space, because it belongs to neither — it is the page's headline in all three views. */
/* NO margin of its own. The body is a flex column with its own gap (--body-gap), so a margin on
   the figure is a SECOND gap stacked on the first — which is how the number ended up 32px clear of
   the totals and 48 clear of the elevation chart, two different distances from two
   different stacks. One gap, the body's, and both views sit the same distance below the
   figure they belong to. (.totals and .plan drop their own top padding to match.) */

/* The title block (name + trail link) belongs to ListHead.vue — it owns its own layout
   so the hover affordance, the title, and the link keep one DOM order. */

/* the icon cluster is rigid so it can't be nudged by anything that joins the row (an
   icon button wrapped in a <Tooltip> is held by the wrapper's own rule, tooltip.scss) */
.editor__share,
.editor__vault,
.menu {
  flex: none;
}

/* Toolbar actions recede until hovered, keyboard-focused, or open. Scope this to
   the editor so icon buttons elsewhere keep their existing emphasis. */
.editor > .topbar :deep(.btn--icon) {
  color: var(--foreground-tertiary);
}
@media (hover: hover) and (pointer: fine) {
  .editor > .topbar :deep(.btn--icon:hover) {
    color: var(--foreground-primary);
  }
}
.editor > .topbar :deep(.btn--icon:focus-visible),
.editor > .topbar :deep(.btn--icon[aria-expanded="true"]) {
  color: var(--foreground-primary);
}

/* the ⋯ menu's ruled-off feet, its short-phone scroller
   (.editor__actions) and the one coloured row in the chrome (.editor__delete) are
   EditorMenu's now, styled there — a scoped rule here can't reach a child's rows */
.editor__body {
  /* The folder-to-folder rhythm, named once and read twice: .editor__folders uses it
     as its gap, and .editor__addfolder has to reach the SAME distance from a different
     starting point. It lives HERE, on their common ancestor, and not on .editor__folders
     — the two are SIBLINGS, and a custom property inherits down the tree, never
     sideways, so declaring it there left the other reading an invalid value and
     collapsing its margin to 0. */
  --folder-gap: var(--space-7);
  /* The column's own gap, named for the same reason: .editor__addfolder subtracts it to
     land a folder-gap below the last folder, and a retune here that it did not follow
     left "Add folder" 8px too low. */
  --body-gap: var(--space-5);
  /* With ModeBar's 4px padding, the first tab sits 8px from both top and left. */
  padding-block: var(--space-1) var(--space-7);
  display: flex;
  flex-direction: column;
  /* one step up from --space-4. This is the gap directly under the trail link (the last
     row ListHead owns), and it was reading tight against the page title above it now
     that the sync line no longer sits in this column. Moves the editor toward the air
     the read views already give the same seam (.view is a --space-6 column). */
  gap: var(--body-gap);
}
/* The views' box carries the body's column on: the same gap between its blocks, and the
   corner the Trip crossfade's cover is placed from (atoms/modeswitch.scss). */
/* the title where the editing side's field has it */
.editor__readhead :deep(.view__title) {
  padding-block: var(--space-1);
}
/* Edit or Done on a trip: every day at its real height while your place is found (setEditing) */
.editor__views[data-turning] :deep(.tripday__day) {
  content-visibility: visible;
}
.editor__views {
  display: flex;
  flex-direction: column;
  gap: var(--body-gap);
  position: relative;
}
/* the first-run pointer moved out of the column and onto the list switcher it
   points at — it lives in ListMenu now, tethered to that control */
/* packing progress — one quiet line between the totals and the checklist. The
   count is the info; "Clear checks" sits beside it in the site's under-link
   voice (--foreground-tertiary, darkens on hover, no chrome). */
/* reveal wrapper: carries the tuck + the grid-rows height/fade slide (shared recipe
   with ItemRow's .reveal). The tuck lives here, not on the inner .packbar, so the
   inner line isn't clipped by the wrapper's overflow as it slides. */
.packbar-reveal {
  display: grid;
  grid-template-rows: 1fr;
  /* the body's gap reads roomier before a bare text line than before
     the folder blocks — tuck it up toward the totals it annotates */
  margin-top: calc(-1 * var(--space-2));
  /* its slide on a mode switch, and the bar's own fade: atoms/modeswitch.scss */
}
.packbar-reveal > * {
  min-height: 0;
  overflow: hidden;
}
.packbar {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
  color: var(--foreground-secondary);
}
/* .packbar__clear kept as the print-hide hook (see print.scss); its button styling
   comes from the shared .btn--quiet */
.editor__folders {
  display: flex;
  flex-direction: column;
  gap: var(--folder-gap);
}
/* load reveal: folders cascade in (SPACE10 signature), a --stagger apart — once per
   list opened, on its first paint, and never again. .is-opening is put on by the
   script when this container mounts and taken off when the last folder has landed, so
   the animation exists for that one run. It used to sit on every folder for good, and
   an animation restarts whenever its element is re-inserted or re-displayed: a folder
   reordered (by pointer, or ↑/↓ on its grip — Vue moves the node), a person filter
   cleared, a return from Trip all replayed it, the `backwards` fill blanking a moved
   folder through its delay, and a newly added folder sat invisible through its own.
   fill-mode `backwards` (not `both`): holds the hidden start-state during each
   folder's stagger delay, then settles to the natural style afterwards. `both`
   would retain an identity `transform` post-animation, making every folder a
   stacking context that traps the add-item autocomplete dropdown's z-index
   inside its folder (so later folders paint over it). */
.editor__folders.is-opening > * {
  animation: rise var(--spring-pop-dur) var(--spring-pop) backwards;
}
/* cascade cadence lives in one token (--stagger, ~31ms — SPACE10's kinetic-type
   step), not five magic numbers; child 1 leads at 0, the rest step off it */
.editor__folders.is-opening > *:nth-child(2) {
  animation-delay: var(--stagger);
}
.editor__folders.is-opening > *:nth-child(3) {
  animation-delay: calc(var(--stagger) * 2);
}
.editor__folders.is-opening > *:nth-child(4) {
  animation-delay: calc(var(--stagger) * 3);
}
.editor__folders.is-opening > *:nth-child(5) {
  animation-delay: calc(var(--stagger) * 4);
}
.editor__folders.is-opening > *:nth-child(n + 6) {
  animation-delay: calc(var(--stagger) * 5);
}
.editor__ungrouped {
  padding: var(--space-3) var(--space-4) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
/* skipped off screen as a folder's body is, for its reasons and on its guess
   (FolderSection's .folder__bodyinner; the 60px is this section's padding and label).
   Its containment clips at the padding edge, outside the padding, so what a row draws
   past itself only reaches it from an open overlay or a dragged row: those stand it down. */
.editor__ungrouped {
  content-visibility: auto;
  contain-intrinsic-size: auto calc(var(--rows, 0) * var(--row-guess) + 60 * var(--px));
}
.editor__ungrouped:has(.popover),
.editor__ungrouped.is-dragpass {
  content-visibility: visible;
}
/* "Unfiled" is a folder heading in everything but name, so it sits the same
   --space-1 above its first row that a real folder name does (.folder__head, in the
   atom). The section's own flex gap already provides exactly that; an extra
   margin-bottom here put the editor's heading 12px off its rows while the share
   views' identical heading sat at 4px — the same list, two rhythms. */
/* reads like a folder heading — same type as a folder name, dimmer, flush-left
   with the folder names above it. Tapping it swaps the label for an inline text
   field. */
/* the .addfolder atom (controls.scss); only where it sits is ours */
.editor__addfolder {
  align-self: flex-start;
  /* sit a full folder-gap below the last folder. This element is a SIBLING of
     .editor__folders, not a child, so it already carries the body's gap and only needs
     the remainder. Both lengths are read from their one declaration on .editor__body
     rather than restated. */
  margin-top: calc(var(--folder-gap) - var(--body-gap));
}
.editor__missing {
  padding-block: var(--space-8);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: var(--space-4);
}
/* "Loading…" holds its line from the start, hidden (to a screen reader too), and fades
   up on the fade token once the script says the wait has gone on long enough
   (loadingSaid). Hidden rather than absent, so saying it moves nothing. */
.editor__loading:not(.is-said) {
  visibility: hidden;
}
.editor__loading.is-said {
  animation: fade-in var(--spring-fade-dur) var(--spring-fade) backwards; /* main.scss */
}
/* the toast base + its enter/leave motion now live in the shared .toast atom
   (controls.scss), used by the read views' menu too; the undo bar just adds its
   inner layout on top of that pill. */
</style>
