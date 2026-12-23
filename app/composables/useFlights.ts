import type { Ref } from "vue";
import { flightClockOn, flightMinutes, formatFlightMinutes, isFlightRow, landingsByDay } from "~~/shared/flights";
import type { TripDay } from "~~/shared/types";
import { loadZones, zoneOf } from "./useZones";

/** A trip's flights as both its pages read them: the landings each day opens with, and how long
 *  each flight takes. The zones load on a trip that has a flight. */
export function useFlights(days: Readonly<Ref<readonly (TripDay | null)[]>>, startDate: () => string | undefined) {
  const flies = computed(() => days.value.some((d) => d?.entries?.some(isFlightRow)));
  onMounted(() => watch(flies, (f) => f && void loadZones(), { immediate: true }));
  const landings = computed(() => landingsByDay(days.value));
  /** what day `i`'s flights are read with */
  const flightClock = (i: number) => flightClockOn(startDate(), i, zoneOf.value);
  /** how long each flight takes, by its id, said ("10 hr 15 min") and in hours for the clock drawn
   *  beside it; one whose times and places don't say isn't here */
  const travels = computed(
    () =>
      new Map(
        days.value.flatMap((d, i) =>
          (d?.entries ?? []).filter(isFlightRow).flatMap((f) => {
            const m = flightMinutes(f, flightClock(i));
            return m == null ? [] : [[f.id, { text: formatFlightMinutes(m), hours: m / 60 }] as const];
          }),
        ),
      ),
  );
  return { landings, flightClock, travels };
}
