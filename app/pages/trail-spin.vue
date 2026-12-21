<script setup lang="ts">
// /trail-spin: a route file in, the route turning in 3D out, and a video of it to keep. A
// utility, not a brand: the page says what it does, and "trail-spin" is only its address.
//
// A page of its own, needing no list and no account: one of the small free tools a person
// finds by searching, rather than by already having Mahonia. The file is read in the
// browser (readRouteFile, the Trip tab's reader, loaded with the first file) and never sent
// anywhere; the CSP's `connect-src 'self'` makes that a fact, as it does for the Trip tab.
import {
  heartStops,
  isSpinFormat,
  isSpinReveal,
  isVideoTurns,
  spinModel,
  videoSeconds,
  VIDEO_TURN_CHOICES,
  type SpinFormat,
  type SpinModel,
  type SpinReveal,
  type VideoTurns,
} from "~~/shared/routeSpin";
import { formatDistance, heightWithUnit, resolveDistanceUnit } from "~~/shared/trailDistance";
import { barInks, hexOfRgb, rgbOf, schemeOn } from "~~/shared/contrast";
import RouteSpin from "~/components/RouteSpin.vue";
import { spinExampleTrack } from "~/data/spinExample";
import { IconChevronDownMedium, IconCircleInfo, IconHeart, IconMap, IconWave, IconWriting } from "~/icons/central";
import { FrameSquareGlyph, FrameVerticalGlyph, FrameWideGlyph, MountainGlyph, SaveGlyph, VideoGlyph } from "~/icons/mahonia";
import { SvgIcon } from "~/utils/icon";
import { SAVE_PROGRESS_MS } from "~/utils/spinVideo";

/** a route the visitor gave the page */
interface Spun {
  model: SpinModel;
  name: string;
  distanceM: number;
  ascentM: number;
}
const spun = shallowRef<Spun | null>(null);
/** the route the page opens with, until there's one of the visitor's own (below) */
const example = shallowRef<SpinModel | null>(null);
const shown = computed(() => spun.value?.model ?? example.value);
const error = ref("");
const busy = ref(false);
const unit = resolveDistanceUnit(undefined);
/** Said in the (i)'s card: true of every file, so said once and quietly. "Upload" is the word
 *  people look for on a button that takes a file; this is what actually happens to it. The
 *  line under the bar is Mahonia's, where the name stays in sight. */
const PRIVACY = "Your route is read on this device and never uploaded.";

const inputRef = useTemplateRef<HTMLInputElement>("inputRef");

// The route button's popover (the map, in the top corner beside the (i), once there's a route
// of your own): the route's name and numbers, and the way to a different one. Closed by a tap
// outside it or Escape, as the app's menus are.
const infoOpen = ref(false);
const infoRef = useTemplateRef<HTMLElement>("infoRef");
useMenuDismiss(infoOpen, infoRef);
// and the top bar's (i): what the page is, for someone who arrived from a search
const aboutOpen = ref(false);
const aboutRef = useTemplateRef<HTMLElement>("aboutRef");
useMenuDismiss(aboutOpen, aboutRef);
function changeRoute() {
  infoOpen.value = false;
  pickFile();
}
const stageRef = useTemplateRef<InstanceType<typeof RouteSpin>>("stageRef");

// THE EXAMPLE. A first visit sees the tool working before it has a file to give it, so the
// page opens on the Timberline Trail (app/data/spinExample.ts) until a route of the visitor's
// own takes its place. It isn't labelled as an example: the bar under it offers one thing,
// Upload a route, until there is one, which says enough. Whatever was picked last time, it
// plays a 20-second video drawn on (Ryan, 2026-11-28): the first thing a visitor sees is what
// the tool does, and then the whole route turning for a while before it draws again. Built on
// mount, not on the server: the stage is a canvas, and a prerendered page has nothing to draw
// it with.
const EXAMPLE_REVEAL: SpinReveal = "draw";
const EXAMPLE_TURNS: VideoTurns = 2;
onMounted(() => (example.value = spinModel(spinExampleTrack())));

// The reader (shared/gpx.ts and its formats) arrives with the first file, as it does in the
// editor: the page opens on the example, which needs none of it. It's asked for as soon as a
// file is on its way (the picker opening, a file dragged over the page), so it has usually
// arrived by the time one is chosen.
let reader: Promise<typeof import("~~/shared/gpx")> | null = null;
function loadReader() {
  reader ??= import("~~/shared/gpx").catch((e) => {
    reader = null; // a failed fetch is tried again with the next file
    throw e;
  });
  return reader;
}
/** asked for ahead of the file, and a failed fetch left for the read itself to report */
const warmReader = () => void loadReader().catch(() => {});
function pickFile() {
  warmReader();
  inputRef.value?.click();
}

let reads = 0;
async function open(file: File) {
  const mine = ++reads;
  error.value = "";
  busy.value = true;
  try {
    const { readRouteFile, fileRouteName } = await loadReader();
    const read = await readRouteFile(file);
    if (mine !== reads) return;
    if (read === "too-big") {
      error.value = ROUTE_FILE_TOO_BIG;
      return;
    }
    const model = spinModel(read.points);
    if (!model) throw new Error("no line");
    // a route with a heart rate opens drawn in it: the colours are the first thing that says
    // the file had one
    heat.value = !!model.heat;
    spun.value = {
      model,
      // the file's own name for its route, else one from the file's name, else a plain one
      name: read.name || fileRouteName(file.name) || "Your route",
      distanceM: read.stats.distanceM,
      ascentM: read.stats.ascentM,
    };
  } catch {
    if (mine === reads) error.value = ROUTE_FILE_UNREADABLE;
  } finally {
    if (mine === reads) busy.value = false;
  }
}
function onPick(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = ""; // so choosing the same file twice still fires a change
  if (file) open(file);
}

// A file dropped ANYWHERE on the page opens like a picked one: the page is one tool, and
// a drop that missed a target would otherwise be the browser opening the GPX as text in
// place of the page. Only a drag that carries files lights the stage.
const dropping = ref(false);
const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
function onDragOver(e: DragEvent) {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  if (!dropping.value) warmReader();
  dropping.value = true;
}
function onDragLeave(e: DragEvent) {
  // leaving the window, not crossing from one element to the next
  if (!e.relatedTarget) dropping.value = false;
}
function onDrop(e: DragEvent) {
  if (!carriesFiles(e)) return;
  e.preventDefault();
  dropping.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) open(file);
}
useWindowEvent("dragover", onDragOver);
useWindowEvent("dragleave", onDragLeave);
useWindowEvent("drop", onDrop);

// ---- The video's shape, length and reveal (remembered), and its colours (not) ----
// Shape, length and reveal are each one menu (OptionMenu, the app's own picker): the dock shows
// the choice made (the shape and the reveal as their glyphs alone, the words are in the list
// and the spoken name), and the list of the rest opens on a press. The shape is a choice about
// the saved file only: the stage stays full screen whatever shape the video will be. The
// length and the reveal show on the stage too, which plays the video's time over and over
// (RouteSpin). The shapes are drawn as their own frames, in the trigger and in the list.
const FORMATS = [
  { key: "vertical", label: "Vertical", icon: FrameVerticalGlyph },
  { key: "wide", label: "Wide", icon: FrameWideGlyph },
  { key: "square", label: "Square", icon: FrameSquareGlyph },
] satisfies { key: SpinFormat; label: string; icon: unknown }[];
const LENGTHS = VIDEO_TURN_CHOICES.map((t) => ({ key: String(t), label: `${videoSeconds(t)} seconds` }));
// Drawn on first, and the default: a trail drawing itself while it turns. Central's line with a pen at its end, and the same kind of line without
// one (Ryan's pick of IconWriting, 2026-11-28).
const REVEALS = [
  { key: "draw", label: "Draw on", icon: IconWriting },
  { key: "whole", label: "All at once", icon: IconWave },
] satisfies { key: SpinReveal; label: string; icon: unknown }[];
// The video's shape, length and reveal are remembered (useRememberedChoice): they're how you
// export, and a second visit means the same again. Each is set by its menu's pick, which
// passes a string key. The colours are not remembered: they're one route's look, and a page
// that opened in last week's colours read as broken. (Their inputs say autocomplete="off" too,
// so a browser restoring a reloaded form can't put one back.)
// Vertical first: most of these are made to post from a phone, where it fills the screen. Once
// picked, a shape is remembered, so the default only decides a first save.
const [format, pickFormat] = useRememberedChoice<SpinFormat>("gear.spin.format.v1", "vertical", (r) =>
  isSpinFormat(r) ? r : null,
);
const [turns, pickLength] = useRememberedChoice<VideoTurns>("gear.spin.turns.v1", 1, (r) => {
  const n = Number(r);
  return isVideoTurns(n) ? n : null;
});
const [reveal, pickReveal] = useRememberedChoice<SpinReveal>("gear.spin.reveal.v1", "draw", (r) =>
  isSpinReveal(r) ? r : null,
);
/** the word for a menu's current choice, for its trigger's spoken name */
const labelOf = (options: readonly { key: string; label: string }[], key: string) =>
  options.find((o) => o.key === key)?.label ?? "";
// THE COLOURS are the theme's own line on its own page, following the device's light or dark
// mode, until someone picks one (Ryan, 2026-11-28). The first pick fixes both, and the mode is
// ignored from then on (useSchemeColours).
const { ink, ground, picked, pick } = useSchemeColours();
/** the two colour chips, line first */
const SWATCHES = [
  { key: "ink", label: "Line color", value: ink },
  { key: "ground", label: "Background color", value: ground },
] as const;
// THE HEART RATE. A route whose file carries one (a watch's FIT, most recorded GPX and TCX) is
// drawn in it, cool where the heart was easy and hot where it worked (shared/routeSpin.ts,
// heartStops), until it's turned off in the menu of how the line appears, a row of its own
// under the reveal's two choices: it is how the line appears too, and a control of its own in
// the dock pushed it past a 375px phone (Ryan, 2026-11-28, who also moved Save to the top bar).
// While it's on, the line has no colour to pick, so the line chip folds away (and back when it's
// turned off, the bar gliding to its new width rather than jumping), and the route's card says
// what the ramp's two ends mean in beats a minute. Offered only for a route that has a
// heart rate. Not remembered, like the colours: a new route opens in its heart rate again.
const heat = ref(false);
// THE HIGHS AND LOWS. The route's turning points in height (and on a route with few, the bends
// in its climbs), each labelled with its height just off the line, counting up as the pen
// reaches it (shared/spinMarks.ts; "Crossings" in Ryan's contour studies, 2026-12-13, the one of
// them he kept). A row of the same menu, as the heart rate is, and for the same reason: it is
// how the line appears. Remembered, as the reveal is: a way of making the video, not one
// route's look. Offered for a route with the height to have highs and lows.
const [labelled, pickLabelled] = useRememberedChoice<"on" | "off">("gear.spin.marks.v1", "off", (r) =>
  r === "on" || r === "off" ? r : null,
);
const marks = computed(() => labelled.value === "on");
/** the menu's rows for them: each offered only for a route that has one */
const lineToggles = computed(() => {
  const model = spun.value?.model;
  const rows = [
    ...(model?.marks ? [{ key: "marks", label: "Label highs and lows", icon: MountainGlyph, on: marks.value }] : []),
    ...(model?.heat ? [{ key: "heat", label: "Color by heart rate", icon: IconHeart, on: heat.value }] : []),
  ];
  return rows.length ? rows : undefined;
});
function onLineToggle(key: string) {
  if (key === "heat") heat.value = !heat.value;
  else if (key === "marks") pickLabelled(marks.value ? "off" : "on");
}
/** how a screen reader hears how the line is drawn, after the line's own name */
const heatSpoken = computed(
  () => (heat.value ? ", colored by heart rate" : "") + (marks.value && spun.value?.model.marks ? ", its highs and lows labelled" : ""),
);
/** the ramp for the ground as a CSS gradient, for the card's key: the stops the GPU blends
 *  the line through, in P3 where the stage draws it so (and CSS can write it) */
const heatRamp = computed(() => {
  const p3 = stageRef.value?.space === "display-p3" && CSS.supports("color", "color(display-p3 1 0 0)");
  const stops = p3
    ? heartStops(ground.value, "display-p3").map((c) => `color(display-p3 ${c.map((v) => (v / 255).toFixed(3)).join(" ")})`)
    : heartStops(ground.value).map(hexOfRgb);
  return `linear-gradient(to right, ${stops.join(", ")})`;
});
/** the colour chips the dock shows: the line's folds away while the line is drawn in its heart rate */
const swatches = computed(() => (heat.value ? SWATCHES.filter((s) => s.key !== "ink") : SWATCHES));

// THE WHOLE PAGE IS THE GROUND. The background runs edge to edge, the stage draws on a clear
// canvas over it, and the line floats on the page itself. Until a colour is picked that is the
// theme's own page, black or white by the device's mode, and the theme's tokens already read on
// it. A picked background is the page's own, and the page's words take whichever colour scheme
// reads on it: every token is a light-dark() pair, so one color-scheme on the root turns the
// bar, the buttons and the line under it dark-on-light or light-on-dark together (schemeOn).
const scheme = computed(() => (picked.value ? schemeOn(rgbOf(ground.value)) : null));

// THE QUIETER INKS AND THE BAR, worked out again for the picked background (barInks in
// shared/contrast.ts): the muted words and the chevrons take more ink until they read, and the
// bar strengthens until it shows, leaning toward the paper rather than the ink where a wash of
// the ink would cost its words their contrast. The secondary and tertiary inks replace the
// theme's tokens on this page; the bar and its plates are its own (`--spin-*`), since a
// popover's card must keep the theme's plates. Following the device, none of it is set, and
// the theme's tokens stand.
const inks = computed(() => {
  if (!scheme.value) return {};
  const i = barInks(rgbOf(ground.value), scheme.value);
  return {
    "--foreground-secondary": hexOfRgb(i.secondary),
    "--foreground-tertiary": hexOfRgb(i.tertiary),
    "--spin-wash": hexOfRgb(i.wash),
    "--spin-hover": hexOfRgb(i.hover),
    "--spin-open": hexOfRgb(i.open),
  };
});
// `bare` drops the site footer (layouts/default.vue): this page is one screen, the tool and
// nothing under it, and it doesn't scroll.
// What it does, in the words people search with: the title is the page's whole name. Not "a
// spinning 3D video" (it isn't one) and not a GPX's alone (FIT, TCX and KML work too): the
// formats are in the description, where search reads them (Ryan's pick, 2026-11-28). The tab
// and a shared link's preview both carry the site's after it, as every page's tab does: a
// preview in Messages shows only this title and the domain.
const PAGE_TITLE = "Make a video of your route in 3D";
const TITLE = `${PAGE_TITLE} — Mahonia`;
const PAGE_DESCRIPTION =
  "Turn a GPX, KML, TCX or FIT file into a spinning 3D line, and save it as a video: vertical, wide or square. Free, no account, and the file never leaves your browser.";
usePageSeo({ title: TITLE, description: PAGE_DESCRIPTION });
// The preview a pasted link unfurls into: the page's own title and description over the site's
// (usePageSeo), and its own card, the example whole at the angle the stage starts from
// (scripts/spinCard.ts, `npm run og:spin`).
const previewImage = `${useSiteOrigin()}/og-trail-spin.png`;
useSeoMeta({
  ogImage: previewImage,
  ogImageWidth: 1200,
  ogImageHeight: 630,
  ogImageType: "image/png",
  ogImageAlt: "A route drawn as one white line on black, turned in 3D.",
  twitterImage: previewImage,
});
useHead({
  // The ground's scheme goes on the ROOT, as a class with a real rule behind it (the
  // unscoped style block at the foot of this file), not as an inline style. The production
  // build runs the CSS through LightningCSS, which rewrites every light-dark() token into a
  // pair of fallback variables switched only by `color-scheme` in a STYLESHEET rule, and all
  // the tokens are set on :root. An inline `color-scheme` (on the body, as it was) passed
  // straight through, so on mahonia.app the tokens followed the phone's own setting: in light
  // mode the "Upload a route" bar and the (i) drew black on the black ground and vanished
  // (Ryan, 2026-11-28). The dev server serves light-dark() as written, which hid it there.
  // (A dark-mode extension can still repaint the page; none of the opt-outs tried stopped
  // the one on Ryan's phone, so the page carries none.)
  htmlAttrs: {
    // none while the page follows the device: the root's own `light dark` then does
    class: computed(() => (scheme.value ? `spin-scheme-${scheme.value}` : "")),
  },
  bodyAttrs: {
    class: "bare",
    // Held still: one screen with nothing to scroll to. The rubber band is already off
    // (overscroll-behavior-y, reset.scss), and only on y: the shorthand's x half would turn
    // off a Mac's two-finger swipe back.
    style: computed(() => (picked.value ? `background: ${ground.value}; ` : "") + "overflow: hidden"),
  },
});

const facts = computed(() => {
  const s = spun.value;
  if (!s) return "";
  const parts = [formatDistance(s.distanceM, unit)];
  if (s.model.exaggeration) parts.push(`${heightWithUnit(s.ascentM, unit)} of climb`);
  return parts.join(" · ");
});

// ---- Save video ----
const recording = ref<number | null>(null);
// read on the client only: the prerendered page has no encoder to ask
const canRecord = ref(false);
// On a phone the video goes to the share sheet, whose Save Video puts it in Photos; a download
// there lands in Files, out of reach of the apps it gets posted from (sharesVideo). The sheet
// only opens straight off a tap, and making the video outlasts the tap that asked for it, so
// it's two: Make video, then Save video, the one that opens the sheet. Elsewhere it's one,
// Download.
const sharing = ref(false);
onMounted(() => {
  canRecord.value = canSaveVideo();
  sharing.value = sharesVideo();
});
/** The video made and waiting for its Save video tap. It stays through a sheet put away (or
 *  used, to post it somewhere too) and goes when the video would come out differently: a new
 *  route, shape, length, reveal or colour. A tilt is a look, not a setting (RouteSpin), and
 *  where the turn starts is only where it starts, so neither does. */
const made = shallowRef<File | null>(null);
watch([spun, format, turns, reveal, ink, ground, heat, marks], () => (made.value = null));

// `?fps` on the address lays a frame-time graph over the page (app/utils/frameMeter.ts): a way
// to check the stage on a real screen, a 5K display or a phone, with no console to paste into.
// Loaded only then, so the page carries none of it otherwise.
let stopMeter: (() => void) | undefined;
let leaving = false;
onMounted(async () => {
  if (!new URLSearchParams(location.search).has("fps")) return;
  const { showFrameMeter } = await import("~/utils/frameMeter");
  if (!leaving) stopMeter = showFrameMeter();
});
onBeforeUnmount(() => {
  leaving = true;
  stopMeter?.();
});
async function save() {
  if (made.value) return shareFile(made.value);
  const stage = stageRef.value;
  const s = spun.value;
  if (!stage || !s || recording.value !== null) return;
  recording.value = 0;
  error.value = "";
  try {
    const blob = await stage.record(format.value, (share) => (recording.value = share));
    const ext = blob.type === "video/mp4" ? "mp4" : "webm";
    const file = new File([blob], `${listFileBase(s.name, "route")}-spin-${format.value}.${ext}`, { type: blob.type });
    // a recorder's WebM, where one ever comes, isn't a video every sheet takes
    if (sharing.value && navigator.canShare({ files: [file] })) made.value = file;
    else downloadBlob(file.name, file);
  } catch (e) {
    console.error("Save video failed:", e);
    error.value = "This browser couldn’t record the video.";
  } finally {
    recording.value = null;
  }
}
/** The button's step: its glyph and word, which cross-fade from one to the next. Making shows
 *  the ring where the glyph was, under the word of the tap that started it. Save video wears
 *  Download's glyph, not a share arrow: what it's for is keeping the video, and it's the picture
 *  on the sheet's own Save Video (Ryan, 2026-11-29). */
const saveStep = computed(() => {
  if (made.value) return { glyph: "save", word: "Save video" } as const;
  const word = sharing.value ? "Make video" : "Download";
  if (recording.value !== null) return { glyph: "ring", word } as const;
  return { glyph: sharing.value ? "video" : "save", word } as const;
});
/** Every word the button can say here, stacked in one place so it's as wide as the longest and
 *  never changes width as they cross. */
const saveWords = computed(() => (sharing.value ? ["Make video", "Save video"] : ["Download"]));
/** The button's name for a screen reader while it makes the video, with the count; its word
 *  otherwise. */
const saveLabel = computed(() => {
  if (recording.value === null) return undefined;
  return `${sharing.value ? "Making video" : "Downloading"}, ${Math.floor(recording.value * 100)}%`;
});
</script>

<template>
  <!-- ONE SCREEN, top to bottom: the (i), and the route's map once there's a route of your
       own; the stage, taking every pixel left over; and the dock, everything about the video
       you're making, with whose tool it is under it. No footer: the page is marked bare (see
       useHead above). -->
  <div class="spin-screen" :style="inks">
    <!-- No mark, no section name, no account up top: the page is one tool, and its way home is
         the name in the line under the dock. -->
    <header class="wrap spin-screen__top">
      <!-- What the page is and the route it's showing, in the top left: the (i), and the map once
           there's a route of your own, each opening its card rightward from under it. -->
      <div class="spin-screen__corner">
        <div ref="aboutRef" class="menu spin-screen__about">
          <Tooltip text="About this page" preferred-placement="bottom" :disabled="aboutOpen">
            <button
              type="button"
              class="btn btn--icon btn--ghost spin-round"
              aria-label="About this page"
              aria-haspopup="dialog"
              :aria-expanded="aboutOpen"
              @click="aboutOpen = !aboutOpen"
            >
              <SvgIcon :icon="IconCircleInfo" />
            </button>
          </Tooltip>
          <Transition name="menu">
            <MenuList v-if="aboutOpen" tag="div" role="dialog" aria-label="About this page" class="spin-info" side="start">
              <p>Your hike, run or ride, drawn on and turning in 3D.</p>
              <p class="t-muted">{{ PRIVACY }}</p>
            </MenuList>
          </Transition>
        </div>
        <!-- the map opens your route's details: the route is what the page shows, not a setting
             of the video, so it sits up here with the (i) and leaves the dock to the video -->
        <div v-if="spun" ref="infoRef" class="menu">
          <Tooltip text="Route info" preferred-placement="bottom" :disabled="infoOpen">
            <button
              type="button"
              class="btn btn--icon btn--ghost spin-round"
              aria-label="Route info"
              aria-haspopup="dialog"
              :aria-expanded="infoOpen"
              @click="infoOpen = !infoOpen"
            >
              <!-- the map, as the Trip tab marks a route -->
              <SvgIcon :icon="IconMap" />
            </button>
          </Tooltip>
          <!-- the app's popover (MenuList, drawn as a card): a dialog, since it holds the
               route's details rather than a list of choices -->
          <Transition name="menu">
            <MenuList v-if="infoOpen" tag="div" role="dialog" aria-label="Route" class="spin-info" side="start">
              <p class="spin-info__name">{{ spun.name }}</p>
              <p class="t-muted">{{ facts }}</p>
              <!-- while the line is drawn in its heart rate, what the coolest and the hottest colour
                   stand for -->
              <p v-if="heat && spun.model.heartRate" class="t-muted spin-info__key">
                <span class="visually-hidden">Heart rate,</span>
                <span class="t-num">{{ spun.model.heartRate.low }}</span>
                <span class="spin-info__ramp" :style="{ background: heatRamp }" aria-hidden="true" />
                <span class="visually-hidden">to</span>
                <span class="t-num">{{ spun.model.heartRate.high }} bpm</span>
              </p>
              <button class="btn btn--soft spin-info__change" type="button" :disabled="busy" @click="changeRoute">
                {{ busy ? "Reading…" : "Change route" }}
              </button>
            </MenuList>
          </Transition>
        </div>
      </div>
      <!-- The one action, in the top right once there's a route of your own, in words: it was a
           round glyph in the dock, then up here beside the map, and Ryan wanted it plainly a
           button (2026-11-28). On the dock's own plate, not the soft button's darker one (Ryan,
           2026-11-29: "the same colour math as the floating bar"). While it makes the video, a
           ring fills where the glyph was, and the count is in its name for a screen reader. On a
           phone it's two steps (saveStep), each with its own glyph: Make video, then Save video
           to open the share sheet. Each glyph and word cross-fades into the next in one place, so
           the button never changes width. -->
      <button
        v-if="spun"
        class="btn btn--soft spin-save"
        type="button"
        :aria-label="saveLabel"
        :disabled="!canRecord || recording !== null"
        @click="save"
      >
        <span class="spin-save__stack">
          <!-- no keys: Vue keys each v-if branch itself, so the Transition sees a swap -->
          <Transition name="spin-save-glyph">
            <SvgIcon v-if="saveStep.glyph === 'save'" :icon="SaveGlyph" />
            <SvgIcon v-else-if="saveStep.glyph === 'video'" :icon="VideoGlyph" />
            <svg v-else class="spin-save__ring" viewBox="0 0 24 24" aria-hidden="true">
              <circle class="spin-save__ring-track" cx="12" cy="12" r="9" />
              <circle
                class="spin-save__ring-fill"
                cx="12"
                cy="12"
                r="9"
                pathLength="100"
                :style="{
                  strokeDashoffset: 100 - Math.max(1, (recording ?? 0) * 100),
                  transitionDuration: `${SAVE_PROGRESS_MS}ms`,
                }"
              />
            </svg>
          </Transition>
        </span>
        <span class="spin-save__stack">
          <span
            v-for="word in saveWords"
            :key="word"
            class="spin-save__word"
            :class="{ 'spin-save__word--on': word === saveStep.word }"
            >{{ word }}</span
          >
        </span>
      </button>
    </header>
    <main id="main-content" tabindex="-1" class="spin-screen__main">
      <h1 class="visually-hidden">{{ PAGE_TITLE }}</h1>

      <input
        ref="inputRef"
        type="file"
        :accept="ROUTE_FILE_ACCEPT"
        class="visually-hidden"
        tabindex="-1"
        aria-hidden="true"
        @change="onPick"
      />
      <p v-if="error" class="wrap spin-screen__error" role="alert">{{ error }}</p>

      <div class="spin-screen__stage" :class="{ 'spin-screen__stage--dropping': dropping }">
        <RouteSpin
          v-if="shown"
          ref="stageRef"
          :model="shown"
          :label="spun ? `${spun.name}, turning in 3D${heatSpoken}` : 'An example route, turning in 3D'"
          :ink="ink"
          :ground="ground"
          :heat="heat"
          :marks="!!spun && marks"
          :unit="unit"
          :reveal="spun ? reveal : EXAMPLE_REVEAL"
          :turns="spun ? turns : EXAMPLE_TURNS"
        />
        <p v-if="dropping" class="t-label spin-screen__drop">Drop to use this route</p>
      </div>

      <div class="wrap spin-screen__dockrow">
        <!-- ONE CHOICE until there's a route of your own: the example turns behind it, unnamed,
             and everything about the video waits until there's a video of yours to make. The
             bar IS that choice, the same size and plate as the dock it becomes, its words on
             the plate: one container, not a button inside one. -->
        <button v-if="!spun" class="spin-dock spin-dock--upload" type="button" :disabled="busy" @click="pickFile">
          {{ busy ? "Reading…" : "Upload a route" }}
        </button>
        <div v-else class="spin-dock" role="group" aria-label="Video">
          <OptionMenu
            :options="FORMATS"
            :current="format"
            label="Video shape"
            :trigger-label="`Video shape: ${labelOf(FORMATS, format)}`"
            tooltip
            trigger-class="spin-menu"
            @pick="pickFormat"
          >
            <template #trigger="{ active, open }">
              <SvgIcon v-if="active?.icon" :icon="active.icon" aria-hidden="true" />
              <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" size="sm" aria-hidden="true" />
            </template>
          </OptionMenu>
          <OptionMenu
            :options="LENGTHS"
            :current="String(turns)"
            label="Video length"
            :trigger-label="`Video length: ${labelOf(LENGTHS, String(turns))}`"
            tooltip
            trigger-class="spin-menu"
            @pick="pickLength"
          >
            <template #trigger="{ open }">
              <span class="t-num">{{ videoSeconds(turns) }} s</span>
              <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" size="sm" aria-hidden="true" />
            </template>
          </OptionMenu>
          <OptionMenu
            :options="REVEALS"
            :current="reveal"
            label="How the line appears"
            :trigger-label="`How the line appears: ${labelOf(REVEALS, reveal)}${heatSpoken}`"
            tooltip
            trigger-class="spin-menu"
            :toggles="lineToggles"
            @pick="pickReveal"
            @toggle="onLineToggle"
          >
            <template #trigger="{ active, open }">
              <SvgIcon v-if="active?.icon" :icon="active.icon" aria-hidden="true" />
              <SvgIcon :icon="IconChevronDownMedium" class="chev" :class="{ 'is-open': open }" size="sm" aria-hidden="true" />
            </template>
          </OptionMenu>
          <span class="spin-dock__rule" aria-hidden="true" />
          <!-- The dot is ours and the picker is the system's: the native input lies over the
               whole chip, transparent, so a press anywhere on it opens the panel. A chip that
               goes or comes back glides (the spin-slot transition below). -->
          <TransitionGroup tag="span" name="spin-slot" class="spin-dock__colors">
            <Tooltip v-for="s in swatches" :key="s.key" :text="s.label" class="spin-slot">
              <label class="spin-swatch">
                <span class="spin-swatch__dot" :style="{ background: s.value.value }" aria-hidden="true" />
                <input
                  :value="s.value.value"
                  type="color"
                  autocomplete="off"
                  class="spin-swatch__input"
                  :aria-label="s.label"
                  @input="pick(s.key, ($event.target as HTMLInputElement).value)"
                />
              </label>
            </Tooltip>
          </TransitionGroup>
        </div>
        <p class="t-muted spin-screen__note">
          A free tool from <NuxtLink to="/" class="prose-link">Mahonia</NuxtLink>, an app for outdoor gear lists.
        </p>
      </div>
    </main>
  </div>
</template>

<style scoped>
/* EXACTLY a screen, and nothing scrolls: the stage takes whatever the top bar and the dock
   leave, down to nothing on a short screen, rather than pushing the page past the window.
   The body is held still too (useHead above), as the editor holds its page.
   The dock's control size lives here, not on the dock: the top bar's buttons are it too. */
.spin-screen {
  --dock-control: var(--field-h);
  --dock-pad: var(--space-2);
  display: flex;
  flex-direction: column;
  height: 100svh;
  overflow: hidden;
}
/* The (i) and the route's map in the top left, Download in the top right */
.spin-screen__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-1);
  /* the window's full width, not the page column's: the (i) belongs in the corner at every
     size. .wrap still gives it the gutter, safe-area insets and all. */
  max-width: none;
  padding-block: var(--space-2);
}
.spin-screen__corner {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
/* The (i) pulled out by its own inset round its glyph, so the glyph (not the button) sits on
   the page's gutter: as far from the left edge as the bar's padding and that same inset put it
   from the top. The menu wrapper stays on the gutter, so its card's edge lines up with the
   glyph's. */
.spin-screen__about .spin-round {
  margin-inline-start: calc((var(--icon) - var(--dock-control)) / 2);
}
.spin-screen__main {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.spin-screen__error {
  padding-top: var(--space-2);
  color: var(--danger);
}

/* The room the trail is sized to, between the top bar and the dock: RouteSpin fills it and
   sets the turn on the screen's middle. Positioned: the stage and the drop prompt fill it
   absolutely, which needs no definite height from a flex item. */
.spin-screen__stage {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  outline: 2px dashed transparent;
  outline-offset: calc(var(--space-3) * -1);
  transition: outline-color var(--spring-fade-dur) var(--spring-fade);
}
.spin-screen__stage--dropping {
  outline-color: var(--border-strong);
}
.spin-screen__drop {
  position: absolute;
  inset: auto 0 var(--space-5);
  padding: var(--space-4);
  text-align: center;
  pointer-events: none;
}

/* THE DOCK (and the line under it): the video, in one plate. Its shape, length and reveal (each
   a menu showing the choice made, the labels and the heart rate rows in the reveal's), and its
   colors: the background's alone while the line is drawn in its heart rate. Download is up top.
   Sized and rounded like the portfolio's nav island (ExpandableTabs there): 36px controls
   (--field-h, set on .spin-screen as --dock-control) on 8px of padding, a 52px bar, 4px between
   controls, every control a pill and the plate's corner its padding plus theirs (18 + 8 = 26),
   so the curves run parallel. Narrow enough for the smallest phone on one row. */
.spin-screen__dockrow {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  padding-block: var(--space-3) var(--space-4);
}
/* whose tool this is, said once and quietly under the bar, the name a link home */
.spin-screen__note {
  font-size: var(--text-chrome);
  text-align: center;
  /* two even lines on a phone, not a long one and a stranded "gear lists." */
  text-wrap: balance;
}
/* the name in the sentence's own colour, its underline saying it's a link: in the page's
   full ink it read as a word of another colour (Ryan, 2026-11-28) */
.spin-screen__note .prose-link {
  color: inherit;
}
.spin-dock {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  padding: var(--dock-pad);
  border-radius: calc(var(--dock-control) / 2 + var(--dock-pad));
  /* The theme's dock (--background-dock), laid on the page and solid, or on a
     picked background its own (`inks` in the script), solid too: where the bar floats over the
     stage (a short screen, below) it covers the line, so its words are on the colour they were
     measured on and not on a line passing under them. */
  background: var(--spin-wash, var(--background-dock));
}
/* The menus' triggers. OptionMenu's button is its own element, so these reach it through
   :deep(); the glyph, word and chevron inside are this page's slot content. A tab's size,
   corner and hover, in the foreground colour (a trigger shows a value, not an unchosen
   option), and the selected plate while its menu is open. */
.spin-dock :deep(.spin-menu) {
  gap: var(--space-1);
  height: var(--dock-control);
  padding-inline: var(--space-3) var(--space-2);
  border-radius: var(--radius-pill);
  font-size: var(--text-chrome);
  color: var(--foreground-primary);
  white-space: nowrap;
}
.spin-dock :deep(.spin-menu[aria-expanded="true"]) {
  background: var(--spin-open, var(--background-selected));
}
/* A menu's list opened from the dock hangs the app's 4px off the BAR, not off its button: the
   button sits inside the bar's padding, and 4px off it put the list's edge over the bar's. */
.spin-dock :deep(.menu__list--above) {
  bottom: calc(100% + var(--dock-pad) + var(--space-1));
}
.spin-dock__rule {
  flex: none;
  align-self: stretch;
  width: 1px;
  margin: var(--space-2) var(--space-half);
  background: var(--border-primary);
}
.spin-dock__colors {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
/* The two popovers (the route's, and the page's (i)): cards of type, so the menu card's row
   padding makes way for their own, as deep as the card's corner (--radius-4) so the text sits
   evenly inside the curve. As wide as the text: one line each on a laptop, and no wider than
   the screen less its gutters on a phone, where MenuList pulls the card in to its longest
   wrapped line. */
.spin-info {
  display: grid;
  gap: var(--space-1);
  width: max-content;
  max-width: min(28rem, calc(100vw - 2 * var(--space-4)));
  padding: var(--radius-4);
}
/* (Its paragraphs wrap as every paragraph does, `pretty`. Balanced, a two-line sentence broke
   at half the card's width beside a full-width line under it and read as broken (Ryan,
   2026-11-28); hugText now measures again when WebKit re-breaks a narrowed card, which is
   what balance was holding still.) */
/* the route's name, the card's heading: the page's ink, as the (i) card's first line is, not
   t-label's quieter one */
.spin-info__name {
  font-weight: var(--font-weight-semibold);
}
/* the key under the numbers: the two ends' beats either side of the ramp, drawn as the line's
   own colours */
.spin-info__key {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.spin-info__ramp {
  flex: 1;
  min-inline-size: calc(64 * var(--px));
  block-size: calc(4 * var(--px));
  border-radius: var(--radius-pill);
}
.spin-info__change {
  justify-self: start;
  margin-top: var(--space-2);
  min-height: var(--control-compact);
  padding-inline: var(--space-3);
}
/* The round buttons up top: the page's (i) and the route's map. Each the dock's control size;
   .btn makes them pills. Every icon-only control on the page carries the app's Tooltip (a mouse
   or a keyboard, never a touch), as the menus do through OptionMenu's own. Every glyph on the
   page is in the one ink, the menus' glyphs and words included; only the chevrons step down a
   tone (--foreground-tertiary, worked out for the ground). A ghost button's own quieter ink
   made the map and the (i) a third colour beside them (Ryan, 2026-11-28: "All icons should be
   same colour. Chevrons just a lighter tone of it"). */
.spin-round {
  flex: none;
  inline-size: var(--dock-control);
  min-height: var(--dock-control);
  color: var(--foreground-primary);
}
/* Under a pointer, the page's controls all take the same soft plate: the dock's menu triggers
   and color chips, and the round buttons up top (a ghost button's own hover only brightens
   its glyph). On a picked background the dock's are a step in the bar's own direction
   (`inks` in the script). */
@media (hover: hover) and (pointer: fine) {
  .spin-dock :deep(.spin-menu:hover),
  .spin-swatch:hover {
    background: var(--spin-hover, var(--background-hover-subtle));
  }
  .spin-round:hover {
    background: var(--background-hover-subtle);
  }
  /* The bar as a button, at the foot before there's a route and up top as Download after: one
     step on under a pointer, the bar's own on a picked background. */
  .spin-dock--upload:hover,
  .spin-save:hover {
    background: var(--spin-hover, var(--background-field-focus));
  }
}
.spin-dock :deep(.spin-menu),
.spin-swatch,
.spin-dock--upload {
  transition: background-color var(--spring-fade-dur) var(--spring-fade);
}
/* The start state: the bar as one button. The dock's height and corner (its control plus its
   padding), its wash, and the label in the page's own ink; a step brighter under a pointer. */
.spin-dock--upload {
  justify-content: center;
  height: calc(var(--dock-control) + 2 * var(--dock-pad));
  padding-inline: var(--space-5);
  font-size: var(--text-base);
  font-weight: var(--font-weight-semibold);
  color: var(--foreground-primary);
}
.spin-dock--upload:disabled {
  cursor: default;
  opacity: var(--opacity-disabled);
}
/* Download: the dock's height, its glyph and word in the menus' type, on the dock's plate (the
   soft button's own read too dark beside the bar, sitting on the page as the bar does). The
   plate shows, so it's the plate (not a glyph, as the (i)'s) that keeps to the corner: as far in
   from the right edge as the bar's padding puts it from the top, pulled out of the wider gutter
   (unless a safe-area inset needs the room). */
.spin-save {
  flex: none;
  margin-inline-end: calc(
    max(var(--space-2), env(safe-area-inset-right)) - max(var(--space-4), env(safe-area-inset-right))
  );
  /* a step tighter than a button's own: the glyphs keep their art inside 4–20 of their 24, so
     the room their box leaves beside the word already reads as part of the gap (Ryan, 2026-11-29:
     "a little padded") */
  gap: var(--space-1);
  min-height: var(--dock-control);
  padding-inline: var(--space-3) var(--space-4);
  font-size: var(--text-chrome);
  font-weight: var(--font-weight-semibold);
  background: var(--spin-wash, var(--background-dock));
}
/* the button stays enabled-looking while it saves: the ring is the state, not a grey-out */
.spin-save:disabled:has(.spin-save__ring) {
  opacity: 1;
}
/* One place for each of the button's glyphs and each of its words: stacked in a single grid
   cell, so the leaving one and the arriving one cross where they stand, and the cell is as wide
   as the widest (the words keep the button's width through Make video → Save video). */
.spin-save__stack {
  display: grid;
  justify-items: start;
  align-items: center;
}
.spin-save__stack > * {
  grid-area: 1 / 1;
}
/* The glyph swap: the leaving one shrinks and blurs away as the arriving one grows in from a
   quarter its size, on the fade's beat (the copy button's cross-fade, interaction-polish). */
.spin-save-glyph-enter-active,
.spin-save-glyph-leave-active {
  transition-property: opacity, scale, filter;
  transition-duration: var(--spring-fade-dur);
  transition-timing-function: var(--spring-fade);
}
.spin-save-glyph-enter-from,
.spin-save-glyph-leave-to {
  opacity: 0;
  scale: 0.25;
  filter: blur(var(--blur-pop));
}
/* The words cross on the same beat, with the blur and no shrink: a word that shrank would read as
   the button changing size. Only the step's own word shows, and only it names the button: the
   rest keep its place hidden, a leaving word hiding once it has faded (visibility flips at the end
   going out and at the start coming in). */
.spin-save__word {
  visibility: hidden;
  opacity: 0;
  filter: blur(var(--blur-pop));
  transition-property: opacity, filter, visibility;
  transition-duration: var(--spring-fade-dur);
  transition-timing-function: var(--spring-fade);
}
.spin-save__word--on {
  visibility: visible;
  opacity: 1;
  filter: none;
}
.spin-save__ring {
  inline-size: var(--icon);
  block-size: var(--icon);
  rotate: -90deg;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
}
.spin-save__ring-track {
  opacity: 0.25;
}
/* The fill glides from one report to the next: a linear move over the save's own report beat
   (SAVE_PROGRESS_MS, app/utils/spinVideo.ts, set inline so the two can't drift) is one
   continuous sweep at the encoder's pace rather than a step every report. Drawn as an offset
   into one dash the circle's length, which animates where a changing dash length doesn't
   everywhere. */
.spin-save__ring-fill {
  stroke-linecap: round;
  stroke-dasharray: 100;
  transition-property: stroke-dashoffset;
  transition-timing-function: linear;
}

/* A color chip's place in the dock. The line's goes while the line is drawn in its heart rate:
   it narrows to nothing and takes the gap after it, so the bar glides to its new width
   (--spring-move, a thing giving up width) rather than jumping, and the chip shrinks and fades
   from the middle as it goes. Leaving, the fade runs on half the fade's beat, so the dot is gone
   before the room is; coming back, it waits a quarter of the move for room to open. Clipped, so
   the chip inside narrows with it; its focus ring is drawn inside it. */
.spin-slot {
  justify-content: center;
  inline-size: var(--dock-control);
  overflow: hidden;
}
.spin-slot-enter-active,
.spin-slot-leave-active {
  transition:
    inline-size var(--spring-move-dur) var(--spring-move),
    margin-inline-end var(--spring-move-dur) var(--spring-move),
    opacity var(--slot-fade),
    scale var(--spring-move-dur) var(--spring-move);
}
.spin-slot-enter-active {
  --slot-fade: var(--spring-fade-dur) var(--spring-fade) calc(var(--spring-move-dur) / 4);
}
.spin-slot-leave-active {
  --slot-fade: calc(var(--spring-fade-dur) / 2) var(--spring-fade);
}
.spin-slot-enter-from,
.spin-slot-leave-to {
  inline-size: 0;
  margin-inline-end: calc(-1 * var(--space-1));
  opacity: 0;
  scale: 0.5;
}
/* A color chip: a round control the dock's size, with a menu trigger's hover and a dot in
   it. */
.spin-swatch {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  inline-size: var(--dock-control);
  block-size: var(--dock-control);
  border-radius: var(--radius-pill);
  cursor: pointer;
}
.spin-swatch:has(.spin-swatch__input:focus-visible) {
  outline: var(--focus-ring) solid var(--foreground-primary);
  outline-offset: var(--focus-offset-inset);
}
.spin-swatch__dot {
  inline-size: var(--icon);
  block-size: var(--icon);
  border-radius: var(--radius-round);
  /* a light ring of the page's ink: enough that a dot the page's own color still shows as a
     dot, not so much that it outlines every swatch in the quieter ink */
  box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--foreground-primary) 30%, transparent);
}
.spin-swatch__input {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  padding: 0;
  border: 0;
  opacity: 0;
  cursor: pointer;
}
/* A short screen (a phone on its side): the stage would be only what's left between the
   top bar and the dock. So the bar floats over the foot of the stage instead of taking its own
   rows, and the trail is sized to the whole screen below the top bar; where it runs under
   the dock, the dock covers it. The line under the bar stays, as it does at every size. */
@media (max-height: 30rem) {
  .spin-screen {
    position: relative;
  }
  .spin-screen__top {
    padding-block: 0;
  }
  .spin-screen__dockrow {
    position: absolute;
    inset: auto 0 0;
    gap: var(--space-2);
    padding-block: var(--space-1) var(--space-2);
  }
}
</style>

<style>
/* The page's colour scheme, on the root, where the theme's tokens live; set by the class
   useHead puts on <html> (see there for why a class and not an inline style). Unscoped: the
   rule has to reach <html>, which no component of this page renders. */
html.spin-scheme-light {
  color-scheme: light;
}
html.spin-scheme-dark {
  color-scheme: dark;
}
</style>
