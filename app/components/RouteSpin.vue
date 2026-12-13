<script setup lang="ts">
// The stage /trail-spin draws on: the route turning on a canvas, and turned by hand when
// dragged: side to side to turn it, and thrown it coasts before settling back into its spin; up
// and down to tilt the camera over it, which eases back to its own height when let go. What it
// looks like is shared/routeSpin.ts; this is the loop, the size and the drag, and the hand-off
// to the page's Save video.
//
// Not a .client component, though it only ever runs in the browser: /trail-spin renders it only
// once it has a route, which is never on the server. The .client wrapper ran this file's
// onMounted before its canvas existed when the stage appeared mid-hydration (the example
// route does), and ResizeObserver threw on the missing element.
//
// The stage fills the ROOM the page gives it (the page's stage, between its bars) and turns
// the route about the middle of the SCREEN, which that room needn't be centred on: as big a
// turn as fits round the screen's middle without reaching the room's nearer edge, so it is
// centred on the screen and still clear of the bars above and below it. It draws the line with
// the video's own drawing and ink (the GPU's, shared/spinGl.ts), on a transparent canvas over
// the page, whose background is the video's ground: the same picture without repainting the
// ground every frame. Labelled, the route's heights are drawn on a second canvas over that one,
// as the video draws them over its frames (shared/spinMarks.ts). The video's SHAPE is not shown
// here: vertical, wide or square is a choice about the file Save makes, and the preview is the
// route, not a mock-up of a frame. Its TIME is: the stage plays the video's length over and
// over, so a line that draws itself on draws again each time round, as the saved file will when
// a player repeats it.
import { rgbOf, schemeOn } from "~~/shared/contrast";
import {
  DRAW_ON_MS,
  drawnAt,
  heartStops,
  pitchFor,
  SPIN_START_ANGLE,
  spinAngle,
  spinView,
  stageAfter,
  videoMs,
  type SpinFormat,
  type SpinModel,
  type SpinReveal,
  type VideoTurns,
} from "~~/shared/routeSpin";
import { spinGl, type GlLook, type SpinGl } from "~~/shared/spinGl";
import { drawMarks, markInk } from "~~/shared/spinMarks";
import { markHeightsIn, type DisplayDistanceUnit } from "~~/shared/trailDistance";
import { coast, letGo, sampled, settled, type Sample } from "~/utils/spinThrow";

const props = defineProps<{
  model: SpinModel;
  label: string;
  /** the line's colour, which the stage draws, and the ground's, which the page paints behind
   *  it and the saved video fills its frames with; "#rrggbb", as the page's colours are */
  ink: string;
  ground: string;
  /** whether the line is drawn in its heart rate (the model's heat), in heartStops' ramp for the ground */
  heat?: boolean;
  /** the video's: how the line appears, and how many turns long it is */
  reveal: SpinReveal;
  turns: VideoTurns;
  /** whether the route's highs and lows are labelled with their heights (the model's marks,
   *  shared/spinMarks.ts), in the heights that go with distances in `unit` */
  marks?: boolean;
  unit?: DisplayDistanceUnit;
}>();

/** A drag the stage's full width turns it half way round, the near side following the
 *  finger: a drag to the right turns it back against its own clockwise spin
 *  (projectSpin), whose near side travels left. */
const DRAG_TURN = Math.PI;
/** And a drag the stage's full height tilts the camera as far, so half its height is a right
 *  angle. The near side follows the finger here too: a drag down lifts the camera and the near
 *  side drops; a drag up lowers it, past the horizon to look up at the line from below. It
 *  doesn't stop: carried on, the camera goes over the top (or under) and round again. */
const DRAG_TILT = Math.PI;
/** How far up or down a drag goes before it tilts, in CSS pixels: a hand turning the route
 *  drifts a little off level, and the camera shouldn't bob with it. */
const TILT_SLOP_PX = 12;
/** Let go, the camera comes back on a spring with no bounce, slower than the one the app's
 *  panels travel on (--spring-move, 420): that one brought it nine tenths of the way in a fifth
 *  of a second, which whips a whole route round. On this it sets off gently, is half way in a
 *  fifth of a second and nine tenths in a half, and lands without a bump in about a second. */
const TILT_SPRING = springOf(800);
/** Close enough to its own height to be there, in radians: a twentieth of a degree. */
const TILT_SETTLED = 0.001;
/** The line's floor on screen, in CSS pixels: the line is weighed against the stage's short
 *  side, as the video's is against its frame, and a phone's short side is a third of a
 *  1080p frame, where that weight is a hairline. A quarter up from 1.5 with the line's own
 *  weight (routeSpin's LINE_OF_SHORT_SIDE), so the floor keeps step with it. */
const MIN_LINE_PX = 1.5 * 1.25;
/** The smallest a label may be, in CSS pixels: a phone's short side is a third of a 1080p
 *  frame's, where the video's share of it would be too small to read. */
const MIN_MARK_PX = 10;
/** Pixel density the stage draws at, at most: a 3x phone fills more than twice the pixels of
 *  a 2x one each frame for a thin line nobody can tell apart. */
const MAX_RATIO = 2;
/** How much of the screen's width the whole turn may take: its widest moment, a radius
 *  either side of the middle, still clear of the edges. */
const FIT_ACROSS = 0.9;
/** …and of the clear room's height: a little short of all of it, so the turn's tallest
 *  moment doesn't touch the bars. */
const FIT_DOWN = 0.95;

const roomRef = useTemplateRef<HTMLDivElement>("roomRef");
const canvasRef = useTemplateRef<HTMLCanvasElement>("canvasRef");
/** the labels' canvas, over the line's: Canvas2D draws type, the GPU the line */
const marksRef = useTemplateRef<HTMLCanvasElement>("marksRef");
/** whether the labels' canvas has anything on it to clear */
let marked = false;
let angle = SPIN_START_ANGLE;
/** how far into the video the stage is, in ms: it starts again from 0 each time round */
let clock = 0;
/** how much of its grace after a drag is left, in ms (stageAfter) */
let grace = 0;
const loopMs = () => videoMs(props.turns);
let raf = 0;
let last = 0;
/** a hand's hold: where it pressed, the tilt it found, where it last was across, and the turn
 *  it has given lately (what a throw is read from) */
let drag: { y: number; tilt: number; lastX: number; samples: Sample[] } | null = null;
/** the stage's own turning speed, radians a ms */
const OWN_SPEED = spinAngle(1);
/** how fast it turns, radians a ms: its own speed, or a throw's settling back into it */
let speed = OWN_SPEED;
/** how far the camera is tilted off its own height (pitchFor), in radians: a hand's doing */
let tilt = 0;
/** the tilt easing back once let go: where it was let go from, and when (the frame's clock,
 *  taken from the first frame after) */
let settling: { from: number; at: number | null } | null = null;
let reduce: MediaQueryList | null = null;
/** set while Save makes its video, which leaving the page aborts */
let saveAbort: AbortController | null = null;
/** set while a save records as it plays (the fallback, spinVideo): the stage holds still, since
 *  every frame it drew then is time the recording might go without one. Drawn frame by frame,
 *  a save leaves it turning. */
let savingLive = false;
/** set when the stage leaves the page: a save called off by that ends a moment later, and must
 *  not set a stage with no canvas spinning again, a frame loop nothing would ever stop */
let gone = false;
/** The GPU's drawing on the canvas, transparent and cleared each frame: the page behind it is
 *  the ground. Null where there's no WebGL2, and the stage stays empty. */
let gpu: SpinGl | null = null;
/** what the canvas draws in: Display P3 on a screen that shows it, so the heart rate's ramp can
 *  be more vivid than sRGB holds (and the page's key follows it) */
const space = ref<SpinGl["colorSpace"]>("srgb");
/** what the GPU draws the line in, worked out when the colours change, not each frame */
const look = computed<GlLook>(() => ({
  ink: rgbOf(props.ink),
  stops: props.heat ? heartStops(props.ground, space.value) : undefined,
}));
/** where the screen's middle falls in the room, and the box the turn fits round it, in CSS
 *  pixels: measured when the room changes size, not each frame */
let place = { middleY: 0, width: 0, height: 0 };

function measure() {
  const room = roomRef.value?.getBoundingClientRect();
  if (!room) return;
  const middleY = window.innerHeight / 2 - room.top;
  const clear = 2 * Math.max(0, Math.min(middleY, room.height - middleY));
  place = { middleY, width: room.width * FIT_ACROSS, height: clear * FIT_DOWN };
}

function paint() {
  const canvas = canvasRef.value;
  if (!canvas || !gpu) return;
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_RATIO);
  const w = Math.round(canvas.clientWidth * ratio);
  const h = Math.round(canvas.clientHeight * ratio);
  if (!w || !h) return;
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const view = spinView(props.model, {
    width: w,
    height: h,
    minLine: MIN_LINE_PX * ratio,
    fit: { width: place.width * ratio, height: place.height * ratio },
    middleY: place.middleY * ratio,
    pitch: pitchFor(props.model) + tilt,
  });
  // a stage held still for reduced motion shows the line whole: there's no next frame to draw
  // any more of it in
  const drawn = reduce?.matches ? 1 : drawnAt(props.reveal, clock, props.model.drawOnMs);
  gpu.draw(props.model, { ...view, angle, drawn }, look.value);
  paintMarks(view, ratio);
}

/** The labels over this frame's line, or none, on their own canvas the line's size. */
function paintMarks(view: ReturnType<typeof spinView>, ratio: number) {
  const canvas = marksRef.value;
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const heights = markHeightsIn(props.unit ?? "mi");
  const marks = props.marks ? props.model.marks?.[heights.unit] : undefined;
  if (canvas.width !== view.width || canvas.height !== view.height) {
    canvas.width = view.width;
    canvas.height = view.height;
  } else if (marked) ctx.clearRect(0, 0, canvas.width, canvas.height);
  marked = !!marks?.length;
  if (!marks?.length) return;
  drawMarks(ctx, props.model, marks, { ...view, angle }, {
    // held still for reduced motion, each shows its height whole
    ms: reduce?.matches ? Infinity : clock,
    whole: props.reveal === "whole",
    drawOnMs: props.model.drawOnMs ?? DRAW_ON_MS,
    ...heights,
    ink: markInk(props.ink, schemeOn(rgbOf(props.ground)) === "light", !!props.heat),
    least: MIN_MARK_PX * ratio,
  });
}

function tick(now: number) {
  raf = 0;
  if (last) {
    const ms = now - last;
    // a throw still coasting holds the loop as a hand does: the line doesn't start again
    // until the turn has settled into its spin and the grace after that is over
    const holding = drag !== null || !settled(speed, OWN_SPEED);
    ({ clock, grace } = stageAfter({ clock, grace }, ms, loopMs(), holding));
    // held, the turn is the hand's; let go, a throw coasts and settles back into its spin
    if (!drag) {
      const step = coast(speed, OWN_SPEED, ms);
      angle += step.turned;
      speed = step.speed;
    }
  }
  last = now;
  if (settling) {
    settling.at ??= now;
    tilt = springAt((now - settling.at) / 1000, TILT_SPRING, settling.from, 0);
    if (Math.abs(tilt) < TILT_SETTLED) level();
  }
  paint();
  schedule();
}
/** Running while nothing is being saved and motion is welcome (a hidden tab gets no frames
 *  anyway): spinning, or held, when the drag has the turn and the line goes on drawing itself
 *  on (stageAfter). Otherwise it holds still and repaints when something changes. */
function schedule() {
  if (raf || savingLive || gone || reduce?.matches) return;
  raf = requestAnimationFrame(tick);
}
function stop() {
  cancelAnimationFrame(raf);
  raf = 0;
  last = 0;
}

/** The camera back at its own height, with nothing left easing. */
function level() {
  tilt = 0;
  settling = null;
}
function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  // caught on its way back, the tilt is the hand's again from where it had got to
  settling = null;
  const at = { t: performance.now(), angle, x: e.clientX, y: e.clientY };
  drag = { y: e.clientY, tilt, lastX: e.clientX, samples: [at] };
}
function onMove(e: PointerEvent) {
  const canvas = canvasRef.value;
  if (!drag || !canvas) return;
  // the side nearest the camera follows the finger: over the top, the line is upside down and
  // the near side is the one that was far, so the same drag turns it the other way round
  const over = Math.cos(pitchFor(props.model) + tilt) < 0 ? -1 : 1;
  angle -= over * ((e.clientX - drag.lastX) / canvas.clientWidth) * DRAG_TURN;
  drag.lastX = e.clientX;
  drag.samples = sampled(drag.samples, { t: performance.now(), angle, x: e.clientX, y: e.clientY });
  const down = e.clientY - drag.y;
  const past = Math.sign(down) * Math.max(0, Math.abs(down) - TILT_SLOP_PX);
  // as far as the hand takes it, over the top and round again
  tilt = drag.tilt + (past / canvas.clientHeight) * DRAG_TILT;
  // a running stage draws it next frame; a still one (reduced motion, saving) now
  if (!raf) paint();
}
function onUp() {
  if (!drag) return;
  const still = savingLive || reduce?.matches;
  // a still stage has no frames to coast over: no throw is kept for later
  speed = still ? OWN_SPEED : letGo(drag.samples, performance.now(), OWN_SPEED);
  drag = null;
  // back the short way round: however many times it went over, it has under half a turn to go
  tilt -= 2 * Math.PI * Math.round(tilt / (2 * Math.PI));
  // nor to ease back over: its camera is back at once
  if (still) {
    level();
    paint();
  } else if (tilt) settling = { from: tilt, at: null };
  schedule();
}

let resize: ResizeObserver | null = null;
const onMotionPref = () => {
  stop();
  paint();
  schedule();
};
onMounted(() => {
  gpu = spinGl(canvasRef.value!);
  space.value = gpu?.colorSpace ?? "srgb";
  reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  reduce.addEventListener("change", onMotionPref);
  resize = new ResizeObserver(() => {
    measure();
    paint();
  });
  resize.observe(roomRef.value!);
  measure();
  paint();
  schedule();
});
onBeforeUnmount(() => {
  gone = true;
  stop();
  gpu?.dispose();
  saveAbort?.abort();
  resize?.disconnect();
  reduce?.removeEventListener("change", onMotionPref);
});
// a new route starts from the same place every route does, and a new way of appearing starts
// from the top, so it's seen from its first frame
watch(
  () => props.model,
  () => {
    angle = SPIN_START_ANGLE;
    speed = OWN_SPEED;
    clock = 0;
    grace = 0;
    level();
    paint();
  },
);
watch(
  () => props.reveal,
  () => {
    clock = 0;
    paint();
  },
);
// a still stage shows the labels going on or off now; a spinning one, next frame
watch(
  () => [props.marks, props.unit],
  () => {
    if (!raf) paint();
  },
);
watch(
  () => props.turns,
  () => (clock %= loopMs()),
);
// a still stage (reduced motion, saving) has no next frame to show new colours in; a
// spinning one does, and a second paint per picker step would only repeat it. A new ground is
// the page's to show (the stage's canvas is clear over it), but the heart rate's ramp is chosen
// by it.
watch(
  look,
  () => {
    if (!raf) paint();
  },
  { flush: "post" },
);

// ---- Save video ----
// The video is the stage's, in its colours, in the shape the dock chose; how it's made is
// app/utils/spinVideo.ts. A line that appears whole starts where the stage is, at the angle
// you were looking from. One that draws on starts where the stage's time round began, so the
// file is the loop you were watching, from its first frame. The stage keeps turning while the
// frames are drawn one by one, and holds still only for a save recorded as it plays; leaving
// the page calls the save off. The video is always seen from the line's own height: a tilt is
// a look, not a setting, and one still easing back is set down first.
async function record(format: SpinFormat, onProgress: (share: number) => void): Promise<Blob> {
  level();
  paint();
  saveAbort = new AbortController();
  try {
    return await saveSpinVideo({
      model: props.model,
      format,
      from: props.reveal === "draw" ? angle - spinAngle(clock) : angle,
      turns: props.turns,
      reveal: props.reveal,
      ink: props.ink,
      ground: props.ground,
      heat: props.heat,
      marks: props.marks,
      unit: props.unit,
      onProgress,
      onLive: () => {
        savingLive = true;
        stop();
        paint();
      },
      signal: saveAbort.signal,
    });
  } finally {
    saveAbort = null;
    savingLive = false;
    schedule();
  }
}

defineExpose({ record, space });
</script>

<template>
  <div
    ref="roomRef"
    class="spin"
    role="img"
    :aria-label="label"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
  >
    <canvas ref="canvasRef" class="spin__canvas" />
    <canvas ref="marksRef" class="spin__canvas" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* The room: fills its positioned parent, whatever shape that is, and takes the drag. Every
   touch on it is the drag's: /trail-spin doesn't scroll, so there is no vertical pan for the
   browser to keep. */
.spin {
  position: absolute;
  inset: 0;
  cursor: grab;
  touch-action: none;
}
.spin__canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.spin:active {
  cursor: grabbing;
}
</style>
