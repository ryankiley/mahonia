import type { H3Event } from "h3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { consumeRateLimit, overSubjectLimit, rateLimitPair, rateLimitScope, rateLimitSubject, getClientIp, useKv } from "../server/utils/rateLimit";
import { memoryKv, upstashKv } from "./helpers/kv";

// Minimal duck-typed H3 event: getClientIp only reads request headers + the
// socket address through h3's accessors (event.node.req.headers / socket).
function fakeEvent(headers: Record<string, string>, remoteAddress = "203.0.113.7"): H3Event {
  return {
    node: { req: { headers, socket: { remoteAddress } } },
    context: {},
  } as unknown as H3Event;
}

describe("getClientIp — trusted-header IP derivation (anti-spoof)", () => {
  it("prefers Vercel's header and IGNORES a spoofed X-Forwarded-For", () => {
    const event = fakeEvent({
      "x-forwarded-for": "1.2.3.4", // attacker-supplied — must be ignored
      "x-vercel-forwarded-for": "9.9.9.9",
    });
    expect(getClientIp(event)).toBe("9.9.9.9");
  });

  it("does NOT trust a lone client X-Forwarded-For (falls back to the socket)", () => {
    // The old code returned "1.2.3.4" here — that was the bucket-bypass hole.
    const event = fakeEvent({ "x-forwarded-for": "1.2.3.4" }, "203.0.113.7");
    expect(getClientIp(event)).toBe("203.0.113.7");
  });

  it("uses x-real-ip when present and there's no Vercel header", () => {
    expect(getClientIp(fakeEvent({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
  });

  it("takes the first hop of a multi-value Vercel header, trimmed", () => {
    expect(getClientIp(fakeEvent({ "x-vercel-forwarded-for": "9.9.9.9, 10.0.0.5" }))).toBe("9.9.9.9");
  });

  it("falls back to the socket address when no trusted header is set", () => {
    expect(getClientIp(fakeEvent({}, "198.51.100.2"))).toBe("198.51.100.2");
  });
});

describe("consumeRateLimit — shared-store fixed-window counter", () => {
  it("allows up to the limit, then reports over", async () => {
    const kv = memoryKv();
    const hit = () => consumeRateLimit(kv, "rl:create:ip", 2, 60_000, 0);
    expect(await hit()).toBe(false); // 1st
    expect(await hit()).toBe(false); // 2nd (== limit)
    expect(await hit()).toBe(true); // 3rd (over)
  });

  it("resets once the window elapses", async () => {
    const kv = memoryKv();
    expect(await consumeRateLimit(kv, "k", 1, 1_000, 0)).toBe(false); // count 1
    expect(await consumeRateLimit(kv, "k", 1, 1_000, 500)).toBe(true); // count 2, over, same window
    expect(await consumeRateLimit(kv, "k", 1, 1_000, 1_000)).toBe(false); // window rolled over → fresh
  });

  it("shares one counter across callers (the per-instance-Map fix)", async () => {
    // one store that every "instance" reads and writes, like Upstash shared across
    // serverless instances, where the old limiter kept a Map per process
    const kv = memoryKv();
    for (let i = 0; i < 3; i++) expect(await consumeRateLimit(kv, "k", 3, 60_000, 0)).toBe(false);
    expect(await consumeRateLimit(kv, "k", 3, 60_000, 0)).toBe(true); // 4th over — count survived across calls
    // an independent key (different action/IP) keeps an independent budget
    expect(await consumeRateLimit(kv, "other", 3, 60_000, 0)).toBe(false);
  });

  it("sets a TTL bounded by the remaining window", async () => {
    const kv = memoryKv();
    await consumeRateLimit(kv, "k", 5, 60_000, 0);
    expect(kv.ttls.get("k")).toBe(60); // ceil(60000 / 1000)
  });
});

// On Upstash the count is one INCR, so a burst is counted request by request. The
// get/set path let a burst through whole: every request read the same count before
// any wrote, so fifty at once against a budget of five all passed. That mattered on
// the budgets that guard an outward effect: feedback opens public issues, sign-in sends
// mail. The store here is the kv mount as production has it, found by useKv.
describe("consumeRateLimit on Upstash — one atomic INCR", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const upstash = () => {
    const mount = upstashKv();
    vi.stubGlobal("useStorage", () => mount);
    return { mount, kv: useKv() };
  };

  it("lets exactly the budget through a burst sent all at once", async () => {
    const { kv } = upstash();
    expect(kv.atomic).toBeDefined();
    const verdicts = await Promise.all(Array.from({ length: 50 }, () => consumeRateLimit(kv, "rl:feedback:203.0.113.7", 5, 60_000, Date.now())));
    expect(verdicts.filter((over) => !over)).toHaveLength(5);
    // and the next one, after the burst, is over too
    expect(await consumeRateLimit(kv, "rl:feedback:203.0.113.7", 5, 60_000, Date.now())).toBe(true);
  });

  it("ends the window where its first hit put it, not where the last one did", async () => {
    const { mount, kv } = upstash();
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const hit = () => consumeRateLimit(kv, "rl:create:ip", 2, 60_000, Date.now());
    expect(await hit()).toBe(false);
    expect(mount.expiresAt("n:rl:create:ip")).toBe(1_060_000);
    clock.mockReturnValue(1_050_000);
    expect(await hit()).toBe(false);
    expect(await hit()).toBe(true);
    expect(mount.expiresAt("n:rl:create:ip")).toBe(1_060_000); // a later hit didn't push it out
    clock.mockReturnValue(1_060_000);
    expect(await hit()).toBe(false); // lapsed: a fresh window
  });

  it("counts beside a bucket the get/set path left under the same key", async () => {
    // the build before this one stored {count, resetAt} under rl:…, and an INCR on that
    // would throw for the rest of its window
    const { mount, kv } = upstash();
    await mount.setItem("rl:feedback:203.0.113.7", { count: 3, resetAt: Date.now() + 60_000 }, { ttl: 60 });
    expect(await consumeRateLimit(kv, "rl:feedback:203.0.113.7", 5, 60_000, Date.now())).toBe(false);
    expect(mount.raw().get("n:rl:feedback:203.0.113.7")).toBe("1");
  });

  it("attaches no atomics to the in-memory driver", () => {
    vi.stubGlobal("useStorage", () => memoryKv());
    expect(useKv().atomic).toBeUndefined();
  });
});

// A limit is only as good as the thing it counts. Keying on a whole IPv6 address
// counted ADDRESSES, and a residential connection is routed a /64 — so any limit here
// (sign-in links and the anonymous endpoint that opens public GitHub issues)
// could be walked around by binding a new source address per request.
describe("rateLimitScope", () => {
  it("keeps an IPv4 address whole", () => {
    // no /64 to speak of, and truncating would bucket a whole carrier NAT together
    expect(rateLimitScope("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitScope("10.0.0.1")).toBe("10.0.0.1");
  });

  it("collapses every address in one /64 to a single bucket", () => {
    const a = rateLimitScope("2001:db8:1234:5678:0:0:0:1");
    const b = rateLimitScope("2001:db8:1234:5678:ffff:ffff:ffff:ffff");
    const c = rateLimitScope("2001:db8:1234:5678::dead:beef");
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("still separates DIFFERENT /64s", () => {
    expect(rateLimitScope("2001:db8:1234:5678::1"))
      .not.toBe(rateLimitScope("2001:db8:1234:9999::1"));
  });

  it("expands a compressed run so the prefix is the real one", () => {
    // "2001:db8::1" is 2001:0db8:0000:0000:...:0001 — its /64 is 2001:db8:0:0
    expect(rateLimitScope("2001:db8::1")).toBe(rateLimitScope("2001:db8:0:0:5:6:7:8"));
    expect(rateLimitScope("::1")).toBe(rateLimitScope("0:0:0:0::9"));
  });

  it("unwraps an IPv4-mapped address rather than scoping it as v6", () => {
    expect(rateLimitScope("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("ignores a scope id", () => {
    expect(rateLimitScope("fe80::1%eth0")).toBe(rateLimitScope("fe80::2"));
  });
});

// Mail to one address is counted over an hour: five a minute, every minute, was 7,200
// sign-in mails a day to anyone whose address is known.
describe("the budgets for mail to one address", () => {
  const over = { statusCode: 429 };
  const start = () => {
    const kv = memoryKv();
    vi.stubGlobal("useStorage", () => kv);
    return vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  };

  it("holds one address to its hour's mail, and lets it go when the hour is up", async () => {
    const clock = start();
    for (let k = 0; k < 20; k++) await rateLimitSubject("auth-mail-to", "sam@example.com");
    await expect(rateLimitSubject("auth-mail-to", "sam@example.com")).rejects.toMatchObject(over);
    clock.mockReturnValue(1_000_000 + 59 * 60_000); // a minute's window would have lapsed 58 times
    await expect(rateLimitSubject("auth-mail-to", "sam@example.com")).rejects.toMatchObject(over);
    clock.mockReturnValue(1_000_000 + 60 * 60_000);
    await rateLimitSubject("auth-mail-to", "sam@example.com");
  });

  it("counts one client's asks for an address apart from another client's", async () => {
    start();
    const stranger = fakeEvent({}, "198.51.100.9");
    const owner = fakeEvent({}, "203.0.113.7");
    for (let k = 0; k < 5; k++) await rateLimitPair(stranger, "auth-mail-from", "sam@example.com");
    await expect(rateLimitPair(stranger, "auth-mail-from", "sam@example.com")).rejects.toMatchObject(over);
    // the stranger ran out of their own; the owner has all of theirs
    await rateLimitPair(owner, "auth-mail-from", "sam@example.com");
    // and the stranger's count is for that address only
    await rateLimitPair(stranger, "auth-mail-from", "alex@example.com");
  });

  it("says a subject is over without refusing, for mail that rides on something done", async () => {
    start();
    for (let k = 0; k < 20; k++) expect(await overSubjectLimit("auth-mail-to", "sam@example.com")).toBe(false);
    expect(await overSubjectLimit("auth-mail-to", "sam@example.com")).toBe(true);
  });
});
