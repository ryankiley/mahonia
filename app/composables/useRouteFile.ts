import type { Ref } from "vue";
import type { LatLon } from "~~/shared/routeCodec";

type GpxImpl = ReturnType<typeof import("~/composables/useGpxImport")["useGpxImport"]>;

/**
 * A route read out of a file, as RouteFileField draws it: the header's trail panel
 * (ListHead) and, on a trip of several trails with no route yet, the Trip tab
 * (TrailPlanPanel), whose map also takes one dropped on it or picked in its tools. Held by the
 * component the field is in and not by the field, which can be put away while a file is still
 * being read or an offer still stands.
 *
 * The whole reader (file sniffing, the dialects, the pin offer) is useGpxImport, and it
 * loads on the CLICK that needs it, not with the page: with the polyline and profile
 * geometry it decodes a route through, it rode the editor's first load, ~2.5 KB brotli for
 * every visitor to a list nobody imports into. So this is a facade: the state the field
 * reads, and its verbs, over an implementation that is fetched the first time a file is
 * chosen. Nothing here names that module statically: a type-only import is safe, a value
 * is not, and would drag it back onto the first load without a word said. The notices are
 * writable, because "No thanks" and "OK" are assignments.
 */
export function useRouteFile() {
  const c = useGearList();
  const impl = shallowRef<GpxImpl | null>(null);
  const loading = ref(false);
  // The implementation is built after an `await`, outside setup, where a watcher it
  // creates (it drops a stale pin offer when the list changes under it) would belong to
  // no component and outlive this one. A scope made HERE, in setup, nests in the
  // component's own and is disposed with it; the lazy build runs inside that scope.
  const scope = effectScope();
  // read here, in setup: the lazy build below runs after an await, where a Nuxt composable
  // has lost its instance and reads an empty config
  const origins = {
    trailOrigin: useRuntimeConfig().public.mapStyleOrigin,
    elevationOrigin: useRuntimeConfig().public.mapElevationOrigin,
  };
  async function load(): Promise<GpxImpl> {
    if (impl.value) return impl.value;
    loading.value = true;
    try {
      const { useGpxImport } = await import("~/composables/useGpxImport");
      // a second change event during the fetch lands here too; the first build wins
      return (impl.value ??= scope.run(() => useGpxImport(c, origins))!);
    } finally {
      loading.value = false;
    }
  }
  // one of the reader's notices, null until the reader is loaded
  const notice = <T>(of: (from: GpxImpl) => Ref<T | null>) =>
    computed<T | null>({
      get: () => (impl.value ? of(impl.value).value : null),
      set: (v) => {
        if (impl.value) of(impl.value).value = v;
      },
    });
  return reactive({
    error: computed<string>({
      get: () => impl.value?.gpxError.value ?? "",
      set: (v) => {
        if (impl.value) impl.value.gpxError.value = v;
      },
    }),
    busy: computed(() => loading.value || (impl.value?.gpxBusy.value ?? false)),
    snapping: computed(() => impl.value?.gpxStage.value === "snapping"),
    /** the pins the file also carried, offered */
    pending: notice((from) => from.pending),
    /** the typed distance a file's own took the place of (useGpxImport says when) */
    replaced: notice((from) => from.replaced),
    /** what became of the file's line: snapped, with the file's own a tap away, or kept as it was */
    snapped: notice((from) => from.snapped),
    /** whether there's anything to say about a file, an error or a notice */
    said: computed(() => !!(impl.value?.gpxError.value || impl.value?.pending.value || impl.value?.replaced.value || impl.value?.snapped.value)),
    // the <input>'s files are still there after the await: nothing has cleared them, and
    // the reader clears the input itself, once it has the file
    choose: async (e: Event, into?: (line: LatLon[]) => Promise<void>) => (await load()).onGpx(e, into),
    /** a file already in hand: dropped on the map, or picked in its tools */
    open: async (file: File) => (await load()).openFile(file),
    confirmPins: () => impl.value?.confirmPins(),
    keepTyped: () => impl.value?.keepTyped(),
    keepFileLine: () => impl.value?.keepFileLine(),
  });
}

export type RouteFileState = ReturnType<typeof useRouteFile>;
