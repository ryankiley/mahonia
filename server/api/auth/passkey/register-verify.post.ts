import { defineEventHandler } from "h3";
import { requireAccount } from "../../../utils/authSession";
import { cleanPasskeyLabel, existingCredentialIds, savePasskey } from "../../../utils/credentialRepo";
import { canSendEmail, sendPasskeyAddedNotice } from "../../../utils/email";
import { isUniqueViolation } from "../../../utils/db";
import { readJsonBodyCapped } from "../../../utils/http";
import { overSubjectLimit } from "../../../utils/rateLimit";
import { requirePasskeyRoom, takeChallenge, verifyPasskeyRegistration } from "../../../utils/passkeys";

// Step 2 of adding a passkey: verify what the authenticator produced and store
// the public key.
//
// The challenge is redeemed (and destroyed) before verification, so a replayed
// response has nothing to match against. Origin and RP ID are re-derived from THIS
// request rather than trusted from the body (verifyPasskeyRegistration) — they're
// the binding that makes a passkey unphishable, so they can't come from the caller.
export default defineEventHandler(async (event) => {
  const { user, db } = await requireAccount(event, "passkey");

  const body = await readJsonBodyCapped<{ flowId?: unknown; response?: unknown; label?: unknown }>(
    event,
    32_000,
  );
  const stored = await takeChallenge(body?.flowId);
  // a challenge that isn't ours, has expired, or belongs to a different account
  if (!stored || stored.userId !== user.id) return { ok: false as const, reason: "expired" as const };

  const verified = await verifyPasskeyRegistration(
    event,
    body?.response,
    stored.challenge,
    "[passkey register]",
  );
  if (!verified) return { ok: false as const, reason: "invalid" as const };

  // The cap again, counted now: register-options checked it when this ceremony was
  // opened, and others opened beside it may have been saved since.
  requirePasskeyRoom((await existingCredentialIds(db, user.id)).length);

  // Cleaned HERE, once, for both readers. The stored copy was always cut to 60,
  // but the notice below mailed the label as it arrived: up to the whole 32 KB
  // body, line breaks and all, to an address nobody need have proved they hold.
  const label = typeof body?.label === "string" ? cleanPasskeyLabel(body.label) || null : null;
  try {
    // stamped from the session as it was checked above, so a claim landing during the
    // ceremony leaves this key worthless (claimUnverifiedAccount)
    await savePasskey(db, { userId: user.id, ...verified, label, unproven: user.unproven });
  } catch (e) {
    // the unique index on credential_id — this key is already registered, which is
    // a no-op rather than an error worth showing
    if (isUniqueViolation(e)) return { ok: true as const, duplicate: true };
    // Any other failure saved nothing, and must not read as a key that was kept: the
    // answer a registration that didn't go through gets, logged as one is
    // (verifyPasskeyRegistration).
    // The driver's reason only: the wrapped error carries the insert's values, the
    // key's label among them.
    const why = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.name) : "unknown";
    console.error("[passkey register] the key was not saved", why);
    return { ok: false as const, reason: "invalid" as const };
  }

  // Tell the owner. Best-effort and never allowed to fail the registration it rode
  // in on: a passkey that saved but whose notice didn't send is a strictly better
  // outcome than the reverse.
  //
  // Without the key's name while the address is unproven: the name is sixty characters
  // of the signer's choosing, and on an account made by passkey signup nobody has shown
  // the address is theirs, so this was a way to mail a stranger a line of your own from
  // Mahonia's address. And within what one address is mailed in an hour, which adding a
  // key and removing it again, over and over, otherwise had no ceiling on.
  if (canSendEmail() && !(await overSubjectLimit("auth-mail-to", user.email).catch(() => true))) {
    await sendPasskeyAddedNotice(user.email, user.unproven ? null : label).catch((e) => console.error("[passkey notice]", e));
  }

  return { ok: true as const };
});
