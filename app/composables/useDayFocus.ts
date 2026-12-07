/**
 * The day picked in the chips under the route map (DayKey), by index, for the map, the
 * profile beside it and the days listed below; null is every day. Every visit starts on all of them and nothing keeps
 * a pick (Ryan, 2026-12-07: "it'll come pre filtered to all days right?"), and a pick goes
 * back to all of them once its day is gone. The editor's Trip tab and the share page's
 * both hold one.
 */
export function useDayFocus(dayCount: () => number) {
  const focusDay = ref<number | null>(null);
  watch(dayCount, (n) => {
    if (focusDay.value != null && focusDay.value >= n) focusDay.value = null;
  });
  return focusDay;
}
