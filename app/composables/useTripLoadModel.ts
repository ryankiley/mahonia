import type { PersonSelection } from "~~/shared/people";
import type { ListSnapshot, TripDay } from "~~/shared/types";
import { walkerLoad, type WalkerLoad } from "~~/shared/tripLoad";
import { burnDownMg, descentIsDistinct } from "~~/shared/tripPlan";
import {
  heightUnitFor,
  heightValue,
  resolveDistanceUnit,
  routeLengthM,
} from "~~/shared/trailDistance";
import type { ComputedRef, Ref } from "vue";

interface TripLoadModelInput {
  snapshot: Readonly<Ref<ListSnapshot>>;
  /** the person chip picked; the walker carries that person's pack (shared/tripLoad.ts) */
  selection: Readonly<Ref<PersonSelection>>;
  days: Readonly<ComputedRef<(TripDay | null)[]>>;
}

/**
 * The trip-wide weight and walker inputs behind the planning view.
 *
 * This is deliberately separate from itinerary allocation: it answers how much the
 * walker carries and which units the panel speaks, without knowing about a route,
 * waypoint, map, or piece of panel markup.
 */
export function useTripLoadModel({ snapshot, selection, days }: TripLoadModelInput) {
  const distanceUnit = computed(() => resolveDistanceUnit(snapshot.value.trailDistanceUnit));
  const ascentUnit = computed(() => heightUnitFor(distanceUnit.value));
  const totalDistanceM = computed(() => days.value.reduce((sum, day) => sum + (day?.distanceM ?? 0), 0));
  const headlineM = computed(() => routeLengthM(snapshot.value.trailDistanceM, [totalDistanceM.value]));
  const routeDescentDiffers = computed(() =>
    descentIsDistinct(snapshot.value.trailAscentM, snapshot.value.trailDescentM),
  );
  const totalAscentM = computed(() => days.value.reduce((sum, day) => sum + (day?.ascentM ?? 0), 0));

  // One walker's pack, not every pack on a group list; water stays carried but uneaten.
  //
  // The old answer kept while it's the same four numbers. The load reads every row of the
  // list, so any edit to the gear works it out again, a name, a note or a tick in Packing as
  // much as a weight, and a new object each time was a change to everything after it: the
  // pack on each day, each day's hours and burn, and the plan drawn again, hidden behind Gear
  // or Packing as it stays once opened. Most gear edits leave the walker's pack as it was.
  const load = computed<WalkerLoad>((was) => {
    const next = walkerLoad(snapshot.value, selection.value);
    const same =
      was && was.carriedMg === next.carriedMg && was.burnableMg === next.burnableMg && was.people === next.people && was.kcal === next.kcal;
    return same ? was : next;
  });
  // the count by itself, as the days are a new array on every edit that adds or moves one
  const dayCount = computed(() => days.value.length);
  const packMg = computed(() => burnDownMg(load.value.carriedMg, load.value.burnableMg, dayCount.value));

  // The walker is device-local rather than part of a shared/exportable list snapshot.
  const body = useBodyWeight(snapshot.value.displayUnit);
  const bodyUnit = body.unit;
  const bodyG = body.value;
  const bodyIsDefault = body.isDefault;

  const routeHeight = (metres: number | undefined) =>
    metres == null ? "" : heightValue(metres, distanceUnit.value);

  return {
    ascentUnit,
    bodyG,
    bodyIsDefault,
    bodyUnit,
    distanceUnit,
    headlineM,
    load,
    packMg,
    routeDescentDiffers,
    routeHeight,
    totalAscentM,
  };
}
