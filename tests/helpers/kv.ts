// The shared KV store (Nitro's useStorage("kv"), as server/utils/rateLimit.ts's useKv
// hands it out) for suites that run code reaching for it. Each suite keeps its own mock
// boundary, a useKv mock or a useStorage stub, and takes the store from here, so a
// change to the store's surface is one edit rather than one per suite.
//
// Loaded inside a hoisted mock, a suite imports it there:
//   const kv = await vi.hoisted(async () => (await import("./helpers/kv")).memoryKv());

import type { KvStorage, upstashAtomic } from "../../server/utils/rateLimit";

/** The mount useKv asks for its driver (`useStorage().getMount("kv")`), so a suite
 *  that stubs useStorage with one of these stores gets the answer Nitro would give. */
type Mount = { getMount: (key?: string) => { base: string; driver: { name: string; getInstance?: () => unknown } } };

export type MemoryKv = KvStorage & Mount & {
  /** What is stored, by key. A test may read it, or write to it to age an entry. */
  store: Map<string, unknown>;
  /** The TTL each write asked for, by key, so a test can see a window is bounded. */
  ttls: Map<string, number | undefined>;
  /** Forget everything, between tests. */
  clear: () => void;
};

/** A store that remembers, in memory, as the memory driver does: no atomic commands.
 *  It records each write's TTL and expires nothing: a case that needs an entry gone,
 *  or old, changes `store` by hand. */
export function memoryKv(): MemoryKv {
  const store = new Map<string, unknown>();
  const ttls = new Map<string, number | undefined>();
  return {
    store,
    ttls,
    getMount: () => ({ base: "kv:", driver: { name: "memory", getInstance: () => store } }),
    getItem: async <T,>(key: string) => (store.get(key) as T | undefined) ?? null,
    setItem: async <T,>(key: string, value: T, opts?: { ttl?: number }) => {
      store.set(key, value);
      ttls.set(key, opts?.ttl);
    },
    removeItem: async (key: string) => {
      store.delete(key);
      ttls.delete(key);
    },
    clear: () => {
      store.clear();
      ttls.clear();
    },
  };
}

/** A store that keeps nothing: every read misses. For a suite the store is not the
 *  subject of, so no answer depends on what an earlier call left behind. */
export function forgetfulKv(): KvStorage {
  return { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };
}

/** The client as upstashAtomic takes it. The fake has only the commands the app
 *  sends, so it is cast to that once, here. */
type UpstashClient = Parameters<typeof upstashAtomic>[0];

export type UpstashKv = KvStorage & Mount & {
  /** The client behind the mount, for a suite that mocks useKv and attaches the
   *  atomics itself (upstashAtomic(kv.redis)). */
  redis: UpstashClient;
  /** Every live key the client holds, with its value as Redis stores it (a string). */
  raw: () => Map<string, string>;
  /** When a key expires (ms since the epoch), or undefined for none. */
  expiresAt: (key: string) => number | undefined;
};

/**
 * The kv mount as production has it: Nitro's storage over unstorage's upstash driver
 * over an Upstash client, with the client faked. getItem/setItem/removeItem go the way
 * that driver sends them (unstorage stringifies a value before the driver sees it; the
 * client parses what it reads back), and getMount names the driver and hands its
 * client out, so useKv finds it and attaches the atomics as it does on Vercel. Without
 * `atomic` of its own: a suite that hands this to useStorage gets them from useKv, and
 * one that mocks useKv attaches them itself.
 */
export function upstashKv(): UpstashKv {
  const redis = fakeRedis();
  return {
    redis: redis as unknown as UpstashClient,
    raw: () => redis.raw(),
    expiresAt: (key) => redis.expiresAt(key),
    getItem: async <T,>(key: string) => ((await redis.get<T>(key)) ?? null),
    setItem: async <T,>(key: string, value: T, opts?: { ttl?: number }) => {
      await redis.set(key, JSON.stringify(value), opts?.ttl ? { ex: opts.ttl } : undefined);
    },
    removeItem: async (key: string) => {
      await redis.unlink(key);
    },
    getMount: () => ({ base: "kv:", driver: { name: "upstash", getInstance: () => redis } }),
  };
}

/**
 * Just enough of an @upstash/redis client for what the app sends it. Each command, or
 * each MULTI, waits a turn of the event loop (the network) and then runs whole, in one
 * synchronous step, so callers interleave the way two clients of one Redis do, between
 * commands and never inside one. Values go in as the client sends them (a string as
 * it is, anything else as JSON) and come back parsed. TTLs are kept, on the real clock,
 * and EXPIRE honours NX.
 */
function fakeRedis() {
  const data = new Map<string, { raw: string; expiresAt?: number }>();
  const live = (key: string) => {
    const entry = data.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= Date.now()) data.delete(key);
    return data.get(key);
  };
  const parse = (raw: string): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  };
  const run = {
    get: (key: string) => {
      const entry = live(key);
      return entry ? parse(entry.raw) : null;
    },
    set: (key: string, value: unknown, opts?: { nx?: boolean; ex?: number }) => {
      if (opts?.nx && live(key)) return null;
      const raw = typeof value === "string" ? value : JSON.stringify(value);
      data.set(key, { raw, expiresAt: opts?.ex ? Date.now() + opts.ex * 1000 : undefined });
      return "OK";
    },
    getdel: (key: string) => {
      const value = run.get(key);
      data.delete(key);
      return value;
    },
    unlink: (key: string) => (data.delete(key) ? 1 : 0),
    incr: (key: string) => {
      const entry = live(key);
      const n = entry ? Number(entry.raw) : 0;
      if (!Number.isInteger(n)) throw new Error("ERR value is not an integer or out of range");
      data.set(key, { raw: String(n + 1), expiresAt: entry?.expiresAt });
      return n + 1;
    },
    expire: (key: string, seconds: number, option?: string) => {
      const entry = live(key);
      if (!entry || (option === "NX" && entry.expiresAt !== undefined)) return 0;
      entry.expiresAt = Date.now() + seconds * 1000;
      return 1;
    },
  };
  type Run = typeof run;
  const network = () => new Promise((resolve) => setTimeout(resolve, 0));
  const command = <K extends keyof Run>(name: K) => async (...args: Parameters<Run[K]>) => {
    await network();
    return (run[name] as (...a: Parameters<Run[K]>) => ReturnType<Run[K]>)(...args);
  };
  return {
    get: command("get") as <T>(key: string) => Promise<T | null>,
    set: command("set"),
    getdel: command("getdel"),
    unlink: command("unlink"),
    multi: () => {
      const queued: (() => unknown)[] = [];
      const tx = {
        incr: (key: string) => (queued.push(() => run.incr(key)), tx),
        expire: (key: string, seconds: number, option?: string) => (queued.push(() => run.expire(key, seconds, option)), tx),
        exec: async () => {
          await network();
          return queued.map((step) => step());
        },
      };
      return tx;
    },
    raw: () => new Map([...data].filter(([key]) => live(key)).map(([key, entry]) => [key, entry.raw])),
    expiresAt: (key: string) => live(key)?.expiresAt,
  };
}
