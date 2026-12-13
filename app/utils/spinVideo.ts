// /trail-spin's Save video: a route's turns as a file, made on the device and never uploaded.
//
// TWO WAYS, best first, the second tried when the first can't (or stalls).
//
// 1. Frame by frame (WebCodecs). Every frame drawn at exactly its own angle, handed to the
//    browser's video encoder, and written into an MP4 by shared/mp4.ts. Nothing waits on the
//    clock, so it runs as fast as the device can encode (a 10-second video in about 2), and
//    no frame can be dropped: a busy moment only makes the save slower.
// 2. As it plays (MediaRecorder). The browser records a canvas while it's drawn, in real
//    time, so a video takes as long to save as it runs, and a frame the device was too busy
//    to draw is a frame the video repeats. For a browser with no video encoder.
//
// Both draw at the format's full size with the stage's own drawing (the GPU's, shared/spinGl.ts),
// so the two can't come out looking different, nor the stage and the file. A video with its
// highs and lows labelled has the labels drawn over each frame's line, as the stage draws them
// (shared/spinMarks.ts).
//
// It runs on the page, not in a worker. A worker kept the page's thread free while it saved
// (its longest busy stretch 3 ms rather than about 21), but saved no faster, and Safari's never
// answered: a save sat at 0% until a watchdog gave up on it (2026-11-27). The stage keeps
// turning while the frames are drawn one by one: a two-turn save took 5.33 s either way, the
// page holding 60 fps (Chromium, 2026-11-29), and smooth in Safari by eye. It holds still only
// for a save recorded as it plays, which a busy page would cost frames (onLive).
import { mp4Blob, mp4Colour, type Mp4Colour, type Mp4Sample } from "~~/shared/mp4";
import { rgbOf, schemeOn } from "~~/shared/contrast";
import {
  DRAW_ON_MS,
  drawnAt,
  heartStops,
  spinView,
  SPIN_FORMATS,
  spinAngle,
  videoMs,
  videoSeconds,
  type SpinFormat,
  type SpinModel,
  type SpinReveal,
  type VideoTurns,
} from "~~/shared/routeSpin";
import { spinGl } from "~~/shared/spinGl";
import { drawMarks, markInk } from "~~/shared/spinMarks";
import { markHeightsIn, type DisplayDistanceUnit } from "~~/shared/trailDistance";

const VIDEO_FPS = 60;
/** Line art on a flat ground compresses well; this is generous for 1080p at 60. */
const VIDEO_BITRATE = 12_000_000;
/** A keyframe every two seconds: somewhere for a scrubbing player to land. */
const KEY_EVERY = 2 * VIDEO_FPS;
/** H.264 at level 4.2, which holds 1080p at 60 in any of the three shapes. Constrained Baseline
 *  first, the profile every H.264 encoder has: Safari's says it can do Main and High, then
 *  takes frames and never gives one back (WebKit on a Mac and in the iOS Simulator,
 *  2026-11-28), so every save there sat four seconds at 0% before recording in real time. A
 *  line on a flat ground at this bitrate looks the same in any profile. Main and High stay
 *  for an encoder that lacks Baseline. */
const AVC_CODECS = ["avc1.42E02A", "avc1.4D402A", "avc1.64002A"];
/** How many frames may wait on the encoder before drawing pauses for it. */
const QUEUE_LIMIT = 6;
/** How often, at most, progress is reported: each report re-renders the page's ring, on the
 *  thread drawing the frames. The ring glides over the same beat (pages/trail-spin.vue). */
export const SAVE_PROGRESS_MS = 100;
/** How long an encoder may sit on queued frames, or on a question, before the save gives up
 *  on it: an encoder that has stopped is a save that never ends, and recording is better. */
const STALL_MS = 4000;
/** For the as-it-plays fallback: an MP4 where the browser can make one, WebM where not. */
const RECORDER_TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm"];

interface SpinVideoJob {
  model: SpinModel;
  format: SpinFormat;
  /** the angle of the first frame: where the stage was when Save was pressed, or, for a line
   *  that draws on, where the stage's loop began (RouteSpin) */
  from: number;
  /** how many full turns the video runs, ten seconds each */
  turns: VideoTurns;
  /** whether the line draws itself on from the first frame, or is there whole */
  reveal: SpinReveal;
  /** the line's colour and the ground's, "#rrggbb" */
  ink: string;
  ground: string;
  /** whether the line is drawn in its heart rate (the model's heat), in heartStops' ramp for the ground */
  heat?: boolean;
  /** whether the route's highs and lows are labelled with their heights (the model's marks), in
   *  the heights that go with distances in `unit` */
  marks?: boolean;
  unit?: DisplayDistanceUnit;
  onProgress: (share: number) => void;
  /** told when the save falls back to recording as it plays, the one way a busy page costs
   *  frames in the file: the stage holds still from then on (RouteSpin) */
  onLive?: () => void;
  /** aborted when the stage goes away mid-save: the work stops, and nothing is kept */
  signal?: AbortSignal;
}

/** Whether this browser can save a video at all, either way: the frames are drawn on the GPU,
 *  so a WebGL2 context has to come (a blocklisted GPU has the API and still gives none). Asked
 *  once, and the context let go. */
let gpuAnswer: boolean | undefined;
export function canSaveVideo(): boolean {
  if (gpuAnswer === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2");
    gpuAnswer = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return gpuAnswer && (typeof VideoEncoder !== "undefined" || recorderType() !== null);
}

/** The video, saved the best way this browser has. When both ways fail, the error says why
 *  each did. Both draw on one painter, let go when the save is over however it ends: browsers
 *  keep only a handful of GPU contexts live. */
export async function saveSpinVideo(job: SpinVideoJob): Promise<Blob> {
  const paint = painterFor(job);
  if (!paint) throw new Error("no WebGL2 to draw the frames with");
  const failures: string[] = [];
  const attempt = async (way: string, run: () => Promise<Blob | null>) => {
    try {
      const video = await run();
      if (!video) failures.push(`${way}: not in this browser`);
      return video;
    } catch (e) {
      // a save that was called off is just over
      if (job.signal?.aborted) throw e;
      failures.push(`${way}: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
      console.warn(`Save video: ${way} failed.`, e);
      job.onProgress(0);
      return null;
    }
  };
  try {
    const video =
      (await attempt("frame by frame", () => encodeFrames(job, paint))) ??
      (await attempt("as it plays", () => {
        job.onLive?.();
        return recordAsItPlays(job, paint);
      }));
    if (video) return video;
    throw new Error(failures.join("; "));
  } finally {
    paint.dispose();
  }
}

/**
 * The video's frames, drawn by the GPU on a page canvas at the format's full size that is
 * never shown: `draw(share)` paints the frame that far through the video, at its angle and
 * with as much of the line as it shows by then, over the ground, and kept after it's drawn so
 * the encoder can take it. Null where there's no WebGL2.
 *
 * With labels, the frame the encoder takes is a second canvas, Canvas2D in the GPU's colour
 * space: the line's frame copied onto it, and the labels drawn over that.
 */
function painterFor(job: SpinVideoJob) {
  const { width, height } = SPIN_FORMATS[job.format];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  // in P3 where the stage is, so the file looks as the stage did: Chrome's encoder keeps a P3
  // canvas's primaries (smpte432), and mp4Colour tags the file with them (2026-11-29)
  const gpu = spinGl(canvas, { keep: true });
  if (!gpu) return null;
  const view = spinView(job.model, { width, height });
  const look = { ink: rgbOf(job.ink), ground: rgbOf(job.ground), stops: job.heat ? heartStops(job.ground, gpu.colorSpace) : undefined };
  const length = videoMs(job.turns);
  const heights = markHeightsIn(job.unit ?? "mi");
  const marks = job.marks ? job.model.marks?.[heights.unit] : undefined;
  const labelled = marks?.length ? document.createElement("canvas") : null;
  const ctx = labelled?.getContext("2d", { colorSpace: gpu.colorSpace, alpha: false }) ?? null;
  if (labelled) [labelled.width, labelled.height] = [width, height];
  const draw = (share: number) => {
    const ms = share * length;
    const angle = job.from + spinAngle(ms);
    gpu.draw(job.model, { ...view, angle, drawn: drawnAt(job.reveal, ms, job.model.drawOnMs) }, look);
    if (!ctx || !marks) return;
    ctx.drawImage(canvas, 0, 0);
    drawMarks(ctx, job.model, marks, { ...view, angle }, {
      ms,
      whole: job.reveal === "whole",
      drawOnMs: job.model.drawOnMs ?? DRAW_ON_MS,
      ...heights,
      ink: markInk(job.ink, schemeOn(rgbOf(job.ground)) === "light", !!job.heat),
    });
  };
  return { canvas: (ctx && labelled) || canvas, width, height, draw, dispose: () => gpu.dispose() };
}
type Painter = NonNullable<ReturnType<typeof painterFor>>;

/** job.onProgress, but at most every SAVE_PROGRESS_MS: each report re-renders the page's ring,
 *  on the thread drawing the frames. */
function progressFor(job: SpinVideoJob) {
  let told = performance.now();
  return (share: number) => {
    const now = performance.now();
    if (now - told <= SAVE_PROGRESS_MS) return;
    job.onProgress(share);
    told = now;
  };
}

// ---- 1. Frame by frame ----

/** The promise, or an error once STALL_MS has passed without it. */
function within<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} didn't answer`)), STALL_MS)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function avcConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  for (const codec of AVC_CODECS) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: VIDEO_BITRATE,
      framerate: VIDEO_FPS,
      avc: { format: "avc" },
    };
    try {
      if ((await within(VideoEncoder.isConfigSupported(config), "the encoder's support check")).supported) return config;
    } catch {
      // a codec string this browser can't parse is a no, not an error
    }
  }
  return null;
}

/** Until the encoder has taken a frame off its queue: its own "dequeue" event, so the loop
 *  sleeps while it works rather than spinning to ask. The timer is a backstop for an engine
 *  that doesn't fire the event; the loop asks again either way. */
const dequeued = (encoder: VideoEncoder) =>
  new Promise<void>((resolve) => {
    const done = () => {
      encoder.removeEventListener("dequeue", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 20);
    encoder.addEventListener("dequeue", done);
  });

/**
 * The video as an MP4, or null when this browser has no encoder for the frame. Throws if the
 * encoder fails or stalls part way, or the save is called off.
 *
 * The frames are folded into a Blob every keyframe group as they arrive, not kept as arrays
 * to the end: the finished file is put together from those Blobs, which the browser can hold
 * without a second copy (and page to disk), so a save peaks near the file's size rather than
 * twice it.
 */
async function encodeFrames(job: SpinVideoJob, paint: Painter): Promise<Blob | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const { width, height } = paint;
  const config = await avcConfig(width, height);
  if (!config) return null;

  const samples: Mp4Sample[] = [];
  const parts: Blob[] = [];
  let group: Uint8Array<ArrayBuffer>[] = [];
  const fold = () => {
    if (group.length) parts.push(new Blob(group));
    group = [];
  };
  let avcC: Uint8Array | null = null;
  let colour: Mp4Colour | undefined;
  let failure: unknown = null;
  let lastOutput = performance.now();
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      lastOutput = performance.now();
      const decoder = meta?.decoderConfig;
      if (decoder?.description && !avcC) {
        const d = decoder.description;
        // copied out: the encoder may reuse the buffer it lent
        avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
        if (decoder.colorSpace) colour = mp4Colour(decoder.colorSpace);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ size: data.length, key: chunk.type === "key", pts: chunk.timestamp });
      group.push(data);
      if (group.length >= KEY_EVERY) fold();
    },
    error(e) {
      failure = e;
    },
  });
  encoder.configure(config);

  const frames = Math.round(videoSeconds(job.turns) * VIDEO_FPS);
  const step = 1e6 / VIDEO_FPS;
  const report = progressFor(job);
  try {
    for (let i = 0; i < frames; i++) {
      job.signal?.throwIfAborted();
      if (failure) throw failure;
      paint.draw(i / frames);
      const picture = new VideoFrame(paint.canvas, { timestamp: Math.round(i * step), duration: Math.round(step) });
      encoder.encode(picture, { keyFrame: i % KEY_EVERY === 0 });
      picture.close();
      while (encoder.encodeQueueSize > QUEUE_LIMIT && !failure) {
        if (performance.now() - lastOutput > STALL_MS) throw new Error(`the encoder stopped at frame ${i} of ${frames}`);
        await dequeued(encoder);
      }
      report(i / frames);
    }
    await within(encoder.flush(), "the encoder's last frames");
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  if (failure) throw failure;
  fold();
  if (!avcC || samples.length !== frames) throw new Error("encoder came up short");
  job.onProgress(1);
  return mp4Blob({ width, height, fps: VIDEO_FPS, avcC, colour }, samples, parts);
}

// ---- 2. As it plays ----

function recorderType(): string | null {
  if (typeof MediaRecorder === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

async function recordAsItPlays(job: SpinVideoJob, paint: Painter): Promise<Blob | null> {
  const type = recorderType();
  if (!type) return null;
  paint.draw(0);
  const stream = paint.canvas.captureStream(VIDEO_FPS);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITRATE });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
  recorder.start();
  const t0 = performance.now();
  const report = progressFor(job);
  try {
    await new Promise<void>((resolve, reject) => {
      const tick = (now: number) => {
        if (job.signal?.aborted) return reject(job.signal.reason);
        const share = Math.min(1, (now - t0) / videoMs(job.turns));
        paint.draw(share);
        report(share);
        if (share < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  } finally {
    // a recorder that failed has stopped itself already, and stopping it again throws, which
    // left the stream's track held
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    for (const track of stream.getTracks()) track.stop();
  }
  if (!chunks.length) throw new Error(`the recorder (${type}) gave no data`);
  return new Blob(chunks, { type: type.split(";")[0] });
}
