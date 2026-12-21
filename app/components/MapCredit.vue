<script setup lang="ts">
import { IconInfoSimple } from "~/icons/central";
import { SvgIcon } from "~/utils/icon";

// The trip map's credit, in its corner: the names its ground is licensed under, or folded, the (i)
// that opens them again. The map's glass is under it (RouteMap), and when it folds is the map's to
// say too (useMapCredit).
const open = defineModel<boolean>("open", { required: true });
const creditId = useId();
</script>

<template>
  <!-- THE CREDIT, bottom right, and the corner is not a free choice: it is a licence
       requirement — OpenStreetMap's data, OpenMapTiles' schema, OpenFreeMap's tiles and
       Mapterhorn's elevation — so it is the one thing on this map that must never be
       covered, but by a phone's edit bar while a route is being edited (Ryan, 2026-12-21). Open on this browser's first map, then folded to its (i) (useMapCredit says
       when). Every name links to its terms. The breaks fall inside the tags: Vue drops
       whitespace between two elements when it holds a line break, so a name ending one
       line ran into the next ("OpenFreeMap© OpenMapTiles"). -->
  <div class="routemap__attribution" :class="{ 'is-open': open }">
    <!-- Folded, the line is still there at no width, so it can slide open and shut: out of
         reach of a tab and of a screen reader while it is (inert, aria-hidden). -->
    <p :id="creditId" class="routemap__credit" :aria-hidden="!open" :inert="!open">
      <span class="routemap__credit-text"
        ><span
          ><a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer"
          >OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer"
          >© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
          >© OpenStreetMap</a> | <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener noreferrer"
          >© Mapterhorn</a></span
        ></span
      >
    </p>
    <button
      type="button"
      class="routemap__credit-toggle"
      :aria-expanded="open"
      :aria-controls="creditId"
      aria-label="Map credits"
      title="Map credits"
      @click="open = !open"
    >
      <SvgIcon :icon="IconInfoSimple" size="xs" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped lang="scss">
// The credit, as a chip one inset in from its corner as the bars are from theirs, and
// round, so it sits inside the map's rounded corner rather than under it. Its (i) holds the
// corner: open, the names run to its left in the same chip; folded, the (i) is the chip.
.routemap__attribution {
  position: absolute;
  z-index: 1;
  right: calc(var(--routemap-edge) + var(--routemap-inset));
  bottom: calc(var(--routemap-edge) + var(--routemap-inset));
  display: flex;
  align-items: center;
  max-width: calc(100% - 2 * var(--routemap-inset));
  border-radius: var(--radius-pill);
  color: var(--map-foreground-secondary);
}
.routemap.is-expanded .routemap__attribution {
  right: max(var(--clip-r) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-right));
  bottom: max(var(--clip-b) + var(--routemap-inset), var(--routemap-inset) + env(safe-area-inset-bottom));
}
// THE FOLD, and the way back out of it: the line closes up into its (i) and opens out of it
// again, rather than vanishing and appearing (Ryan, 2026-12-08: "add a collapse and reveal
// animation"). A grid track going from its words' width to none (1fr to 0fr, the reveal
// family's way, atoms/controls.scss, turned on its side), with the chip anchored at its right.
// The words hold still against the (i) and the chip's left edge wipes across them: they first
// rode in with the edge, sliding into the (i) as it closed (Ryan: "looks odd to me. a bit slow
// too"). Open on the step spring, shut quicker, as every exit in the app is.
.routemap__credit {
  display: grid;
  grid-template-columns: 1fr;
  margin: 0;
  font-size: calc(10 * var(--px));
  line-height: var(--leading-normal);
  transition: grid-template-columns var(--spring-step-dur) var(--spring-step);

  a {
    color: inherit;
    text-decoration: none;
  }
}
.routemap__attribution:not(.is-open) .routemap__credit {
  grid-template-columns: 0fr;
  transition: grid-template-columns calc(var(--spring-step-dur) * 0.6) var(--spring-step);
}
// One line, clipped as its track closes. Pushed to the track's end (the words in a span of their
// own, or flex would drop the spaces between the links), so what a narrowing track clips is the
// words' START, the side the edge is coming from. The gap before them is part of
// the words (not padding, which a closed track can't take back).
.routemap__credit-text {
  display: flex;
  justify-content: flex-end;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;

  &::before {
    content: "";
    flex: none;
    width: var(--space-2);
  }
}
.routemap__credit-toggle {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: var(--routemap-credit-h);
  height: var(--routemap-credit-h);
  padding: 0;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  // the bars' glyph tone, as it sits in their glass
  color: var(--map-control-glyph);

  // a finger's target around a 20px chip, without the chip growing
  &::after {
    content: "";
    position: absolute;
    inset: calc((var(--routemap-credit-h) - var(--touch-target)) / 2);
  }
}
</style>
