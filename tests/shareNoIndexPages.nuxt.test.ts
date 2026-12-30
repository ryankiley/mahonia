// A share link's page keeps itself out of search with its own noindex tag, because
// robots.txt leaves /s and /g open (tests/crawlerText.test.ts says why). The tag is
// there whether or not the link resolves, so a link that is off says it too.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { createError } from "h3";
import ListSharePage from "~/pages/s/[code].vue";
import GearSharePage from "~/pages/g/[code].vue";
import { blankList } from "./helpers/list";

// codes as the server mints them: twelve characters of its alphabet
const LIST = "T1MBER11NE00";
const GEAR = "MYGEAR000001";
registerEndpoint(`/api/s/${LIST}`, () => ({ snapshot: blankList({ shareCode: LIST, title: "Timberline" }) }));
registerEndpoint(`/api/g/${GEAR}`, () => ({ items: [] }));
// Every other read of either kind, counted. A code no list holds is asked and answered
// 404; what is no code at all must never be asked.
const asked: string[] = [];
const unknown = (path: string) => {
  asked.push(path);
  throw createError({ statusCode: 404 });
};
registerEndpoint("/api/s/G0NE00000001", () => unknown("/api/s/G0NE00000001"));
registerEndpoint("/api/g/G0NE00000002", () => unknown("/api/g/G0NE00000002"));
// where a code holding "../" would send the read, were the address built from it as typed
registerEndpoint("/api/auth/me", () => unknown("/api/auth/me"));
registerEndpoint("/api/s/sh0rt", () => unknown("/api/s/sh0rt"));
registerEndpoint("/api/g/sh0rt", () => unknown("/api/g/sh0rt"));

enableAutoUnmount(afterEach);

const robots = () => [...document.head.querySelectorAll('meta[name="robots"]')].map((m) => m.getAttribute("content"));

describe("a share link's page", () => {
  it.each([
    ["a list's", ListSharePage, `/s/${LIST}`],
    ["a list's, for a link that is off", ListSharePage, "/s/G0NE00000001"],
    ["My Gear's", GearSharePage, `/g/${GEAR}`],
    ["My Gear's, for a link that is off", GearSharePage, "/g/G0NE00000002"],
  ])("%s says noindex", async (_name, page, route) => {
    await mountSuspended(page, { route });
    await vi.waitFor(() => expect(robots()).toEqual(["noindex"]), { interval: 25 });
  });
});

// The read is asked at an address built from the code. The code in the route is whatever
// was typed after /s/ or /g/, and can hold a slash and "../".
describe("a share link's read", () => {
  beforeEach(() => void (asked.length = 0));

  it("is asked under the code as the server reads it, however it was typed", async () => {
    const list = await mountSuspended(ListSharePage, { route: `/s/${LIST.toLowerCase()}` });
    await vi.waitFor(() => expect(list.text()).toContain("Timberline"), { interval: 25 });
    const gear = await mountSuspended(GearSharePage, { route: `/g/${GEAR.toLowerCase()}` });
    await vi.waitFor(() => expect(gear.text()).toContain("No gear here yet."), { interval: 25 });
  });

  it("is asked for a code nobody holds, which the page says is not there", async () => {
    const list = await mountSuspended(ListSharePage, { route: "/s/G0NE00000001" });
    await vi.waitFor(() => expect(list.text()).toContain("This list doesn’t exist, or was deleted."), { interval: 25 });
    const gear = await mountSuspended(GearSharePage, { route: "/g/G0NE00000002" });
    await vi.waitFor(() => expect(gear.text()).toContain("This gear link is off, or was mistyped."), { interval: 25 });
    expect(asked).toEqual(["/api/s/G0NE00000001", "/api/g/G0NE00000002"]);
  });

  it.each(["sh0rt", "..%2F..%2Fapi%2Fauth%2Fme", "T1MBER11NE00%2F..%2F..%2Fauth%2Fme"])(
    "is not asked at all for %s, which is no code, and the page says the same",
    async (typed) => {
      const list = await mountSuspended(ListSharePage, { route: `/s/${typed}` });
      await vi.waitFor(() => expect(list.text()).toContain("This list doesn’t exist, or was deleted."), { interval: 25 });
      const gear = await mountSuspended(GearSharePage, { route: `/g/${typed}` });
      await vi.waitFor(() => expect(gear.text()).toContain("This gear link is off, or was mistyped."), { interval: 25 });
      expect(asked).toEqual([]);
    },
  );
});
