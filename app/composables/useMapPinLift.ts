import type { Map as GlMap, Marker } from "maplibre-gl";
import type { Ref } from "vue";
import { nearestAlongM, pointAlong, sliceAlong } from "~~/shared/polyline";
import type { LatLon } from "~~/shared/routeCodec";

/** How long a press has to hold still before the pin lifts. */
const LIFT_MS = 400;
/** How far it may wander in that time before it counts as a pan instead of a hold. */
const LIFT_SLOP_PX = 10;
/** How much of the route either side of the pin a single move step may reach. */
const LIFT_WINDOW_M = 3000;

type Lift = {
  el: HTMLElement;
  marker: Marker;
  alongM: number;
  /** the stretch of route this thing is allowed to occupy */
  minM: number;
  maxM: number;
  /** one op, or two, at the end of the gesture — never during it */
  commit: (alongM: number) => void;
};

interface LiftDeps {
  map: () => GlMap | null;
  /** the route's line, and how far along it each point is */
  points: Readonly<Ref<LatLon[]>>;
  cum: Readonly<Ref<number[]>>;
  /** a pin rose or settled, so its neighbours look again */
  changed: () => void;
  /** the map may pan again, as far as it does where it is */
  released: () => void;
}

/**
 * MOVING A PIN: press and hold, then slide.
 *
 * Not a plain drag, and not MapLibre's own `draggable` marker, because this map is also a pan
 * surface: a plain drag beginning on a 30px drop is far more often somebody moving the MAP than
 * somebody moving the pin, and getting that wrong silently relocates a water source. The hold
 * is the statement of intent — the same gesture that means "pick this up" everywhere else on a
 * touchscreen. Doing the move here also buys the thing that makes it feel right — the pin
 * follows the ROUTE, not the finger.
 */
export function useMapPinLift({ map, points, cum, changed, released }: LiftDeps) {
  let lift: Lift | null = null;
  // The pre-lift hold's window listeners, so an unmount mid-press can release them —
  // map.remove() unbinds only what MapLibre itself attached.
  let stopGrab: (() => void) | undefined;
  /**
   * Set through the click that ends a move, so it can't also open the pin's popup or place a
   * pin on the route under it: the gesture had already said what it meant.
   */
  let suppressClick = false;
  /** Suppress through the end of this event turn — long enough for the click that follows. */
  function suppressClickOnce() {
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
  }

  function onGrab(e: PointerEvent, spec: Omit<Lift, "el">) {
    if (e.button > 0 || lift) return;
    stopGrab?.(); // a second finger's press supersedes a hold still counting down
    const el = e.currentTarget as HTMLElement;
    const x0 = e.clientX;
    const y0 = e.clientY;

    // On the WINDOW rather than the pin, and deliberately not captured yet: a pan that
    // happens to start on a pin has to keep working, and capturing here would take the
    // moves away from MapLibre before we know which gesture this is.
    const watch = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) > LIFT_SLOP_PX) stop();
    };
    const stop = () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", watch);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      if (stopGrab === stop) stopGrab = undefined;
    };
    stopGrab = stop;
    const timer = setTimeout(() => {
      stop();
      beginLift(el, spec, e.pointerId);
    }, LIFT_MS);

    window.addEventListener("pointermove", watch);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }

  function beginLift(el: HTMLElement, spec: Omit<Lift, "el">, pointerId: number) {
    const m = map();
    if (!m) return;
    lift = { ...spec, el };
    el.classList.add("is-lifted");
    changed();
    // the map must hold still while the pin moves, or both travel at once
    m.dragPan.disable();
    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* the pointer may already be gone; the window listeners below still finish the job */
    }
    // the small confirmation that the hold registered, where the hardware offers one
    navigator.vibrate?.(10);
    window.addEventListener("pointermove", onLiftMove);
    window.addEventListener("pointerup", endLift);
    window.addEventListener("pointercancel", endLift);
  }

  /**
   * The pin follows the ROUTE, not the pointer.
   *
   * A waypoint's position is a distance along the line and cannot be anything else, so the
   * drag projects onto the line at every step rather than letting the pin off it and
   * snapping back at the end. What you see while moving is what gets stored — no jump on
   * release, and no way to ask for a position the model can't hold.
   */
  function onLiftMove(e: PointerEvent) {
    const m = map();
    if (!lift || !m) return;
    e.preventDefault();
    const box = m.getContainer().getBoundingClientRect();
    const p = m.unproject([e.clientX - box.left, e.clientY - box.top]);
    // ONLY THE STRETCH NEAR WHERE THE PIN ALREADY IS, and on a loop this is the whole
    // difference between a drag and a teleport. "Nearest point on the route" is genuinely
    // ambiguous at a loop's seam — the first mile and the last one are the same ground — so
    // nudging a pin at mile 3 could snap it to mile 36. Measured on the real Timberline: a
    // 70px drag moved a pin 33 miles.
    //
    // The window travels WITH the pin, because lift.alongM updates on every move. So a
    // continuous drag can still walk a pin the length of the route; what it can't do is
    // jump there, which is the only thing that was ever a mistake.
    const from = Math.max(0, lift.alongM - LIFT_WINDOW_M);
    const near = sliceAlong(points.value, from, lift.alongM + LIFT_WINDOW_M, cum.value);
    if (near.length < 2) return;
    // CLAMPED to what this thing may occupy. A pin may go anywhere on the route; a day
    // boundary may not cross its neighbours, because a day it dragged past would end before
    // it began. The window above keeps the drag continuous, this keeps it legal.
    const raw = from + nearestAlongM(near, { lat: p.lat, lon: p.lng });
    const alongM = Math.min(lift.maxM, Math.max(lift.minM, raw));
    const at = pointAlong(points.value, alongM, cum.value);
    if (!at) return;
    lift.alongM = alongM;
    lift.marker.setLngLat([at.lon, at.lat]);
  }

  function resetLift(commit: boolean) {
    const l = lift;
    lift = null;
    window.removeEventListener("pointermove", onLiftMove);
    window.removeEventListener("pointerup", endLift);
    window.removeEventListener("pointercancel", endLift);
    released();
    if (!l) return;
    l.el.classList.remove("is-lifted");
    changed();
    if (!commit) return;
    suppressClickOnce();
    // ONE op for the whole gesture, committed on the drop — the codebase's own rule for
    // anything continuous. Live commits would be a hundred ops and a hundred autosaves for
    // one drag, and every one of them a separate undo.
    l.commit(l.alongM);
  }
  function endLift() {
    resetLift(true);
  }

  // a press or a lift still in progress ends here without committing: unmounting is
  // a cancel, not a drop, and the list may already be a different one
  function cancel() {
    stopGrab?.();
    resetLift(false);
  }

  return {
    onGrab,
    cancel,
    /** a pin is off the map, following the pointer */
    lifting: () => lift !== null,
    /** inside the click that ended a lift */
    suppressed: () => suppressClick,
  };
}
