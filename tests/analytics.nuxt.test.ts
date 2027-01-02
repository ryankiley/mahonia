// The counting, kept off the first load. Vercel's page views and the five in-app tallies run
// through one runtime (@vercel/analytics/nuxt/runtime), which used to be imported up front by
// the package's own Nuxt module and by utils/tally. Both now ask for it when it is wanted: the
// plugin once the page is idle, a tally when there is something to count. That it is OFF the
// first load is the bundle budget's to hold; that the counting still happens is what's here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNuxtApp } from "#app";
import analytics, { withoutQueryOrFragment } from "~/plugins/analytics.client";
import { tally } from "~/utils/tally";

const runtime = vi.hoisted(() => ({ injectAnalytics: vi.fn(), track: vi.fn() }));
vi.mock("@vercel/analytics/nuxt/runtime", () => runtime);
afterEach(() => void vi.clearAllMocks());

/** an import and the turns after it */
const settled = () => new Promise((r) => setTimeout(r, 20));

// The plugin is one of the app's own, so the app these tests run in has started it too, at
// its own idle moment: counts here are read as "more than before", never as an exact number.
describe("the page views", () => {
  const start = () => {
    const nuxtApp = useNuxtApp();
    return nuxtApp.runWithContext(() => (analytics as unknown as (app: typeof nuxtApp) => void)(nuxtApp));
  };
  const started = () => runtime.injectAnalytics.mock.calls.length;

  it("are started by the package's own runtime, once the page is idle and not as the plugin runs", async () => {
    const before = started();
    await start();
    // the plugin running is the first load, and nothing of the runtime is asked for in it
    expect(started()).toBe(before);
    await vi.waitFor(() => expect(started()).toBeGreaterThan(before), { interval: 20 });
  });

  // A list's edit token is the fragment of its address, and the sign-in callback
  // carries its one-time token as ?t=.
  it("are sent without the query string or the fragment of the address", async () => {
    const before = started();
    await start();
    await vi.waitFor(() => expect(started()).toBeGreaterThan(before), { interval: 20 });
    const { beforeSend } = runtime.injectAnalytics.mock.calls.at(-1)![0] as { beforeSend: typeof withoutQueryOrFragment };
    expect(beforeSend({ type: "pageview", url: "https://mahonia.app/e/P3PWAH8RMCVR#secret-edit-token" })).toEqual({
      type: "pageview",
      url: "https://mahonia.app/e/P3PWAH8RMCVR",
    });
    expect(beforeSend({ type: "pageview", url: "https://mahonia.app/auth/callback?t=one-time&next=/gear#x" })?.url).toBe(
      "https://mahonia.app/auth/callback",
    );
    // a tally goes through it too, and an address with neither is as it was
    expect(beforeSend({ type: "event", url: "/e/P3PWAH8RMCVR#secret?x=1\n#y" })).toEqual({ type: "event", url: "/e/P3PWAH8RMCVR" });
    expect(beforeSend({ type: "pageview", url: "https://mahonia.app/gear" })?.url).toBe("https://mahonia.app/gear");
  });

  it("never stop the page when the counting can't start", async () => {
    runtime.injectAnalytics.mockImplementation(() => {
      throw new Error("blocked");
    });
    const before = started();
    await start();
    await vi.waitFor(() => expect(started()).toBeGreaterThan(before), { interval: 20 });
    // a rejection nobody caught would fail this file
    await settled();
    runtime.injectAnalytics.mockReset();
  });
});

describe("a tally", () => {
  it("is counted by name, through the package's track", async () => {
    tally("trip_opened");
    await vi.waitFor(() => expect(runtime.track).toHaveBeenCalledWith("trip_opened"), { interval: 20 });
    expect(runtime.track).toHaveBeenCalledTimes(1);
  });

  it("is never load-bearing: a count that throws is dropped", async () => {
    runtime.track.mockImplementationOnce(() => {
      throw new Error("blocked");
    });
    expect(() => tally("import")).not.toThrow();
    await vi.waitFor(() => expect(runtime.track).toHaveBeenCalledTimes(1), { interval: 20 });
    await settled();
  });
});
