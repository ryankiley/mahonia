import { onMounted, ref, watch, type Ref } from "vue";

// A choice this device remembers: one of a few values, kept in localStorage under `key`.
//
// Read back when the page mounts (a prerendered or server-rendered page has no storage, so it
// renders `initial` and the remembered choice arrives with the browser), saved whenever it
// changes, and set by a pick that hands over a raw string (a menu's key, a tab's) and is kept
// only when `read` makes one of the choices of it; anything else is ignored. /trail-spin's video
// shape, length and reveal are remembered this way, and My Gear's tab; each had its own copy of
// the read on mount, the check and the write.
export function useRememberedChoice<T extends string | number>(
  key: string,
  initial: T,
  read: (raw: string) => T | null,
): readonly [Ref<T>, (raw: string) => void] {
  const value = ref(initial) as Ref<T>;
  const pick = (raw: string) => {
    const v = read(raw);
    if (v !== null) value.value = v;
  };
  onMounted(() => pick(recall(key) ?? ""));
  watch(value, (v) => remember(key, String(v)));
  return [value, pick];
}
