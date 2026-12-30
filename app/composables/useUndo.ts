import { computed, ref, type Ref } from "vue";

/** What the bar says happened, and how to take it back. */
export interface UndoOffer {
  /** what happened to `label`; "Removed" when left out, the common case */
  verb?: string;
  label: string;
  /** said after the label: " to Kitchen", " out of Cook kit" */
  tail?: string;
  restore: () => unknown;
}

/**
 * The undos on offer, for the list editor and My Gear alike — the timer behind
 * UndoBar. Each had its own (useGearList's, and a useToast holding an object on /gear),
 * and only the editor's held still while you pointed at it.
 *
 * 10s: the full notice → reach → tap loop has to fit, including on mobile. `hold`
 * pauses it while the bar is pointed at or holds focus (someone reading it, or reaching
 * for the button, shouldn't race the clock); `release` restarts the FULL window rather
 * than the remainder, which is cheap and never surprises.
 *
 * THEY STACK. Three things removed in a row are three bars, the newest in front, and Undo
 * takes back the front one and brings the next forward. Only ever the newest, so each
 * restore meets the list as its own removal left it. One clock for all of them, wound by
 * every offer and every Undo: working back through a run never races it.
 *
 * Each offer gets an id, the bar's key: a second removal is a new bar arriving, not the
 * words changing in the one that's up.
 *
 * No lifecycle hooks, so the list's controller (not a component) can own one: a page
 * that does calls `clear` on unmount.
 */
export function useUndo<T extends UndoOffer = UndoOffer>() {
  /** oldest first */
  const stack = ref([]) as Ref<(T & { id: number })[]>;
  const pending = computed(() => stack.value.at(-1) ?? null);
  let offered = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // the restore still on its way: My Gear's wait on the server, and a kit busy saving turns
  // the next change away
  let landing: Promise<unknown> | null = null;
  function arm() {
    clearTimeout(timer);
    timer = setTimeout(() => (stack.value = []), 10_000);
  }
  function offer(u: T) {
    stack.value = [...stack.value, { ...u, id: ++offered }];
    arm();
  }
  function hold() {
    clearTimeout(timer);
  }
  function release() {
    if (pending.value) arm();
  }
  function clear() {
    clearTimeout(timer);
    stack.value = [];
  }
  /** Take it back. The bar goes FIRST, so a restore that offers an undo of its own keeps it.
   *  One pressed while another is still landing goes after it. */
  function take() {
    const u = pending.value;
    if (!u) return;
    stack.value = stack.value.slice(0, -1);
    if (stack.value.length) arm();
    else clearTimeout(timer);
    const back = landing ? landing.then(u.restore) : u.restore();
    if (!(back instanceof Promise)) return back;
    const mine = (landing = back.catch(() => {}).then(() => {
      if (landing === mine) landing = null;
    }));
    return back;
  }
  return { stack, pending, offer, hold, release, clear, take };
}
