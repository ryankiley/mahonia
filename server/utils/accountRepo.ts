// Deleting an account — the one operation here that destroys data across several
// tables at once, so it lives in a repo function rather than in the route handler.
// A route can only be exercised by booting a server; this can be driven directly
// against a throwaway database, which is what a delete this irreversible warrants.

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  authTokens,
  credentials,
  listClaims,
  listSnapshots,
  lists,
  sessions,
  users,
  vaults,
} from "../db/schema";
import { accessTokenRevocations } from "./accessTokens";
import { atomically, type Db } from "./db";
import { vaultContentDeletes } from "./vaultRepo";

interface AccountDeletion {
  /** lists soft-deleted — 0 unless `deleteLists` was asked for */
  listsDeleted: number;
  /** whether a vault was found and removed */
  vaultDeleted: boolean;
}

/**
 * Delete `userId` and everything that exists only because of it.
 *
 * GOES, ALWAYS: the account row, its sessions and pending sign-in links, its
 * passkeys, the access tokens its connectors hold and the apps that signed in
 * through the connector, its claims, and its vault with every item in it. A vault has exactly one owner, so none of that is
 * shared — it's gone in the strong sense rather than soft-deleted, because no link
 * remains that could bring it back and nobody else could miss it.
 *
 * STAYS BY DEFAULT: the lists. A list belongs to its EDIT LINK, not to the account;
 * a claim only ever added a bookmark on top. Deleting the account drops the
 * bookmark and leaves the list open to anyone holding the link, including you.
 * Taking someone's lists away as a side effect of closing an account would be the
 * most destructive thing this could do by accident, so it has to be asked for.
 *
 * `deleteLists` opts into removing them, and only the ones this account claimed.
 * Soft-delete, exactly as the owner pressing Delete on each one, so the nightly
 * purge reclaims them after the usual grace rather than vanishing them mid-read.
 */
export async function deleteAccount(
  db: Db,
  userId: number,
  opts: { deleteLists?: boolean } = {},
): Promise<AccountDeletion> {
  const now = new Date();
  // ONE transaction (atomically): before, this was ten requests in a row, and a
  // failure partway left an account half-closed — its vault emptied, say, with the
  // account still signed in. Every statement is built before the first runs, so
  // what one needs from another is a subquery, and the order below is what makes
  // each subquery still find its rows.
  const [listsGone, , , vaultGone] = await atomically(db, (d) => {
    const theirVault = d.select({ id: vaults.id }).from(vaults).where(eq(vaults.userId, userId));
    const claimed = d.select({ id: listClaims.listId }).from(listClaims).where(eq(listClaims.userId, userId));
    return [
      // The lists, when asked: the ones this account claimed, so this runs before the
      // claims go below. `isNull(deletedAt)` so a re-run can't re-stamp — and
      // re-count — a list that was already deleted. The number returned has to mean
      // what it says. Not asked, it matches nothing, so every result keeps its place.
      d
        .update(lists)
        .set({ deletedAt: now, updatedAt: now })
        .where(opts.deleteLists ? and(inArray(lists.id, claimed), isNull(lists.deletedAt)) : sql`false`)
        .returning({ id: lists.id }),
      // The vault, children first: they are found through the vault row, and nothing
      // cascades here, so removing the row before its contents would strand them as
      // rows nothing can reach.
      ...vaultContentDeletes(d, theirVault),
      d.delete(vaults).where(eq(vaults.userId, userId)).returning({ id: vaults.id }),
      // Any list still bylined to this account loses the byline. Otherwise the read
      // views would resolve a name for a row that's gone — and worse, `users.id` is a
      // serial, so a later account could inherit the id and find its name on a
      // stranger's list.
      d.update(lists).set({ authorUserId: null }).where(eq(lists.authorUserId, userId)),
      // The same for the changes it made to lists: a recovery point remembers which
      // account made it, and the point outlives the account, as the list does.
      d.update(listSnapshots).set({ editorUserId: null }).where(eq(listSnapshots.editorUserId, userId)),
      // everything keyed on the account; the account row itself goes last
      d.delete(listClaims).where(eq(listClaims.userId, userId)),
      d.delete(credentials).where(eq(credentials.userId, userId)),
      // every token and connected app, and the codes not yet traded for one
      ...accessTokenRevocations(d, userId),
      d.delete(authTokens).where(eq(authTokens.userId, userId)),
      d.delete(sessions).where(eq(sessions.userId, userId)),
      d.delete(users).where(eq(users.id, userId)),
    ];
  });

  return { listsDeleted: listsGone.length, vaultDeleted: vaultGone.length > 0 };
}
