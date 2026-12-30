import { defineEventHandler } from "h3";
import { requireCron } from "../../../utils/auth";
import { useDb } from "../../../utils/db";
import { reapUnusedAccounts } from "../../../utils/authSession";
import { purgeDeletedLists, reapAbandonedLists } from "../../../utils/listRepo";
import { reapUnusedClients } from "../../../utils/oauthClients";
import { refreshStaleFavicons } from "../../../utils/trailFavicon";
import { setNoIndex } from "../../../utils/http";

// Nightly list-maintenance job (registered in vercel.json). Four stages:
//   1. REAP  — soft-delete abandoned lists (<= 1 item, no trip, untouched for
//              LIST_REAP_STALE_DAYS; see reapAbandonedLists in
//              server/utils/listRepo.ts) so the table
//              can't be padded indefinitely with contentless rows.
//   2. PURGE — hard-delete rows soft-deleted past LIST_PURGE_GRACE_DAYS (+ their
//              snapshots and the claims accounts held on them) to reclaim the
//              storage; the grace window keeps a reap reversible until then.
//   3. FAVICONS — re-fetch trail-link favicons older than a month, oldest first and
//              batch-capped (see server/utils/trailFavicon.ts). Rides along here
//              rather than as its own vercel.json entry because it IS list
//              maintenance by any reasonable reading of the name — NOT for want of
//              cron budget. (It used to be: Hobby allowed two cron jobs per team and
//              both were spoken for. That cap was lifted in Jan 2026 — per-project
//              limits are now 100 on every plan — so splitting this out is available
//              if it ever earns its own entry.)
//   4. ACCOUNTS — drop the accounts nobody ever got into and the app registrations
//              nothing came of (reapUnusedAccounts, reapUnusedClients): rows anyone
//              can have made by asking, with nothing behind them a month on.
// Scheduling: what Hobby still constrains is FREQUENCY, not count — once a day, and
// Vercel may fire the job anywhere inside the scheduled hour. So the 20-minute gap
// from corroborate-catalog in vercel.json is a nicety, not a guarantee: both jobs can
// land at once. Harmless today (they touch different tables, and the shared "cron"
// rate-limit budget is 30/min against two requests), but don't add work here that
// assumes the catalog job has already finished.
// Auth: requireCron, Bearer $CRON_SECRET (Vercel sends it; a manual run sends the
// same); rate-limited, 404 otherwise.
export default defineEventHandler(async (event) => {
  setNoIndex(event);
  await requireCron(event);

  const db = await useDb();
  const reaped = await reapAbandonedLists(db);
  const purged = await purgeDeletedLists(db);
  // outbound fetches to third-party hosts — never let a slow or dead one fail the
  // whole maintenance run, which is what keeps the reap/purge above meaningful
  const favicons = await refreshStaleFavicons(db).catch((e) => {
    console.warn("[cron] favicon refresh failed", (e as Error).message);
    return { checked: 0, updated: 0 };
  });
  // each on its own: a failure here must not cost the run what the stages above did
  const unused = {
    accounts: await reapUnusedAccounts(db).catch(() => -1),
    clients: await reapUnusedClients(db).catch(() => -1),
  };
  const result = { ...reaped, ...purged, favicons, unused };
  console.log("[cron] reap-lists", JSON.stringify(result));
  return { ok: true, ...result };
});
