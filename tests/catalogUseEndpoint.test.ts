// The "this row was just picked" ping, driven as a request would hit it. The count it
// bumps ranks the catalog search for everyone, so one address counts a row once an hour.
import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../server/api/catalog/use.post";
import { makeEvent } from "./helpers/http";

const { seen, bumped } = vi.hoisted(() => ({ seen: new Set<string>(), bumped: vi.fn(async (_db: unknown, _ids: number[]) => {}) }));

vi.mock("../server/utils/rateLimit", () => ({
  rateLimit: async () => {},
  // the limiter's own counting is rateLimit.test.ts's; here, a second hit is over
  overPairLimit: async (_event: unknown, _action: string, subject: string) => seen.size === seen.add(subject).size,
}));
vi.mock("../server/utils/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/utils/catalog")>()),
  bumpUsage: bumped,
}));
vi.mock("../server/utils/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/utils/db")>()),
  useDb: async () => ({}),
}));

const post = (ids: unknown) => handler(makeEvent("/api/catalog/use", { method: "POST", body: { ids } }));

beforeEach(() => {
  seen.clear();
  bumped.mockClear();
});

describe("counting a catalog row as used", () => {
  it("counts a row once, however often the same address sends it", async () => {
    await post([7]);
    await post([7, 7, 8]);
    await post([7, 8]);
    expect(bumped.mock.calls.map(([, ids]) => ids)).toEqual([[7], [8]]);
  });

  it("counts no more rows in one request than a pick or two sends, and nothing that isn't a row", async () => {
    await post([0, -4, 1.5, "9", ...Array.from({ length: 40 }, (_, i) => i + 1)]);
    expect(bumped.mock.calls.map(([, ids]) => ids)).toEqual([Array.from({ length: 10 }, (_, i) => i + 1)]);
  });
});
