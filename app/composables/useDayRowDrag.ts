/** Where a dragged place lands: on day `day`, before row `beforeId`, or last. It carries
 *  the day the place left, since createPointerDrag resets the gesture before it commits. */
interface RowDrop {
  from: number;
  day: number;
  beforeId: string | null;
}
/**
 * The slot under the pointer: the day it's over and, among that day's rows, before the
 * first whose middle is below it. The hike's row and the pins and trail end under it are
 * one block, so a place goes above the hike or below its trail end, never between.
 * A folded day takes it last.
 */
function rowDropAt(el: HTMLElement | null, y: number, dragId: string, from: number): RowDrop | null {
  const dayEl = el?.closest<HTMLElement>("[data-plan-day]");
  if (!dayEl) return null;
  const day = Number(dayEl.dataset.planDay);
  const list = dayEl.querySelector<HTMLElement>("[data-day-rows]");
  if (!list) return { from, day, beforeId: null };
  for (const row of list.querySelectorAll<HTMLElement>("[data-entry]")) {
    const id = row.dataset.entry!;
    if (id === dragId) continue;
    const end = list.querySelector<HTMLElement>(`[data-entry-end="${CSS.escape(id)}"]`) ?? row;
    if (y < (row.getBoundingClientRect().top + end.getBoundingClientRect().bottom) / 2) return { from, day, beforeId: id };
  }
  return { from, day, beforeId: null };
}
/**
 * A day's place dragged by its grip, to another spot on its day or to another day
 * (TrailPlanPanel): the gesture, where it would land, and the row lifted under the pointer.
 * `move` is what a drop does: row `id` of day `from`, before row `beforeId` (null: last) on
 * day `to`. The slots are read off the page: a day's [data-plan-day], its [data-day-rows],
 * its rows' [data-entry], and [data-entry-end] on the last row of the hike's block.
 */
export function useDayRowDrag(move: (from: number, id: string, to: number, beforeId: string | null) => void) {
  const rowDrop = shallowRef<RowDrop | null>(null);
  // the day the dragged place left, the row lifted off the page and where the pointer
  // picked it up: the gesture's own, kept off reactivity, the lift's offset written straight
  // onto the row as --drag-dy (useItemDnd's reason: a ref re-rendered the row a pointermove).
  // The pickup is on the page, not the screen: held at the screen's edge the drag scrolls
  // the page under it, and the row's slot moves with the page while the finger stays put.
  let rowFrom = -1;
  let liftedRow: HTMLElement | null = null;
  let liftY = 0;
  const rowDrag = createPointerDrag<RowDrop>({
    copyable: () => false,
    onStart(ev) {
      liftY = ev.clientY + window.scrollY;
    },
    track(ev, el, dragId) {
      liftedRow?.style.setProperty("--drag-dy", `${ev.clientY + window.scrollY - liftY}px`);
      const next = rowDropAt(el, ev.clientY, dragId, rowFrom);
      // Between two days (or off them) the last slot stands, as a gear row keeps its folder
      // over a gap: held at the screen's edge the page scrolls gaps under a still finger, and
      // letting go in one dropped nothing. Escape, or a drag off the top or bottom, still cancels.
      if (!next) return;
      const cur = rowDrop.value;
      if (cur?.day !== next.day || cur?.beforeId !== next.beforeId) rowDrop.value = next;
    },
    target: () => rowDrop.value,
    commit(dragId, to) {
      move(to.from, dragId, to.day, to.beforeId);
    },
    onReset() {
      liftedRow?.style.removeProperty("--drag-dy");
      liftedRow = null;
      rowDrop.value = null;
      rowFrom = -1;
    },
  });
  function startRowDrag(i: number, id: string, ev: PointerEvent) {
    if (ev.button !== 0) return;
    rowFrom = i;
    liftedRow = (ev.currentTarget as HTMLElement).closest("li");
    rowDrag.start(id, ev);
  }
  onBeforeUnmount(() => rowDrag.reset());
  /** the line over a row the dragged place will go before */
  const dropsBefore = (i: number, id: string) => rowDrop.value?.day === i && rowDrop.value.beforeId === id;
  /** the line under a day's last row, its trail end's where the hike is last, for a place
   *  that will go last; or the folded day's heading */
  const dropsLast = (i: number) => rowDrop.value?.day === i && rowDrop.value.beforeId == null;
  return {
    /** the place being dragged, lifted off the page */
    liftedRowId: computed(() => rowDrag.dragId.value),
    startRowDrag,
    dropsBefore,
    dropsLast,
  };
}
