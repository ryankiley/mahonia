import type { Ref } from "vue";
import { normalizeShareCode } from "~~/shared/links";
import { stableJson } from "~~/shared/record";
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
 * that finds the list as it was, or can't be answered, changes nothing on screen.
 *
 * `loaded` is the first answer; the page awaits it.
 */
export function useSharedList(code: Ref<string>) {
  // the request's own fetch on the server, so the read is made in-process and as the
  // visitor (their address is what the read is rate-limited by)
  const ask = useRequestFetch();
  // without the offline shell nothing could open a copy, so none is kept or read
  const keeps = import.meta.client && useOfflineEnabled();

  // When the server last answered, by the clock of whoever asked: set with the answer,
  // so a page rendered on the server carries it in its payload. A page the browser shows
  // again from its own cache (Back to it, or a tab it had put away) knows how old its
  // list is, which can be days, instead of taking it to be now.
  const answeredAt = useState(`shared-list-answered:${code.value}`, () => Date.now());

  const asyncData = useAsyncData<SharedList>(
    () => `shared-list:${code.value}`,
    // its type written out: it reads asyncData, the answer it may replace, which would
    // otherwise make the type circular
    async (): Promise<SharedList> => {
      // The address asked is built from the code as the server reads it, never from the
      // route's own text: a param can hold "../" and a slash, and that would be a request
      // to some other address of this site, made as the visitor. What is no code is no
      // list, said without asking.
      const shareCode = normalizeShareCode(code.value);
      if (!shareCode) return { snapshot: null, missing: "gone" };
      try {
        const { snapshot } = await ask<{ snapshot: ListSnapshot }>(`/api/s/${shareCode}`);
        answeredAt.value = Date.now();
        // An answer the same as the list on screen keeps the object already there, so
        // nothing is drawn again; a copy keeps it too, and loses only its "Offline" line.
        // Compared whole, not by version: the read adds the catalog's current names, the
        // maker's byline and the trail's icon, and none of those moves the version. In
        // key order, because the read adds them in whichever order its lookups finish.
        const now = asyncData.data.value;
        if (now?.snapshot && stableJson(now.snapshot) === stableJson(snapshot))
          return now.keptAt === undefined ? now : { snapshot: now.snapshot };
        return { snapshot };
      } catch (e) {
        const status = statusOf(e);
        if (status === 404 || status === 410) return { snapshot: null, missing: "gone" };
        // A list already on screen stays, as it was: a check on coming back that fails is
        // most often a phone unlocked before its network is up, which is no reason to call
        // the list offline or put a copy in its place. The next return asks again.
        const now = asyncData.data.value;
        if (now?.snapshot && now.snapshot.shareCode === shareCode) return now;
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
  // from another tab or app, back to it from a page it linked to, or a page the browser
  // has just shown from its own cache. Ten minutes, so a glance away (copying a link,
  // checking a message) asks nothing; a list read from the edge cache is at most a
  // couple of minutes old anyway. A device whose clock runs ten minutes fast asks once
  // more on each load, which finds the same list and draws nothing.
  if (import.meta.client) {
    const back = () => {
      const now = shared.value;
      if (
        document.visibilityState === "visible" &&
        asyncData.status.value !== "pending" &&
        now?.snapshot &&
        now.keptAt === undefined &&
        Date.now() - answeredAt.value >= COME_BACK_AFTER_MS
      )
        void asyncData.refresh();
    };
    const off = new AbortController();
    const { signal } = off;
    document.addEventListener("visibilitychange", back, { signal });
    // a page restored from the back/forward cache is shown again without a load
    window.addEventListener(
      "pageshow",
      (e) => {
        if (e.persisted) back();
      },
      { signal },
    );
    // and once the page is up, for a load the browser answered from its cache
    onNuxtReady(back, { signal });
    onScopeDispose(() => off.abort(), true);
  }

  return { shared, loaded: asyncData.then(() => undefined) };
}
