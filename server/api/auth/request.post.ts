import { createError, defineEventHandler } from "h3";
import {
  findOrCreateUser,
  mailMagicLink,
  markAskingBrowser,
  normalizeEmail,
  sweepExpiredAuth,
} from "../../utils/authSession";
import { useDb } from "../../utils/db";
import { canSendEmail } from "../../utils/email";
import { readJsonBodyCapped, setNoIndex } from "../../utils/http";
import { rateLimit, rateLimitPair, rateLimitSubject } from "../../utils/rateLimit";

// Ask for a sign-in link.
//
// THE RESPONSE NEVER VARIES. A malformed address, an unknown one, a known one and
// a provider hiccup all return the same `{ ok: true }`, because a response that
// differed would turn this endpoint into a "does this person use Mahonia?" oracle
// — and since requesting a link for an unknown address also CREATES the account,
// that oracle would be exact. The user learns whether it worked from their inbox,
// which is the only place that can tell them safely. Real failures are logged
// server-side, not returned.
//
// Two rate limits, deliberately: per-IP stops one machine spraying addresses,
// per-EMAIL stops a distributed pool mailbombing one person's inbox. Neither
// alone is sufficient. The per-email one is counted by the minute and by the hour,
// and a third counts one client's asks for one address (RATE_LIMITS "auth-mail-from").
//
// What this endpoint doesn't say, passkey signup does: it refuses an address that has
// an account (signup-options), because it makes the account and signs the person in on
// the spot, and no answer to that can read the same for an address that is taken.
export default defineEventHandler(async (event) => {
  setNoIndex(event);
  await rateLimit(event, "auth-request");

  // A deploy with no mail credentials can't sign anyone in, and the cheerful
  // `{ ok: true }` below would leave them waiting on a message that was never
  // going to be sent (exactly what a preview deployment without the key does).
  // Safe to answer honestly: it's the same answer for every address, so it says
  // nothing about whether an account exists. Checked before the account lookup,
  // so a misconfigured deploy doesn't quietly create users either.
  if (!canSendEmail()) {
    console.error("[auth request] RESEND_API_KEY is not set — sign-in is unavailable");
    throw createError({ statusCode: 503, statusMessage: "Sign-in is unavailable" });
  }

  const body = await readJsonBodyCapped<{ email?: unknown }>(event, 2_000);
  const email = normalizeEmail(body?.email);
  // Bail AFTER the per-IP limit has already been consumed, so scanning for the
  // validity rule costs the scanner the same budget as a real request.
  if (!email) return { ok: true };

  // This client's asks for this address first, by the hour: a stranger asking for
  // someone else's link runs out here, before spending any of what the address's owner
  // may ask for below. Then the address's own budgets, by the minute and by the hour.
  await rateLimitPair(event, "auth-mail-from", email);
  await rateLimitSubject("auth-request", email);
  await rateLimitSubject("auth-mail-to", email);

  try {
    const db = await useDb();
    const user = await findOrCreateUser(db, email);
    // Only where a link is about to exist. Set any earlier and an ask that mailed
    // nothing (a mistyped address, a throttled one) would replace the nonce the
    // previous, still-good link is waiting for.
    await mailMagicLink(event, db, user.id, email, { browserHash: markAskingBrowser(event) });
    // Opportunistic housekeeping on a rare, tightly-limited path: keeps expired
    // sessions and spent links from accumulating without needing a cron of their
    // own. Never allowed to fail the sign-in it rode in on.
    await sweepExpiredAuth(db).catch(() => {});
  } catch (e) {
    console.error("[auth request]", e);
  }

  return { ok: true };
});
