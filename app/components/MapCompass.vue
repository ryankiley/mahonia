<script setup lang="ts">
import { NORTH_SNAP } from "~/utils/mapMotion";

// The trip map's compass: a dial that turns with the map and turns it. Its size, its glass and the
// ink of its letter are the map's other controls' (RouteMap), so it stands in their column as one.
const props = defineProps<{
  /** the way the map faces, in degrees clockwise from north, between -180 and 180 */
  bearing: number;
}>();
const emit = defineEmits<{
  /** dragged round, to this bearing */
  turn: [bearing: number];
  /** pressed, or let go nearly there: back to north */
  north: [];
}>();

/** which way is up, as a letter: the nearest of the four */
const facing = computed(() => (["N", "E", "S", "W"] as const)[(((Math.round(props.bearing / 90) % 4) + 4) % 4)]!);
const FACING_NAME = { N: "north", E: "east", S: "south", W: "west" } as const;
/** facing north, give or take what a finger can't help */
const north = computed(() => Math.abs(props.bearing) < 0.5);

/** an angle as the shorter way round to it, between -180 and 180 */
const halfTurn = (deg: number) => (((deg + 540) % 360) + 360) % 360 - 180;
/** A drag round the dial turns the map with it; a press that never turns it is a press. */
let dialDragged = false;
function onDialDown(e: PointerEvent) {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const angle = (ev: PointerEvent) => (Math.atan2(ev.clientX - cx, cy - ev.clientY) * 180) / Math.PI;
  const from = angle(e);
  const start = props.bearing;
  let now = start;
  dialDragged = false;
  el.setPointerCapture(e.pointerId);
  const move = (ev: PointerEvent) => {
    const by = halfTurn(angle(ev) - from);
    if (!dialDragged && Math.abs(by) < 3) return;
    dialDragged = true;
    // the dial follows the pointer round, and the map turns the other way under it
    now = halfTurn(start - by);
    emit("turn", now);
  };
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    if (dialDragged && Math.abs(now) < NORTH_SNAP) emit("north");
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}
function onDialClick() {
  if (dialDragged) return void (dialDragged = false);
  emit("north");
}
</script>

<template>
  <button
    type="button"
    class="routemap__compass"
    :class="{ 'is-north': north }"
    :aria-label="`Facing ${FACING_NAME[facing]}. Turn the map to face north`"
    title="Face north"
    @pointerdown="onDialDown"
    @click="onDialClick"
  >
    <svg class="routemap__dial" viewBox="-24 -24 48 48" aria-hidden="true" :style="{ rotate: `${-bearing}deg` }">
      <!-- a tick every sixteenth of the way round but north's, which wears the red mark;
           east, south and west longer and darker -->
      <line
        v-for="k in 15"
        :key="k"
        :class="{ 'is-cardinal': k % 4 === 0 }"
        x1="0"
        :y1="k % 4 === 0 ? -15.5 : -16.5"
        x2="0"
        y2="-20"
        :transform="`rotate(${k * 22.5})`"
      />
      <path class="routemap__north" d="M0 -20.6 L2.7 -15.6 Q0 -16.2 -2.7 -15.6 Z" />
    </svg>
    <span class="routemap__facing" aria-hidden="true">{{ facing }}</span>
  </button>
</template>

<style scoped lang="scss">
// THE COMPASS (turnNorth): a round button the bars' size and glass, its dial a ring of ticks with
// north's red mark, turned so the mark stays on north, and the letter for the way up upright in
// its middle. Facing north it folds away on a phone, where two fingers turn the map; where a
// pointer can drag its dial round it stays, as the one sign the map turns at all.
.routemap__compass {
  position: relative;
  display: grid;
  place-items: center;
  width: var(--routemap-button);
  height: var(--routemap-button);
  padding: 0;
  border: 0;
  border-radius: var(--radius-round);
  color: var(--map-control-glyph);
  touch-action: none;
  transition:
    opacity var(--spring-fade-dur) var(--spring-fade),
    scale var(--spring-pop-dur) var(--spring-pop),
    visibility 0s;
}
// Facing north, hidden once it has faded, and shown at once. Not for a mouse, whose compass
// always stands: hidden only where it hides, so nothing here sets the opacity a press dims
// (reset.scss's button:active, which a scoped rule would outrank).
@media not all and (hover: hover) and (pointer: fine) {
  .routemap__compass.is-north {
    opacity: 0;
    scale: 0.6;
    visibility: hidden;
    transition-delay: 0s, 0s, var(--spring-fade-dur);
  }
}
.routemap__dial {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;

  line {
    stroke: var(--map-compass-tick);
    stroke-width: 1;
    stroke-linecap: round;
  }
  .is-cardinal {
    stroke: var(--map-compass-mark);
    stroke-width: 1.2;
  }
}
.routemap__north {
  fill: var(--map-compass-north);
  stroke: var(--map-compass-north);
  stroke-width: 0.6;
  stroke-linejoin: round;
}
</style>
