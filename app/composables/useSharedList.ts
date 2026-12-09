import type { Ref } from "vue";
import { normalizeShareCode } from "~~/shared/links";
import type { ListSnapshot } from "~~/shared/types";

const COME_BACK_AFTER_MS = 10 * 60_000;

/**
 * What a share link has to show: the list, or why there is none.
 *
 * `keptAt` marks the list as this device's copy (app/utils/sharedListCopy.ts), shown
 * because the server couldn't be reached. Without a list, `missing` says which of three
 * things happened, and they are not the same thing to a reader: the server says the
 * list is gone; the server couldn't be reached and this device holds no copy; or the
 * server answered with a failure.
 */
export type SharedList =
  | { snapshot: ListSnapshot; keptAt?: number }
  | { snapshot: null; missing: "gone" | "offline" | "failed" };

/**
 * The list behind a share link (/s/{code}), for the page.
 *
 * With a connection this is the server's answer and nothing else: rendered on the
 * server and carried in the page, as it always was. In the browser the answer is also
 * kept on the device, so that the same link opens with no connection, where the page
 * arrives as the service worker's client-only shell (config/pwa.ts) and asks for the
 * list itself. A copy stands in only when the server gave no answer at all or a
 * failure, never for a 404, which drops it: a deleted list, or one whose link was
 * changed, must not go on opening from a device that once saw it.
 *
 * A page left open asks again when the reader comes back to it after a while, so a tab
 * kept for days doesn't go on showing the list as it was when it opened. Only then: a
 * reader with the page in front of them isn't having the list change under them, and a
 * link going round doesn't turn every open tab into a steady stream of reads. A check
 * that can't be answered takes nothing off the screen, and one that finds the list as
 * it was leaves the page untouched.
 *
 * `loaded` is the first answer; the page awaits it.
 */
export function useSharedList(code: Ref<string>) {
  // the request's own fetch on the server, so the read is made in-process and as the
  // visitor (their address is what the read is rate-limited by)
  const ask = useRequestFetch();
  // without the offline shell nothing could open a copy, so none is kept or read
  const keeps = import.meta.client && useOfflineEnabled();

  // when the server last answered this page; on the server, and on a page hydrated from
  // its HTML, that is now
  let answeredAt = Date.now();

  const asyncData = useAsyncData<SharedList>(
    () => `shared-list:${code.value}`,
    // its type written out: it reads asyncData, the answer it may replace, which would
    // otherwise make the type circular
    async (): Promise<SharedList> => {
      try {
        const { snapshot } = await ask<{ snapshot: ListSnapshot }>(`/api/s/${code.value}`);
        answeredAt = Date.now();
        // A list that hasn't changed (every write moves its version) keeps the object
        // already on screen, so nothing is drawn again; a copy keeps it too, and loses
        // only its "Offline" line.
        const now = asyncData.data.value;
        if (now?.snapshot && now.snapshot.shareCode === snapshot.shareCode && now.snapshot.version === snapshot.version)
          return now.keptAt === undefined ? now : { snapshot: now.snapshot };
        return { snapshot };
      } catch (e) {
        const status = statusOf(e);
        if (status === 404 || status === 410) return { snapshot: null, missing: "gone" };
        // A list already on screen stays on it. Where the device keeps copies it reads
        // as one from now, dated by the answer it came in, so the page says it may be
        // out of date and asks until it hears; where nothing is kept, it stays as it is.
        const now = asyncData.data.value;
        if (now?.snapshot && now.snapshot.shareCode === normalizeShareCode(code.value))
          return keeps && now.keptAt === undefined ? { snapshot: now.snapshot, keptAt: answeredAt } : now;
        const copy = keeps ? await readSharedList(code.value) : null;
        if (copy) return copy;
        // no status is no answer: the request never reached the server
        return { snapshot: null, missing: import.meta.client && status === undefined ? "offline" : "failed" };
      }
    },
  );
  const shared = asyncData.data;

  if (keeps) {
    // What the device holds follows what the server last said. Kept once the page is
    // up and the browser idle: a list is a few hundred KB to write at its largest.
    watch(
      shared,
      (now) => {
        if (!now) return;
        const { snapshot } = now;
        if (snapshot && now.keptAt === undefined) onNuxtReady(() => void keepSharedList(snapshot));
        else if (!snapshot && now.missing === "gone") void dropSharedList(code.value);
      },
      { immediate: true },
    );
  }
  // Ask again while the answer is a stand-in or a failure, so the page opens the list
  // (or trades the copy for it) once the connection is back, as the editor does.
  const unanswered = computed(() => {
    const now = shared.value;
    return !!now && (now.snapshot ? now.keptAt !== undefined : now.missing !== "gone");
  });
  useRetryWhile(unanswered, () => void asyncData.refresh());

  // Coming back to the page, ten minutes or more since the server last answered it:
  // from another tab or app, or back to it from a page it linked to. Ten minutes, so a
  // glance away (copying a link, checking a message) asks nothing; a list read from the
  // edge cache is at most a couple of minutes old anyway.
  if (import.meta.client) {
    const back = () => {
      const now = shared.value;
      if (
        document.visibilityState === "visible" &&
        now?.snapshot &&
        now.keptAt === undefined &&
        Date.now() - answeredAt >= COME_BACK_AFTER_MS
      )
        void asyncData.refresh();
    };
    document.addEventListener("visibilitychange", back);
    // a page restored from the back/forward cache is shown again without a load
    useWindowEvent("pageshow", (e) => {
      if (e.persisted) back();
    });
    onScopeDispose(() => document.removeEventListener("visibilitychange", back), true);
  }

  return { shared, loaded: asyncData.then(() => undefined) };
}
