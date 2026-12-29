// The connector's sign-in page when the check of its request fails: it said "Loading…"
// for good, with nothing to press.
import { afterEach, expect, it, vi } from "vitest";
import { mountSuspended, registerEndpoint } from "@nuxt/test-utils/runtime";
import { enableAutoUnmount } from "@vue/test-utils";
import { createError } from "h3";
import Authorize from "~/pages/authorize.vue";

let down = true;
registerEndpoint("/api/oauth/authorize", () => {
  if (down) throw createError({ statusCode: 429, statusMessage: "Too many requests" });
  return { ok: false, error: "invalid_client", description: "No app is registered under that name.", redirect: null };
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
