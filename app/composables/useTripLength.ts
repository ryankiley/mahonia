import type { ListSnapshot } from "~~/shared/types";
import { typedLengthM } from "~~/shared/trailDistance";

/**
 * How far the open list's trip goes, for the editor's headline and its food per day.
 *
 * shared/tripLength is the answer, and it cuts days out of a route to give it: several KB
 * that a list with no days has no use for, on a page every visitor downloads. So it's
 * fetched once a list has days, whichever tab is open, and what the days and the trail
 * say as typed stands until it's here, and where it can't be fetched.
 */
export function useTripLength(list: () => ListSnapshot | null | undefined) {
  const measure = shallowRef<(typeof import("~~/shared/tripLength"))["tripLengthM"]>();
  watch(
    () => !!list()?.days?.length,
    async (hasDays) => {
      if (!hasDays || measure.value) return;
      const m = await import("~~/shared/tripLength").catch(() => null);
      if (m) measure.value = m.tripLengthM;
    },
    { immediate: true },
  );
  return computed(() => {
    const of = list() ?? {};
    return (measure.value ?? typedLengthM)(of);
  });
}
