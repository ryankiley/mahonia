import type { Redis } from "@upstash/redis";
import type { H3Event } from "h3";
import { createError, getRequestHeader, getRequestIP } from "h3";
import { sha256Hex } from "./tokens";

/**
 * Resolve the client IP for rate limiting.
 *
 * NOT `getRequestIP(event, { xForwardedFor: true })`: that returns the LEFTMOST
 * `X-Forwarded-For` entry, which is client-supplied and trivially spoofable. A
 * client can rotate the header to land in a fresh bucket on every request
 * (defeating the limit entirely), or pin a victim's IP to get the victim limited.
 *
 * This app deploys on Vercel, so trust only the headers Vercel's edge sets — and
 * which it overwrites on any client-supplied copy:
 *   1. `x-vercel-forwarded-for` — Vercel's canonical real-client-IP header.
 *   2. `x-real-ip` — also set by Vercel's proxy.
 *   3. socket remote address (bare `getRequestIP`, no XFF) — last resort, never
 *      client-controlled; this is what dev/PGlite (no edge in front) falls to.
 *
 * Residual: a request sent straight to the `*.vercel.app` origin (bypassing the
 * edge) could forge these headers, but that's a pre-existing platform exposure
 * and out of scope here — the fix that matters is no longer trusting the
 * leftmost XFF. Returns undefined when nothing resolves so callers fall back.
 */
export function getClientIp(event: H3Event): string | undefined {
  const vercel = getRequestHeader(event, "x-vercel-forwarded-for");
  if (vercel) return vercel.split(",")[0]!.trim();
  const real = getRequestHeader(event, "x-real-ip");
  if (real) return real.trim();
  return getRequestIP(event);
}

/**
 * The unit a rate limit should actually count: one CUSTOMER, not one address.
 *
 * Keying on the whole IP is right for IPv4, where an address is scarce and shared. It
 * is close to meaningless for IPv6: a residential connection is routed a /64, so a
 * script can bind a different source address per request and mint a fresh bucket every
 * time. Every limit here — sign-in links and the anonymous feedback endpoint
 * that opens PUBLIC issues — was bypassable that way by anyone with an ordinary
 * dual-stack connection.
 *
 * So IPv6 collapses to its /64, which is the smallest block an ISP hands to a single
 * subscriber. IPv4 is kept whole (a /64 has no meaning there, and truncating would
 * bucket a whole carrier-grade NAT together). IPv4-mapped v6 is unwrapped first, or
 * "::ffff:1.2.3.4" would be scoped as though it were v6.
 *
 * Cost: two devices behind one home router already shared a bucket on IPv4 and now do
 * on IPv6 too. That is the intended reading of "one client".
 */
export function rateLimitScope(ip: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(":")) return ip; // IPv4, or anything else we can't parse — as-is
  const bare = ip.split("%")[0]!; // drop a scope id ("fe80::1%eth0")
  const halves = bare.split("::");
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  // expand the "::" run so the first four hextets are the real ones
  const gap = halves.length > 1 ? Math.max(0, 8 - head.length - tail.length) : 0;
  const full = [...head, ...Array<string>(gap).fill("0"), ...tail];
  const prefix = full
    .slice(0, 4)
    .map((h) => (h || "0").toLowerCase().replace(/^0+(?=.)/, ""))
    .join(":");
  return `${prefix}::/64`;
}

type Bucket = { count: number; resetAt: number };

// The subset of Nitro's `useStorage("kv")` API the limiter touches. Prod binds
// it to Upstash Redis, dev to an in-memory driver (both in nuxt.config.ts);
// tests inject a Map-backed fake.
export interface KvStorage {
  getItem: <T>(key: string) => Promise<T | null>;
  setItem: <T>(key: string, value: T, opts?: { ttl?: number }) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  /** The store's atomic commands: there when it is Upstash (useKv attaches them),
   *  absent on the in-memory driver (dev, and a deploy without Upstash). A caller
   *  without them reads then writes, which two concurrent requests can both get
   *  through; each caller says what that costs it. */
  atomic?: KvAtomic;
}

/**
 * The three things a read then a write can't do safely. Each is one command, or one
 * transaction, on the server, so two callers landing together are put in an order
 * rather than both reading the state from before either wrote.
 *
 * A key goes to Redis exactly as given, where getItem/setItem's goes through
 * unstorage's normalizeKey first (a "/" becomes ":", a run of ":" becomes one). A key
 * written one way and read the other (a challenge, a replay claim) must be one that
 * leaves unchanged: letters, digits and single colons.
 */
export interface KvAtomic {
  /** Count one hit in a fixed window; the count after it. */
  hit: (key: string, windowS: number) => Promise<number>;
  /** Read a value and delete it in one step: of two callers, one gets it. */
  take: <T>(key: string) => Promise<T | null>;
  /** Write a value only where none is: of two callers, one gets true. */
  claim: <T>(key: string, value: T, ttlS: number) => Promise<boolean>;
}

/** KvAtomic over the Upstash client behind the kv mount. Exported so a test can run
 *  it over a fake client. */
export function upstashAtomic(redis: Pick<Redis, "multi" | "getdel" | "set">): KvAtomic {
  return {
    // INCR makes the key at 1 when it's absent, and EXPIRE NX gives it a TTL only
    // when it has none: the hit that opens a window sets when it ends, and the rest
    // leave that alone. One MULTI, so nothing lands between the two, in one round
    // trip where the get/set path takes two.
    hit: async (key, windowS) => (await redis.multi().incr(key).expire(key, windowS, "NX").exec())[0],
    take: <T>(key: string) => redis.getdel<T>(key),
    claim: async (key, value, ttlS) => (await redis.set(key, value, { nx: true, ex: ttlS })) === "OK",
  };
}

/**
 * Whether a SHARED KV store is configured — the same two env vars nuxt.config.ts
 * tests when it picks a driver, so the two can't disagree.
 *
 * One answer, two callers that do opposite things with it, and that difference
 * is the whole point: passkeys (requirePasskeysConfigured) REFUSE without shared
 * KV, because a ceremony split across two instances can't complete; rate limiting
 * (useKv, below) keeps serving, because a limit counted per instance is degraded
 * rather than broken and refusing would take the whole site down over a throttle.
 */
export function sharedKvConfigured(): boolean {
  if (process.env.NODE_ENV !== "production") return true; // dev's in-memory KV is one process
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

// Warn ONCE per instance, not once per request: the fallback is a standing
// condition, and a line per request would bury the incident it's reporting.
let warnedAboutStore = false;

/**
 * The shared KV store (Upstash in prod, in-memory in dev — see nuxt.config.ts),
 * as the narrow KvStorage surface. Confines the one unavoidable `as unknown as`
 * cast over Nitro's loosely-typed `useStorage` to a single auditable spot, instead
 * of repeating it at every call site. (`useStorage` is a Nitro auto-import.)
 *
 * AND SAYS SO WHEN THE STORE ISN'T SHARED. Without Upstash, nuxt.config falls
 * back to the in-memory driver and every budget below silently becomes per warm
 * serverless instance — a number Vercel scales with load. Tolerating that is a
 * deliberate choice (see sharedKvConfigured — degrade, where passkeys refuse);
 * tolerating it in silence was
 * not. Nothing in a response differs, so a log line is the only place this can
 * surface, and the endpoints it protects are the ones that most need it:
 * `feedback` opens PUBLIC issues anonymously, `auth-request` sends mail to
 * addresses the caller names, `catalog-correct` writes the catalog everyone reads.
 */
export function useKv(): KvStorage {
  if (!warnedAboutStore && !sharedKvConfigured()) {
    warnedAboutStore = true;
    console.error(
      "[rate-limit] no shared KV configured (KV_REST_API_URL / KV_REST_API_TOKEN) — every budget is now per serverless instance, not global",
    );
  }
  const kv = useStorage("kv") as unknown as KvStorage;
  // the mount's own driver, for the client behind it: unstorage's API has no INCR,
  // GETDEL or SET NX, and the upstash driver hands its client out (getInstance)
  const { driver } = useStorage().getMount("kv");
  if (driver.name !== "upstash" || !driver.getInstance) return kv;
  return { ...kv, atomic: upstashAtomic(driver.getInstance() as Redis) };
}

/**
 * Fixed-window counter against a SHARED store. Returns true when the request is
 * over the limit. Clock + storage are injected so it's pure and unit-testable —
 * and, crucially, instance-independent: backing this with one shared Upstash
 * counter (not a per-process Map) is what makes the limit hold globally across
 * Vercel's serverless instances instead of per-instance.
 *
 * Concurrency: on Upstash the count is one atomic INCR (KvAtomic.hit), so a burst is
 * counted request by request, and of fifty sent at once against a budget of five,
 * five pass. The window is then the server's clock, not `now`. The path for a store
 * without atomics is a get then a set, and that is NOT ±1 at the boundary: every
 * request of a burst can read the same count before any of them writes, and all of
 * them pass. It serves only the in-memory driver, dev and a deploy without Upstash,
 * where the budget is per instance already and useKv has said so in the log.
 */
export async function consumeRateLimit(
  storage: KvStorage,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<boolean> {
  if (storage.atomic) {
    // Counted under keys of their own. The get/set path stores a {count, resetAt}
    // object under `key`, and so did every build before this one: an INCR on one of
    // those, still inside its window at a deploy, would throw rather than count.
    return (await storage.atomic.hit(`n:${key}`, Math.ceil(windowMs / 1000))) > limit;
  }
  const existing = await storage.getItem<Bucket>(key);
  const bucket: Bucket =
    !existing || existing.resetAt <= now
      ? { count: 1, resetAt: now + windowMs }
      : { count: existing.count + 1, resetAt: existing.resetAt };
  // TTL bounds the key to the remaining window, for a store that honours one.
  // unstorage's memory driver (the only one this path serves now) ignores it, which
  // is why a lapsed bucket is judged by its resetAt above rather than by being gone.
  const ttl = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  await storage.setItem(key, bucket, { ttl });
  return bucket.count > limit;
}

// Per-IP request budgets, all on a fixed 1-minute window — the whole throttle
// policy in one reviewable table (endpoints used to hardcode their own numbers).
const WINDOW_MS = 60_000;
const RATE_LIMITS = {
  // editor write path — every keystroke batch lands here, so it's the roomiest
  "mutate": 300,
  "create": 30,
  "import": 20,
  // editor read/poll paths
  "snapshots": 120,
  // the live-sync editor poll + full-snapshot fetch — hit ~20/min per open editor,
  // so a roomy budget; gates the unauthenticated DB lookup any bearer string triggers
  "poll": 180,
  // owner-only, rare: whole-list delete + edit-token rotation
  "delete": 20,
  "rotate": 20,
  // the public read view (/s) — edge-cached, so origin hits are rare; a generous
  // per-IP cap bounds cache-busted floods
  "public-read": 120,
  // the MCP endpoint (/mcp). Its traffic arrives from a handful of fixed addresses:
  // every claude.ai user of the connector leaves Anthropic's one published range, so a
  // per-address budget is one bucket for all of them, and a single busy user would lock
  // the rest out. So the per-address "mcp" is only the flood guard for the endpoint as
  // a whole (ten a second, and it spends before the body is read, so a malformed flood
  // costs a parse and nothing more), and what is fair is counted per LIST, by the
  // capability the call carries: reads by the share code (rateLimitSubject), the
  // roomy one; adds and trip changes by the edit hash, the create + mutate budgets'
  // order of magnitude. create_list carries no capability yet: it spends the write
  // budget per ACCOUNT when the call carries a bearer, and per address only when it
  // doesn't, where every claude.ai user shares it. The My Gear tools spend the same two
  // budgets per ACCOUNT, by the access token's owner, and a create_list that files its list under
  // an account spends that account's "list-claim" as the browser's claim does.
  "mcp": 600,
  "mcp-read": 120,
  "mcp-write": 30,
  // What a call has the server fetch for it, counted one at a time: a map file by its
  // link (gpx_url, up to ten a call), the ground's heights under a drawn line. Per
  // account, or per address with none, and apart from "mcp-write" because that one is
  // per list and a list is free to make: without this the only ceiling on what one
  // address could have fetched, and had read, was the flood guard above, times ten. A
  // route is set a few times in a trip's life, a file or a handful of them at a time.
  "mcp-reach": 30,
  // heavier / abuse-prone writes
  "restore": 30,
  // catalog: autocomplete search is per-keystroke; corrections are rare writes
  "catalog-search": 240,
  "catalog-match": 30, // one request per import, every row's name in it
  "catalog-use": 60,
  // one address counts one row as used once an hour: the count ranks the search, and
  // without this a loop could put any row at the top of its tier
  "catalog-use-row": 1,
  "catalog-correct": 20,
  // trail-link favicon lookup — the ONE endpoint that fetches a caller-named third-party
  // host, so it's the tightest public budget here. A real editor asks once per link it
  // adds, and the per-host cache means most asks never leave the origin at all.
  "trail-favicon": 30,
  // a trip day's place search, which asks Photon (komoot's free OpenStreetMap search) on
  // every miss. The client waits for three letters and a pause, and the edge answers the
  // same words near the same place for a day, so a person typing a hotel's name spends a
  // handful; this caps what one address can make us ask of a service we're asked to be
  // fair to.
  "place-search": 60,
  // a trip day's typical conditions, ten calls to Open-Meteo's archive on every miss. A
  // trip asks once per dated day when its Trip tab opens, and the edge answers the same
  // point and date for a month, so a long trip spends a few dozen; this caps what one
  // address can make us ask of a free service.
  "conditions": 60,
  // the forecast where a trip day ends, for the days within nine of today: three calls to
  // weather.gov inside the US, or one to MET Norway, on a miss, and the edge keeps each
  // answer until it expires
  "forecast": 60,
  // what a trip day that's over had, one call to Open-Meteo's archive on a miss, a past
  // day's answer kept at the edge for a month
  "past-weather": 60,
  // vault: capture is a debounced background write from an open editor (one per few
  // seconds at worst); search is per-keystroke, like the catalog's, so it carries the
  // same order of budget. Capture and a hand-typed add (gear-write) are the two
  // endpoints that can MINT a gear, so between them these budgets cap how fast rows
  // can be conjured from nothing. Minting itself is idempotent per account — one
  // gear per user, enforced by the index — so what they bound is the writes.
  "vault-capture": 60,
  "vault-search": 240,
  "vault-read": 120,
  "vault-write": 60,
  // --- the optional account layer ---------------------------------------------
  // Sign-in is the tight one: it sends mail, and the same action is limited BOTH
  // per-IP and per-email (see rateLimitSubject) because neither alone stops both
  // a sprayer and a mailbomber.
  // Anonymous and it writes to a PUBLIC issue tracker, so this is the tightest
  // bucket in the app — the same figure as sign-in, for the same reason: there is
  // no account gate in front of it, and each request has an outward-facing effect.
  "feedback": 5,
  "auth-request": 5,
  // Mail to one address, counted over an HOUR (WINDOWS below), which the minute's
  // budgets above can't bound: five a minute, every minute, was 7,200 sign-in mails a
  // day to anyone whose address is known, from one machine, each one spending the link
  // before it and the person's own asks refused as over the address's budget.
  // "from" is one client asking for one address, so a stranger runs out of their own
  // five before touching what the address's owner may ask for; "to" is everything sent
  // to the address, links and notices, whoever asked, which is what a pool of machines
  // meets. "signup-to" is accounts made for one address, each of which mails it.
  "auth-mail-from": 5,
  "auth-mail-to": 20,
  "auth-signup-to": 3,
  "auth-verify": 20,
  "auth-me": 120,
  "passkey": 30,
  // Its own bucket, far tighter than "passkey": every other passkey route needs a
  // session first, so they're gated by already having an account. This one is
  // reachable by anyone and writes a row in `users`.
  "passkey-signup": 5,
  "account": 30,
  // the account takeout reads every claimed list in full in one request, the most a
  // single call here can cost; nobody needs it twice a minute
  "account-export": 5,
  "list-claim": 60,
  // --- the connector's OAuth endpoints -----------------------------------------
  // authorize is a page load plus one fetch of the client's metadata document, and a
  // consent click; token is one exchange and then a refresh an hour at most; revoke
  // is rarer still. register writes a row for anyone who asks, so it gets the
  // sign-in budget.
  "oauth-authorize": 30,
  "oauth-token": 60,
  "oauth-revoke": 30,
  "oauth-register": 5,
  // the cron routes' gate (see requireCron) — throttled against brute force
  "cron": 30,
} as const satisfies Record<string, number>;

export type RateLimitAction = keyof typeof RATE_LIMITS;

/** the budgets counted over longer than the minute */
const WINDOWS: Partial<Record<RateLimitAction, number>> = {
  "auth-mail-from": 3_600_000,
  "auth-mail-to": 3_600_000,
  "auth-signup-to": 3_600_000,
  "catalog-use-row": 3_600_000,
};

/**
 * Per-IP rate limit for a public mutating endpoint, with the budget looked up
 * from RATE_LIMITS. Backed by Nitro's `useStorage("kv")` — Upstash Redis in prod
 * (shared across every serverless instance), in-memory in dev. Throws 429 once
 * the window's limit is exceeded.
 */
export async function rateLimit(event: H3Event, action: RateLimitAction): Promise<void> {
  const ip = getClientIp(event) || "unknown";
  // scoped, not raw — see rateLimitScope: a raw v6 address is one of 2^64 a single
  // subscriber can send from, so the budget has to be per /64
  await enforce(`rl:${action}:${rateLimitScope(ip)}`, action);
}

/** The shared tail of both limiters: one consume, one 429 — a single place for
 *  the status line, so the two keyings can't drift in how they refuse. */
async function enforce(key: string, action: RateLimitAction): Promise<void> {
  if (await spend(key, action)) throw createError({ statusCode: 429, statusMessage: "Too many requests" });
}

/** one hit against a budget: whether it is now over */
const spend = (key: string, action: RateLimitAction) =>
  consumeRateLimit(useKv(), key, RATE_LIMITS[action], WINDOWS[action] ?? WINDOW_MS, Date.now());
const subjectKey = (action: RateLimitAction, subject: string) => `rl:${action}:s:${sha256Hex(subject)}`;

/**
 * Limit by a SUBJECT rather than by IP — the same budget, keyed on who the request
 * is about instead of where it came from.
 *
 * Exists for sign-in: a per-IP limit stops one machine spraying many addresses,
 * but not a distributed pool mailbombing one person's inbox. The subject is hashed
 * so the KV store never holds a raw email.
 */
export async function rateLimitSubject(action: RateLimitAction, subject: string): Promise<void> {
  await enforce(subjectKey(action, subject), action);
}

/** rateLimitSubject for a caller that goes on either way, doing less: a hit against the
 *  subject's budget, and whether that put it over. For mail that rides on something
 *  that has already happened, which must not fail for want of a notice. */
export function overSubjectLimit(action: RateLimitAction, subject: string): Promise<boolean> {
  return spend(subjectKey(action, subject), action);
}

/** Limit one client's requests ABOUT one subject: the address's scope and the subject
 *  together, so what a stranger spends asking about someone is the stranger's own. */
export async function rateLimitPair(event: H3Event, action: RateLimitAction, subject: string): Promise<void> {
  await rateLimitSubject(action, pairOf(event, subject));
}
/** rateLimitPair for a caller that goes on either way (overSubjectLimit). */
export function overPairLimit(event: H3Event, action: RateLimitAction, subject: string): Promise<boolean> {
  return overSubjectLimit(action, pairOf(event, subject));
}
const pairOf = (event: H3Event, subject: string) => `${rateLimitScope(getClientIp(event) || "unknown")}|${subject}`;
