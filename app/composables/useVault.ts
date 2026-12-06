// The vault's two client jobs: saving the gear in a list when you ask it to, and
// offering it back the next time you build one.
//
// Only when you ask. A list holds gear; it doesn't put any in My Gear on its own. A
// list can be a wishlist, a trip with borrowed gear, a friend's list you're helping
// with, or a setup you're pricing out, and none of those are what you own. So gear
// reaches My Gear by a press: a row's Save to My Gear, or a whole list's through the
// ⋯ menu's chooser (captureChosen). Both go through the shared capture rules
// (shared/vault: identity, worthiness), so a row saved alone and one saved with its
// list land the same.

import type { Folder, Item } from "~~/shared/types";
import type { VaultCapture, VaultEntry, VaultGearKey } from "~~/shared/vault";

// shared/vault loads DYNAMICALLY and ONCE. A failed chunk fetch (offline before the SW
// cached it) is NOT remembered: the memo clears itself on rejection so the next press
// retries. A cached rejection would switch the row's "Save to My Gear" off for the
// page until a reload.
let vaultModule: Promise<typeof import("~~/shared/vault")> | undefined;
const loadVault = () =>
  (vaultModule ??= import("~~/shared/vault").catch((e: unknown) => {
    vaultModule = undefined;
    throw e;
  }));

/** Why a hand press did or didn't land. Each value is a different thing for the
 *  row to SAY: a row to finish, a removal to undo on /gear, a full vault to make
 *  room in, a request worth retrying.
 *
 *  EXPORTED because it is part of captureOne's public answer, and because the union
 *  was otherwise spelled out by hand wherever that answer travels — the controller's
 *  saveItemToVault and the row's test both restated it, so a sixth result would have
 *  narrowed silently at one hop and kept compiling at the other. */
export type CaptureOneResult = "saved" | "unworthy" | "removed" | "full" | "nested" | "failed";

/** What adding a list's chosen gear came to: the keys My Gear now holds, how many of
 *  the chosen it didn't take, and whether that was for want of room. A key you removed
 *  on /gear stays removed (capture never resurrects a tombstone), which is the other
 *  way one doesn't land. `failed` is a request that never answered. */
export interface CaptureChosenResult {
  landed: VaultGearKey[];
  missed: number;
  full: boolean;
  failed: boolean;
}

/**
 * Save gear from the open list into My Gear, on a press.
 *
 * The shared vault module is imported DYNAMICALLY, so the code that folds a list
 * into capture rows is downloaded only when a save actually happens — the same
 * treatment the offline catalog cache gets, and for the same reason (the editor's
 * bundle is budgeted).
 */
export function useVaultCapture() {
  const { vaultFetch } = useVaultAccess();

  /**
   * Save the rows ticked in the chooser.
   *
   * New gear only: the chooser offers what My Gear doesn't hold yet, so this sends no
   * `overwriteWeight`. A piece My Gear holds at another weight keeps its own row's
   * Save, which is the one act that replaces a weight. Sent in the endpoint's batch
   * size, so a long list isn't cut short by the server's cap.
   */
  async function captureChosen(caps: VaultCapture[]): Promise<CaptureChosenResult> {
    const result: CaptureChosenResult = { landed: [], missed: 0, full: false, failed: false };
    if (!import.meta.client || !caps.length) return result;
    let max: number;
    try {
      max = (await loadVault()).VAULT_CAPTURE_MAX;
    } catch {
      return { ...result, missed: caps.length, failed: true };
    }
    for (let i = 0; i < caps.length; i += max) {
      const batch = caps.slice(i, i + max);
      try {
        const res = await vaultFetch<{ keys?: VaultGearKey[]; full?: boolean }>("/api/vault/capture", {
          method: "POST",
          body: { items: batch },
        });
        result.landed.push(...(res?.keys ?? []));
        result.full ||= !!res?.full;
      } catch {
        // what went before stays saved; what's left is reported as missed
        result.failed = true;
        break;
      }
    }
    const landed = new Set(result.landed.map(([k]) => k));
    result.missed = caps.filter((c) => !landed.has(c.normKey)).length;
    return result;
  }

  /**
   * Bank ONE row, because its own button was pressed.
   *
   * It goes through captureFromList, so the identity and worthiness rules in
   * shared/vault are the SAME ones the chooser uses. Passing the whole list
   * alongside is what lets isVaultWorthy see that a row has children — a group is a
   * container, not gear, and one row on its own can't tell.
   *
   * Reports WHY it didn't work, not just that it didn't. The two failures need
   * different words — a row with no weight is something you can fix on the row, a
   * missing vault is something you fix by signing in — and a single boolean would
   * make the caller guess, which is how you end up telling someone to add a weight
   * to a row that already has one.
   */
  async function captureOne(
    item: Item,
    allItems: Item[],
    folders: Folder[],
  ): Promise<{ result: CaptureOneResult; landed: VaultGearKey[] }> {
    const nothing: VaultGearKey[] = [];
    if (!import.meta.client) return { result: "failed", landed: nothing };
    // A GROUP row is the one container that is gear: pressed, it is offered as a
    // KIT — its children as the parts — which the chooser never does (a group is a
    // heading to it, see isVaultWorthy). Its own chunk, loaded on the press
    // (useVaultGroup): one gesture on one row, off the editor's first load.
    if (allItems.some((i) => i.parentId === item.id)) {
      try {
        const { captureGroup } = await import("./useVaultGroup");
        return await captureGroup(vaultFetch, item, allItems, folders);
      } catch {
        return { result: "failed", landed: nothing };
      }
    }
    let caps: VaultCapture[];
    let landed: VaultGearKey[];
    let full = false;
    try {
      const { captureFromList } = await loadVault();
      caps = captureFromList([item], folders);
      if (!caps.length) return { result: "unworthy", landed: nothing };
      const res = await vaultFetch<{ keys?: VaultGearKey[]; full?: boolean }>(
        "/api/vault/capture",
        // Pressing Save says this row's weight should replace the unpinned one
        // already there; a weight you fixed on /gear is pinned and stays.
        { method: "POST", body: { items: caps, overwriteWeight: true } },
      );
      landed = res?.keys ?? [];
      full = !!res?.full;
    } catch {
      // the chunk fetch failed (offline before the SW cached it), or the request did
      return { result: "failed", landed: nothing };
    }
    // The press said "this gear is mine" and the vault either took it or didn't.
    // It DIDN'T when the row is gear you removed on /gear: capture never
    // resurrects a tombstone, so the write lands on a row that stays put away.
    //
    // Its OWN answer, not "failed" — the two need different words. A failure is
    // worth retrying and this is not: pressing again will do exactly as little,
    // for as long as the removal stands. And a FULL vault is not that either:
    // there is nothing in the removed list to find, so the same message would
    // have you looking forever.
    if (!landed.some(([k]) => k === caps[0]?.normKey))
      return { result: full ? "full" : "removed", landed: nothing };
    // The landed keys go back to the CALLER rather than into a shared cache. My
    // Gear has this gear now, which is what stops a duplicate of it further down
    // the same list from still offering to save it — and the caller is the open
    // list, whose answer dies with it, so a response that outlives the list (or
    // the account that sent it) writes into state that is already gone.
    return { result: "saved", landed };
  }

  return { captureChosen, captureOne };
}

// ---------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------

/**
 * Debounced, abortable autocomplete against your own gear. The same shape as
 * useCatalogSearch (results / search / clear) — the two are one scaffold now,
 * useDebouncedSearch — so the item input drives both from one keystroke with no
 * special-casing.
 *
 * Ranking happens on the server (shared/vault.ts), so nothing here needs the
 * trigram code — this composable is a fetch and a timer.
 */
export function useVaultSearch() {
  const { hasVault, vaultFetch } = useVaultAccess();
  // the timer / abort / stale-guard scaffold (and the 140ms) is useDebouncedSearch's,
  // shared with the catalog search — see its header
  return useDebouncedSearch<VaultEntry>(
    async (q, signal) => {
      const res = await vaultFetch<{ results: VaultEntry[] }>("/api/vault/search", {
        query: { q },
        signal,
      });
      return res.results || [];
    },
    {
      // With no vault there is nothing to search — skip the round trip entirely
      // rather than asking the server on every keystroke for a guaranteed [].
      ready: () => hasVault.value,
    },
  );
}
