import { defineEventHandler } from "h3";
import { requireAccount } from "../../utils/authSession";
import { claimLists, listClaimedLists } from "../../utils/claimRepo";
import { arrayOf, readJsonBodyCapped } from "../../utils/http";
import { CLAIMED_LIST_CAP } from "../../../shared/types";

// Attach the lists this browser holds to the signed-in account, so they're there
// on the next device too.
//
// The client posts the edit tokens from its local "Your lists" registry. They're
// resolved and dropped — only (user, list) is stored, so this endpoint receives
// capabilities but never records them. See server/utils/claimRepo.ts.
//
// Idempotent: claiming an already-claimed list is a no-op, so the client can call
// this on every sign-in and after every list it creates without bookkeeping.
// Returns the account's full claimed set so the caller can render immediately
// without a second round-trip.
export default defineEventHandler(async (event) => {
  const { user, db } = await requireAccount(event, "list-claim");

  const body = await readJsonBodyCapped<{ editTokens?: unknown }>(event, 64_000);
  const editTokens = arrayOf(body?.editTokens, (t): t is string => typeof t === "string", CLAIMED_LIST_CAP);

  const claimed = await claimLists(db, user.id, editTokens);
  // No gear moves here: a list never adds to My Gear on its own (app/composables/useVault.ts).
  return { claimed, lists: await listClaimedLists(db, user.id) };
});
