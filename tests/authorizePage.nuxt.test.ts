// The connector's sign-in page when the check of its request fails: it said "Loading…"
// for good, with nothing to press.
import { afterEach, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { createError } from "h3";
import Authorize from "~/pages/authorize.vue";

let down = true;
let redirect: string | null = null;
registerEndpoint("/api/oauth/authorize", () => {
  if (down) throw createError({ statusCode: 429, statusMessage: "Too many requests" });
  return { ok: false, error: "invalid_client", description: "No app is registered under that name.", redirect };
});
registerEndpoint("/api/auth/me", () => ({ user: null }));

enableAutoUnmount(afterEach);

it("says a check that failed did, and tries again", async () => {
  const page = await mountSuspended(Authorize, { route: "/authorize?client_id=x" });
  await vi.waitFor(() => expect(page.get("h1").text()).toBe("Couldn’t load this connection"), { interval: 25 });
  expect(page.text()).not.toContain("Loading…");
  down = false;
  await page.get(".az button").trigger("click");
  await vi.waitFor(() => expect(page.text()).toContain("No app is registered under that name."), { interval: 25 });
});

// The way back to the app is a link the page builds from the server's answer. The
// server issues only https and loopback addresses; the page holds the line itself.
it("offers the way back only to an address a client may have", async () => {
  down = false;
  redirect = "https://claude.ai/cb?error=access_denied";
  const good = await mountSuspended(Authorize, { route: "/authorize?client_id=good" });
  await vi.waitFor(() => expect(good.find("a.az__back").exists()).toBe(true), { interval: 25 });
  expect(good.get("a.az__back").attributes("href")).toBe(redirect);
  expect(good.get("a.az__back").text()).toBe("Return to claude.ai");

  redirect = "javascript:alert(document.cookie)";
  const bad = await mountSuspended(Authorize, { route: "/authorize?client_id=bad" });
  await vi.waitFor(() => expect(bad.text()).toContain("No app is registered under that name."), { interval: 25 });
  expect(bad.find("a.az__back").exists()).toBe(false);
});
