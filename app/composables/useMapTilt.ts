import type { Map as GlMap } from "maplibre-gl";
import type { Ref } from "vue";
import { moveMs, springEase } from "~/utils/mapMotion";
import { BLOCKS, TERRAIN } from "~/utils/topoStyle";

interface TiltDeps {
  /** the map, once there is one */
  map: () => GlMap | null;
  /** whether its style has loaded, and the route's layers are on it */
  styled: () => boolean;
  /** whether the route is being edited, when the map lies flat */
  editing: Readonly<Ref<boolean>>;
}

export const MAX_PITCH = 60;
const TILT_PITCH = 50;
/** a lean let go under this many degrees is let go flat */
const FLAT_SNAP = 8;
/** the buildings stand up from here: lower, a block is still a roof and slivers of wall */
const BLOCKS_FROM_PITCH = 15;
const BLOCKS_OPACITY = 0.85;
/** two: the programs are built over the ground's first two frames (measured: leaning after
 *  one, the second was still 43 ms long and the lean began a tenth of the way in) */
const WARM_FRAMES = 2;
/**
 * How far the ground stands up at a lean, from nothing to its true height (1). IT RISES WITH
 * THE LEAN: raised whole on the first degree, every peak jumped outward in one frame as the
 * lean began and back in one as it ended (Ryan, 2026-12-09: "there's a noticeable snap between
 * them"). A camera looking straight down still sees a summit nearer than its valley, so a
 * flat map and the same map raised are two different pictures however little it leans. Eased
 * in from flat, and at its true height from RAISE_FULL_PITCH, short of where the button leans to.
 *
 * And the ground is LET GO ONLY AT REST. MapLibre eases the camera's own height to the ground
 * under its middle over a move, a little behind the ground itself; taken away mid-move, the
 * ground went and left the camera wherever it had got to, which was the same jump at the other
 * end (measured: a summit 10 px in one frame, 2.5 degrees short of flat). So a map on its way
 * flat keeps a ground of next to no height (RAISE_LEAST) until the move is over.
 */
const RAISE_FULL_PITCH = 40;
/** 2 m in a thousand: a ground that is there for the camera and flat to the eye */
const RAISE_LEAST = 0.002;
function raiseAt(p: number): number {
  const t = Math.min(1, Math.max(0, p / RAISE_FULL_PITCH));
  return t * t * (3 - 2 * t);
}

/**
 * THE TILT (Ryan, 2026-12-09: "can we 3D tilt the map?"). The map leans back to look along the
 * ground, and the ground then stands up: raised from the same elevation the shading reads, with
 * the route laid over its ridges, the buildings as blocks and a sky past the horizon. Looked
 * straight down on it is the flat sheet it always was, and nothing is raised: every fit, every
 * tap and the whole of route editing are worked out on that sheet.
 *
 * The reference's map on the web never tilts; this follows its app. Two fingers drawn up or
 * down lean it, as does the turning drag's own up and down (the right button, or Ctrl), and
 * Shift with the up and down arrows. The 3D button under the zoom leans it to TILT_PITCH and
 * reads 2D while it leans, when a press lays it flat again. A lean let go nearly flat goes
 * flat (FLAT_SNAP), as a turn let go near north goes north.
 *
 * NOT WHILE THE ROUTE IS EDITED: the map lies flat for it and stays flat (the watch below), so
 * a drag of the line is a drag over the sheet the trails were snapped on.
 */
export function useMapTilt({ map, styled, editing }: TiltDeps) {
  const pitch = ref(0);
  /**
   * Where a press of the button is taking the lean, until the map is at rest there. The button's
   * word follows the press: read off the lean alone, 2D stayed up for the whole of the map's way
   * back down (it leans, a little, until the move's last frames) and slid away as it landed,
   * where 3D left at once on the way up. Seen in frames of the two, 2026-12-09. A lean made by
   * hand has no press behind it, and the word reads the lean.
   */
  const aim = ref<boolean | null>(null);
  const tilted = computed(() => aim.value ?? pitch.value > 0.5);
  /** the press a lean waiting on its frame (warmRelief) belongs to: a later press overtakes it */
  let tiltAsk = 0;
  function setTilt(on: boolean) {
    const m = map();
    if (!m) return;
    aim.value = on;
    const ask = ++tiltAsk;
    const to = on ? TILT_PITCH : 0;
    const ms = moveMs();
    const go = () => {
      if (map() !== m || ask !== tiltAsk) return;
      if (ms <= 0) return void m.jumpTo({ pitch: to });
      m.easeTo({ pitch: to, duration: ms, easing: springEase(ms) });
    };
    if (on) warmRelief(go);
    else go();
  }
  /**
   * THE FIRST LEAN'S FRAME IS PAID BEFORE THE MAP MOVES (Ryan, 2026-12-09, of the first lean
   * dropping frames: "see if it's something to fix"). Raised ground draws every layer through
   * programs of its own, and the first frame to need them stops to compile and link the lot:
   * measured, 46 ms in the link alone and twice the main thread's work of a later lean, two
   * frames dropped on a desktop with nothing else to do. The lean runs by the clock, so the frames
   * lost are its first and fastest, and on a busy machine the map next drew already leaning. The
   * programs are kept for the map's life: every lean after the first was whole.
   *
   * So a ground of no height (RAISE_LEAST) is laid as the reader reaches for the button, the
   * pointer over it, the focus on it, a finger down: once for a map, in a frame where nothing
   * moves. A press that gets there first lays it and leans once it is drawn, the button's
   * word already on its way. The ground is let go again at rest, as any flat map's is.
   */
  let warm: "cold" | "warming" | "warm" = "cold";
  function warmRelief(then?: () => void) {
    const m = map();
    if (!m || !styled() || warm === "warm" || !m.getSource(TERRAIN)) return void then?.();
    if (warm === "cold") {
      warm = "warming";
      if (!raised) m.setTerrain({ source: TERRAIN, exaggeration: (raised = RAISE_LEAST) });
      afterFrames(m, WARM_FRAMES, () => {
        if (map() !== m) return;
        warm = "warm";
        queueSettle();
      });
    }
    if (then) afterFrames(m, WARM_FRAMES, then);
  }
  /** `then`, once the map has drawn this many more frames */
  function afterFrames(m: GlMap, frames: number, then: () => void) {
    m.once("render", () => (frames > 1 ? afterFrames(m, frames - 1, then) : then()));
    m.triggerRepaint();
  }
  /**
   * The lean come to rest: let go nearly flat it goes flat, an edit's map is held flat, and a map
   * lying flat lets go of its raised ground (syncRelief), here and only here. A BEAT AFTER the
   * map says a move has ended, never inside its saying so: the map says it from the middle of
   * its own camera work (an ease cut short by the next one, a finger's inertia), and a move or a
   * change of ground begun from in there is begun inside the one being ended. And not while
   * anything still moves: the end of that move comes here again.
   */
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  function queueSettle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settleTilt, 0);
  }
  function settleTilt() {
    const m = map();
    // nor before the first ground has been drawn (warmRelief), which this would take away
    if (!m || m.isMoving() || warm === "warming") return;
    aim.value = null;
    const p = m.getPitch();
    if (editing.value) {
      // laid flat as the edit began (the watch below), and held there once it is
      if (p > 0.5) m.jumpTo({ pitch: 0 });
      m.setMaxPitch(0);
    } else if (p > 0.5 && p < FLAT_SNAP) return void setTilt(false);
    syncRelief(true);
  }
  /** the height the ground is raised to on the style now on the map (0: not raised), and whether
   *  the blocks are up */
  let raised = 0;
  let blocksUp = false;
  let blocksDown: ReturnType<typeof setTimeout> | undefined;
  /** The ground raised as far as the lean asks (raiseAt) and laid flat when it doesn't lean, and
   *  the buildings stood up past BLOCKS_FROM_PITCH, faded in and out. On the bare ground there
   *  is neither. */
  function syncRelief(atRest = false) {
    const m = map();
    if (!m || !styled()) return;
    const p = m.getPitch();
    // leaning, or on its way flat with the ground still under it
    const leaning = p > 0.01 || (raised > 0 && !atRest);
    // in fiftieths of its height: a step too small to see, and a lean held still asks once
    const raise = leaning && m.getSource(TERRAIN) ? Math.max(RAISE_LEAST, Math.round(raiseAt(p) * 50) / 50) : 0;
    if (raise !== raised) {
      raised = raise;
      m.setTerrain(raise ? { source: TERRAIN, exaggeration: raise } : null);
    }
    const up = p >= BLOCKS_FROM_PITCH && !!m.getLayer(BLOCKS);
    if (up === blocksUp) return;
    blocksUp = up;
    clearTimeout(blocksDown);
    if (!m.getLayer(BLOCKS)) return;
    if (up) m.setLayoutProperty(BLOCKS, "visibility", "visible");
    m.setPaintProperty(BLOCKS, "fill-extrusion-opacity", up ? BLOCKS_OPACITY : 0);
    // down, they are put away once they have faded, so a flat map lays out no blocks
    if (!up)
      blocksDown = setTimeout(() => {
        if (map() === m && !blocksUp && m.getLayer(BLOCKS)) m.setLayoutProperty(BLOCKS, "visibility", "none");
      }, 400);
  }
  // flat for an edit: eased flat as it begins, then held flat (settleTilt) until it is done
  watch(editing, (on) => {
    const m = map();
    if (!m) return;
    if (!on) return void m.setMaxPitch(MAX_PITCH);
    if (m.getPitch() > 0.5) setTilt(false);
    else m.setMaxPitch(0);
  });

  /** a new map: it has built none of the raised ground's programs (warmRelief) */
  function newMap() {
    warm = "cold";
  }
  /** the map leans back or stands up: the ground and the buildings rise or lie down with it */
  function onPitch() {
    pitch.value = map()?.getPitch() ?? 0;
    syncRelief();
  }
  /** a style has loaded, with no raised ground and its blocks lying down: put back what the lean asks for */
  function onStyle() {
    raised = 0;
    blocksUp = false;
    syncRelief();
  }

  onScopeDispose(() => {
    clearTimeout(settleTimer);
    clearTimeout(blocksDown);
  });

  return { tilted, setTilt, warmRelief, queueSettle, newMap, onPitch, onStyle };
}
