// A pair of colours that follows the device's light or dark mode until someone picks one:
// /trail-spin's line and background. Until then they are the given pair for the device's mode
// and change with it. The first pick, of either colour, fixes BOTH where they stand, and from
// then on the mode is ignored: a red line picked on black stays on black when the phone turns
// light at sunrise. Nothing is remembered, so a fresh page follows the device again.
//
// The mode is read in the browser only. On the server, and on the prerendered page, it is dark,
// which nothing shows: the colours are drawn once the page is running (the stage, the chips).

export interface SchemeColours {
  ink: string;
  ground: string;
}

export function useSchemeColours(look: { light: SchemeColours; dark: SchemeColours }) {
  const dark = ref(true);
  const picked = shallowRef<SchemeColours | null>(null);
  if (import.meta.client) {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => (dark.value = query.matches);
    sync();
    query.addEventListener("change", sync);
    onScopeDispose(() => query.removeEventListener("change", sync));
  }
  const current = computed(() => picked.value ?? look[dark.value ? "dark" : "light"]);
  const ink = computed(() => current.value.ink);
  const ground = computed(() => current.value.ground);
  /** a colour someone chose: it and the other one, as they stand, are fixed from now on */
  const pick = (which: keyof SchemeColours, value: string) => {
    picked.value = { ...current.value, [which]: value };
  };
  return { ink, ground, picked: computed(() => picked.value !== null), pick };
}
