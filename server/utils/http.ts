import { createError, getHeader, getQuery, readRawBody, setHeader, type H3Event } from "h3";
import { READ_EDGE_CACHE_CONTROL } from "../../shared/site";

/**
 * Keep a response out of search results.
 *
 * Every endpoint here wants this: an API response is somebody's list, gear or
 * account, and none of it is a page.
 *
 * A helper rather than a wrapper that sets it for you. The obvious next step —
 * defineApiHandler(action, handler), headers and rate limit together — is a trap
 * this codebase would spring immediately: requireCron (the cron routes' gate)
 * already calls rateLimit("cron") itself, so a wrapper that also called it
 * would charge the same budget twice on every cron request; two catalog
 * endpoints deliberately rate-limit BEFORE setting their cache headers, so a 429
 * is never cached at the edge, which a fixed order would undo; and auth/request
 * rate-limits twice, on two different subjects, at two points in its body. Three
 * separate one-line calls can express all of that. One wrapper can't.
 *
 * The bundles that ARE safe are narrow ones, each over endpoints that share one
 * fixed order and never go near requireCron: openPrivate and requireAccount
 * (authSession.ts) for the endpoints answering with one person's own data, which
 * all set both headers and then rate-limit, and requireEdit (editAuth.ts) for the
 * edit endpoints, which all rate-limit before resolving the capability.
 */
export function setNoIndex(event: H3Event): void {
  setHeader(event, "X-Robots-Tag", "noindex");
}

/** Mark a response as this caller's own data — never held by a shared or edge
 *  cache, never written to disk by the browser. Pairs with setNoIndex on every
 *  endpoint that answers with something belonging to one person. */
export function setPrivate(event: H3Event): void {
  setHeader(event, "Cache-Control", "private, no-store");
}

/** The read views' shared edge window: collapses the burst when a share link
 *  makes the rounds, at the accepted cost of 30 s of staleness on a read-only
 *  surface. One helper because it's one INVARIANT — the pair a crawler fetches
 *  (a list's HTML via /api/s, then its card image via /og) must go
 *  stale together. READ_EDGE_CACHE_CONTROL lives in shared/site.ts, so the
 *  SSR read page (/s) uses this exact window too. */
export function setReadEdgeCache(event: H3Event): void {
  setHeader(event, "Cache-Control", READ_EDGE_CACHE_CONTROL);
}

/** Never held by any cache: the MCP endpoint's answers and the connector's token
 *  responses, each of which is one caller's own. */
export function setNoStore(event: H3Event): void {
  setHeader(event, "Cache-Control", "no-store");
}

/** Five minutes at the edge for the connector's discovery documents: the same for
 *  everyone, and Claude keeps its own copy for about that long anyway. */
export function setBriefEdgeCache(event: H3Event): void {
  setHeader(event, "Cache-Control", "public, max-age=0, s-maxage=300");
}

/** A day of edge cache for the static, same-for-everyone text routes (robots,
 *  llms.txt, the Apple app-site-association) — the daily counterpart of
 *  setReadEdgeCache, and one literal instead of three. */
export function setDailyEdgeCache(event: H3Event): void {
  setHeader(event, "Cache-Control", "public, max-age=0, s-maxage=86400");
}

/** The Bearer token on the request, "" when absent — the one reading of the
 *  Authorization header, shared by the edit-capability and cron gates. The scheme is
 *  matched without regard to case, as RFC 7235 has it: a hand-configured client that
 *  sends "bearer" was read as sending no token at all. */
export function bearerToken(event: H3Event): string {
  const header = getHeader(event, "authorization") || "";
  const m = /^bearer[ \t]+(.*)$/is.exec(header);
  return m ? m[1]!.trim() : "";
}

/**
 * The "that didn't resolve" 404 nearly every endpoint throws.
 *
 * Always the same words, on purpose: a list that was deleted, a snapshot
 * belonging to someone else, and a capability that never existed all have to read
 * identically, or the difference between them becomes an oracle. Only /api/import
 * passes its own message, and only because the thing not found is a LighterPack
 * URL the caller typed rather than anything of ours.
 *
 * Returns rather than throws, like h3's own createError, so the call site keeps
 * its explicit `throw` and reads as the exit it is.
 */
export function notFound(statusMessage = "Not found") {
  return createError({ statusCode: 404, statusMessage });
}

/** What reading a capped response body produced. `body: null` means the response
 *  was empty; `ok: false` means it went past the cap and the caller asked to
 *  reject rather than truncate. Two outcomes rather than one nullable Buffer,
 *  because "nothing came back" and "too much came back" are different answers
 *  and /api/import has to tell a caller which one it hit. */
type CappedBody = { ok: true; body: Buffer | null } | { ok: false; reason: "oversize" };

/**
 * Read an OUTBOUND fetch's response body up to `maxBytes`, cancelling the stream
 * past it — the counterpart of readJsonBodyCapped, which does the same job for a
 * body somebody sent US.
 *
 * The cancel is the point. `await res.text()` runs to completion first and only
 * then lets you measure it, so a cap applied afterwards bounds what gets PARSED
 * and not what gets read: a third party answering with a few gigabytes holds the
 * function until the platform kills it, whatever the check says. Pulling chunks
 * and calling `reader.cancel()` at the cap is what actually stops the read.
 *
 * `onOversize` decides what hitting the cap MEANS, and the callers want opposite
 * things. An image or a CSV over the cap is a REJECT: half a file is useless.
 * HTML over the cap is a TRUNCATE, because only <head> is ever read and it's at
 * the very start — rejecting instead lost every site whose homepage is bigger
 * than the cap, which is most modern ones.
 *
 * Lived in trailFavicon.ts, which is where the streaming was first needed. Moved
 * here when /api/import turned out to have the same problem and a weaker guard.
 */
export async function readResponseCapped(
  res: Response,
  maxBytes: number,
  onOversize: "reject" | "truncate",
): Promise<CappedBody> {
  const reader = res.body?.getReader();
  if (!reader) return { ok: true, body: null };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const remaining = maxBytes - total;
    if (value.byteLength > remaining) {
      // Do not retain an entire oversized network chunk. A subarray is only a
      // view, so keeping one would keep the chunk's whole backing ArrayBuffer
      // alive until Buffer.concat runs. Copy just the prefix instead.
      if (onOversize === "truncate" && remaining > 0) {
        const prefix = new Uint8Array(remaining);
        prefix.set(value.subarray(0, remaining));
        chunks.push(prefix);
      }
      // stop pulling either way — we have what we need, or we've decided we don't want it
      await reader.cancel();
      if (onOversize === "reject") return { ok: false, reason: "oversize" };
      total = maxBytes;
      break;
    }
    total += value.byteLength;
    chunks.push(value);
  }
  return { ok: true, body: total ? Buffer.concat(chunks) : null };
}

/**
 * The JSON a service we ask answered with (weather, places), and until when the answer
 * holds: its Expires, or null when it says none. Throws on a failed, oversized or empty
 * answer, naming the service, so a route can answer 502 rather than cache a part.
 */
export async function readServiceJson(res: Response, service: string, maxBytes: number): Promise<{ json: unknown; expires: number | null }> {
  if (!res.ok) throw new Error(`${service} answered ${res.status}`);
  const read = await readResponseCapped(res, maxBytes, "reject");
  if (!read.ok || !read.body) throw new Error(`${service}’s answer was unreadable`);
  const expires = Date.parse(res.headers?.get("expires") ?? "");
  return { json: JSON.parse(read.body.toString("utf8")), expires: Number.isNaN(expires) ? null : expires };
}

/** What a service we ask answered, or a 502 saying what is unavailable: awaited before the
 *  route sets a cache header, so a failure is never cached. */
export const orUnavailable = <T>(answer: Promise<T>, statusMessage: string): Promise<T> =>
  answer.catch(() => {
    throw createError({ statusCode: 502, statusMessage });
  });

/** A body field that should be an array: the elements `guard` admits, capped.
 *  Anything else — absent, a string, an object — reads as empty, and the handler's
 *  own "nothing to do" early-out answers it. Eight handlers wrote this filter. */
export function arrayOf<T>(v: unknown, guard: (x: unknown) => x is T, cap?: number): T[] {
  const out = Array.isArray(v) ? v.filter(guard) : [];
  return cap === undefined ? out : out.slice(0, cap);
}

/** a row-shaped element: an object (an array is one too, as the handlers always
 *  allowed; the repo's sanitize is what judges the shape) */
export const isObjectLike = (x: unknown): x is object => !!x && typeof x === "object";

/** One query-string value, capped: the first where it was repeated, "" where absent. */
export function queryString(event: H3Event, name: string, max: number): string {
  const raw = getQuery(event)[name];
  return (Array.isArray(raw) ? raw[0] : (raw ?? "")).toString().slice(0, max);
}

/**
 * Read a JSON body with a hard size cap on the ACTUAL bytes received rather
 * than the client-supplied Content-Length. A header-only check is bypassable by
 * omitting Content-Length or using chunked transfer-encoding, which then lets
 * an oversized body be buffered + JSON-parsed; reading the raw body and
 * measuring it closes that. Rejects with 413 past `maxBytes`; falls back to
 * `{}` on missing/malformed JSON so every handler validates its own fields
 * uniformly. (On Vercel a ~4.5 MB platform limit backstops the buffering
 * itself; this makes the per-endpoint cap authoritative.)
 */
export async function readJsonBodyCapped<T>(event: H3Event, maxBytes: number): Promise<T> {
  const raw = await readRawBody(event, false).catch(() => undefined); // Buffer | undefined
  if (raw && raw.length > maxBytes)
    throw createError({ statusCode: 413, statusMessage: "Payload too large" });
  if (!raw || raw.length === 0) return {} as T;
  try {
    return JSON.parse(raw.toString("utf8")) as T;
  } catch {
    return {} as T;
  }
}

/**
 * One line of someone's text, safe to show or mail: control characters and the
 * invisible formatting ranges (zero-width, bidi overrides, the ideographic space)
 * collapse to ordinary spaces, runs of whitespace fold to one, and the result is
 * trimmed and capped. Line breaks are controls, so what comes back cannot start a
 * paragraph of its own wherever it lands.
 */
export function cleanLine(raw: string, max: number): string {
  return (
    raw
      // C0/C1 controls, zero-width + word joiner, bidi embedding/overrides and
      // isolates, the ideographic space and BOM. Written as escapes on purpose:
      // the literal characters are invisible in source, and several are outright
      // invalid inside a regex literal.
      .replace(
        /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\u3000\uFEFF]/g,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max)
  );
}
